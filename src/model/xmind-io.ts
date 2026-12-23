import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from "fflate";
import type { XSheet, XTopic, XWorkbook, XBoundary, XSummary, XRelationship } from "./types";
import { newId, newTopic } from "./tree";
import type { StyleProps, XMarker, XStyle } from "./types";
import { buildXMindTheme, DEFAULT_THEME_ID, parseColor } from "../render/themes";

const ZEN_CONTENT = "content.json";
const LEGACY_FILES = ["content.xml", "styles.xml", "meta.xml", "META-INF/manifest.xml", "comments.xml"];

export function createWorkbook(title = "Central topic", sheetTitle = "Sheet 1"): XWorkbook {
	return {
		sheets: [createSheet(title, sheetTitle)],
		files: new Map(),
		metadata: {},
		legacy: false,
	};
}

export function createSheet(title = "Central topic", sheetTitle = "Sheet 1", themeId = DEFAULT_THEME_ID): XSheet {
	const root = newTopic(title, { structureClass: "org.xmind.ui.map.unbalanced" });
	root.children = {
		attached: [newTopic("Main topic 1"), newTopic("Main topic 2"), newTopic("Main topic 3")],
	};
	return {
		id: newId(),
		class: "sheet",
		title: sheetTitle,
		rootTopic: root,
		theme: buildXMindTheme(themeId),
		topicPositioning: "fixed",
	};
}

export function readWorkbook(data: ArrayBuffer): XWorkbook {
	if (data.byteLength === 0) return createWorkbook();
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(new Uint8Array(data));
	} catch (e) {
		throw new Error("Not a valid .xmind archive: " + (e as Error).message);
	}
	const files = new Map<string, Uint8Array>();
	for (const [k, v] of Object.entries(entries)) {
		if (k.endsWith("/")) continue;
		files.set(k, v);
	}
	let metadata: Record<string, unknown> = {};
	const meta = files.get("metadata.json");
	if (meta) {
		try {
			metadata = JSON.parse(strFromU8(meta)) as Record<string, unknown>;
		} catch {
			metadata = {};
		}
	}
	const zen = files.get(ZEN_CONTENT);
	if (zen) {
		const parsed = JSON.parse(strFromU8(zen)) as unknown;
		const sheets = (Array.isArray(parsed) ? parsed : []).filter((s): s is XSheet => !!s && typeof s === "object");
		if (sheets.length === 0) throw new Error("content.json has no sheets");
		for (const s of sheets) normalizeSheet(s);
		files.delete(ZEN_CONTENT);
		files.delete("metadata.json");
		files.delete("manifest.json");
		files.delete("content.xml");
		return { sheets, files, metadata, legacy: false };
	}
	const xml = files.get("content.xml");
	if (xml) {
		const styles = files.get("styles.xml");
		const sheets = parseLegacyXml(strFromU8(xml), styles ? strFromU8(styles) : undefined);
		for (const f of LEGACY_FILES) files.delete(f);
		files.delete("manifest.json");
		files.delete("metadata.json");
		return { sheets, files, metadata, legacy: true };
	}
	throw new Error("The archive contains neither content.json nor content.xml");
}

/**
 * Files written by scripts and converters are often a little off (numbers as titles, null lists,
 * repeated ids). Bring the parts the editor relies on into shape; everything else is kept as is.
 */
function normalizeSheet(s: XSheet): void {
	if (!s.id) s.id = newId();
	if (!s.class) s.class = "sheet";
	if (typeof s.title !== "string") s.title = "Sheet";
	if (!s.rootTopic || typeof s.rootTopic !== "object") s.rootTopic = newTopic("Central topic");
	const seen = new Set<string>();
	const fix = (t: XTopic) => {
		const raw = t as unknown as Record<string, unknown>;
		if (typeof raw.id === "number") t.id = String(raw.id);
		// two topics with one id would be drawn and edited as if they were the same topic
		if (typeof t.id !== "string" || !t.id || seen.has(t.id)) t.id = newId();
		seen.add(t.id);
		if (!t.class) t.class = "topic";
		if (raw.title !== undefined && typeof raw.title !== "string") t.title = asText(raw.title);
		if (typeof raw.labels === "string") t.labels = [raw.labels];
		else if (raw.labels !== undefined && !Array.isArray(raw.labels)) delete t.labels;
		else if (t.labels?.some((l) => typeof l !== "string")) t.labels = t.labels.map(asText).filter(Boolean);
		if (raw.markers !== undefined) {
			const list = Array.isArray(raw.markers) ? (raw.markers as (XMarker | null)[]) : [];
			if (!list.length || list.some((m) => typeof m?.markerId !== "string")) {
				const good = list.filter((m): m is XMarker => typeof m?.markerId === "string");
				if (good.length) t.markers = good;
				else delete t.markers;
			}
		}
		if (typeof raw.notes === "string") t.notes = { plain: { content: raw.notes } };
		else if (raw.notes !== undefined && (raw.notes === null || typeof raw.notes !== "object")) delete t.notes;
		if (raw.href !== undefined && typeof raw.href !== "string") delete t.href;
		if (t.children) {
			for (const [kind, arr] of Object.entries(t.children)) {
				if (!Array.isArray(arr)) {
					delete t.children[kind];
					continue;
				}
				if (arr.some((c) => !c || typeof c !== "object")) t.children[kind] = arr.filter((c) => !!c && typeof c === "object");
				t.children[kind]?.forEach(fix);
			}
		}
	};
	fix(s.rootTopic);
}

