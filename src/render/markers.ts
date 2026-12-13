import { svgEl } from "./svg";

export interface MarkerGroup {
	id: string;
	name: { en: string; zh: string };
	markers: string[];
}

const COLORS6 = ["red", "orange", "yellow", "green", "blue", "purple"];

export const MARKER_GROUPS: MarkerGroup[] = [
	{ id: "priority", name: { en: "Priority", zh: "优先级" }, markers: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `priority-${n}`) },
	{
		id: "task",
		name: { en: "Progress", zh: "进度" },
		markers: ["task-start", "task-oct", "task-quarter", "task-3oct", "task-half", "task-5oct", "task-3quar", "task-7oct", "task-done"],
	},
	{ id: "flag", name: { en: "Flag", zh: "旗帜" }, markers: [...COLORS6, "black"].map((c) => `flag-${c}`) },
	{ id: "star", name: { en: "Star", zh: "星星" }, markers: COLORS6.map((c) => `star-${c}`) },
	{ id: "people", name: { en: "People", zh: "人物" }, markers: COLORS6.map((c) => `people-${c}`) },
	{
		id: "smiley",
		name: { en: "Smiley", zh: "表情" },
		markers: ["smiley-smile", "smiley-laugh", "smiley-surprise", "smiley-boring", "smiley-cry", "smiley-angry"],
	},
	{
		id: "symbol",
		name: { en: "Symbol", zh: "符号" },
		markers: ["symbol-plus", "symbol-minus", "symbol-question", "symbol-exclam", "symbol-info", "symbol-right", "symbol-wrong"],
	},
	{ id: "arrow", name: { en: "Arrow", zh: "箭头" }, markers: ["arrow-up", "arrow-down", "arrow-left", "arrow-right", "arrow-refresh"] },
];

export function markerGroupOf(markerId: string): string {
	const i = markerId.indexOf("-");
	return i > 0 ? markerId.slice(0, i) : markerId;
}

const PALETTE: Record<string, string> = {
	red: "#E5484D",
	orange: "#F76B15",
	yellow: "#F5B800",
	green: "#30A46C",
	blue: "#3E63DD",
	purple: "#8E4EC6",
	black: "#2B2B2B",
};

const PRIORITY = ["#E5484D", "#F76B15", "#F5B800", "#30A46C", "#3E63DD", "#8E4EC6", "#12A594", "#D6409F", "#6F6F6F"];

const TASK_FRACTION: Record<string, number> = {
	"task-start": 0,
	"task-oct": 1 / 8,
	"task-quarter": 2 / 8,
	"task-3oct": 3 / 8,
	"task-half": 4 / 8,
	"task-5oct": 5 / 8,
	"task-3quar": 6 / 8,
	"task-7oct": 7 / 8,
	"task-done": 1,
};

