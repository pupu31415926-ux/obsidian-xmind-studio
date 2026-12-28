import type { LNode } from "../render/layout";
import { svgEl, fmt } from "../render/svg";
import type { MindMapEditor } from "./editor";

/*
 * Alignment guides for floating topics, like the smart guides of a slide editor: while a floating
 * topic is dragged, its edges and centre lines snap to those of other topics nearby, and a dashed
 * line shows what it is aligned with.
 */

export interface GuideBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A line at x = `at` from y = `from` to `to` (axis "x"), or the same with x and y swapped (axis "y"). */
export interface Guide {
	axis: "x" | "y";
	at: number;
	from: number;
	to: number;
}

export interface Alignment {
	dx: number;
	dy: number;
	guides: Guide[];
}

/** Snapping distance in screen pixels. */
const REACH = 6;
/** Ordinary topics are only offered when they are among the closest ones; dense maps would snap everywhere. */
const NEAREST = 8;

interface Span {
	lo: number;
	size: number;
}
const xSpan = (b: GuideBox): Span => ({ lo: b.x, size: b.w });
const ySpan = (b: GuideBox): Span => ({ lo: b.y, size: b.h });

/** Edges align with edges and centres with centres: [moving, other]. */
type Pair = [moving: number, other: number];

function pairs(m: Span, o: Span): [low: Pair, high: Pair, middle: Pair, ...mixed: Pair[]] {
	const m1 = m.lo + m.size;
	const o1 = o.lo + o.size;
	return [
		[m.lo, o.lo],
		[m1, o1],
		[m.lo + m.size / 2, o.lo + o.size / 2],
		[m.lo, o1],
		[m1, o.lo],
	];
}

/** Empty space between two spans; 0 when they overlap. */
function spanGap(a: Span, b: Span): number {
	return Math.max(0, a.lo - (b.lo + b.size), b.lo - (a.lo + a.size));
}

/** The smallest shift within reach that lines the box up on one axis; closer topics win near ties. */
function bestShift(box: GuideBox, others: GuideBox[], reach: number, main: (b: GuideBox) => Span, cross: (b: GuideBox) => Span): number {
	let best = 0;
	let bestScore = Infinity;
	for (const o of others) {
		const far = Math.min(1, spanGap(cross(box), cross(o)) / (reach * 100)) * reach * 0.4;
		for (const [m, at] of pairs(main(box), main(o))) {
			const d = at - m;
			if (Math.abs(d) > reach) continue;
			const score = Math.abs(d) + far;
			if (score < bestScore - 1e-6) {
				bestScore = score;
				best = d;
			}
		}
	}
	return best;
}

/** Lines for everything the box is exactly aligned with on one axis, each long enough to reach all of it. */
function linesFor(axis: "x" | "y", box: GuideBox, others: GuideBox[], main: (b: GuideBox) => Span, cross: (b: GuideBox) => Span): Guide[] {
	const lines = new Map<number, Guide>();
	for (const o of others) {
		const [low, high, middle, ...mixed] = pairs(main(box), main(o));
		const meets = ([m, at]: [number, number]) => Math.abs(at - m) <= 0.05;
		// same size: the two edges say it all, a line through the text would only be in the way
		for (const [m, at] of meets(low) && meets(high) ? [low, high] : [low, high, middle, ...mixed]) {
			if (!meets([m, at])) continue;
			const key = Math.round(at * 10);
			const c = cross(o);
			const own = cross(box);
			const g = lines.get(key) ?? { axis, at, from: own.lo, to: own.lo + own.size };
			g.from = Math.min(g.from, c.lo);
			g.to = Math.max(g.to, c.lo + c.size);
			lines.set(key, g);
		}
	}
	return [...lines.values()].sort((a, b) => a.at - b.at);
}

/** How far to move `box` so that it lines up with `others`, and the lines to show then. */
export function alignBox(box: GuideBox, others: GuideBox[], reach: number): Alignment {
	const dx = bestShift(box, others, reach, xSpan, ySpan);
	const dy = bestShift(box, others, reach, ySpan, xSpan);
	const at = { ...box, x: box.x + dx, y: box.y + dy };
	return { dx, dy, guides: [...linesFor("x", at, others, xSpan, ySpan), ...linesFor("y", at, others, ySpan, xSpan)] };
}

/** Topics to align with: visible ones that do not move themselves. */
function candidates(ed: MindMapEditor, box: GuideBox, moving: Set<string>): LNode[] {
	const { k, x, y } = ed.view;
	const x0 = -x / k;
	const y0 = -y / k;
	const x1 = x0 + ed.canvas.clientWidth / k;
	const y1 = y0 + ed.canvas.clientHeight / k;
	const always: LNode[] = [];
	const others: { n: LNode; gap: number }[] = [];
	for (const n of ed.layout.all) {
		if (moving.has(n.id) || n.x > x1 || n.y > y1 || n.x + n.w < x0 || n.y + n.h < y0) continue;
		if (n.kind === "root" || n.kind === "detached" || n.parent?.kind === "root") always.push(n);
		else others.push({ n, gap: Math.hypot(spanGap(xSpan(box), xSpan(n)), spanGap(ySpan(box), ySpan(n))) });
	}
	others.sort((a, b) => a.gap - b.gap);
	return [...always, ...others.slice(0, NEAREST).map((o) => o.n)];
}

/** Aligns a box that is being dragged with the topics around it. `moving` are the topics that move along. */
export function alignDragged(ed: MindMapEditor, box: GuideBox, moving: Set<string>): Alignment {
	return alignBox(box, candidates(ed, box, moving), REACH / ed.view.k);
}

export function drawGuides(ed: MindMapEditor, guides: Guide[]): void {
	// a little longer than the topics, whatever the zoom
	const over = 10 / ed.view.k;
	for (const g of guides) {
		const a = fmt(g.from - over);
		const b = fmt(g.to + over);
		const at = fmt(g.at);
		svgEl("path", { d: g.axis === "x" ? `M${at},${a} L${at},${b}` : `M${a},${at} L${b},${at}`, class: "xs-guide", "data-axis": g.axis }, ed.dragLayer);
	}
}
