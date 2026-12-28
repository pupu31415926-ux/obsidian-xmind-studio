import type { StyleProps, XTheme } from "../model/types";

export type ShapeKind =
	| "roundedRect"
	| "rect"
	| "ellipse"
	| "capsule"
	| "diamond"
	| "underline"
	| "parallelogram"
	| "hexagon"
	| "none";

export type LineKind = "curve" | "straight" | "elbow" | "roundedElbow";

/** "branch" = colour of the main branch, "branch-light" = light tint of it, "none" = transparent. */
export type ColorSpec = string;

export interface TopicStyle {
	fill: ColorSpec;
	textColor: ColorSpec; // "auto" = contrast with fill
	fontFamily: string;
	fontSize: number;
	fontWeight: string;
	fontStyle: string;
	textDecoration: string;
	shape: ShapeKind;
	borderColor: ColorSpec;
	borderWidth: number;
	lineColor: ColorSpec;
	lineWidth: number;
	lineClass: LineKind;
	linePattern: string; // "solid" | "dash" | "dot"
	textAlign: "left" | "center" | "right";
	padX: number;
	padY: number;
}

export interface MindTheme {
	id: string;
	name: { en: string; zh: string };
	background: string;
	branchColors: string[];
	taper: boolean;
	central: TopicStyle;
	main: TopicStyle;
	sub: TopicStyle;
	floating: TopicStyle;
	summary: TopicStyle;
	callout: TopicStyle;
	boundary: { stroke: string; fill: string; width: number; dash: boolean; titleColor: string };
	relationship: { color: string; width: number; dash: boolean; textColor: string };
}

export const DEFAULT_THEME_ID = "classic";
export const THEME_PREFIX = "xmind-studio-";
const FONT = "";

function topic(p: Partial<TopicStyle>): TopicStyle {
	return {
		fill: "none",
		textColor: "auto",
		fontFamily: FONT,
		fontSize: 14,
		fontWeight: "normal",
		fontStyle: "normal",
		textDecoration: "none",
		shape: "roundedRect",
		borderColor: "none",
		borderWidth: 0,
		lineColor: "branch",
		lineWidth: 2,
		lineClass: "curve",
		linePattern: "solid",
		textAlign: "center",
		padX: 12,
		padY: 7,
		...p,
	};
}

interface ThemeSpec {
	id: string;
	en: string;
	zh: string;
	bg: string;
	colors: string[];
	taper?: boolean;
	central: Partial<TopicStyle>;
	main: Partial<TopicStyle>;
	sub: Partial<TopicStyle>;
	text?: string;
	boundary?: Partial<MindTheme["boundary"]>;
	relationship?: Partial<MindTheme["relationship"]>;
}

const CLASSIC: ThemeSpec = {
	id: "classic",
	en: "Classic",
	zh: "经典",
	bg: "#FFFFFF",
	colors: ["#3D7EF6", "#F28B2F", "#2FB67C", "#E9548E", "#8E62E8", "#E9B92F", "#1FB5C9", "#E8543F"],
	taper: true,
	central: { fill: "#1F2A44", textColor: "#FFFFFF", fontSize: 26, fontWeight: "bold", padX: 28, padY: 15 },
	main: { fill: "branch-light", textColor: "#1F2A44", fontSize: 17, fontWeight: "600", padX: 16, padY: 9 },
	sub: { shape: "underline", textColor: "#2E3440", fontSize: 14, padX: 6, padY: 5 },
};

