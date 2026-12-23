import type { XTopic } from "../model/types";
import { cloneWithNewIds, peekChildren } from "../model/tree";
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
	for (const [path, bytes] of ed.wb.files) if (json.includes(`"xap:${path}"`)) files.set(path, bytes);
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
	const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
	if (file && ed.primary()) {
		void file.arrayBuffer().then((buf) => ed.insertImageBytes(target, new Uint8Array(buf), file.name || "pasted.png"));
		return;
	}
	const text = e.clipboardData?.getData("text/plain") ?? "";
	const clip = ed.clipboard;
	if (clip && (!text || sameText(text, clip.text))) pasteClip(ed, target, clip);
	else {
		const topics = outlineToTopics(text);
		if (topics.length) ed.pasteTopics(target, topics);
	}
}

/** Pastes copied topics together with the pictures they use. */
function pasteClip(ed: MindMapEditor, target: string, clip: TopicClip): void {
	for (const [path, bytes] of clip.files) if (!ed.wb.files.has(path)) ed.wb.files.set(path, bytes);
	ed.pasteTopics(target, clip.topics.map(cloneWithNewIds));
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
	void navigator.clipboard?.writeText(data.text).catch(() => undefined);
	if (cut) ed.deleteSelection();
}
