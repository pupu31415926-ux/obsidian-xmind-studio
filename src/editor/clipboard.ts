import type { XTopic } from "../model/types";
import { cloneWithNewIds, peekChildren } from "../model/tree";
import { insertAttached, outlineToTopics, topicsToOutline } from "./ops";
import { isInput } from "./util";
import type { MindMapEditor } from "./editor";

export function copyTopics(ed: MindMapEditor): { text: string; topics: XTopic[] } | null {
	const ids = ed.topLevelSelection(true);
	const idx = ed.index();
	const topics = ids.map((id) => idx.topic(id)).filter((x): x is XTopic => !!x);
	if (!topics.length) return null;
	const clones = topics.map((x) => JSON.parse(JSON.stringify(x)) as XTopic);
	const text = topicsToOutline(topics, false);
	return { text, topics: clones };
}

export function onCopy(ed: MindMapEditor, e: ClipboardEvent, cut: boolean): void {
	if (ed.editing || isInput(e.target)) return;
	const data = ed.copyTopics();
	if (!data) return;
	e.preventDefault();
	ed.clipboard = data;
	e.clipboardData?.setData("text/plain", data.text);
	if (cut) ed.deleteSelection();
}

export function onPaste(ed: MindMapEditor, e: ClipboardEvent): void {
	if (ed.editing || isInput(e.target)) return;
	e.preventDefault();
	const target = ed.primary() ?? ed.sheet.rootTopic.id;
	const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
	if (file && ed.primary()) {
		void file.arrayBuffer().then((buf) => ed.insertImageBytes(target, new Uint8Array(buf), file.name || "pasted.png"));
		return;
	}
	const text = e.clipboardData?.getData("text/plain") ?? "";
	let topics: XTopic[];
	if (ed.clipboard && (text === ed.clipboard.text || !text)) topics = ed.clipboard.topics.map(cloneWithNewIds);
	else topics = outlineToTopics(text);
	if (!topics.length) return;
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
	if (ed.clipboard) ed.pasteTopics(target, ed.clipboard.topics.map(cloneWithNewIds));
}

export function copyFromMenu(ed: MindMapEditor, cut: boolean): void {
	const data = ed.copyTopics();
	if (!data) return;
	ed.clipboard = data;
	void navigator.clipboard?.writeText(data.text).catch(() => undefined);
	if (cut) ed.deleteSelection();
}