function asText(v: unknown): string {
	return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
}

/**
 * Pictures under resources/ that nothing in the workbook mentions any more (their topic was deleted
 * or the image removed). They stay in memory so undo can bring them back, but are not written again.
 */
export function unusedResources(wb: XWorkbook, content = JSON.stringify(wb.sheets)): Set<string> {
	const unused = new Set<string>();
	for (const path of wb.files.keys()) {
		if (!path.startsWith("resources/")) continue;
		const name = path.slice(path.lastIndexOf("/") + 1);
		// names JSON would escape cannot be searched for reliably: keep those files
		if (/^[\w.-]+$/.test(name) && !content.includes(name)) unused.add(path);
	}
	if (!unused.size) return unused;
	// other parts of the archive (comments, revisions…) may refer to a picture too
	const others = [JSON.stringify(wb.metadata)];
	for (const [path, bytes] of wb.files) if (/\.(json|xml)$/i.test(path)) others.push(strFromU8(bytes));
	for (const path of unused) {
		const name = path.slice(path.lastIndexOf("/") + 1);
		if (others.some((o) => o.includes(name))) unused.delete(path);
	}
	return unused;
}

export interface WriteOptions {
	thumbnail?: Uint8Array | null;
	pluginVersion?: string;
	/** Sheet being viewed; recorded when the file already remembers one, like XMind does. */
	activeSheetId?: string;
}

export function writeWorkbook(wb: XWorkbook, opts: WriteOptions = {}): ArrayBuffer {
	const out: Zippable = {};
	const content = JSON.stringify(wb.sheets);
	out[ZEN_CONTENT] = strToU8(content);

	const metadata: Record<string, unknown> = { ...wb.metadata };
	if (!metadata.dataStructureVersion) metadata.dataStructureVersion = "2";
	if (!metadata.layoutEngineVersion) metadata.layoutEngineVersion = "3";
	metadata.creator = { name: "XMind Studio for Obsidian", version: opts.pluginVersion ?? "1.0.0" };
	if (typeof metadata.activeSheetId === "string") {
		const known = (id: unknown) => wb.sheets.some((s) => s.id === id);
		if (known(opts.activeSheetId)) metadata.activeSheetId = opts.activeSheetId;
		else if (!known(metadata.activeSheetId)) metadata.activeSheetId = wb.sheets[0].id;
	}
	out["metadata.json"] = strToU8(JSON.stringify(metadata));

	const unused = unusedResources(wb, content);
	for (const [path, bytes] of wb.files) {
		if (unused.has(path)) continue;
		if (path === "Thumbnails/thumbnail.png" && opts.thumbnail !== undefined) continue;
		out[path] = /\.(png|jpe?g|gif|webp)$/i.test(path) ? [bytes, { level: 0 }] : bytes;
	}
	if (opts.thumbnail) out["Thumbnails/thumbnail.png"] = [opts.thumbnail, { level: 0 }];

	// XMind writes a stub content.xml so XMind 8 shows a warning instead of a blank map.
	out["content.xml"] = strToU8(LEGACY_STUB);

	const entries: Record<string, Record<string, never>> = {};
	for (const k of Object.keys(out)) entries[k] = {};
	entries["manifest.json"] = {};
	out["manifest.json"] = strToU8(JSON.stringify({ "file-entries": entries }));

	const zipped = zipSync(out, { level: 6 });
	return zipped.slice().buffer;
}