const SPECS: ThemeSpec[] = [
	CLASSIC,
	{
		id: "rainbow",
		en: "Rainbow",
		zh: "彩虹",
		bg: "#FFFFFF",
		colors: ["#FF5A5F", "#FF9F1C", "#F6C90E", "#2EC4B6", "#3A86FF", "#8338EC", "#FF006E"],
		taper: true,
		central: { fill: "#222831", textColor: "#FFFFFF", shape: "capsule", fontSize: 26, fontWeight: "bold", padX: 30, padY: 15 },
		main: { fill: "branch", textColor: "#FFFFFF", shape: "capsule", fontSize: 17, fontWeight: "600", padX: 18, padY: 9 },
		sub: { shape: "underline", textColor: "#333333", fontSize: 14, padX: 6, padY: 5 },
	},
	{
		id: "business",
		en: "Business",
		zh: "商务",
		bg: "#F5F7FA",
		colors: ["#2F6FA8", "#3E8EC9", "#1D4E7A", "#5AA2D6"],
		taper: false,
		central: { fill: "#0B3C5D", textColor: "#FFFFFF", shape: "rect", fontSize: 24, fontWeight: "bold", padX: 26, padY: 14 },
		main: { fill: "branch", textColor: "#FFFFFF", shape: "rect", fontSize: 16, fontWeight: "600", padX: 16, padY: 9, lineClass: "elbow" },
		sub: { fill: "#FFFFFF", borderColor: "branch", borderWidth: 1.5, shape: "rect", textColor: "#1D2731", fontSize: 14, lineClass: "elbow", lineWidth: 1.5, padX: 10, padY: 6 },
	},
	{
		id: "fresh",
		en: "Fresh",
		zh: "清新",
		bg: "#FFFDF7",
		colors: ["#5DBB94", "#F49A6B", "#7EA6E0", "#E58FB5", "#B394E8", "#E6C35C"],
		taper: true,
		central: { fill: "#2E7D6B", textColor: "#FFFFFF", shape: "capsule", fontSize: 25, fontWeight: "bold", padX: 28, padY: 14 },
		main: { fill: "branch-light", borderColor: "branch", borderWidth: 2, textColor: "#2B2B2B", shape: "capsule", fontSize: 16, fontWeight: "600", padX: 16, padY: 8 },
		sub: { shape: "underline", textColor: "#3A3A3A", fontSize: 14, padX: 6, padY: 5 },
	},
	{
		id: "ocean",
		en: "Ocean",
		zh: "海洋",
		bg: "#F0F7FB",
		colors: ["#0E8BC4", "#14A3A3", "#3B6FD8", "#2CB5E8", "#4A90A4", "#1B6CA8"],
		taper: true,
		central: { fill: "#075E8C", textColor: "#FFFFFF", fontSize: 25, fontWeight: "bold", padX: 28, padY: 15 },
		main: { fill: "branch", textColor: "#FFFFFF", fontSize: 16, fontWeight: "600", padX: 16, padY: 9 },
		sub: { shape: "underline", textColor: "#16324A", fontSize: 14, padX: 6, padY: 5 },
	},
	{
		id: "sunset",
		en: "Sunset",
		zh: "晚霞",
		bg: "#FFF8F2",
		colors: ["#E8590C", "#F08C00", "#E64980", "#C2255C", "#F59F00", "#D6336C"],
		taper: true,
		central: { fill: "#C2410C", textColor: "#FFFFFF", shape: "capsule", fontSize: 25, fontWeight: "bold", padX: 28, padY: 15 },
		main: { fill: "branch-light", borderColor: "branch", borderWidth: 2, textColor: "#432818", fontSize: 16, fontWeight: "600", padX: 16, padY: 9 },
		sub: { shape: "underline", textColor: "#4A3426", fontSize: 14, padX: 6, padY: 5 },
	},
	{
		id: "minimal",
		en: "Minimal",
		zh: "极简",
		bg: "#FFFFFF",
		colors: ["#3B3B3B"],
		taper: false,
		central: { fill: "none", borderColor: "#111111", borderWidth: 2.5, textColor: "#111111", shape: "rect", fontSize: 24, fontWeight: "bold", padX: 24, padY: 13 },
		main: { shape: "underline", textColor: "#111111", fontSize: 17, fontWeight: "600", padX: 6, padY: 6, lineWidth: 1.8 },
		sub: { shape: "underline", textColor: "#333333", fontSize: 14, padX: 6, padY: 5, lineWidth: 1.2 },
		relationship: { color: "#555555" },
	},
	{
		id: "dark",
		en: "Night",
		zh: "暗夜",
		bg: "#1E1F24",
		colors: ["#5AC8FA", "#FF6B9A", "#7CE38B", "#FFB547", "#B48CFF", "#4FE0D2"],
		taper: true,
		central: { fill: "#F5C044", textColor: "#1E1F24", fontSize: 25, fontWeight: "bold", padX: 28, padY: 15 },
		main: { fill: "#2C2E36", borderColor: "branch", borderWidth: 2, textColor: "#F1F1F1", fontSize: 16, fontWeight: "600", padX: 16, padY: 9 },
		sub: { shape: "underline", textColor: "#D6D6D6", fontSize: 14, padX: 6, padY: 5 },
		boundary: { stroke: "#8A8FA3", fill: "rgba(255,255,255,0.05)", titleColor: "#1E1F24" },
		relationship: { color: "#C9CCD6", textColor: "#E6E6E6" },
	},
	{
		id: "blueprint",
		en: "Blueprint",
		zh: "蓝图",
		bg: "#14365E",
		colors: ["#FFFFFF"],
		taper: false,
		central: { fill: "#FFFFFF", textColor: "#14365E", shape: "rect", fontSize: 24, fontWeight: "bold", padX: 26, padY: 14 },
		main: { fill: "none", borderColor: "#FFFFFF", borderWidth: 1.5, textColor: "#FFFFFF", shape: "rect", fontSize: 16, padX: 14, padY: 8, lineWidth: 1.5, lineClass: "roundedElbow" },
		sub: { shape: "underline", textColor: "#DDE9F7", fontSize: 14, padX: 6, padY: 5, lineWidth: 1.2, lineClass: "roundedElbow" },
		boundary: { stroke: "#9EC1EA", fill: "rgba(255,255,255,0.06)", titleColor: "#14365E" },
		relationship: { color: "#FFD166", textColor: "#FFFFFF" },
	},
];

