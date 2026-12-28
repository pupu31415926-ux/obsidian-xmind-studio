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
	const c: XChildren = t.children;
	const list = c[kind] ?? [];
	c[kind] = list;
	return list;
}

export function peekChildren(t: XTopic, kind: ChildKind): XTopic[] {
	return t.children?.[kind] ?? [];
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

/** Every topic below and including t, also in groups of children this plugin does not know. */
export function walkAll(t: XTopic, fn: (t: XTopic) => void): void {
	fn(t);
	for (const list of Object.values(t.children ?? {})) list?.forEach((c) => walkAll(c, fn));
}

function deepCopy<T>(x: T): T {
	return JSON.parse(JSON.stringify(x)) as T;
}

/** Gives topics, boundaries and summaries fresh ids. What refers to one of them from inside the copy follows. */
function renewIds(topics: XTopic[]): (old: string) => string {
	const ids = new Map<string, string>();
	const renew = (x: { id: string }) => {
		const id = newId();
		ids.set(x.id, id);
		x.id = id;
	};
	const each = (fn: (t: XTopic) => void) => topics.forEach((t) => walkAll(t, fn));
	each((x) => {
		renew(x);
		x.boundaries?.forEach(renew);
		x.summaries?.forEach(renew);
	});
	const now = (old: string) => ids.get(old) ?? old;
	each((x) => {
		for (const s of x.summaries ?? []) s.topicId = now(s.topicId);
		if (x.href?.startsWith(TOPIC_LINK)) x.href = TOPIC_LINK + now(x.href.slice(TOPIC_LINK.length));
	});
	return now;
}

/** Start of a link to another topic of the same file; the topic's id follows. */
export const TOPIC_LINK = "xmind:#";

/** Copies of topics with ids of their own; links between the copied topics lead to the copies. */
export function cloneTopics(topics: XTopic[]): XTopic[] {
	const copies = deepCopy(topics);
	renewIds(copies);
	return copies;
}

export function cloneSheet(sheet: XSheet): XSheet {
	const copy = deepCopy(sheet);
	const now = renewIds([copy.rootTopic]);
	copy.id = newId();
	for (const r of copy.relationships ?? []) {
		r.id = newId();
		r.end1Id = now(r.end1Id);
		r.end2Id = now(r.end2Id);
	}
	return copy;
}

export function parseRange(range: string): [number, number] | null {
	const [, from, to] = /^\s*\((\d+)\s*,\s*(\d+)\)\s*$/.exec(range) ?? [];
	if (from === undefined || to === undefined) return null;
	const a = parseInt(from, 10);
	const b = parseInt(to, 10);
	return [Math.min(a, b), Math.max(a, b)];
}

export function formatRange(a: number, b: number): string {
	return `(${Math.min(a, b)},${Math.max(a, b)})`;
}

export function escapeHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/**
 * Finds what "#…" in a link such as [[map.xmind#Sheet 2]] points to: a sheet by its title,
 * a sheet or topic by its id (#^id) or, failing that, the first topic with that title.
 */
export function resolveSubpath(sheets: XSheet[], subpath: string): { sheet: number; topicId?: string } | null {
	const raw = subpath.replace(/^#/, "");
	let want = raw;
	try {
		want = decodeURIComponent(raw);
	} catch {
		// a literal "%" in the name ("50% done"), not an escape
	}
	want = want.trim();
	if (!want) return null;
	const byTitle = sheets.findIndex((s) => s.title === want || s.title === raw.trim());
	if (byTitle >= 0) return { sheet: byTitle };
	const id = want.startsWith("^") ? want.slice(1) : null;
	const byId = id === null ? -1 : sheets.findIndex((s) => s.id === id);
	if (byId >= 0) return { sheet: byId };
	for (const [i, s] of sheets.entries()) {
		let found: string | undefined;
		walk(s.rootTopic, (t) => {
			if (found === undefined && (id !== null ? t.id === id : (t.title ?? "").trim() === want)) found = t.id;
		});
		if (found !== undefined) return { sheet: i, topicId: found };
	}
	return null;
}

/** Number of topics below t, without those in the given groups of its own children. */
export function countDescendants(t: XTopic, except: ChildKind[] = []): number {
	let n = 0;
	walk(t, (x, parent, kind) => {
		if (parent === t && kind !== "root" && except.includes(kind)) return false;
		if (x !== t) n++;
		return undefined;
	});
	return n;
}