const LEGACY_STUB =
	'<?xml version="1.0" encoding="UTF-8" standalone="no"?>' +
	'<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" ' +
	'xmlns:svg="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" ' +
	'xmlns:xlink="http://www.w3.org/1999/xlink" modified-by="bruce" timestamp="1503058545540" version="2.0">' +
	'<sheet id="7abtd0ssc7n4pi1nu6i7b6lsdh" modified-by="bruce" theme="0kdeemiijde6nuk97e4t0vpp54" timestamp="1503058545540">' +
	'<topic id="1vr0lcte2og4t2sopiogvdmifc" modified-by="bruce" structure-class="org.xmind.ui.logic.right" timestamp="1503058545417">' +
	"<title>Warning\n警告\nAttention\nWarnung\n경고</title>" +
	'<children><topics type="attached">' +
	'<topic id="71h1aip2t1o8vvm0a41nausaar" modified-by="bruce" timestamp="1503058545423"><title svg:width="500">This file can not be opened normally, please do not modify and save, otherwise the contents will be permanently lost!</title></topic>' +
	'<topic id="428akmkh9a0tog6c91qj995qdl" modified-by="bruce" timestamp="1503058545427"><title>该文件无法正常打开，请勿修改并保存，否则文件内容将会永久性丢失！</title></topic>' +
	"</topics></children></topic><title>Sheet 1</title></sheet></xmap-content>";

/* ------------------------------------------------------------------ */
/* XMind 8 (content.xml) import                                        */
/* ------------------------------------------------------------------ */

function kids(el: Element, name: string): Element[] {
	return Array.from(el.children).filter((c) => c.localName === name);
}
function kid(el: Element, name: string): Element | undefined {
	return kids(el, name)[0];
}
function attr(el: Element, name: string): string | null {
	if (el.hasAttribute(name)) return el.getAttribute(name);
	for (const a of Array.from(el.attributes)) {
		if (a.localName === name) return a.value;
	}
	return null;
}

/** styles.xml of an XMind 8 file: style id → properties (the property names are the ones XMind still uses). */
function parseLegacyStyles(xml: string | undefined): Map<string, StyleProps> {
	const out = new Map<string, StyleProps>();
	if (!xml) return out;
	const doc = new DOMParser().parseFromString(xml, "application/xml");
	for (const st of Array.from(doc.getElementsByTagNameNS("*", "style"))) {
		const id = attr(st, "id");
		const propsEl = Array.from(st.children).find((c) => c.localName.endsWith("-properties") && c.localName !== "theme-properties");
		if (!id || !propsEl) continue;
		const props: StyleProps = {};
		for (const a of Array.from(propsEl.attributes)) {
			// "$system$" and "false" mean "use the default"
			if (a.name.startsWith("xmlns") || !a.value.trim() || a.value.startsWith("$") || a.value === "false") continue;
			props[a.name] = a.value.trim();
		}
		// XMind 8 stores the opacity of a fill separately (for a map it is the opacity of the wallpaper)
		const opacity = propsEl.localName === "map-properties" ? 1 : parseFloat(props["svg:opacity"] ?? "");
		const c = opacity >= 0 && opacity < 1 && props["svg:fill"] ? parseColor(props["svg:fill"]) : null;
		if (c) {
			props["svg:fill"] = `rgba(${c[0]},${c[1]},${c[2]},${opacity})`;
			delete props["svg:opacity"];
		}
		if (Object.keys(props).length) out.set(id, props);
	}
	return out;
}

type LegacyStyles = Map<string, StyleProps>;

function legacyStyle(el: Element, styles: LegacyStyles): XStyle | undefined {
	const props = styles.get(attr(el, "style-id") ?? "");
	return props ? { id: newId(), properties: { ...props } } : undefined;
}

