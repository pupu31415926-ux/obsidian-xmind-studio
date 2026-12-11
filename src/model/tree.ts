import type { XSheet, XTopic, XChildren } from "./types";

export function newId(): string {
	const bytes = new Uint8Array(13);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newTopic(title: string, extra: Partial<XTopic> = {}): XTopic {
	return { id: newId(), class: "topic", title, ...extra };
}

export type ChildKind = "attached" | "detached" | "summary" | "callout";

export interface TopicRef {
	topic: XTopic;
	parent: XTopic | null;
	kind: ChildKind | "root";
	index: number;
}

export function childList(t: XTopic, kind: ChildKind): XTopic[] {
	if (!t.children) t.children = {};
	const c = t.children as XChildren;
	if (!c[kind]) c[kind] = [];
	return c[kind] as XTopic[];
}

export function peekChildren(t: XTopic, kind: ChildKind): XTopic[] {
	return (t.children?.[kind] as XTopic[] | undefined) ?? [];
}

export function cleanupChildren(t: XTopic): void {
	if (!t.children) return;
	for (const k of Object.keys(t.children)) {
		const arr = t.children[k];
		if (Array.isArray(arr) && arr.length === 0) delete t.children[k];
	}
	if (Object.keys(t.children).length === 0) delete t.children;
}

/** Walks every topic of a sheet (attached, detached, summary and callout children). */
export function walk(
	root: XTopic,
	fn: (t: XTopic, parent: XTopic | null, kind: ChildKind | "root", index: number) => void | false,
): void {
	const visit = (t: XTopic, parent: XTopic | null, kind: ChildKind | "root", index: number) => {
		if (fn(t, parent, kind, index) === false) return;
		const kinds: ChildKind[] = ["attached", "detached", "summary", "callout"];
		for (const k of kinds) {
			const arr = peekChildren(t, k);
			arr.forEach((c, i) => visit(c, t, k, i));
		}
	};
	visit(root, null, "root", 0);
}

export class TopicIndex {
	map = new Map<string, TopicRef>();
	constructor(sheet: XSheet) {
		walk(sheet.rootTopic, (topic, parent, kind, index) => {
			this.map.set(topic.id, { topic, parent, kind, index });
		});
	}
	get(id: string): TopicRef | undefined {
		return this.map.get(id);
	}
	topic(id: string): XTopic | undefined {
		return this.map.get(id)?.topic;
	}
	parent(id: string): XTopic | null {
		return this.map.get(id)?.parent ?? null;
	}
	depth(id: string): number {
		let d = 0;
		let p = this.parent(id);
		while (p) {
			d++;
			p = this.parent(p.id);
		}
		return d;
	}
	isAncestor(ancestorId: string, id: string): boolean {
		let p = this.parent(id);
		while (p) {
			if (p.id === ancestorId) return true;
			p = this.parent(p.id);
		}
		return false;
	}
}

/** Deep clone a topic giving every topic (and boundary/summary) a fresh id. */
export function cloneWithNewIds(t: XTopic): XTopic {
	const copy = JSON.parse(JSON.stringify(t)) as XTopic;
	const idMap = new Map<string, string>();
	walk(copy, (x) => {
		const nid = newId();
		idMap.set(x.id, nid);
		x.id = nid;
	});
	walk(copy, (x) => {
		x.boundaries?.forEach((b) => (b.id = newId()));
		x.summaries?.forEach((s) => {
			s.id = newId();
			s.topicId = idMap.get(s.topicId) ?? s.topicId;
		});
	});
	return copy;
}

export function parseRange(range: string): [number, number] | null {
	const m = /^\s*\((\d+)\s*,\s*(\d+)\)\s*$/.exec(range);
	if (!m) return null;
	const a = parseInt(m[1], 10);
	const b = parseInt(m[2], 10);
	return [Math.min(a, b), Math.max(a, b)];
}

export function formatRange(a: number, b: number): string {
	return `(${Math.min(a, b)},${Math.max(a, b)})`;
}

export function plainNote(t: XTopic): string {
	return t.notes?.plain?.content ?? "";
}

export function escapeHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function setPlainNote(t: XTopic, text: string): void {
	if (!text.trim()) {
		delete t.notes;
		return;
	}
	const html = text
		.split("\n")
		.map((line) => `<div>${line ? escapeHtml(line) : "<br>"}</div>`)
		.join("");
	t.notes = { plain: { content: text }, realHTML: { content: html } };
}

export function countDescendants(t: XTopic): number {
	let n = 0;
	walk(t, (x) => {
		if (x !== t) n++;
	});
	return n;
}
