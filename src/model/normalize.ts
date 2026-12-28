import type { StyleProps, XBoundary, XChildren, XControlPoint, XExtension, XImage, XMarker, XNotes, XRelationship, XSheet, XStyle, XSummary, XTheme, XTopic } from "./types";
import { newId, newTopic } from "./tree";

/*
 * Files written by scripts, converters and interrupted syncs are often a little off: numbers as
 * titles, null lists, repeated ids, a string where an object belongs. The rest of the plugin relies
 * on the types in types.ts, so everything it uses is checked once, here. What is right stays
 * untouched (a file without mistakes keeps every byte of its content), what can be understood is
 * converted, and the rest is left out and counted, so the caller can keep the original file.
 */

type Raw = Record<string, unknown>;

/** Coordinates and sizes beyond this are damage, not design. */
const HUGE = 1e7;

function isRecord(v: unknown): v is Raw {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Text as it was meant; undefined when the value is no text at all. */
function asText(v: unknown): string | undefined {
	return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined;
}

function asNumber(v: unknown): number | undefined {
	const n = typeof v === "string" && v.trim() ? Number(v) : v;
	return typeof n === "number" && Math.abs(n) <= HUGE ? n : undefined;
}

class Normalizer {
	/** Values that could not be understood and were left out. */
	dropped = 0;

	/** Replaces o[key] by what `read` makes of it. Missing values and null (an empty value) do not count as damage. */
	private field<T>(o: object, key: string, read: (v: unknown) => T | undefined): void {
		const raw = o as Raw;
		if (!(key in raw)) return;
		const old = raw[key];
		const now = read(old);
		if (now === undefined) {
			delete raw[key];
			if (old !== null && old !== undefined) this.dropped++;
		} else if (now !== old) raw[key] = now;
	}

	/** A list without the entries `read` cannot use; undefined when nothing is left of a damaged one. */
	private list<T>(v: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
		if (!Array.isArray(v)) return undefined;
		const items = v as unknown[];
		const good: T[] = [];
		let same = true;
		for (const item of items) {
			const x = read(item);
			if (x !== item) same = false;
			if (x !== undefined) good.push(x);
			else if (item !== null && item !== undefined) this.dropped++;
		}
		return same ? (items as T[]) : good.length ? good : undefined;
	}

	private props = (v: unknown): StyleProps | undefined => {
		if (!isRecord(v)) return undefined;
		for (const k of Object.keys(v)) this.field(v, k, asText);
		return v as StyleProps;
	};

	private style = (v: unknown): XStyle | undefined => {
		if (!isRecord(v)) return undefined;
		this.field(v, "properties", this.props);
		return v;
	};

	private extensions = (v: unknown): XExtension[] | undefined =>
		this.list(v, (e) => (isRecord(e) && typeof e.provider === "string" ? (e as XExtension) : undefined));

	private id(o: Raw): void {
		o.id = asText(o.id) || newId();
	}

	private notes = (v: unknown): XNotes | undefined => {
		const text = asText(v);
		if (text !== undefined) return { plain: { content: text } };
		if (!isRecord(v)) return undefined;
		for (const part of ["plain", "realHTML"]) {
			this.field(v, part, (p) => {
				const direct = asText(p);
				if (direct !== undefined) return { content: direct };
				if (!isRecord(p)) return undefined;
				this.field(p, "content", asText);
				return typeof p.content === "string" ? p : undefined;
			});
		}
		return v;
	};

	private image = (v: unknown): XImage | undefined => {
		if (!isRecord(v) || typeof v.src !== "string" || !v.src) return undefined;
		for (const k of ["width", "height"]) this.field(v, k, (x) => ((asNumber(x) ?? 0) > 0 ? asNumber(x) : undefined));
		return v as unknown as XImage;
	};

	private point = (v: unknown): XControlPoint | undefined => {
		if (!isRecord(v)) return undefined;
		const x = asNumber(v.x);
		const y = asNumber(v.y);
		if (x === undefined || y === undefined) return undefined;
		v.x = x;
		v.y = y;
		return v as XControlPoint;
	};

	private boundary = (v: unknown): XBoundary | undefined => {
		if (!isRecord(v)) return undefined;
		this.id(v);
		// a boundary without a range surrounds the whole branch
		v.range = asText(v.range) || "master";
		this.field(v, "title", asText);
		this.field(v, "style", this.style);
		return v as XBoundary;
	};

	private summary = (v: unknown): XSummary | undefined => {
		if (!isRecord(v)) return undefined;
		const topicId = asText(v.topicId);
		if (!topicId || typeof v.range !== "string") return undefined;
		this.id(v);
		v.topicId = topicId;
		this.field(v, "style", this.style);
		return v as XSummary;
	};

	private relationship = (v: unknown): XRelationship | undefined => {
		if (!isRecord(v)) return undefined;
		const end1Id = asText(v.end1Id);
		const end2Id = asText(v.end2Id);
		if (!end1Id || !end2Id) return undefined;
		this.id(v);
		v.end1Id = end1Id;
		v.end2Id = end2Id;
		this.field(v, "title", asText);
		this.field(v, "style", this.style);
		this.field(v, "controlPoints", (c) => {
			if (!isRecord(c)) return undefined;
			for (const k of Object.keys(c)) this.field(c, k, this.point);
			return c;
		});
		return v as XRelationship;
	};

	private theme = (v: unknown): XTheme | undefined => {
		if (!isRecord(v)) return undefined;
		for (const k of ["id", "title"]) this.field(v, k, asText);
		for (const k of Object.keys(v)) {
			// known and unknown sections look alike: { properties: { … } }
			if (k === "id" || k === "title" || typeof v[k] === "string") {
				if (typeof v[k] === "string" && THEME_SECTIONS.has(k)) this.field(v, k, () => undefined);
				continue;
			}
			if (THEME_SECTIONS.has(k) || (isRecord(v[k]) && "properties" in v[k])) this.field(v, k, this.style);
		}
		return v;
	};

	private topic(t: XTopic, seen: Set<string>): void {
		const raw = t as Raw;
		const id = asText(raw.id);
		// two topics with one id would be drawn and edited as if they were the same topic
		t.id = id && !seen.has(id) ? id : newId();
		seen.add(t.id);
		if (!t.class) t.class = "topic";
		const titled = "title" in raw;
		for (const k of ["title", "href", "structureClass", "branch"]) this.field(t, k, asText);
		if (titled) t.title ??= "";
		this.field(t, "labels", (v) => (typeof v === "string" ? [v] : this.list(v, asText)));
		this.field(t, "markers", (v) => this.list(v, (m) => (isRecord(m) && typeof m.markerId === "string" && m.markerId ? (m as XMarker) : undefined)));
		this.field(t, "notes", this.notes);
		this.field(t, "image", this.image);
		this.field(t, "style", this.style);
		this.field(t, "position", this.point);
		this.field(t, "width", asNumber);
		this.field(t, "extensions", this.extensions);
		this.field(t, "boundaries", (v) => this.list(v, this.boundary));
		this.field(t, "summaries", (v) => this.list(v, this.summary));
		this.field(t, "children", (v) => {
			if (!isRecord(v)) return undefined;
			for (const kind of Object.keys(v)) {
				this.field(v, kind, (arr) => this.list(arr, (c) => (isRecord(c) ? (c as XTopic) : undefined)));
				for (const c of (v as XChildren)[kind] ?? []) {
					const old = asText((c as Raw).id);
					this.topic(c, seen);
					// a summary finds its topic by id
					if (kind === "summary" && old !== c.id) for (const s of t.summaries ?? []) if (s.topicId === old) s.topicId = c.id;
				}
			}
			return v;
		});
	}

	sheet(s: XSheet, sheetIds: Set<string>): void {
		const id = asText((s as Raw).id);
		s.id = id && !sheetIds.has(id) ? id : newId();
		sheetIds.add(s.id);
		if (!s.class) s.class = "sheet";
		s.title = asText(s.title) ?? "Sheet";
		if (!isRecord(s.rootTopic)) {
			if (s.rootTopic) this.dropped++;
			s.rootTopic = newTopic("Central topic");
		}
		this.topic(s.rootTopic, new Set());
		this.field(s, "theme", this.theme);
		this.field(s, "extensions", this.extensions);
		const relIds = new Set<string>();
		this.field(s, "relationships", (v) =>
			this.list(v, (r) => {
				const rel = this.relationship(r);
				if (rel && relIds.has(rel.id)) rel.id = newId();
				if (rel) relIds.add(rel.id);
				return rel;
			}),
		);
	}
}

const THEME_SECTIONS = new Set(["map", "centralTopic", "mainTopic", "subTopic", "floatingTopic", "summaryTopic", "calloutTopic", "importantTopic", "minorTopic", "boundary", "relationship", "summary"]);

/** Brings sheets into the shape the editor relies on. Returns how many damaged values had to be left out. */
export function normalizeSheets(sheets: XSheet[]): number {
	const n = new Normalizer();
	const ids = new Set<string>();
	for (const s of sheets) n.sheet(s, ids);
	return n.dropped;
}