function buildTheme(s: ThemeSpec): MindTheme {
	const central = topic(s.central);
	const main = topic(s.main);
	const sub = topic(s.sub);
	return {
		id: s.id,
		name: { en: s.en, zh: s.zh },
		background: s.bg,
		branchColors: s.colors,
		taper: !!s.taper,
		central,
		main,
		sub,
		floating: topic({ ...s.main, fill: s.main.fill === "branch" || s.main.fill === "branch-light" ? s.main.fill : "branch-light", shape: s.main.shape === "underline" ? "roundedRect" : s.main.shape ?? "roundedRect" }),
		summary: topic({ ...s.main, fontSize: 15 }),
		callout: topic({ fill: "branch-light", textColor: "auto", fontSize: 13, padX: 10, padY: 6 }),
		boundary: { stroke: "#8C9AB3", fill: "rgba(140,154,179,0.08)", width: 1.5, dash: true, titleColor: "#FFFFFF", ...s.boundary },
		relationship: { color: "#7A869A", width: 1.6, dash: true, textColor: "#3A4253", ...s.relationship },
	};
}

export const THEMES: readonly MindTheme[] = SPECS.map(buildTheme);
/** What maps without a theme look like, and what foreign themes are based on. */
const BASE = buildTheme(CLASSIC);

export function getTheme(id: string | undefined): MindTheme | undefined {
	if (!id) return undefined;
	const key = id.startsWith(THEME_PREFIX) ? id.slice(THEME_PREFIX.length) : id;
	return THEMES.find((t) => t.id === key);
}

/* ---------------- XMind property <-> style ---------------- */

