import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from "fflate";
import type { XSheet, XTopic, XWorkbook, XBoundary, XSummary, XRelationship } from "./types";
import { newId, newTopic } from "./tree";
import { buildXMindTheme, DEFAULT_THEME_ID } from "../render/themes";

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
		const sheets = JSON.parse(strFromU8(zen)) as XSheet[];
		if (!Array.isArray(sheets) || sheets.length === 0) throw new Error("content.json has no sheets");
		for (const s of sheets) normalizeSheet(s);
		files.delete(ZEN_CONTENT);
		files.delete("metadata.json");
		files.delete("manifest.json");
		files.delete("content.xml");
		return { sheets, files, metadata, legacy: false };
	}
	const xml = files.get("content.xml");
	if (xml) {
		const sheets = parseLegacyXml(strFromU8(xml));
		for (const f of LEGACY_FILES) files.delete(f);
		files.delete("manifest.json");
		files.delete("metadata.json");
		return { sheets, files, metadata, legacy: true };
	}
	throw new Error("The archive contains neither content.json nor content.xml");
}

function normalizeSheet(s: XSheet): void {
	if (!s.id) s.id = newId();
	if (!s.class) s.class = "sheet";
	if (typeof s.title !== "string") s.title = "Sheet";
	if (!s.rootTopic) s.rootTopic = newTopic("Central topic");
	const fix = (t: XTopic) => {
		if (!t.id) t.id = newId();
		if (!t.class) t.class = "topic";
		if (t.children) {
			for (const arr of Object.values(t.children)) {
				if (Array.isArray(arr)) arr.forEach(fix);
			}
		}
	};
	fix(s.rootTopic);
}

export interface WriteOptions {
	thumbnail?: Uint8Array | null;
	pluginVersion?: string;
}

export function writeWorkbook(wb: XWorkbook, opts: WriteOptions = {}): ArrayBuffer {
	const out: Zippable = {};
	const content = JSON.stringify(wb.sheets);
	out[ZEN_CONTENT] = strToU8(content);

	const metadata: Record<string, unknown> = { ...wb.metadata };
	if (!metadata.dataStructureVersion) metadata.dataStructureVersion = "2";
	if (!metadata.layoutEngineVersion) metadata.layoutEngineVersion = "3";
	metadata.creator = { name: "XMind Studio for Obsidian", version: opts.pluginVersion ?? "1.0.0" };
	out["metadata.json"] = strToU8(JSON.stringify(metadata));

	for (const [path, bytes] of wb.files) {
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
	return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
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

export function parseLegacyXml(xml: string): XSheet[] {
	const doc = new DOMParser().parseFromString(xml, "application/xml");
	const rootEl = doc.documentElement;
	if (!rootEl || rootEl.localName !== "xmap-content") throw new Error("Unrecognised content.xml");
	const sheets: XSheet[] = [];
	for (const sh of kids(rootEl, "sheet")) {
		const topicEl = kid(sh, "topic");
		if (!topicEl) continue;
		const rootTopic = legacyTopic(topicEl);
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
		sheets.push(sheet);
	}
	if (!sheets.length) throw new Error("No sheets in content.xml");
	return sheets;
}

function legacyTopic(el: Element): XTopic {
	const t: XTopic = { id: attr(el, "id") || newId(), class: "topic" };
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
			const list = kids(group, "topic").map(legacyTopic);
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