export function parseLegacyXml(xml: string, stylesXml?: string): XSheet[] {
	const styles = parseLegacyStyles(stylesXml);
	const doc = new DOMParser().parseFromString(xml, "application/xml");
	const rootEl = doc.documentElement;
	if (!rootEl || rootEl.localName !== "xmap-content") throw new Error("Unrecognised content.xml");
	const sheets: XSheet[] = [];
	for (const sh of kids(rootEl, "sheet")) {
		const topicEl = kid(sh, "topic");
		if (!topicEl) continue;
		const rootTopic = legacyTopic(topicEl, styles);
		if (!rootTopic.structureClass) rootTopic.structureClass = "org.xmind.ui.map.unbalanced";
		const relationships: XRelationship[] = [];
		const relsEl = kid(sh, "relationships");
		if (relsEl) {
			for (const r of kids(relsEl, "relationship")) {
				const rel: XRelationship = {
					id: attr(r, "id") || newId(),
					end1Id: attr(r, "end1") || "",
					end2Id: attr(r, "end2") || "",
				};
				const t = kid(r, "title");
				if (t?.textContent) rel.title = t.textContent;
				const st = legacyStyle(r, styles);
				if (st) rel.style = st;
				if (rel.end1Id && rel.end2Id) relationships.push(rel);
			}
		}
		const sheet: XSheet = {
			id: attr(sh, "id") || newId(),
			class: "sheet",
			title: kid(sh, "title")?.textContent || `Sheet ${sheets.length + 1}`,
			rootTopic,
			theme: buildXMindTheme(DEFAULT_THEME_ID),
		};
		if (relationships.length) sheet.relationships = relationships;
		const background = legacyStyle(sh, styles)?.properties?.["svg:fill"];
		if (background && parseColor(background) && sheet.theme?.map?.properties) sheet.theme.map.properties["svg:fill"] = background;
		sheets.push(sheet);
	}
	if (!sheets.length) throw new Error("No sheets in content.xml");
	return sheets;
}

function legacyTopic(el: Element, styles: LegacyStyles): XTopic {
	const t: XTopic = { id: attr(el, "id") || newId(), class: "topic" };
	const st = legacyStyle(el, styles);
	if (st) t.style = st;
	const titleEl = kid(el, "title");
	t.title = titleEl?.textContent ?? "";
	const tw = titleEl ? parseFloat(attr(titleEl, "width") ?? "") : NaN;
	if (!isNaN(tw) && tw > 0) t.width = tw;
	const sc = attr(el, "structure-class");
	if (sc) t.structureClass = sc;
	const href = attr(el, "href");
	if (href) t.href = href;
	if (attr(el, "branch") === "folded") t.branch = "folded";

	const notesEl = kid(el, "notes");
	const plain = notesEl ? kid(notesEl, "plain")?.textContent : null;
	if (plain) t.notes = { plain: { content: plain } };

	const labelsEl = kid(el, "labels");
	if (labelsEl) {
		const labels = kids(labelsEl, "label").map((l) => l.textContent ?? "").filter(Boolean);
		if (labels.length) t.labels = labels;
	}
	const markersEl = kid(el, "marker-refs");
	if (markersEl) {
		const markers = kids(markersEl, "marker-ref")
			.map((m) => attr(m, "marker-id"))
			.filter((m): m is string => !!m)
			.map((markerId) => ({ markerId }));
		if (markers.length) t.markers = markers;
	}
	const posEl = kid(el, "position");
	if (posEl) {
		const x = parseFloat(attr(posEl, "x") ?? "");
		const y = parseFloat(attr(posEl, "y") ?? "");
		if (!isNaN(x) && !isNaN(y)) t.position = { x, y };
	}
	const imgEl = kid(el, "img");
	if (imgEl) {
		const src = attr(imgEl, "src");
		if (src) {
			t.image = { src };
			const w = parseFloat(attr(imgEl, "width") ?? "");
			const h = parseFloat(attr(imgEl, "height") ?? "");
			if (!isNaN(w)) t.image.width = w;
			if (!isNaN(h)) t.image.height = h;
		}
	}
	const childrenEl = kid(el, "children");
	if (childrenEl) {
		for (const group of kids(childrenEl, "topics")) {
			const type = attr(group, "type") || "attached";
			const list = kids(group, "topic").map((c) => legacyTopic(c, styles));
			if (!list.length) continue;
			if (!t.children) t.children = {};
			t.children[type] = list;
		}
	}
	const bEl = kid(el, "boundaries");
	if (bEl) {
		const bs: XBoundary[] = kids(bEl, "boundary").map((b) => {
			const res: XBoundary = { id: attr(b, "id") || newId(), range: attr(b, "range") || "master" };
			const title = kid(b, "title")?.textContent;
			if (title) res.title = title;
			const bst = legacyStyle(b, styles);
			if (bst) res.style = bst;
			return res;
		});
		if (bs.length) t.boundaries = bs;
	}
	const sEl = kid(el, "summaries");
	if (sEl) {
		const ss: XSummary[] = kids(sEl, "summary")
			.map((s) => ({
				id: attr(s, "id") || newId(),
				range: attr(s, "range") || "(0,0)",
				topicId: attr(s, "topic-id") || "",
			}))
			.filter((s) => s.topicId);
		if (ss.length) t.summaries = ss;
	}
	return t;
}
