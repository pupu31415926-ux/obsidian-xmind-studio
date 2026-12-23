import type { XSheet, XTopic } from "../model/types";
import { noteMarkdown, setNoteMarkdown } from "../model/notes";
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

/**
 * Removes a topic (attached/detached/summary) from the sheet. Returns its former position.
 * When removing many topics, pass one index for all of them instead of building it every time.
 */
export function removeTopic(sheet: XSheet, id: string, idx = new TopicIndex(sheet)): { parent: XTopic; kind: string; index: number } | null {
	const ref = idx.get(id);
	if (!ref || !ref.parent || ref.kind === "root") return null;
	const { parent, kind } = ref;
	// the stored position may be out of date after earlier removals
	const index = peekChildren(parent, kind).indexOf(ref.topic);
	if (index < 0) return null;
	childList(parent, kind).splice(index, 1);
	if (kind === "attached") adjustRanges(parent, index, -1);
	else if (kind === "summary") {
		parent.summaries = parent.summaries?.filter((s) => s.topicId !== id);
		if (!parent.summaries?.length) delete parent.summaries;
	}
	cleanupChildren(parent);
	return { parent, kind, index };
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

/** Ids of the main topics on the right of an unbalanced map; null when the structure has no stored split. */
export function rightSide(root: XTopic): Set<string> | null {
	if (!(root.structureClass ?? "").includes("unbalanced")) return null;
	const kids = peekChildren(root, "attached");
	const n = getRightNumber(root) ?? Math.ceil(kids.length / 2);
	return new Set(kids.slice(0, Math.max(0, n)).map((k) => k.id));
}

/**
 * Call after main topics were moved, added or taken away: topics that were not touched stay on
 * their side of the map (`before` comes from rightSide), the moved ones go where they were put.
 */
export function keepSides(root: XTopic, before: Set<string> | null, moved: string[] = [], movedRight = false): void {
	if (!before) return;
	const kids = peekChildren(root, "attached");
	const right = kids.filter((k) => (moved.includes(k.id) ? movedRight : before.has(k.id))).length;
	if (right !== (getRightNumber(root) ?? Math.ceil(kids.length / 2))) setRightNumber(root, right);
}

const WIKI_LINK = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/;

/** Topic titles are plain text: drops Markdown emphasis and turns a link into the topic's link. */
export function parseTitle(md: string): { title: string; href?: string } {
	const s = md.trim();
	const wiki = WIKI_LINK.exec(s);
	if (wiki) {
		const last = wiki[1].slice(wiki[1].lastIndexOf("/") + 1);
		return { title: (wiki[2] ?? last.replace(/#\^?/g, " › ")).trim(), href: `[[${wiki[1].trim()}]]` };
	}
	if (/^https?:\/\/\S+$/.test(s)) return { title: s, href: s };
	const links: string[] = [];
	const title = s
		.replace(/(!?)\[((?:[^[\]\\]|\\.)+)\]\((?:<([^<>]+)>|([^()\s]+))\)/g, (all, img: string, text: string, a?: string, b?: string) => {
			if (img) return all;
			links.push(a ?? b ?? "");
			return text.replace(/\\([[\]\\])/g, "$1");
		})
		.replace(/\*\*(?=\S)([^*]*[^*\s])\*\*/g, "$1")
		.replace(/~~(?=\S)([^~]*[^~\s])~~/g, "$1")
		.replace(/==(?=\S)([^=]*[^=\s])==/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/(^|[\s（(“"])\*(?=\S)([^*]*[^*\s])\*(?=$|[\s,.;:!?，。；：！？）)”"])/g, "$1$2");
	return links.length === 1 ? { title, href: links[0] } : { title };
}

/** A title as a Markdown list item, with the topic's link when it has one. */
function titleMarkdown(t: XTopic): string {
	const title = (t.title ?? "").replace(/\n/g, " ");
	const href = t.href?.trim();
	// links between topics of a map mean nothing outside of it
	if (!href || href.startsWith("xmind:")) return title;
	if (WIKI_LINK.test(href)) return href.includes("|") || !title ? href : `${href.slice(0, -2)}|${title.replace(/[[\]|]/g, " ")}]]`;
	return `[${(title || href).replace(/[[\]\\]/g, "\\$&")}](${/[\s()]/.test(href) ? `<${href}>` : href})`;
}

/**
 * Converts a Markdown or plain indented outline into topics. Quoted lines ("> …"), code blocks and
 * tables below an item become its note.
 */
export function outlineToTopics(text: string): XTopic[] {
	const lines = text.replace(/\t/g, "    ").split(/\r?\n/);
	const roots: XTopic[] = [];
	const stack: { level: number; topic: XTopic }[] = [];
	const notes = new Map<XTopic, string[]>();
	const addNote = (line: string): boolean => {
		const last = stack[stack.length - 1]?.topic;
		if (!last) return false;
		const list = notes.get(last) ?? [];
		list.push(line);
		notes.set(last, list);
		return true;
	};
	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i];
		if (!raw.trim()) continue;
		const fence = /^\s*(```+|~~~+)/.exec(raw);
		if (fence && stack.length) {
			const end = lines.findIndex((l, j) => j > i && l.trim().startsWith(fence[1]));
			if (end > 0) {
				const pad = raw.length - raw.trimStart().length;
				for (; i <= end; i++) addNote(lines[i].slice(Math.min(pad, lines[i].length - lines[i].trimStart().length)));
				i--;
				continue;
			}
		}
		const quote = /^\s*>\s?(.*)$/.exec(raw) ?? /^\s*(\|.*\|)\s*$/.exec(raw);
		if (quote && addNote(quote[1])) continue;
		// horizontal rules and empty bullets
		if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw) || /^\s*([-*+•]|\d+[.)])\s*$/.test(raw)) continue;
		const heading = /^(#{1,6})\s+(.*)$/.exec(raw.trim());
		let level: number;
		let title: string;
		if (heading) {
			level = heading[1].length * 100 - 1000;
			title = heading[2];
		} else {
			// a list marker needs a space after it: "3.14" and "-5" are text
			const m = /^(\s*)(?:(?:[-*+•]|\d+[.)])\s+)?(.*)$/.exec(raw) as RegExpExecArray;
			level = m[1].length;
			title = m[2];
		}
		title = title.replace(/^\[[ xX]\]\s*/, "").trim();
		if (!title) continue;
		const { title: plain, href } = parseTitle(title);
		const topic = newTopic(plain || title);
		if (href) topic.href = href;
		while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
		if (stack.length) childList(stack[stack.length - 1].topic, "attached").push(topic);
		else roots.push(topic);
		stack.push({ level, topic });
	}
	for (const [topic, list] of notes) setNoteMarkdown(topic, list.join("\n"));
	return roots;
}

export function topicsToOutline(topics: XTopic[], withNotes = true, title: (t: XTopic) => string = titleMarkdown): string {
	const out: string[] = [];
	const visit = (t: XTopic, depth: number) => {
		const pad = "  ".repeat(depth);
		const labels = t.labels?.length ? ` #${t.labels.map((l) => l.replace(/\s+/g, "_")).join(" #")}` : "";
		out.push(`${pad}- ${title(t)}${labels}`);
		const note = noteMarkdown(t);
		if (withNotes && note) for (const line of note.split("\n")) out.push(`${pad}  > ${line}`);
		for (const c of peekChildren(t, "attached")) visit(c, depth + 1);
	};
	topics.forEach((t) => visit(t, 0));
	return out.join("\n");
}

/** The sheet as a Markdown outline. `link` can turn a topic's link into a link of the vault. */
export function sheetToMarkdown(sheet: XSheet, link?: (href: string, title: string) => string | null): string {
	const title = (t: XTopic) => (link && t.href ? link(t.href, (t.title ?? "").replace(/\n/g, " ")) : null) ?? titleMarkdown(t);
	const root = sheet.rootTopic;
	const lines: string[] = [`# ${(root.title ?? "").replace(/\n/g, " ")}`, ""];
	const note = noteMarkdown(root);
	if (note) lines.push(note, "");
	lines.push(topicsToOutline(peekChildren(root, "attached"), true, title));
	const floating = peekChildren(root, "detached");
	if (floating.length) lines.push("", topicsToOutline(floating, true, title));
	return lines.join("\n") + "\n";
}