/** Draws a marker icon with its top-left at (x, y), size s. */
export function drawMarker(parent: Element, id: string, x: number, y: number, s: number): SVGGElement {
	const g = svgEl("g", { transform: `translate(${x},${y}) scale(${s / 20})`, class: "xs-marker" }, parent);
	svgEl("title", {}, g).textContent = id;
	const group = markerGroupOf(id);
	const color = PALETTE[id.split("-")[1]] ?? "#6F6F6F";

	if (group === "priority") {
		const n = parseInt(id.split("-")[1], 10) || 1;
		svgEl("circle", { cx: 10, cy: 10, r: 9.5, fill: PRIORITY[(n - 1) % PRIORITY.length] }, g);
		const t = svgEl("text", { x: 10, y: 14.2, "text-anchor": "middle", "font-size": 12, "font-weight": "bold", fill: "#fff", "font-family": "Arial, sans-serif" }, g);
		t.textContent = String(n);
	} else if (group === "task") {
		const f = TASK_FRACTION[id] ?? 0;
		svgEl("circle", { cx: 10, cy: 10, r: 9, fill: "#fff", stroke: "#30A46C", "stroke-width": 2 }, g);
		if (f >= 1) {
			svgEl("circle", { cx: 10, cy: 10, r: 9.5, fill: "#30A46C" }, g);
			svgEl("path", { d: "M5.5 10.5 L8.6 13.4 L14.5 7", fill: "none", stroke: "#fff", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round" }, g);
		} else if (f > 0) {
			const a = f * Math.PI * 2;
			const ex = 10 + 6.5 * Math.sin(a);
			const ey = 10 - 6.5 * Math.cos(a);
			const large = f > 0.5 ? 1 : 0;
			svgEl("path", { d: `M10 10 L10 3.5 A6.5 6.5 0 ${large} 1 ${ex} ${ey} Z`, fill: "#30A46C" }, g);
		}
	} else if (group === "flag") {
		svgEl("path", { d: "M4 2 L4 19", fill: "none", stroke: "#555", "stroke-width": 1.8, "stroke-linecap": "round" }, g);
		svgEl("path", { d: "M4.8 2.6 C9 0.8 11 4.6 16.5 3 L16.5 11 C11 12.6 9 8.8 4.8 10.6 Z", fill: color }, g);
	} else if (group === "star") {
		svgEl("path", { d: "M10 1.2 L12.6 6.8 L18.7 7.4 L14.1 11.5 L15.4 17.6 L10 14.5 L4.6 17.6 L5.9 11.5 L1.3 7.4 L7.4 6.8 Z", fill: color }, g);
	} else if (group === "people") {
		svgEl("circle", { cx: 10, cy: 6.2, r: 4.2, fill: color }, g);
		svgEl("path", { d: "M2.5 19 C2.5 13 6 11 10 11 C14 11 17.5 13 17.5 19 Z", fill: color }, g);
	} else if (group === "smiley") {
		svgEl("circle", { cx: 10, cy: 10, r: 9.2, fill: "#FFC53D" }, g);
		const eye = { fill: "#5A3E00" };
		const mood = id.split("-")[1];
		if (mood === "laugh") {
			svgEl("path", { d: "M5.2 7.6 Q6.8 5.6 8.4 7.6 M11.6 7.6 Q13.2 5.6 14.8 7.6", fill: "none", stroke: "#5A3E00", "stroke-width": 1.4, "stroke-linecap": "round" }, g);
		} else {
			svgEl("circle", { cx: 6.8, cy: 7.6, r: 1.3, ...eye }, g);
			svgEl("circle", { cx: 13.2, cy: 7.6, r: 1.3, ...eye }, g);
		}
		const mouths: Record<string, string> = {
			smile: "M5.8 12 Q10 16 14.2 12",
			laugh: "M5.2 11.2 Q10 18 14.8 11.2 Z",
			surprise: "",
			boring: "M6.5 13.4 L13.5 13.4",
			cry: "M6 15 Q10 11.5 14 15",
			angry: "M6 15 Q10 12 14 15",
		};
		if (mood === "surprise") svgEl("circle", { cx: 10, cy: 13.4, r: 2.3, fill: "#5A3E00" }, g);
		else
			svgEl("path", { d: mouths[mood] ?? mouths.smile, fill: mood === "laugh" ? "#5A3E00" : "none", stroke: "#5A3E00", "stroke-width": 1.5, "stroke-linecap": "round" }, g);
		if (mood === "angry") svgEl("path", { d: "M4.8 4.8 L8.4 6.4 M15.2 4.8 L11.6 6.4", fill: "none", stroke: "#5A3E00", "stroke-width": 1.4, "stroke-linecap": "round" }, g);
		if (mood === "cry") svgEl("path", { d: "M5.6 9.5 Q4.6 12 5.6 13 Q6.6 12 5.6 9.5 Z", fill: "#3E9BFF" }, g);
	} else if (group === "symbol") {
		const kind = id.split("-")[1];
		const bg: Record<string, string> = { plus: "#30A46C", minus: "#E5484D", question: "#3E63DD", exclam: "#F76B15", info: "#0090FF", right: "#30A46C", wrong: "#E5484D" };
		svgEl("circle", { cx: 10, cy: 10, r: 9.5, fill: bg[kind] ?? "#6F6F6F" }, g);
		const stroke = { fill: "none", stroke: "#fff", "stroke-width": 2.4, "stroke-linecap": "round", "stroke-linejoin": "round" };
		const glyph: Record<string, string> = {
			plus: "M10 5.5 L10 14.5 M5.5 10 L14.5 10",
			minus: "M5.5 10 L14.5 10",
			right: "M5.5 10.5 L8.6 13.4 L14.5 7",
			wrong: "M6.5 6.5 L13.5 13.5 M13.5 6.5 L6.5 13.5",
		};
		if (glyph[kind]) svgEl("path", { d: glyph[kind], ...stroke }, g);
		else {
			const ch = kind === "question" ? "?" : kind === "exclam" ? "!" : "i";
			const t = svgEl("text", { x: 10, y: 14.5, "text-anchor": "middle", "font-size": 13, "font-weight": "bold", fill: "#fff", "font-family": "Georgia, serif" }, g);
			t.textContent = ch;
		}
	} else if (group === "arrow") {
		const kind = id.split("-")[1];
		svgEl("circle", { cx: 10, cy: 10, r: 9.5, fill: "#3E63DD" }, g);
		const stroke = { fill: "none", stroke: "#fff", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round" };
		const d: Record<string, string> = {
			up: "M10 15 L10 5 M6 9 L10 5 L14 9",
			down: "M10 5 L10 15 M6 11 L10 15 L14 11",
			left: "M15 10 L5 10 M9 6 L5 10 L9 14",
			right: "M5 10 L15 10 M11 6 L15 10 L11 14",
			refresh: "M14.5 7.5 A5 5 0 1 0 15 11.5 M14.8 4.5 L14.6 7.8 L11.4 7.5",
		};
		svgEl("path", { d: d[kind] ?? d.right, ...stroke }, g);
	} else {
		svgEl("circle", { cx: 10, cy: 10, r: 9.5, fill: "#9AA1AD" }, g);
		const t = svgEl("text", { x: 10, y: 14, "text-anchor": "middle", "font-size": 11, fill: "#fff", "font-family": "Arial, sans-serif" }, g);
		t.textContent = (id[0] ?? "?").toUpperCase();
	}
	return g;
}