const SHAPE_FROM_XMIND: Record<string, ShapeKind> = {
	roundedRect: "roundedRect",
	rect: "rect",
	ellipse: "ellipse",
	ellipserect: "capsule",
	circle: "ellipse",
	diamond: "diamond",
	underline: "underline",
	parallelogram: "parallelogram",
	hexagon: "hexagon",
	stadium: "capsule",
	capsule: "capsule",
	noBorder: "none",
	none: "none",
};

const SHAPE_TO_XMIND: Record<ShapeKind, string> = {
	roundedRect: "org.xmind.topicShape.roundedRect",
	rect: "org.xmind.topicShape.rect",
	ellipse: "org.xmind.topicShape.ellipse",
	capsule: "org.xmind.topicShape.ellipserect",
	diamond: "org.xmind.topicShape.diamond",
	underline: "org.xmind.topicShape.underline",
	parallelogram: "org.xmind.topicShape.parallelogram",
	hexagon: "org.xmind.topicShape.hexagon",
	none: "org.xmind.topicShape.underline",
};

const LINE_FROM_XMIND: Record<string, LineKind> = {
	curve: "curve",
	bight: "curve",
	arrowedCurve: "curve",
	straight: "straight",
	elbow: "elbow",
	fold: "elbow",
	roundedElbow: "roundedElbow",
	roundedfold: "roundedElbow",
	roundedFold: "roundedElbow",
};

const LINE_TO_XMIND: Record<LineKind, string> = {
	curve: "org.xmind.branchConnection.curve",
	straight: "org.xmind.branchConnection.straight",
	elbow: "org.xmind.branchConnection.elbow",
	roundedElbow: "org.xmind.branchConnection.roundedElbow",
};

export function shapeToXMind(s: ShapeKind): string {
	return SHAPE_TO_XMIND[s];
}
export function lineToXMind(l: LineKind): string {
	return LINE_TO_XMIND[l];
}

function lastSegment(cls: string): string {
	const i = cls.lastIndexOf(".");
	return i >= 0 ? cls.slice(i + 1) : cls;
}

function num(v: string | undefined): number | undefined {
	if (v === undefined) return undefined;
	const n = parseFloat(v);
	return isNaN(n) ? undefined : n;
}

/** A size within what can be drawn. */
function size(v: string | undefined, min: number, max: number): number | undefined {
	const n = num(v);
	return n === undefined ? undefined : Math.max(min, Math.min(max, n));
}

/** Applies XMind style properties on top of a computed style. */
export function applyXMindProps(style: TopicStyle, props: StyleProps | undefined): void {
	if (!props) return;
	const p = props;
	if (p["svg:fill"]) style.fill = p["svg:fill"] === "inherited" ? style.fill : p["svg:fill"];
	if (p["fo:color"]) style.textColor = p["fo:color"];
	if (p["fo:font-family"]) style.fontFamily = p["fo:font-family"];
	const fs = size(p["fo:font-size"], 0, 400);
	if (fs) style.fontSize = Math.max(1, fs);
	if (p["fo:font-weight"]) style.fontWeight = p["fo:font-weight"];
	if (p["fo:font-style"]) style.fontStyle = p["fo:font-style"];
	if (p["fo:text-decoration"]) style.textDecoration = p["fo:text-decoration"];
	if (p["shape-class"]) style.shape = SHAPE_FROM_XMIND[lastSegment(p["shape-class"])] ?? style.shape;
	if (p["border-line-color"]) style.borderColor = p["border-line-color"];
	const bw = size(p["border-line-width"], 0, 60);
	if (bw !== undefined) style.borderWidth = bw;
	if (p["line-color"]) style.lineColor = p["line-color"];
	const lw = size(p["line-width"], 0, 60);
	if (lw !== undefined) style.lineWidth = lw;
	if (p["line-class"]) style.lineClass = LINE_FROM_XMIND[lastSegment(p["line-class"])] ?? style.lineClass;
	if (p["line-pattern"]) style.linePattern = p["line-pattern"];
	const ta = p["fo:text-align"];
	if (ta === "left" || ta === "right" || ta === "center") style.textAlign = ta;
}

