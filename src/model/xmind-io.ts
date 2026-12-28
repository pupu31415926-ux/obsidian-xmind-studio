import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from "fflate";
import type { StyleProps, XBoundary, XRelationship, XSheet, XStyle, XSummary, XTopic, XWorkbook } from "./types";
import { normalizeSheets } from "./normalize";
import { newId, newTopic } from "./tree";
import { buildXMindTheme, DEFAULT_THEME_ID, parseColor } from "../render/themes";

const ZEN_CONTENT = "content.json";
/** 1.5 GB: far more than any map with pictures, and less than would bring the app down. */
const MAX_UNPACKED = 1.5e9;
const LEGACY_FILES = ["content.xml", "styles.xml", "meta.xml", "META-INF/manifest.xml", "comments.xml"];

export function newWorkbook(sheets: XSheet[]): XWorkbook {
	return { sheets, files: new Map(), metadata: {}, legacy: false, dropped: 0 };
}

export function createWorkbook(title = "Central topic", sheetTitle = "Sheet 1"): XWorkbook {
	return newWorkbook([createSheet(title, sheetTitle)]);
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

/** Why a file cannot be shown. The message is technical; the interface has its own words for each reason. */
export class MapFileError extends Error {
	constructor(readonly reason: "damaged" | "password" | "empty", message: string) {
		super(message);
		this.name = "MapFileError";
	}
}

export interface ReadOptions {
	/** Only what is needed to show the map: leaves out previews, revisions and other parts that would just fill the memory. */
	displayOnly?: boolean;
}

export function readWorkbook(data: ArrayBuffer, opts: ReadOptions = {}): XWorkbook {
	if (data.byteLength === 0) return createWorkbook();
	let entries: Record<string, Uint8Array>;
	let unpacked = 0;
	try {
		entries = unzipSync(new Uint8Array(data), {
			filter: (f) => {
				if (opts.displayOnly && /^(Thumbnails|Revisions)\//i.test(f.name)) return false;
				// a small archive can be made to fill the whole memory
				unpacked += f.originalSize;
				if (unpacked > MAX_UNPACKED) throw new Error("The unpacked content is too large");
				return true;
			},
		});
	} catch (e) {
		throw new MapFileError("damaged", "Not a valid .xmind archive: " + errorText(e));
	}
	const files = new Map(Object.entries(entries).filter(([path]) => !path.endsWith("/")));
	if (isEncrypted(files)) throw new MapFileError("password", "The content is encrypted");
	const metadata = readMetadata(files.get("metadata.json"));
	const zen = files.get(ZEN_CONTENT);
	const xml = files.get("content.xml");
	let sheets: XSheet[];
	if (zen) sheets = parseContent(strFromU8(zen));
	else if (xml) {
		const styles = files.get("styles.xml");
		sheets = parseLegacyXml(strFromU8(xml), styles ? strFromU8(styles) : undefined);
	} else throw new MapFileError("damaged", "The archive contains neither content.json nor content.xml");
	// these are written anew; everything else is carried over as it is
	for (const path of [ZEN_CONTENT, "metadata.json", "manifest.json", ...(zen ? ["content.xml"] : LEGACY_FILES)]) files.delete(path);
	return { sheets, files, metadata, legacy: !zen, dropped: normalizeSheets(sheets) };
}

function parseContent(json: string): XSheet[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch (e) {
		throw new MapFileError("damaged", "content.json: " + errorText(e));
	}
	// some converters write the only sheet without the list around it
	const list = Array.isArray(parsed) ? (parsed as unknown[]) : [parsed];
	const sheets = list.filter((s): s is XSheet => !!s && typeof s === "object" && !Array.isArray(s) && (Array.isArray(parsed) || "rootTopic" in s));
	if (!sheets.length) throw new MapFileError("empty", "content.json has no sheets");
	return sheets;
}

function readMetadata(bytes: Uint8Array | undefined): Record<string, unknown> {
	try {
		const m = bytes ? (JSON.parse(strFromU8(bytes)) as unknown) : null;
		return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

/** XMind encrypts the entries of password-protected files and notes that in the manifest. */
function isEncrypted(files: Map<string, Uint8Array>): boolean {
	const legacy = files.get("META-INF/manifest.xml");
	if (legacy && !files.has(ZEN_CONTENT) && strFromU8(legacy).includes("encryption-data")) return true;
	const manifest = files.get("manifest.json");
	if (!manifest) return false;
	try {
		const m = JSON.parse(strFromU8(manifest)) as { "file-entries"?: Record<string, { "encryption-data"?: unknown } | null> } | null;
		return !!m?.["file-entries"]?.[ZEN_CONTENT]?.["encryption-data"];
	} catch {
		return false;
	}
}

export function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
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
	pluginVersion?: string;
	/** Sheet being viewed; recorded when the file already remembers one, like XMind does. */
	activeSheetId?: string;
	/** The sheets as JSON, one string each, when the caller has them already. */
	sheetsJson?: readonly string[];
}

/**
 * The workbook as the bytes of an .xmind file. The archive is opened again and compared before it is
 * returned: whatever goes wrong while packing must not replace a good file on disk.
 */
export function writeWorkbook(wb: XWorkbook, opts: WriteOptions = {}): ArrayBuffer {
	const content = `[${(opts.sheetsJson ?? wb.sheets.map((s) => JSON.stringify(s))).join(",")}]`;
	const contentBytes = strToU8(content);
	const out: Zippable = { [ZEN_CONTENT]: contentBytes };

	const metadata: Record<string, unknown> = { ...wb.metadata };
	if (!metadata.dataStructureVersion) metadata.dataStructureVersion = "2";
	if (!metadata.layoutEngineVersion) metadata.layoutEngineVersion = "3";
	metadata.creator = { name: "XMind Studio for Obsidian", version: opts.pluginVersion ?? "1.0.0" };
	if (typeof metadata.activeSheetId === "string") {
		const known = (id: unknown) => wb.sheets.some((s) => s.id === id);
		if (known(opts.activeSheetId)) metadata.activeSheetId = opts.activeSheetId;
		else if (!known(metadata.activeSheetId)) metadata.activeSheetId = wb.sheets[0]?.id;
	}
	out["metadata.json"] = strToU8(JSON.stringify(metadata));

	const unused = unusedResources(wb, content);
	for (const [path, bytes] of wb.files) {
		if (unused.has(path)) continue;
		// pictures are compressed already
		out[path] = /\.(png|jpe?g|gif|webp)$/i.test(path) ? [bytes, { level: 0 }] : bytes;
	}

	// XMind writes a stub content.xml so XMind 8 shows a warning instead of a blank map.
	out["content.xml"] = strToU8(LEGACY_STUB);

	const entries: Record<string, Record<string, never>> = {};
	for (const k of [...Object.keys(out), "manifest.json"]) entries[k] = {};
	out["manifest.json"] = strToU8(JSON.stringify({ "file-entries": entries }));

	const zipped = zipSync(out, { level: 6 });
	const check = unzipSync(zipped, { filter: (f) => f.name === ZEN_CONTENT })[ZEN_CONTENT];
	if (!check || !equalBytes(check, contentBytes)) throw new Error("The packed file does not match the map");
	return toArrayBuffer(zipped);
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/** The bytes as a buffer of exactly their size, copied only when they are part of a larger one. */
export function toArrayBuffer(u: Uint8Array): ArrayBuffer {
	const b = u.buffer;
	return b instanceof ArrayBuffer && b.byteLength === u.byteLength ? b : u.slice().buffer;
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
	if (rootEl?.localName !== "xmap-content") throw new MapFileError("damaged", "Unrecognised content.xml");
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
	if (!sheets.length) throw new MapFileError("empty", "No sheets in content.xml");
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
