import type { XTopic } from "../model/types";
import { Notice } from "obsidian";
import { t } from "../i18n";
import { cloneTopics, newId, peekChildren, walkAll } from "../model/tree";
import { equalBytes } from "../model/xmind-io";
import { insertAttached, outlineToTopics, topicsToOutline } from "./ops";
import { isInput } from "./util";
import type { MindMapEditor } from "./editor";

export interface TopicClip {
	/** What was put on the system clipboard; tells our own topics from text copied elsewhere since. */
	text: string;
	topics: XTopic[];
	/** Pictures and attachments the topics use, so they can be pasted into another map. */
	files: Map<string, Uint8Array>;
}

/** Shared by all open maps: topics and styles can be copied from one map to another. */
export const sharedClips: { topics: TopicClip | null; style: Record<string, string> | null } = { topics: null, style: null };

export function copyTopics(ed: MindMapEditor): TopicClip | null {
	const ids = ed.topLevelSelection(true);
	const idx = ed.index();
	const topics = ids.map((id) => idx.topic(id)).filter((x): x is XTopic => !!x);
	if (!topics.length) return null;
	const json = JSON.stringify(topics);
	const files = new Map<string, Uint8Array>();
	for (const [path, bytes] of ed.wb.files) if (json.includes(`xap:${path}`)) files.set(path, bytes);
	return { text: topicsToOutline(topics, false), topics: JSON.parse(json) as XTopic[], files };
}

export function onCopy(ed: MindMapEditor, e: ClipboardEvent, cut: boolean): void {
	if (ed.editing || (isInput(e.target) && e.target !== ed.ime)) return;
	const data = ed.copyTopics();
	if (!data) return;
	e.preventDefault();
	ed.clipboard = data;
	e.clipboardData?.setData("text/plain", data.text);
	if (cut) ed.deleteSelection();
}

/** Windows turns line breaks on the clipboard into CR LF. */
function sameText(a: string, b: string): boolean {
	return a.replace(/\r\n?/g, "\n").trimEnd() === b.replace(/\r\n?/g, "\n").trimEnd();
}

export function onPaste(ed: MindMapEditor, e: ClipboardEvent): void {
	if (ed.editing || (isInput(e.target) && e.target !== ed.ime)) return;
	e.preventDefault();
	const target = ed.primary() ?? ed.sheet.rootTopic.id;
	const text = e.clipboardData?.getData("text/plain") ?? "";
	// spreadsheets and word processors put a picture of the copied text next to the text itself
	const file = text.trim() ? undefined : Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
	if (file && ed.primary()) {
		void file.arrayBuffer().then((buf) => ed.insertImageBytes(target, new Uint8Array(buf), file.name || "pasted.png"));
		return;
	}
	const clip = ed.clipboard;
	if (clip && (!text || sameText(text, clip.text))) pasteClip(ed, target, clip);
	else {
		const topics = outlineToTopics(text);
		if (topics.length) ed.pasteTopics(target, topics);
	}
}

/** Pastes copied topics together with the pictures they use. */
function pasteClip(ed: MindMapEditor, target: string, clip: TopicClip): void {
	const topics = cloneTopics(clip.topics);
	for (const [path, bytes] of clip.files) {
		const there = ed.wb.files.get(path);
		if (there && !equalBytes(there, bytes)) {
			// this map has another picture of that name ("image1.png" from a converter)
			const other = path.replace(/([^/]*?)(\.[^./]*)?$/, (_all, _name: string, ext = "") => newId() + ext);
			ed.wb.files.set(other, bytes);
			const [from, to] = [`xap:${path}`, `xap:${other}`];
			for (const top of topics) {
				walkAll(top, (x) => {
					if (x.image?.src === from) x.image.src = to;
					if (x.href === from) x.href = to;
					const note = x.notes?.realHTML;
					if (note) note.content = note.content.split(from).join(to);
				});
			}
		} else if (!there) ed.wb.files.set(path, bytes);
	}
	ed.pasteTopics(target, topics);
}

export function pasteTopics(ed: MindMapEditor, targetId: string, topics: XTopic[]): void {
	ed.mutate(() => {
		const p = ed.index().topic(targetId);
		if (!p) return;
		for (const x of topics) {
			delete x.position;
			insertAttached(p, peekChildren(p, "attached").length, x);
		}
	});
	ed.sel = new Set(topics.map((x) => x.id));
	ed.paintSelection();
	ed.panel.refresh();
}

export function pasteFromMenu(ed: MindMapEditor): void {
	const target = ed.primary() ?? ed.sheet.rootTopic.id;
	if (ed.clipboard) pasteClip(ed, target, ed.clipboard);
}

export function copyFromMenu(ed: MindMapEditor, cut: boolean): void {
	const data = ed.copyTopics();
	if (!data) return;
	ed.clipboard = data;
	void writeClipboard(ed.canvas, data.text);
	if (cut) ed.deleteSelection();
}

/** Puts text on the clipboard. The window matters: only the one in front may use it. */
export async function writeClipboard(near: HTMLElement, text: string): Promise<boolean> {
	try {
		await (near.ownerDocument.defaultView ?? window).navigator.clipboard.writeText(text);
		return true;
	} catch (e) {
		console.warn("XMind Studio: could not write to the clipboard", e);
		new Notice(t().copyFailed);
		return false;
	}
}