function toProps(s: TopicStyle): StyleProps {
	const p: StyleProps = {};
	if (!s.fill.startsWith("branch")) p["svg:fill"] = s.fill;
	if (s.textColor !== "auto") p["fo:color"] = s.textColor;
	p["fo:font-size"] = `${s.fontSize}pt`;
	p["fo:font-weight"] = s.fontWeight;
	p["shape-class"] = SHAPE_TO_XMIND[s.shape];
	p["line-class"] = LINE_TO_XMIND[s.lineClass];
	p["line-width"] = `${s.lineWidth}pt`;
	if (!s.lineColor.startsWith("branch")) p["line-color"] = s.lineColor;
	p["border-line-width"] = `${s.borderWidth}pt`;
	if (!s.borderColor.startsWith("branch") && s.borderColor !== "none") p["border-line-color"] = s.borderColor;
	return p;
}

/** Build an XMind-compatible theme object so XMind shows a similar look. */
/** The parts of an XMind theme that decide how topics look. */
const TOPIC_PARTS = ["centralTopic", "mainTopic", "subTopic", "floatingTopic", "summaryTopic", "calloutTopic"] as const;

/** Font of the whole map; "" when the theme has none (or different ones for different levels). */
export function themeFont(x: XTheme | undefined): string {
	const fonts = new Set(TOPIC_PARTS.filter((k) => x?.[k]).map((k) => x?.[k]?.properties?.["fo:font-family"] ?? ""));
	const [font = ""] = fonts;
	return fonts.size === 1 ? font : "";
}

export function setThemeFont(x: XTheme, font: string | null): void {
	for (const k of TOPIC_PARTS) {
		// parts a theme leaves out look like main topics (see themeFromXMind); adding them would undo that
		if (!x[k] && (!font || !["centralTopic", "mainTopic", "subTopic"].includes(k))) continue;
		const part = (x[k] ??= {});
		part.properties = { ...part.properties };
		if (font) part.properties["fo:font-family"] = font;
		else delete part.properties["fo:font-family"];
	}
}

export function buildXMindTheme(id: string): XTheme {
	const t = getTheme(id) ?? BASE;
	return {
		id: THEME_PREFIX + t.id,
		title: t.name.en,
		map: {
			properties: {
				"svg:fill": t.background,
				"multi-line-colors": t.branchColors.join(" "),
				"color-list": t.branchColors.join(" "),
				"line-tapered": t.taper ? "tapered" : "none",
			},
		},
		centralTopic: { properties: toProps(t.central) },
		mainTopic: { properties: toProps(t.main) },
		subTopic: { properties: toProps(t.sub) },
		floatingTopic: { properties: toProps(t.floating) },
		summaryTopic: { properties: toProps(t.summary) },
		calloutTopic: { properties: toProps(t.main) },
		boundary: {
			properties: {
				"svg:fill": t.boundary.fill,
				"line-color": t.boundary.stroke,
				"line-pattern": t.boundary.dash ? "dash" : "solid",
			},
		},
		relationship: {
			properties: {
				"line-color": t.relationship.color,
				"line-width": `${t.relationship.width}pt`,
				"line-pattern": t.relationship.dash ? "dash" : "solid",
			},
		},
	};
}

