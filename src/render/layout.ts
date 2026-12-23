import type { XSheet, XTopic, XBoundary, XSummary } from "../model/types";
import { peekChildren, parseRange, countDescendants } from "../model/tree";
import { applyXMindProps, contrastText, contrastRatio, mix, luminance, type MindTheme, type TopicStyle, themeFromXMind } from "./themes";

export type Dir = "right" | "left" | "down" | "up";
export type StructKind = "map" | "logic" | "org" | "tree" | "brace" | "timeline";
export type Role = "central" | "main" | "sub" | "floating" | "summary";

export interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface LabelBox {
	text: string;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface LNode {
	id: string;
	topic: XTopic;
	parent: LNode | null;
	kind: "root" | "attached" | "detached" | "summary";
	role: Role;
	index: number;
	style: TopicStyle;
	branchColor: string;
	/** Concrete colours. */
	fill: string;
	text: string;
	border: string;
	line: string;
	w: number;
	h: number;
	/** Content layout relative to node top-left. */
	lines: string[];
	font: string;
	lineHeight: number;
	textX: number;
	textY: number;
	textW: number;
	/** True when the topic has a custom (dragged) width. */
	fixedWidth: boolean;
	markers: { id: string; x: number; y: number; s: number }[];
	icons: { kind: "note" | "link" | "comment"; x: number; y: number; s: number }[];
	labels: LabelBox[];
	image: { x: number; y: number; w: number; h: number; src: string } | null;
	/** Structure used to lay out this node's children. */
	struct: StructKind;
	dir: Dir;
	vsign: 1 | -1;
	/** Direction from the parent towards this node (where the parent's connector arrives). */
	side: Dir;
	children: LNode[];
	summaries: { data: XSummary; node: LNode | null; brace: Box; dir: Dir; range: [number, number] }[];
	boundaries: { data: XBoundary; box: Box }[];
	collapsed: boolean;
	hiddenCount: number;
	hasChildren: boolean;
	rx: number;
	ry: number;
	x: number;
	y: number;
	/** Subtree bounding box relative to node top-left (excl. floating). */
	sub: Box;
}

export interface MapLayout {
	theme: MindTheme;
	root: LNode;
	floating: LNode[];
	nodes: Map<string, LNode>;
	all: LNode[];
	bounds: Box;
}

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", Helvetica, Arial, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;
function ctx(): CanvasRenderingContext2D {
	if (!measureCtx) {
		const c2 = createEl("canvas").getContext("2d");
		if (!c2) throw new Error("Canvas 2D is not available");
		measureCtx = c2;
	}
	return measureCtx;
}

export function fontString(s: TopicStyle): string {
	const fam = s.fontFamily ? `"${s.fontFamily.replace(/"/g, "")}", ${FONT_STACK}` : FONT_STACK;
	const weight = s.fontWeight === "bold" ? "700" : s.fontWeight === "normal" ? "400" : s.fontWeight;
	return `${s.fontStyle === "italic" ? "italic " : ""}${weight} ${s.fontSize}px ${fam}`;
}

export function measure(text: string, font: string): number {
	const c = ctx();
	c.font = font;
	return c.measureText(text).width;
}

const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;

/** Punctuation that must not start a line (closing) or end one (opening) in CJK text. */
const NO_LINE_START = /^[、。，．：；！？）］｝〉》」』】〕〗’”…—～·,.:;!?)\]}%‰°]$/;
const NO_LINE_END = /[（［｛〈《「『【〔〖‘“([{]$/;

export function wrapText(text: string, font: string, maxW: number): string[] {
	const out: string[] = [];
	const paragraphs = (text || "").split(/\r?\n/);
	for (const para of paragraphs) {
		if (measure(para, font) <= maxW) {
			out.push(para);
			continue;
		}
		// tokens: words (with trailing space) or single CJK chars
		const tokens: string[] = [];
		let buf = "";
		for (const ch of para) {
			const cjk = CJK.test(ch);
			if (cjk && buf) {
				tokens.push(buf);
				buf = "";
			}
			// keep punctuation with the character or word it belongs to
			const prev = buf ? "" : tokens[tokens.length - 1] ?? "";
			const glue = !!prev && prev.length < 40 && !prev.endsWith(" ");
			if (glue && ch !== " " && NO_LINE_END.test(prev)) {
				tokens.pop();
				if (cjk) tokens.push(prev + ch);
				else buf = prev + ch;
			} else if (glue && NO_LINE_START.test(ch)) {
				tokens[tokens.length - 1] = prev + ch;
			} else if (cjk) {
				tokens.push(ch);
			} else if (ch === " ") {
				buf += ch;
				tokens.push(buf);
				buf = "";
			} else buf += ch;
		}
		if (buf) tokens.push(buf);
		let line = "";
		for (const tok of tokens) {
			const cand = line + tok;
			if (measure(cand.trimEnd(), font) <= maxW) {
				line = cand;
				continue;
			}
			if (line) out.push(line.trimEnd());
			line = tok.trimStart();
			// a single word wider than the topic (a long URL): break inside it
			while (line.length > 1 && measure(line.trimEnd(), font) > maxW) {
				const i = fittingLength(line, font, maxW);
				if (i >= line.length) break;
				out.push(line.slice(0, i));
				line = line.slice(i);
			}
		}
		out.push(line.trimEnd());
	}
	return out.length ? out : [""];
}

/** How many characters of a word fit into maxW (at least one; never splits an emoji). */
function fittingLength(word: string, font: string, maxW: number): number {
	let lo = 1;
	let hi = word.length;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (measure(word.slice(0, mid), font) <= maxW) lo = mid;
		else hi = mid - 1;
	}
	const c = word.charCodeAt(lo - 1);
	if (c >= 0xd800 && c <= 0xdbff) return lo > 1 ? lo - 1 : 2;
	return lo;
}

/**
 * Wrapped lines and their width by font, limit and text. Measuring text is by far the slowest part
 * of a layout, and between two layouts almost no title changes.
 */
interface TextBlock {
	lines: string[];
	width: number;
}
const TEXT_CACHE_MAX = 20000;
const textCache = new Map<string, TextBlock>();

function textBlock(text: string, font: string, maxW: number): TextBlock {
	const key = `${font}\u0000${maxW}\u0000${text}`;
	let b = textCache.get(key);
	if (!b) {
		const lines = wrapText(text, font, maxW);
		b = { lines, width: Math.max(0, ...lines.map((l) => measure(l, font))) };
		if (textCache.size >= TEXT_CACHE_MAX) textCache.clear();
		textCache.set(key, b);
	}
	return b;
}

export const DEFAULT_AUTO_WIDTH = 260;

export function autoWidthFor(role: Role, autoMax?: number): number {
	const base = autoMax && autoMax > 40 ? autoMax : DEFAULT_AUTO_WIDTH;
	return role === "central" ? base + 80 : base;
}

export function parseStructure(cls: string | undefined): { kind: StructKind; dir: Dir } | null {
	if (!cls) return null;
	if (cls.includes(".map")) return { kind: "map", dir: "right" };
	if (cls.includes("logic.left")) return { kind: "logic", dir: "left" };
	if (cls.includes("logic")) return { kind: "logic", dir: "right" };
	if (cls.includes("org-chart.up")) return { kind: "org", dir: "up" };
	if (cls.includes("org-chart")) return { kind: "org", dir: "down" };
	if (cls.includes("tree.left")) return { kind: "tree", dir: "left" };
	if (cls.includes("tree")) return { kind: "tree", dir: "right" };
	if (cls.includes("brace.left")) return { kind: "brace", dir: "left" };
	if (cls.includes("brace")) return { kind: "brace", dir: "right" };
	if (cls.includes("timeline")) return { kind: "timeline", dir: "right" };
	if (cls.includes("fishbone.rightHeaded")) return { kind: "logic", dir: "left" };
	if (cls.includes("fishbone")) return { kind: "logic", dir: "right" };
	return { kind: "logic", dir: "right" };
}

export const STRUCTURES: { cls: string; key: string; en: string; zh: string; rootOnly?: boolean }[] = [
	{ cls: "org.xmind.ui.map.unbalanced", key: "map", en: "Mind map", zh: "思维导图", rootOnly: true },
	{ cls: "org.xmind.ui.map.clockwise", key: "balanced", en: "Balanced map", zh: "平衡导图", rootOnly: true },
	{ cls: "org.xmind.ui.logic.right", key: "logicRight", en: "Logic chart (right)", zh: "逻辑图（向右）" },
	{ cls: "org.xmind.ui.logic.left", key: "logicLeft", en: "Logic chart (left)", zh: "逻辑图（向左）" },
	{ cls: "org.xmind.ui.brace.right", key: "brace", en: "Brace map", zh: "括号图" },
	{ cls: "org.xmind.ui.org-chart.down", key: "orgDown", en: "Org chart (down)", zh: "组织结构图（向下）" },
	{ cls: "org.xmind.ui.org-chart.up", key: "orgUp", en: "Org chart (up)", zh: "组织结构图（向上）" },
	{ cls: "org.xmind.ui.tree.right", key: "treeRight", en: "Tree chart (right)", zh: "树形图（向右）" },
	{ cls: "org.xmind.ui.tree.left", key: "treeLeft", en: "Tree chart (left)", zh: "树形图（向左）" },
	{ cls: "org.xmind.ui.timeline.horizontal", key: "timeline", en: "Timeline", zh: "时间轴", rootOnly: true },
];

const NORMAL_GAP = {
	mapMain: 60,
	logicMain: 40,
	logicSub: 28,
	siblingMain: 20,
	siblingSub: 10,
	orgV: 40,
	orgH: 16,
	treeIndent: 28,
	treeV: 10,
	timelineH: 36,
	timelineV: 30,
	summaryBrace: 14,
	summaryGap: 12,
	boundaryPad: 9,
};

type Gaps = typeof NORMAL_GAP;

const COMPACT_GAP: Gaps = {
	mapMain: 44,
	logicMain: 28,
	logicSub: 20,
	siblingMain: 10,
	siblingSub: 5,
	orgV: 28,
	orgH: 10,
	treeIndent: 22,
	treeV: 5,
	timelineH: 24,
	timelineV: 22,
	summaryBrace: 12,
	summaryGap: 9,
	boundaryPad: 7,
};

/** Gaps of the layout being computed (layouts run synchronously, one at a time). */
let GAP: Gaps = NORMAL_GAP;
let COMPACT = false;

/* ---------- per-sheet layout flags (stored as an XMind-style extension) ---------- */

export const LAYOUT_PROVIDER = "org.xmind-studio.layout";
export type SheetFlag = "compact" | "equal-width";

export function getSheetFlag(sheet: XSheet, name: SheetFlag): boolean {
	const ext = sheet.extensions?.find((e) => e.provider === LAYOUT_PROVIDER);
	const content = Array.isArray(ext?.content) ? (ext?.content as { name: string; content: string }[]) : [];
	return content.some((c) => c.name === name && c.content === "true");
}

export function setSheetFlag(sheet: XSheet, name: SheetFlag, on: boolean): void {
	if (!sheet.extensions) sheet.extensions = [];
	let ext = sheet.extensions.find((e) => e.provider === LAYOUT_PROVIDER);
	if (!ext) {
		ext = { provider: LAYOUT_PROVIDER, content: [] };
		sheet.extensions.push(ext);
	}
	let content = (Array.isArray(ext.content) ? ext.content : []) as { name: string; content: string }[];
	content = content.filter((c) => c.name !== name);
	if (on) content.push({ name, content: "true" });
	ext.content = content;
	if (!content.length) sheet.extensions = sheet.extensions.filter((e) => e !== ext);
	if (!sheet.extensions.length) delete sheet.extensions;
}

export interface LayoutOptions {
	resolveImage: (src: string) => string | null;
	/** Maximum text width of topics without a custom width (central topic gets +80). */
	autoMaxWidth?: number;
}

export function layoutSheet(sheet: XSheet, opts: LayoutOptions): MapLayout {
	COMPACT = getSheetFlag(sheet, "compact");
	GAP = COMPACT ? COMPACT_GAP : NORMAL_GAP;
	const equalWidth = getSheetFlag(sheet, "equal-width");
	const theme = themeFromXMind(sheet.theme);
	const nodes = new Map<string, LNode>();
	const all: LNode[] = [];
	const darkBg = luminance(theme.background) < 0.25;

	const resolveStyle = (topic: XTopic, role: Role, branch: string): Pick<LNode, "style" | "fill" | "text" | "border" | "line"> => {
		const base = role === "central" ? theme.central : role === "main" ? theme.main : role === "sub" ? theme.sub : role === "floating" ? theme.floating : theme.summary;
		const style: TopicStyle = { ...base };
		applyXMindProps(style, topic.style?.properties);
		const conc = (c: string): string => {
			if (c === "branch") return branch;
			if (c === "branch-light") return darkBg ? mix(branch, theme.background, 0.65) : mix(branch, "#FFFFFF", 0.83);
			return c;
		};
		const fill = conc(style.fill);
		let text = style.textColor === "auto" ? contrastText(fill, theme.background) : conc(style.textColor);
		// keep text on transparent topics readable on a custom background
		const transparent = fill === "none" || style.shape === "underline" || style.shape === "none";
		if (transparent && contrastRatio(text, theme.background) < 2.2) text = contrastText("none", theme.background);
		return { style, fill, text, border: conc(style.borderColor), line: conc(style.lineColor) };
	};

	const build = (topic: XTopic, parent: LNode | null, kind: LNode["kind"], role: Role, index: number, branch: string): LNode => {
		const st = resolveStyle(topic, role, branch);
		const attached = peekChildren(topic, "attached");
		const folded = topic.branch === "folded" && kind !== "root";
		const n: LNode = {
			id: topic.id,
			topic,
			parent,
			kind,
			role,
			index,
			branchColor: branch,
			...st,
			w: 0,
			h: 0,
			lines: [],
			font: "",
			lineHeight: 0,
			textX: 0,
			textY: 0,
			textW: 0,
			fixedWidth: false,
			markers: [],
			icons: [],
			labels: [],
			image: null,
			struct: "logic",
			dir: "right",
			vsign: 1,
			side: "right",
			children: [],
			summaries: [],
			boundaries: [],
			collapsed: folded && attached.length > 0,
			hiddenCount: folded ? countDescendants(topic) : 0,
			hasChildren: attached.length > 0,
			rx: 0,
			ry: 0,
			x: 0,
			y: 0,
			sub: { x0: 0, y0: 0, x1: 0, y1: 0 },
		};
		nodes.set(topic.id, n);
		all.push(n);
		measureNode(n, opts);
		if (!n.collapsed) {
			const palette = theme.branchColors;
			attached.forEach((c, i) => {
				const childBranch = kind === "root" ? palette[i % palette.length] : branch;
				const childRole: Role = kind === "root" ? "main" : "sub";
				n.children.push(build(c, n, "attached", childRole, i, childBranch));
			});
			const sums = topic.summaries ?? [];
			const sumTopics = peekChildren(topic, "summary");
			for (const s of sums) {
				const range = parseRange(s.range);
				if (!range || range[0] >= attached.length) continue;
				const r: [number, number] = [range[0], Math.min(range[1], attached.length - 1)];
				const st2 = sumTopics.find((t) => t.id === s.topicId);
				const firstBranch = n.children[r[0]]?.branchColor ?? branch;
				const sn = st2 ? build(st2, n, "summary", "summary", 0, firstBranch) : null;
				n.summaries.push({ data: s, node: sn, brace: { x0: 0, y0: 0, x1: 0, y1: 0 }, dir: "right", range: r });
			}
		}
		return n;
	};

	const rootTopic = sheet.rootTopic;
	const root = build(rootTopic, null, "root", "central", 0, theme.branchColors[0]);
	const attachedCount = peekChildren(rootTopic, "attached").length;
	const floating = peekChildren(rootTopic, "detached").map((t, j) =>
		build(t, root, "detached", "floating", j, theme.branchColors[(attachedCount + j) % theme.branchColors.length]),
	);

	// ---- equal sibling widths ----
	if (equalWidth) {
		for (const n of all) {
			if (n.children.length < 2) continue;
			const w = Math.max(...n.children.map((c) => c.w));
			for (const c of n.children) widenNode(c, w);
		}
	}

	// ---- relative layout ----
	const rootStruct = parseStructure(rootTopic.structureClass) ?? { kind: "map", dir: "right" };
	layoutNode(root, rootStruct.kind, rootStruct.dir, 1);

	// ---- absolute positions ----
	root.x = -root.w / 2;
	root.y = -root.h / 2;
	placeAbsolute(root);
	for (const f of floating) {
		const fs = parseStructure(f.topic.structureClass) ?? { kind: "logic" as StructKind, dir: "right" as Dir };
		layoutNode(f, fs.kind === "map" ? "logic" : fs.kind, fs.dir, 1);
		const pos = f.topic.position ?? { x: root.w / 2 + 120, y: -root.h / 2 - 120 };
		f.x = pos.x - f.w / 2;
		f.y = pos.y - f.h / 2;
		placeAbsolute(f);
	}

	const bounds: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
	const grow = (n: LNode) => {
		bounds.x0 = Math.min(bounds.x0, n.x + n.sub.x0);
		bounds.y0 = Math.min(bounds.y0, n.y + n.sub.y0);
		bounds.x1 = Math.max(bounds.x1, n.x + n.sub.x1);
		bounds.y1 = Math.max(bounds.y1, n.y + n.sub.y1);
	};
	grow(root);
	floating.forEach(grow);
	return { theme, root, floating, nodes, all, bounds };

	function placeAbsolute(n: LNode) {
		for (const c of n.children) {
			c.x = n.x + c.rx;
			c.y = n.y + c.ry;
			placeAbsolute(c);
		}
		for (const s of n.summaries) {
			if (!s.node) continue;
			s.node.x = n.x + s.node.rx;
			s.node.y = n.y + s.node.ry;
			placeAbsolute(s.node);
		}
	}
}

/* ------------------------------------------------------------------ */

function measureNode(n: LNode, opts: LayoutOptions): void {
	const s = n.style;
	const font = fontString(s);
	n.font = font;
	const lh = Math.round(s.fontSize * 1.38);
	n.lineHeight = lh;
	const fixed = typeof n.topic.width === "number" && n.topic.width > 0 ? Math.max(24, n.topic.width) : 0;
	const maxW = fixed || autoWidthFor(n.role, opts.autoMaxWidth);
	const title = n.topic.title ?? "";
	const block = textBlock(title, font, maxW);
	n.lines = block.lines;
	n.textW = fixed || Math.max(s.fontSize * 0.6, block.width);
	n.fixedWidth = !!fixed;
	const textH = n.lines.length * lh;

	const iconS = Math.round(Math.max(14, s.fontSize * 1.05));
	const markerIds = (n.topic.markers ?? []).map((m) => m.markerId);
	const iconKinds: ("note" | "link")[] = [];
	if (n.topic.notes?.plain?.content || n.topic.notes?.realHTML?.content) iconKinds.push("note");
	if (n.topic.href) iconKinds.push("link");

	const gap = 5;
	const markersW = markerIds.length ? markerIds.length * (iconS + 3) - 3 + gap : 0;
	const iconsW = iconKinds.length ? gap + iconKinds.length * (iconS + 3) - 3 : 0;
	const rowW = markersW + n.textW + iconsW;
	const rowH = Math.max(textH, markerIds.length || iconKinds.length ? iconS : 0);

	// image
	let imgW = 0;
	let imgH = 0;
	let imgSrc: string | null = null;
	if (n.topic.image?.src) {
		imgSrc = opts.resolveImage(n.topic.image.src);
		imgW = n.topic.image.width ?? 160;
		imgH = n.topic.image.height ?? 110;
		if (imgW > 1600) {
			imgH = (imgH * 1600) / imgW;
			imgW = 1600;
		}
	}

	// labels
	const labelFont = `500 ${Math.max(10, Math.round(s.fontSize * 0.72))}px ${FONT_STACK}`;
	const labelH = Math.max(15, Math.round(s.fontSize * 1.05));
	const labels = n.topic.labels ?? [];
	let labelsW = 0;
	const labelBoxes: LabelBox[] = [];
	for (const l of labels) {
		const w = textBlock(l, labelFont, Infinity).width + 12;
		labelBoxes.push({ text: l, x: labelsW, y: 0, w, h: labelH });
		labelsW += w + 4;
	}
	if (labelsW) labelsW -= 4;

	const contentW = Math.max(rowW, imgW, labelsW);
	let padX = COMPACT ? Math.max(4, Math.round(s.padX * 0.72)) : s.padX;
	let padY = COMPACT ? Math.max(3, Math.round(s.padY * 0.7)) : s.padY;
	if (s.shape === "ellipse") {
		padX += contentW * 0.12 + 6;
		padY += 6;
	} else if (s.shape === "diamond") {
		padX += contentW * 0.35 + 10;
		padY += rowH * 0.5 + 6;
	} else if (s.shape === "capsule") padX += 6;
	else if (s.shape === "hexagon" || s.shape === "parallelogram") padX += 10;

	const w = Math.ceil(contentW + padX * 2);
	let y = padY;
	if (imgSrc || n.topic.image) {
		n.image = { x: (w - imgW) / 2, y, w: imgW, h: imgH, src: imgSrc ?? "" };
		y += imgH + 6;
	}
	const rowX = (w - rowW) / 2;
	let cx = rowX;
	n.markers = markerIds.map((id) => {
		const m = { id, x: cx, y: y + (rowH - iconS) / 2, s: iconS };
		cx += iconS + 3;
		return m;
	});
	if (markerIds.length) cx += gap - 3;
	n.textX = cx;
	n.textY = y + (rowH - textH) / 2;
	cx += n.textW;
	if (iconKinds.length) cx += gap;
	n.icons = iconKinds.map((kind) => {
		const ic = { kind, x: cx, y: y + (rowH - iconS) / 2, s: iconS };
		cx += iconS + 3;
		return ic;
	});
	y += rowH;
	if (labelBoxes.length) {
		y += 5;
		const lx = (w - labelsW) / 2;
		for (const b of labelBoxes) {
			b.x += lx;
			b.y = y;
		}
		y += labelH;
	}
	n.labels = labelBoxes;
	n.w = w;
	n.h = Math.ceil(y + padY);
}

/* ------------------------------------------------------------------ */

function emptyBox(n: LNode): Box {
	return { x0: 0, y0: 0, x1: n.w, y1: n.h };
}
function union(a: Box, b: Box): Box {
	return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}
function shift(b: Box, dx: number, dy: number): Box {
	return { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy };
}
function childBox(c: LNode): Box {
	return shift(c.sub, c.rx, c.ry);
}

function inheritFor(parentKind: StructKind, parentDir: Dir, vsign: 1 | -1): { kind: StructKind; dir: Dir; vsign: 1 | -1 } {
	if (parentKind === "map") return { kind: "logic", dir: parentDir, vsign };
	if (parentKind === "timeline") return { kind: "tree", dir: "right", vsign };
	return { kind: parentKind, dir: parentDir, vsign };
}

/** Lays out n's subtree relative to n's top-left corner and stores n.sub. */
function layoutNode(n: LNode, kind: StructKind, dir: Dir, vsign: 1 | -1): void {
	const own = parseStructure(n.topic.structureClass);
	if (own && !(own.kind === "map" && n.kind !== "root") && !(own.kind === "timeline" && n.kind !== "root")) {
		kind = own.kind;
		dir = own.dir;
		vsign = own.kind === "org" && own.dir === "up" ? -1 : 1;
	}
	if (kind === "map" && n.kind !== "root") kind = "logic";
	n.struct = kind;
	n.dir = dir;
	n.vsign = vsign;

	let box = emptyBox(n);
	const kids = n.children;
	if (kids.length) {
		if (kind === "map") box = layoutMap(n, box);
		else if (kind === "timeline") box = layoutTimeline(n, box);
		else if (kind === "tree") box = layoutTree(n, kids, dir, vsign, box);
		else box = layoutStack(n, kids, kind, dir, box);
	}
	// summaries that were not handled by a group (e.g. tree/timeline)
	box = layoutSummaries(n, box);
	box = layoutBoundaries(n, box);
	n.sub = box;
}

function mainGap(n: LNode, kind: StructKind): number {
	if (n.kind === "root") return kind === "map" ? GAP.mapMain : GAP.logicMain + 10;
	return n.role === "main" || n.role === "floating" ? GAP.logicMain : GAP.logicSub;
}

function siblingGap(n: LNode): number {
	return n.kind === "root" ? GAP.siblingMain : GAP.siblingSub;
}

function boundaryPadBefore(n: LNode, i: number): number {
	let pad = 0;
	for (const b of n.topic.boundaries ?? []) {
		const r = parseRange(b.range);
		if (r && r[0] === i) pad = GAP.boundaryPad + (b.title ? 14 : 0);
	}
	return pad;
}
function boundaryPadAfter(n: LNode, i: number): number {
	let pad = 0;
	for (const b of n.topic.boundaries ?? []) {
		const r = parseRange(b.range);
		if (r && r[1] === i) pad = GAP.boundaryPad;
	}
	return pad;
}

/** Widens a topic box to w, letting the text area take the extra room. */
export function widenNode(n: LNode, w: number): void {
	const dx = w - n.w;
	if (dx <= 0.5) return;
	n.w = w;
	n.textW += dx;
	for (const ic of n.icons) ic.x += dx;
	for (const l of n.labels) l.x += dx / 2;
	if (n.image) n.image.x += dx / 2;
}

/** Outline of a laid-out subtree: one box per depth plus decorations, relative to the subtree root. */
function contour(c: LNode): Box[] {
	const levels: Box[] = [];
	const extra: Box[] = [];
	const visit = (n: LNode, ox: number, oy: number, depth: number) => {
		const b: Box = { x0: ox, y0: oy, x1: ox + n.w, y1: oy + n.h };
		levels[depth] = levels[depth] ? union(levels[depth], b) : b;
		for (const k of n.children) visit(k, ox + k.rx, oy + k.ry, depth + 1);
		for (const sm of n.summaries) {
			extra.push(shift(sm.brace, ox, oy));
			if (sm.node) extra.push(shift(sm.node.sub, ox + sm.node.rx, oy + sm.node.ry));
		}
		for (const bd of n.boundaries) extra.push(shift(bd.box, ox, oy));
	};
	visit(c, 0, 0, 0);
	return [...levels.filter(Boolean), ...extra];
}

/** logic / brace / org: children stacked along the cross axis. */
function layoutStack(n: LNode, kids: LNode[], kind: StructKind, dir: Dir, box: Box, indices?: number[]): Box {
	const horizontal = dir === "right" || dir === "left";
	const childFlow = inheritFor(kind, dir, dir === "up" ? -1 : 1);
	const gapMain = kind === "org" ? GAP.orgV : mainGap(n, kind) + (kind === "brace" ? 14 : 0);
	const gapCross = kind === "org" ? GAP.orgH : siblingGap(n);
	let cursor = 0;
	const idx = indices ?? kids.map((_, i) => i);
	// compact: let a branch slide into the free space next to its neighbour's deeper levels
	const packed = COMPACT && !(n.topic.boundaries?.length) && kids.length > 1;
	const placed: Box[] = [];
	const margin = 14;
	kids.forEach((c, k) => {
		c.side = dir;
		layoutNode(c, childFlow.kind, childFlow.dir, childFlow.vsign);
		const i = idx[k];
		if (packed) {
			if (horizontal) c.rx = dir === "right" ? n.w + gapMain : -gapMain - c.w;
			else c.ry = dir === "down" ? n.h + gapMain : -gapMain - c.h;
			const cont = contour(c);
			let pos = k === 0 ? (horizontal ? -c.sub.y0 : -c.sub.x0) : -Infinity;
			for (const p of placed) {
				for (const q of cont) {
					if (horizontal) {
						if (p.x0 < c.rx + q.x1 + margin && c.rx + q.x0 < p.x1 + margin) pos = Math.max(pos, p.y1 + gapCross - q.y0);
					} else if (p.y0 < c.ry + q.y1 + margin && c.ry + q.y0 < p.y1 + margin) pos = Math.max(pos, p.x1 + gapCross - q.x0);
				}
			}
			if (pos === -Infinity) pos = cursor - (horizontal ? c.sub.y0 : c.sub.x0);
			if (horizontal) c.ry = pos;
			else c.rx = pos;
			for (const q of cont) placed.push(shift(q, c.rx, c.ry));
			cursor = horizontal ? c.ry + c.sub.y1 + gapCross : c.rx + c.sub.x1 + gapCross;
			return;
		}
		cursor += boundaryPadBefore(n, i);
		if (horizontal) {
			c.rx = dir === "right" ? n.w + gapMain : -gapMain - c.w;
			c.ry = cursor - c.sub.y0;
			cursor += c.sub.y1 - c.sub.y0 + boundaryPadAfter(n, i) + gapCross;
		} else {
			c.ry = dir === "down" ? n.h + gapMain : -gapMain - c.h;
			c.rx = cursor - c.sub.x0;
			cursor += c.sub.x1 - c.sub.x0 + boundaryPadAfter(n, i) + gapCross;
		}
	});
	// centre the parent between its first and last child topics
	let offset = 0;
	if (kids.length) {
		const first = kids[0];
		const last = kids[kids.length - 1];
		const mid = horizontal ? (first.ry + first.h / 2 + last.ry + last.h / 2) / 2 : (first.rx + first.w / 2 + last.rx + last.w / 2) / 2;
		offset = (horizontal ? n.h / 2 : n.w / 2) - mid;
	}
	for (const c of kids) {
		if (horizontal) c.ry += offset;
		else c.rx += offset;
		box = union(box, childBox(c));
	}
	// summaries handled here so they can share the direction
	return box;
}

function layoutMap(n: LNode, box: Box): Box {
	const kids = n.children;
	const cls = n.topic.structureClass ?? "";
	let rightCount = Math.ceil(kids.length / 2);
	if (cls.includes("unbalanced")) {
		const ext = n.topic.extensions?.find((e) => e.provider === "org.xmind.ui.map.unbalanced");
		const content = ext?.content as { name: string; content: string }[] | undefined;
		const rn = content?.find((c) => c.name === "right-number")?.content;
		if (rn !== undefined && !isNaN(parseInt(rn, 10))) rightCount = Math.min(kids.length, Math.max(0, parseInt(rn, 10)));
	}
	const anticlockwise = cls.includes("anticlockwise");
	const rightIdx: number[] = [];
	const leftIdx: number[] = [];
	kids.forEach((_, i) => (i < rightCount ? rightIdx : leftIdx).push(i));
	if (!anticlockwise) leftIdx.reverse();
	const right = rightIdx.map((i) => kids[i]);
	const left = leftIdx.map((i) => kids[i]);
	if (right.length) box = union(box, layoutStack(n, right, "map", "right", emptyBox(n), rightIdx));
	if (left.length) box = union(box, layoutStack(n, left, "map", "left", emptyBox(n), leftIdx));
	return box;
}

function layoutTree(n: LNode, kids: LNode[], dir: Dir, vsign: 1 | -1, box: Box): Box {
	const indent = GAP.treeIndent;
	let cursor = vsign > 0 ? n.h + GAP.treeV + 4 : -GAP.treeV - 4;
	kids.forEach((c, i) => {
		c.side = vsign > 0 ? "down" : "up";
		layoutNode(c, "tree", dir === "left" ? "left" : "right", vsign);
		cursor += vsign * boundaryPadBefore(n, i);
		c.rx = dir === "left" ? n.w - indent - c.w : indent;
		if (vsign > 0) {
			c.ry = cursor - c.sub.y0;
			cursor += c.sub.y1 - c.sub.y0 + GAP.treeV + boundaryPadAfter(n, i);
		} else {
			c.ry = cursor - c.sub.y1;
			cursor -= c.sub.y1 - c.sub.y0 + GAP.treeV + boundaryPadAfter(n, i);
		}
		box = union(box, childBox(c));
	});
	return box;
}

function layoutTimeline(n: LNode, box: Box): Box {
	let cursor = n.w + GAP.timelineH + 10;
	n.children.forEach((c, i) => {
		c.side = "right";
		const vs: 1 | -1 = i % 2 === 0 ? 1 : -1;
		layoutNode(c, "tree", "right", vs);
		c.ry = n.h / 2 - c.h / 2;
		c.rx = cursor - c.sub.x0;
		cursor += c.sub.x1 - c.sub.x0 + GAP.timelineH;
		box = union(box, childBox(c));
	});
	return box;
}

function layoutSummaries(n: LNode, box: Box): Box {
	for (const s of n.summaries) {
		const [a, b] = s.range;
		const kids = n.children.slice(a, b + 1);
		if (!kids.length) continue;
		let range = childBox(kids[0]);
		for (const k of kids) range = union(range, childBox(k));
		const ks = kids[0].side;
		const side: Dir = n.struct === "org" ? ks : ks === "left" ? "left" : "right";
		s.dir = side;
		const bw = GAP.summaryBrace;
		const sn = s.node;
		if (side === "right" || side === "left") {
			const bx = side === "right" ? range.x1 + 8 : range.x0 - 8 - bw;
			s.brace = { x0: bx, y0: range.y0 + 2, x1: bx + bw, y1: range.y1 - 2 };
			if (sn) {
				sn.side = side;
				layoutNode(sn, "logic", side, 1);
				sn.rx = side === "right" ? bx + bw + GAP.summaryGap : bx - GAP.summaryGap - sn.w;
				sn.ry = (range.y0 + range.y1) / 2 - sn.h / 2;
			}
		} else {
			const by = side === "down" ? range.y1 + 8 : range.y0 - 8 - bw;
			s.brace = { x0: range.x0 + 2, y0: by, x1: range.x1 - 2, y1: by + bw };
			if (sn) {
				sn.side = side;
				layoutNode(sn, "org", side, side === "up" ? -1 : 1);
				sn.ry = side === "down" ? by + bw + GAP.summaryGap : by - GAP.summaryGap - sn.h;
				sn.rx = (range.x0 + range.x1) / 2 - sn.w / 2;
			}
		}
		box = union(box, s.brace);
		if (sn) box = union(box, childBox(sn));
	}
	return box;
}

function layoutBoundaries(n: LNode, box: Box): Box {
	for (const b of n.topic.boundaries ?? []) {
		let inner: Box | null = null;
		const pad = GAP.boundaryPad;
		if (b.range === "master" || !parseRange(b.range)) {
			inner = { ...box };
		} else {
			const r = parseRange(b.range) as [number, number];
			const kids = n.children.slice(r[0], r[1] + 1);
			if (!kids.length) continue;
			inner = childBox(kids[0]);
			for (const k of kids) inner = union(inner, childBox(k));
		}
		const bx: Box = { x0: inner.x0 - pad, y0: inner.y0 - pad - (b.title ? 14 : 0), x1: inner.x1 + pad, y1: inner.y1 + pad };
		n.boundaries.push({ data: b, box: bx });
		box = union(box, bx);
	}
	return box;
}

/** Siblings of this topic are arranged side by side (org chart, timeline) rather than stacked. */
export function sideBySide(n: LNode): boolean {
	return n.kind === "attached" && (n.parent?.struct === "org" || n.parent?.struct === "timeline");
}

/**
 * The first sibling is drawn at the bottom: on the left half of a map (main topics run clockwise)
 * and in trees that grow upwards.
 */
export function reversedOrder(n: LNode): boolean {
	const p = n.parent;
	if (!p || n.kind !== "attached") return false;
	if (p.struct === "map") return n.side === "left" && !(p.topic.structureClass ?? "").includes("anticlockwise");
	return p.struct === "tree" && n.side === "up";
}

/** Absolute bounding box of a node. */
export function nodeBox(n: LNode): Box {
	return { x0: n.x, y0: n.y, x1: n.x + n.w, y1: n.y + n.h };
}
