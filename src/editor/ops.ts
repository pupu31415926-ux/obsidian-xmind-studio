import type { XSheet, XTopic } from "../model/types";
import { noteMarkdown } from "../model/notes";
import { childList, cleanupChildren, formatRange, parseRange, peekChildren, TopicIndex, walk, newId, newTopic } from "../model/tree";

/** Shift boundary/summary ranges of parent after inserting (delta=+1) or removing (delta=-1) the attached child at index. */
export function adjustRanges(parent: XTopic, index: number, delta: 1 | -1): void {
	const fix = <T extends { range: string }>(list: T[] | undefined, onRemove: (item: T) => void): T[] | undefined => {
		if (!list) return list;
		const keep: T[] = [];
		for (const item of list) {
			const r = parseRange(item.range);
			if (!r) {
				keep.push(item);
				continue;
			}
			let [a, b] = r;
			if (delta > 0) {
				if (index <= a) {
					a++;
					b++;
				} else if (index <= b) b++;
			} else {
				if (index < a) {
					a--;
					b--;
				} else if (index <= b) b--;
				if (b < a) {
					onRemove(item);
					continue;
				}
			}
			item.range = formatRange(a, b);
			keep.push(item);
		}
		return keep.length ? keep : undefined;
	};
	parent.boundaries = fix(parent.boundaries, () => undefined);
	if (!parent.boundaries) delete parent.boundaries;
	parent.summaries = fix(parent.summaries, (s) => {
		const list = peekChildren(parent, "summary");
		const i = list.findIndex((t) => t.id === s.topicId);
		if (i >= 0) list.splice(i, 1);
	});
	if (!parent.summaries) delete parent.summaries;
	cleanupChildren(parent);
}

export function insertAttached(parent: XTopic, index: number, topic: XTopic): void {
	const list = childList(parent, "attached");
	index = Math.max(0, Math.min(index, list.length));
	list.splice(index, 0, topic);
	adjustRanges(parent, index, 1);
	if (parent.branch === "folded") delete parent.branch;
}

/** Removes a topic (attached/detached/summary) from the sheet. Returns its former position. */
export function removeTopic(sheet: XSheet, id: string): { parent: XTopic; kind: string; index: number } | null {
	const idx = new TopicIndex(sheet);
	const ref = idx.get(id);
	if (!ref || !ref.parent) return null;
	const parent = ref.parent;
	const kind = ref.kind;
	if (kind === "attached") {
		childList(parent, "attached").splice(ref.index, 1);
		adjustRanges(parent, ref.index, -1);
	} else if (kind === "summary") {
		childList(parent, "summary").splice(ref.index, 1);
		parent.summaries = parent.summaries?.filter((s) => s.topicId !== id);
		if (!parent.summaries?.length) delete parent.summaries;
	} else {
		childList(parent, kind as "detached" | "callout").splice(ref.index, 1);
	}
	cleanupChildren(parent);
	return { parent, kind, index: ref.index };
}

export function pruneRelationships(sheet: XSheet): void {
	if (!sheet.relationships) return;
	const ids = new Set<string>();
	walk(sheet.rootTopic, (t) => {
		ids.add(t.id);
	});
	sheet.relationships = sheet.relationships.filter((r) => ids.has(r.end1Id) && ids.has(r.end2Id));
	if (!sheet.relationships.length) delete sheet.relationships;
}

export function addSummary(parent: XTopic, a: number, b: number, title: string): XTopic {
	const st = newTopic(title);
	childList(parent, "summary").push(st);
	if (!parent.summaries) parent.summaries = [];
	parent.summaries.push({ id: newId(), range: formatRange(a, b), topicId: st.id });
	return st;
}

export function addBoundary(parent: XTopic, range: string): string {
	if (!parent.boundaries) parent.boundaries = [];
	const id = newId();
	parent.boundaries.push({ id, range });
	return id;
}

export function setRightNumber(root: XTopic, n: number): void {
	const provider = "org.xmind.ui.map.unbalanced";
	if (!root.extensions) root.extensions = [];
	let ext = root.extensions.find((e) => e.provider === provider);
	if (!ext) {
		ext = { provider, content: [] };
		root.extensions.push(ext);
	}
	const content = (Array.isArray(ext.content) ? ext.content : []) as { name: string; content: string }[];
	const item = content.find((c) => c.name === "right-number");
	if (item) item.content = String(n);
	else content.push({ name: "right-number", content: String(n) });
	ext.content = content;
}

export function getRightNumber(root: XTopic): number | null {
	const ext = root.extensions?.find((e) => e.provider === "org.xmind.ui.map.unbalanced");
	const content = ext?.content as { name: string; content: string }[] | undefined;
	const v = content?.find((c) => c.name === "right-number")?.content;
	if (v === undefined) return null;
	const n = parseInt(v, 10);
	return isNaN(n) ? null : n;
}

/** Converts a markdown/plain indented outline into topics. */
export function outlineToTopics(text: string): XTopic[] {
	const lines = text.replace(/\t/g, "    ").split(/\r?\n/).filter((l) => l.trim());
	const roots: XTopic[] = [];
	const stack: { level: number; topic: XTopic }[] = [];
	for (const raw of lines) {
		const heading = /^(#{1,6})\s+(.*)$/.exec(raw.trim());
		let level: number;
		let title: string;
		if (heading) {
			level = heading[1].length * 100 - 1000;
			title = heading[2];
		} else {
			const m = /^(\s*)(?:[-*+]|\d+[.)])?\s*(.*)$/.exec(raw) as RegExpExecArray;
			level = m[1].length;
			title = m[2];
		}
		title = title.replace(/^\[[ xX]\]\s*/, "").trim();
		if (!title) continue;
		const topic = newTopic(title);
		while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
		if (stack.length) childList(stack[stack.length - 1].topic, "attached").push(topic);
		else roots.push(topic);
		stack.push({ level, topic });
	}
	return roots;
}

export function topicsToOutline(topics: XTopic[], withNotes = true): string {
	const out: string[] = [];
	const visit = (t: XTopic, depth: number) => {
		const pad = "  ".repeat(depth);
		const title = (t.title ?? "").replace(/\n/g, " ");
		const link = t.href ? ` (${t.href})` : "";
		const labels = t.labels?.length ? ` #${t.labels.map((l) => l.replace(/\s+/g, "_")).join(" #")}` : "";
		out.push(`${pad}- ${title}${link}${labels}`);
		const note = noteMarkdown(t);
		if (withNotes && note) for (const line of note.split("\n")) out.push(`${pad}  > ${line}`);
		for (const c of peekChildren(t, "attached")) visit(c, depth + 1);
	};
	topics.forEach((t) => visit(t, 0));
	return out.join("\n");
}

export function sheetToMarkdown(sheet: XSheet): string {
	const root = sheet.rootTopic;
	const lines: string[] = [`# ${(root.title ?? "").replace(/\n/g, " ")}`, ""];
	const note = noteMarkdown(root);
	if (note) lines.push(note, "");
	lines.push(topicsToOutline(peekChildren(root, "attached")));
	const floating = peekChildren(root, "detached");
	if (floating.length) lines.push("", topicsToOutline(floating));
	return lines.join("\n") + "\n";
}