/** Derives a MindTheme from a foreign (XMind-authored) theme object. */
export function themeFromXMind(x: XTheme | undefined): MindTheme {
	const own = getTheme(x?.id);
	if (own) {
		const bg = x?.map?.properties?.["svg:fill"];
		const background = !bg || bg === "none" || bg.toLowerCase() === own.background.toLowerCase() ? own.background : bg;
		const font = themeFont(x);
		if (background === own.background && !font) return own;
		const styled = { ...own, background };
		if (font) for (const role of ["central", "main", "sub", "floating", "summary", "callout"] as const) styled[role] = { ...own[role], fontFamily: font };
		return styled;
	}
	const t: MindTheme = JSON.parse(JSON.stringify(BASE)) as MindTheme;
	t.id = "custom";
	t.name = { en: x?.title ?? "Custom", zh: x?.title ?? "自定义" };
	if (!x) return t;
	const mp = x.map?.properties ?? {};
	if (mp["svg:fill"] && mp["svg:fill"] !== "none") t.background = mp["svg:fill"];
	const colors = mp["multi-line-colors"] || mp["color-list"] || x.centralTopic?.properties?.["multi-line-colors"];
	if (colors && colors !== "none") {
		const list = colors.split(/\s+/).filter((c) => /^#|^rgb/.test(c));
		if (list.length) t.branchColors = list;
	}
	if (mp["line-tapered"]) t.taper = mp["line-tapered"] === "tapered";
	// Foreign themes: start from neutral styles so XMind properties dominate.
	t.main.fill = "branch-light";
	applyXMindProps(t.central, x.centralTopic?.properties);
	applyXMindProps(t.main, x.mainTopic?.properties);
	applyXMindProps(t.sub, x.subTopic?.properties);
	applyXMindProps(t.floating, x.floatingTopic?.properties ?? x.mainTopic?.properties);
	applyXMindProps(t.summary, x.summaryTopic?.properties ?? x.mainTopic?.properties);
	applyXMindProps(t.callout, x.calloutTopic?.properties);
	if (colors && colors !== "none") {
		// multi-line colours win over a fixed line colour so branches keep their colours
		for (const st of [t.main, t.sub, t.floating, t.summary, t.callout]) st.lineColor = "branch";
	}
	const bp = x.boundary?.properties;
	if (bp?.["svg:fill"]) t.boundary.fill = bp["svg:fill"];
	if (bp?.["line-color"]) t.boundary.stroke = bp["line-color"];
	const rp = x.relationship?.properties;
	if (rp?.["line-color"]) t.relationship.color = rp["line-color"];
	return t;
}

/* ---------------- colour helpers ---------------- */

type Rgba = [r: number, g: number, b: number, a: number];

/** #rgb, #rgba, #rrggbb, #rrggbbaa, rgb() and rgba(); null for anything else. */
export function parseColor(c: string): Rgba | null {
	c = c.trim();
	const [, short] = /^#([0-9a-f]{3,4})$/i.exec(c) ?? [];
	const [, hex = short?.replace(/./g, "$&$&")] = /^#([0-9a-f]{6}(?:[0-9a-f]{2})?)$/i.exec(c) ?? [];
	if (hex) {
		const byte = (i: number) => parseInt(hex.slice(i, i + 2), 16);
		return [byte(0), byte(2), byte(4), hex.length === 8 ? byte(6) / 255 : 1];
	}
	const [, list] = /^rgba?\(([^)]+)\)$/i.exec(c) ?? [];
	const [r = NaN, g = NaN, b = NaN, a = 1] = list?.split(/[\s,/]+/).map(parseFloat) ?? [];
	return [r, g, b, a].every((x) => x >= 0) ? [Math.min(255, r), Math.min(255, g), Math.min(255, b), Math.min(1, a)] : null;
}

export function mix(c: string, other: string, amount: number): string {
	const a = parseColor(c);
	const b = parseColor(other);
	if (!a || !b) return c;
	const r = (i: 0 | 1 | 2) => Math.round(a[i] * (1 - amount) + b[i] * amount);
	return `#${[r(0), r(1), r(2)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function luminance(c: string): number {
	const p = parseColor(c);
	if (!p) return 1;
	const f = (v: number) => {
		v /= 255;
		return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]);
}

export function contrastRatio(a: string, b: string): number {
	const la = luminance(a);
	const lb = luminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function contrastText(fill: string, background: string): string {
	const base = fill === "none" || fill === "transparent" ? background : fill;
	return luminance(base) > 0.42 ? "#1F2329" : "#FFFFFF";
}
