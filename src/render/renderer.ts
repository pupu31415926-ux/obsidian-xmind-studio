import type { XRelationship, XSheet } from "../model/types";
import { svgEl, fmt } from "./svg";
import { notePlain } from "../model/notes";
import { drawMarker } from "./markers";
import { mix, luminance } from "./themes";
import type { Box, LNode, MapLayout } from "./layout";

/**
 * Every element that can move between two renders carries a data-key.
 * Groups positioned with translate() also carry data-tx / data-ty so the editor
 * can animate them from their previous position; paths are animated through "d".
 */

export interface RenderOptions {
	interactive: boolean;
	selectedRel?: string | null;
	selectedBoundary?: string | null;
	selectedSummary?: string | null;
	editingId?: string | null;
	/** Non-interactive output: draw "+N" badges on collapsed branches (export). */
	collapsedBadges?: boolean;
	/** Non-interactive output: draw clickable fold buttons (interactive embeds). */
	toggles?: boolean;
	/**
	 * Keep the DOM of topics and connectors whose drawing did not change since the previous render.
	 * They stay attached and are at most moved, so the browser does not lay out their text again:
	 * edits on large maps become much cheaper.
	 */
	reuse?: boolean;
	/** Non-interactive output that will be shown at this scale: text too small to read becomes bars. */
	scale?: number;
}

export interface StandaloneOptions {
	padding?: number;
	/** Leave the background transparent. */
	transparent?: boolean;
	collapsedBadges?: boolean;
	toggles?: boolean;
	/** Scale the picture will be shown at (thumbnails). */
	scale?: number;
}

export interface Pt {
	x: number;
	y: number;
}

export interface RelGeometry {
	p1: Pt;
	p2: Pt;
	c1: Pt;
	c2: Pt;
	mid: Pt;
}

export function translated<K extends keyof SVGElementTagNameMap>(tag: K, key: string, x: number, y: number, attrs: Record<string, string | number | undefined>, parent?: Element): SVGElementTagNameMap[K] {
	return svgEl(tag, { ...attrs, "data-key": key, "data-tx": fmt(x), "data-ty": fmt(y), transform: `translate(${fmt(x)},${fmt(y)})` }, parent);
}

/** Renders a whole sheet layout into the given <g>. */
export function renderLayout(layout: MapLayout, sheet: XSheet, g: SVGGElement, opts: RenderOptions): void {
	const names = ["boundaries", "lines", "summaries", "topics", "relationships"].map((l) => `xs-layer-${l}`);
	const kept = Array.from(g.children) as SVGGElement[];
	const reuse = !!opts.reuse && kept.length === names.length && kept.every((el, i) => el.getAttribute("class") === names[i]);
	if (!reuse) g.replaceChildren();
	const [lBoundaries, lLines, lSummaries, lTopics, lRels] = reuse ? kept : names.map((c) => svgEl("g", { class: c }, g));
	for (const l of [lBoundaries, lSummaries, lRels]) l.replaceChildren();

	// keys look like "t:<topic id>" or "br:<topic id>:right"
	const known = (key: string) => layout.nodes.has(key.slice(key.indexOf(":") + 1).replace(/:(?:right|left)$/, ""));
	const lines = new KeyedLayer(lLines, !!opts.reuse, known);
	const topics = new KeyedLayer(lTopics, !!opts.reuse, known);
	for (const n of layout.all) {
		drawConnectors(n, layout, lines);
		drawBoundaries(n, layout, lBoundaries, opts);
		drawSummaries(n, lSummaries, opts);
	}
	for (const n of layout.all) drawTopic(n, layout, topics, opts);
	lines.finish();
	topics.finish();
	for (const rel of sheet.relationships ?? []) drawRelationship(rel, layout, lRels, opts);
}

/** What an element was drawn from; an element is redrawn when this changes. */
const signatures = new WeakMap<Element, string>();

/** Updates the children of a layer in document order and leaves everything that is already right alone. */
class KeyedLayer {
	private old = new Map<string, SVGElement>();
	private cursor: ChildNode | null;

	constructor(private layer: SVGGElement, readonly reuse: boolean, known: (key: string) => boolean) {
		for (const el of Array.from(layer.children) as SVGElement[]) {
			const key = el.getAttribute("data-key") ?? "";
			if (known(key)) this.old.set(key, el);
			else el.remove();
		}
		this.cursor = layer.firstChild;
	}

	/** The element of the previous render, if it was drawn from the same data. */
	unchanged(key: string, sig: string): SVGElement | null {
		const el = this.old.get(key);
		return el && signatures.get(el) === sig ? el : null;
	}

	/** Puts an element next in order; it replaces the one with the same key. */
	place(key: string, el: SVGElement, sig?: string): void {
		if (sig !== undefined) signatures.set(el, sig);
		const prev = this.old.get(key);
		this.old.delete(key);
		if (el === this.cursor) {
			this.cursor = el.nextSibling;
			return;
		}
		if (prev && prev !== el && prev === this.cursor) this.cursor = prev.nextSibling;
		this.layer.insertBefore(el, this.cursor);
		if (prev && prev !== el) prev.remove();
	}

	/** Removes what was not drawn this time. */
	finish(): void {
		for (const el of this.old.values()) el.remove();
	}

	/** A connector: colour and width decide whether it is the same line, its path is updated in place. */
	path(key: string, attrs: Record<string, string | number | undefined>): void {
		const { d, ...look } = attrs;
		const sig = this.reuse ? JSON.stringify(look) : undefined;
		let el = sig !== undefined ? this.unchanged(key, sig) : null;
		if (!el) el = svgEl("path", { ...attrs, "data-key": key });
		else if (el.getAttribute("d") !== d) el.setAttribute("d", String(d));
		this.place(key, el, sig);
	}
}

function setIfChanged(el: Element, name: string, value: string): void {
	if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/* ---------------- topics ---------------- */

export function anchorY(n: LNode): number {
	return n.style.shape === "underline" ? n.y + n.h : n.y + n.h / 2;
}

function shapePath(n: LNode): { tag: "rect" | "path" | "ellipse"; attrs: Record<string, string | number> } {
	const { w, h } = n;
	switch (n.style.shape) {
		case "rect":
			return { tag: "rect", attrs: { x: 0, y: 0, width: w, height: h, rx: 2 } };
		case "capsule":
			return { tag: "rect", attrs: { x: 0, y: 0, width: w, height: h, rx: h / 2 } };
		case "ellipse":
			return { tag: "ellipse", attrs: { cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2 } };
		case "diamond":
			return { tag: "path", attrs: { d: `M${w / 2},0 L${w},${h / 2} L${w / 2},${h} L0,${h / 2} Z` } };
		case "parallelogram":
			return { tag: "path", attrs: { d: `M10,0 L${w},0 L${w - 10},${h} L0,${h} Z` } };
		case "hexagon":
			return { tag: "path", attrs: { d: `M10,0 L${w - 10},0 L${w},${h / 2} L${w - 10},${h} L10,${h} L0,${h / 2} Z` } };
		case "underline":
		case "none":
			return { tag: "rect", attrs: { x: 0, y: 0, width: w, height: h, rx: 4 } };
		default:
			return { tag: "rect", attrs: { x: 0, y: 0, width: w, height: h, rx: Math.min(n.role === "central" ? 12 : 7, h / 3) } };
	}
}

export function topicRadius(n: LNode): number {
	if (n.style.shape === "capsule") return n.h / 2 + 4;
	if (n.style.shape === "rect") return 5;
	return Math.min(n.role === "central" ? 14 : 10, n.h / 3 + 4);
}

/** Everything a topic's drawing depends on, apart from its position. */
function topicSignature(n: LNode, layout: MapLayout, opts: RenderOptions): string {
	return JSON.stringify([
		n.role, n.kind, n.style, n.branchColor, n.fill, n.text, n.border, n.line, n.w, n.h, n.lines, n.font, n.lineHeight,
		n.textX, n.textY, n.textW, n.markers, n.icons, n.labels, n.image, n.struct, n.dir, n.vsign, n.side,
		n.collapsed, n.hiddenCount, n.hasChildren, n.parent?.struct, layout.theme.background,
		opts.interactive, !!opts.toggles, !!opts.collapsedBadges, opts.editingId === n.id,
		n.icons.length ? [notePlain(n.topic).slice(0, 400), n.topic.href ?? ""] : 0,
	]);
}

function drawTopic(n: LNode, layout: MapLayout, layer: KeyedLayer, opts: RenderOptions): void {
	const key = `t:${n.id}`;
	const sig = opts.reuse ? topicSignature(n, layout, opts) : undefined;
	if (sig !== undefined) {
		const old = layer.unchanged(key, sig);
		if (old) {
			// unchanged: at most move it
			setIfChanged(old, "data-tx", fmt(n.x));
			setIfChanged(old, "data-ty", fmt(n.y));
			setIfChanged(old, "transform", `translate(${fmt(n.x)},${fmt(n.y)})`);
			layer.place(key, old);
			return;
		}
	}
	const g = translated("g", key, n.x, n.y, { class: `xs-topic xs-role-${n.role}${opts.editingId === n.id ? " is-editing" : ""}`, "data-id": n.id });
	layer.place(key, g, sig);
	const s = n.style;
	if (opts.interactive) {
		svgEl("rect", { x: -4, y: -4, width: fmt(n.w + 8), height: fmt(n.h + 8), rx: fmt(topicRadius(n)), class: "xs-hover-ring" }, g);
	}
	const sp = shapePath(n);
	const transparent = s.shape === "underline" || s.shape === "none" || n.fill === "none";
	const onTimeline = n.parent?.struct === "timeline" && n.kind === "attached";
	if (opts.interactive && !transparent && (n.role === "central" || n.role === "main" || n.role === "floating")) {
		// a soft shadow drawn as plain vector shapes (CSS filters are slow to repaint while zooming)
		const depth = n.role === "central" ? 3 : 1.5;
		svgEl(sp.tag, { ...sp.attrs, class: "xs-topic-shadow", transform: `translate(0,${depth})`, fill: "#0f172a", opacity: n.role === "central" ? 0.16 : 0.09 }, g);
	}
	const shape = svgEl(sp.tag, { ...sp.attrs, class: "xs-topic-shape" + (transparent ? " is-transparent" : "") }, g);
	shape.setAttribute("fill", onTimeline && transparent ? layout.theme.background : transparent ? (opts.interactive ? "transparent" : "none") : n.fill);
	if (s.borderWidth > 0 && n.border !== "none" && s.shape !== "underline") {
		shape.setAttribute("stroke", n.border);
		shape.setAttribute("stroke-width", String(s.borderWidth));
		if (s.linePattern === "dash") shape.setAttribute("stroke-dasharray", "5 3");
	}
	if (s.shape === "underline") {
		svgEl("path", { d: `M0,${fmt(n.h)} L${fmt(n.w)},${fmt(n.h)}`, stroke: n.line, "stroke-width": s.lineWidth, fill: "none", "stroke-linecap": "round" }, g);
	}
	if (n.image) {
		if (n.image.src) {
			svgEl("image", { href: n.image.src, x: fmt(n.image.x), y: fmt(n.image.y), width: fmt(n.image.w), height: fmt(n.image.h), preserveAspectRatio: "xMidYMid meet" }, g);
		} else {
			svgEl("rect", { x: fmt(n.image.x), y: fmt(n.image.y), width: fmt(n.image.w), height: fmt(n.image.h), fill: "#E3E6EB", rx: 4 }, g);
		}
	}
	for (const m of n.markers) drawMarker(g, m.id, m.x, m.y, m.s);

	if (opts.scale !== undefined && s.fontSize * opts.scale < 2.5) {
		// unreadable at this size: a bar per line gives the same impression and is far cheaper
		n.lines.forEach((line, i) => {
			if (!line) return;
			const lw = measureLine(n, line);
			const tx = s.textAlign === "left" ? n.textX : s.textAlign === "right" ? n.textX + n.textW - lw : n.textX + (n.textW - lw) / 2;
			svgEl("rect", { x: fmt(tx), y: fmt(n.textY + i * n.lineHeight + n.lineHeight * 0.28), width: fmt(lw), height: fmt(s.fontSize * 0.55), fill: n.text, opacity: 0.4 }, g);
		});
	} else if (!(opts.interactive && opts.editingId === n.id)) {
		const text = svgEl(
			"text",
			{
				class: "xs-topic-text",
				fill: n.text,
				"font-size": s.fontSize,
				"font-weight": s.fontWeight,
				"font-style": s.fontStyle,
				"text-decoration": s.textDecoration !== "none" ? s.textDecoration : undefined,
				"font-family": n.font.slice(n.font.indexOf("px ") + 3),
			},
			g,
		);
		const lh = n.lineHeight;
		n.lines.forEach((line, i) => {
			const lw = measureLine(n, line);
			const tx = s.textAlign === "left" ? n.textX : s.textAlign === "right" ? n.textX + n.textW - lw : n.textX + (n.textW - lw) / 2;
			const t = svgEl("tspan", { x: fmt(tx), y: fmt(n.textY + i * lh + (lh - s.fontSize) / 2 + s.fontSize * 0.84) }, text);
			t.textContent = line || "​";
		});
	}

	for (const ic of n.icons) {
		const ig = svgEl("g", { class: `xs-icon xs-icon-${ic.kind}`, "data-icon": ic.kind, transform: `translate(${fmt(ic.x)},${fmt(ic.y)}) scale(${fmt(ic.s / 20)})` }, g);
		// hover background for the editor only: without an explicit fill it renders as a black box in exports
		if (opts.interactive) svgEl("rect", { x: -2, y: -2, width: 24, height: 24, rx: 5, class: "xs-icon-bg", fill: n.text, "fill-opacity": 0 }, ig);
		const col = n.text;
		const attrs = { fill: "none", stroke: col, "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0.8 };
		if (ic.kind === "note") {
			svgEl("path", { d: "M5 2.5h7l3.5 3.5v11.5h-10.5z M12 2.5v3.5h3.5 M7.6 9.6h5 M7.6 12.6h5 M7.6 15.4h3", ...attrs }, ig);
		} else {
			svgEl("path", { d: "M8.6 11.4l2.8-2.8 M7.4 9.4l-1.7 1.7a2.7 2.7 0 0 0 3.8 3.8l1.7-1.7 M12.6 10.6l1.7-1.7a2.7 2.7 0 0 0-3.8-3.8l-1.7 1.7", ...attrs }, ig);
		}
		const title = svgEl("title", {}, ig);
		title.textContent = ic.kind === "note" ? notePlain(n.topic).slice(0, 400) : n.topic.href ?? "";
	}

	const dark = luminance(layout.theme.background) < 0.3;
	for (const l of n.labels) {
		const fill = dark ? mix(n.branchColor, "#000000", 0.35) : mix(n.branchColor, "#FFFFFF", 0.78);
		const tc = dark ? "#F2F2F2" : mix(n.branchColor, "#000000", 0.45);
		svgEl("rect", { x: fmt(l.x), y: fmt(l.y), width: fmt(l.w), height: fmt(l.h), rx: l.h / 2, fill }, g);
		const t = svgEl("text", { x: fmt(l.x + l.w / 2), y: fmt(l.y + l.h * 0.72), "text-anchor": "middle", "font-size": fmt(l.h * 0.68), fill: tc, class: "xs-label-text" }, g);
		t.textContent = l.text;
	}

	if (n.hasChildren && n.kind !== "root" && (opts.interactive || opts.toggles || (opts.collapsedBadges && n.collapsed))) drawToggle(n, layout, g, opts.interactive || !!opts.toggles);
}

const lineWidthCache = new Map<string, number>();
let lineCtx: CanvasRenderingContext2D | null = null;
function measureLine(n: LNode, line: string): number {
	const key = n.font + "\u0000" + line;
	let w = lineWidthCache.get(key);
	if (w === undefined) {
		const lc = textCtx();
		lc.font = n.font;
		w = lc.measureText(line).width;
		if (lineWidthCache.size > 5000) lineWidthCache.clear();
		lineWidthCache.set(key, w);
	}
	return w;
}

function textCtx(): CanvasRenderingContext2D {
	if (!lineCtx) {
		const c = createEl("canvas").getContext("2d");
		if (!c) throw new Error("Canvas 2D is not available");
		lineCtx = c;
	}
	return lineCtx;
}

function textWidth(text: string, font: string): number {
	const lc = textCtx();
	lc.font = font;
	return lc.measureText(text).width;
}

function togglePos(n: LNode): Pt {
	const ay = anchorY(n) - n.y;
	switch (n.struct === "tree" ? (n.vsign > 0 ? "treeDown" : "treeUp") : n.dir) {
		case "left":
			return { x: -11, y: ay };
		case "down":
			return { x: n.w / 2, y: n.h + 11 };
		case "up":
			return { x: n.w / 2, y: -11 };
		case "treeDown":
			return { x: n.dir === "left" ? n.w - 14 : 14, y: n.h + 10 };
		case "treeUp":
			return { x: n.dir === "left" ? n.w - 14 : 14, y: -10 };
		default:
			return { x: n.w + 11, y: ay };
	}
}

function drawToggle(n: LNode, layout: MapLayout, g: SVGGElement, clickable: boolean): void {
	const p = togglePos(n);
	const tg = svgEl("g", { class: `xs-toggle${n.collapsed ? " is-collapsed" : ""}`, "data-toggle": n.id, transform: `translate(${fmt(p.x)},${fmt(p.y)})` }, g);
	const inner = svgEl("g", { class: "xs-toggle-inner" }, tg);
	const color = n.line;
	// generous invisible hit area (not needed in exported files)
	if (clickable) svgEl("circle", { cx: 0, cy: 0, r: 11, fill: "transparent" }, inner);
	if (n.collapsed) {
		const label = n.hiddenCount > 99 ? "99+" : String(n.hiddenCount);
		const w = Math.max(18, label.length * 7 + 9);
		svgEl("rect", { x: -w / 2, y: -9, width: w, height: 18, rx: 9, fill: color, class: "xs-toggle-bg" }, inner);
		const t = svgEl("text", { x: 0, y: 4, "text-anchor": "middle", "font-size": 10.5, "font-weight": "700", fill: "#FFFFFF" }, inner);
		t.textContent = label;
	} else {
		svgEl("circle", { cx: 0, cy: 0, r: 7.5, fill: layout.theme.background, stroke: color, "stroke-width": 1.5, class: "xs-toggle-bg" }, inner);
		svgEl("path", { d: "M-3.5,0 L3.5,0", stroke: color, "stroke-width": 1.7, "stroke-linecap": "round" }, inner);
	}
}

/* ---------------- connectors ---------------- */

function connectorStyle(n: LNode, c: LNode): { color: string; width: number; dash?: string } {
	const parentExplicit = n.style.lineColor !== "branch" && n.style.lineColor !== "branch-light";
	const color = parentExplicit && n.kind !== "root" ? n.line : n.kind === "root" ? c.branchColor : n.line;
	const dash = n.style.linePattern === "dash" ? "6 4" : n.style.linePattern === "dot" ? "2 3" : undefined;
	return { color, width: n.style.lineWidth, dash };
}

function drawConnectors(n: LNode, layout: MapLayout, layer: KeyedLayer): void {
	if (!n.children.length) return;
	const lc = n.style.lineClass;
	if (n.struct === "timeline") {
		const last = n.children[n.children.length - 1];
		const y = n.y + n.h / 2;
		const x2 = last.x + last.w + 26;
		const color = mix(layout.theme.branchColors[0], layout.theme.background, 0.15);
		layer.path(`tl:${n.id}`, { d: `M${fmt(n.x + n.w)},${fmt(y)} L${fmt(x2)},${fmt(y)}`, stroke: color, "stroke-width": Math.max(3, n.style.lineWidth + 1), fill: "none", "stroke-linecap": "round" });
		layer.path(`tla:${n.id}`, { d: `M${fmt(x2 - 2)},${fmt(y - 7)} L${fmt(x2 + 10)},${fmt(y)} L${fmt(x2 - 2)},${fmt(y + 7)} Z`, fill: color });
		return;
	}
	if (n.struct === "brace") {
		for (const side of ["right", "left"] as const) {
			const kids = n.children.filter((c) => c.side === side);
			if (!kids.length) continue;
			const st = connectorStyle(n, kids[0]);
			const y1 = Math.min(...kids.map((k) => k.y + k.h / 2));
			const y2 = Math.max(...kids.map((k) => k.y + k.h / 2));
			const tipY = n.y + n.h / 2;
			const xEdge = side === "right" ? n.x + n.w : n.x;
			const xKids = side === "right" ? Math.min(...kids.map((k) => k.x)) : Math.max(...kids.map((k) => k.x + k.w));
			const tipX = xEdge + (side === "right" ? 8 : -8);
			const armX = xKids + (side === "right" ? -8 : 8);
			const d = bracePath(tipX, armX, Math.min(y1, tipY - 1), Math.max(y2, tipY + 1), tipY, false);
			layer.path(`br:${n.id}:${side}`, { d, stroke: st.color, "stroke-width": st.width, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
		}
		return;
	}
	const taper = n.kind === "root" && layout.theme.taper && (n.struct === "map" || n.struct === "logic");
	for (const c of n.children) {
		const st = connectorStyle(n, c);
		let d = "";
		const attrs: Record<string, string | number | undefined> = { stroke: st.color, "stroke-width": st.width, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-dasharray": st.dash, class: "xs-line" };
		if (n.struct === "map" || n.struct === "logic") {
			const right = c.side === "right";
			const ex = right ? c.x : c.x + c.w;
			const ey = anchorY(c);
			if (taper) {
				const sx = n.x + n.w / 2;
				const sy = n.y + n.h / 2;
				const w1 = Math.max(5, st.width * 3.2);
				const w2 = Math.max(1.2, st.width * 0.8);
				const mx = sx + (ex - sx) * 0.45;
				d =
					`M${fmt(sx)},${fmt(sy - w1 / 2)} C${fmt(mx)},${fmt(sy - w1 / 2)} ${fmt(mx)},${fmt(ey - w2 / 2)} ${fmt(ex)},${fmt(ey - w2 / 2)} ` +
					`L${fmt(ex)},${fmt(ey + w2 / 2)} C${fmt(mx)},${fmt(ey + w2 / 2)} ${fmt(mx)},${fmt(sy + w1 / 2)} ${fmt(sx)},${fmt(sy + w1 / 2)} Z`;
				layer.path(`c:${c.id}`, { d, fill: st.color, stroke: "none", class: "xs-line" });
				continue;
			}
			const sx = n.kind === "root" ? n.x + n.w / 2 + (right ? n.w / 2 - 2 : -n.w / 2 + 2) : right ? n.x + n.w : n.x;
			const sy = n.style.shape === "underline" ? n.y + n.h : n.y + n.h / 2;
			d = horizontalPath(lc, sx, sy, ex, ey);
		} else if (n.struct === "org") {
			const down = n.vsign > 0;
			const sx = n.x + n.w / 2;
			const sy = down ? n.y + n.h : n.y;
			const ex = c.x + c.w / 2;
			const ey = down ? c.y : c.y + c.h;
			d = verticalPath(lc, sx, sy, ex, ey);
		} else if (n.struct === "tree") {
			const left = n.dir === "left";
			const down = n.vsign > 0;
			const sx = left ? n.x + n.w - 14 : n.x + 14;
			const sy = down ? n.y + n.h : n.y;
			const ex = left ? c.x + c.w : c.x;
			const ey = anchorY(c);
			const r = lc === "straight" || lc === "elbow" ? 0 : 8;
			const dirY = ey > sy ? 1 : -1;
			const dirX = ex > sx ? 1 : -1;
			d = r ? `M${fmt(sx)},${fmt(sy)} L${fmt(sx)},${fmt(ey - dirY * r)} Q${fmt(sx)},${fmt(ey)} ${fmt(sx + dirX * r)},${fmt(ey)} L${fmt(ex)},${fmt(ey)}` : `M${fmt(sx)},${fmt(sy)} L${fmt(sx)},${fmt(ey)} L${fmt(ex)},${fmt(ey)}`;
		}
		attrs.d = d;
		layer.path(`c:${c.id}`, attrs);
	}
}

function horizontalPath(lc: string, sx: number, sy: number, ex: number, ey: number): string {
	const mx = (sx + ex) / 2;
	switch (lc) {
		case "straight":
			return `M${fmt(sx)},${fmt(sy)} L${fmt(ex)},${fmt(ey)}`;
		case "elbow":
			return `M${fmt(sx)},${fmt(sy)} L${fmt(mx)},${fmt(sy)} L${fmt(mx)},${fmt(ey)} L${fmt(ex)},${fmt(ey)}`;
		case "roundedElbow": {
			const r = Math.max(0.01, Math.min(10, Math.abs(ey - sy) / 2, Math.abs(ex - sx) / 4));
			const dy = ey >= sy ? 1 : -1;
			const dx = ex >= sx ? 1 : -1;
			return `M${fmt(sx)},${fmt(sy)} L${fmt(mx - dx * r)},${fmt(sy)} Q${fmt(mx)},${fmt(sy)} ${fmt(mx)},${fmt(sy + dy * r)} L${fmt(mx)},${fmt(ey - dy * r)} Q${fmt(mx)},${fmt(ey)} ${fmt(mx + dx * r)},${fmt(ey)} L${fmt(ex)},${fmt(ey)}`;
		}
		default:
			return `M${fmt(sx)},${fmt(sy)} C${fmt(mx)},${fmt(sy)} ${fmt(mx)},${fmt(ey)} ${fmt(ex)},${fmt(ey)}`;
	}
}

function verticalPath(lc: string, sx: number, sy: number, ex: number, ey: number): string {
	const my = (sy + ey) / 2;
	switch (lc) {
		case "straight":
			return `M${fmt(sx)},${fmt(sy)} L${fmt(ex)},${fmt(ey)}`;
		case "curve":
			return `M${fmt(sx)},${fmt(sy)} C${fmt(sx)},${fmt(my)} ${fmt(ex)},${fmt(my)} ${fmt(ex)},${fmt(ey)}`;
		case "elbow":
			return `M${fmt(sx)},${fmt(sy)} L${fmt(sx)},${fmt(my)} L${fmt(ex)},${fmt(my)} L${fmt(ex)},${fmt(ey)}`;
		default: {
			const r = Math.max(0.01, Math.min(10, Math.abs(ex - sx) / 2, Math.abs(ey - sy) / 4));
			const dy = ey >= sy ? 1 : -1;
			const dx = ex >= sx ? 1 : -1;
			return `M${fmt(sx)},${fmt(sy)} L${fmt(sx)},${fmt(my - dy * r)} Q${fmt(sx)},${fmt(my)} ${fmt(sx + dx * r)},${fmt(my)} L${fmt(ex - dx * r)},${fmt(my)} Q${fmt(ex)},${fmt(my)} ${fmt(ex)},${fmt(my + dy * r)} L${fmt(ex)},${fmt(ey)}`;
		}
	}
}

/** Curly brace. Horizontal=false: vertical brace with tip at (tipX, tip), arms at armX spanning a..b. */
export function bracePath(tipX: number, armX: number, a: number, b: number, tip: number, horizontal: boolean): string {
	const mid = (tipX + armX) / 2;
	const r1 = Math.max(0, Math.min(Math.abs(armX - tipX) / 2, (tip - a) / 2));
	const r2 = Math.max(0, Math.min(Math.abs(armX - tipX) / 2, (b - tip) / 2));
	const P = (u: number, v: number) => (horizontal ? `${fmt(v)},${fmt(u)}` : `${fmt(u)},${fmt(v)}`);
	return (
		`M${P(armX, a)} Q${P(mid, a)} ${P(mid, a + r1)} L${P(mid, tip - r1)} Q${P(mid, tip)} ${P(tipX, tip)} ` +
		`Q${P(mid, tip)} ${P(mid, tip + r2)} L${P(mid, b - r2)} Q${P(mid, b)} ${P(armX, b)}`
	);
}

export function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
	r = Math.max(0, Math.min(r, w / 2, h / 2));
	return (
		`M${fmt(x + r)},${fmt(y)} L${fmt(x + w - r)},${fmt(y)} Q${fmt(x + w)},${fmt(y)} ${fmt(x + w)},${fmt(y + r)} ` +
		`L${fmt(x + w)},${fmt(y + h - r)} Q${fmt(x + w)},${fmt(y + h)} ${fmt(x + w - r)},${fmt(y + h)} ` +
		`L${fmt(x + r)},${fmt(y + h)} Q${fmt(x)},${fmt(y + h)} ${fmt(x)},${fmt(y + h - r)} ` +
		`L${fmt(x)},${fmt(y + r)} Q${fmt(x)},${fmt(y)} ${fmt(x + r)},${fmt(y)} Z`
	);
}

/* ---------------- summaries & boundaries ---------------- */

function drawSummaries(n: LNode, parent: SVGGElement, opts: RenderOptions): void {
	for (const s of n.summaries) {
		const b = s.brace;
		const color = s.node?.branchColor ?? n.branchColor;
		const ab: Box = { x0: n.x + b.x0, y0: n.y + b.y0, x1: n.x + b.x1, y1: n.y + b.y1 };
		let d: string;
		if (s.dir === "right" || s.dir === "left") {
			const tip = (ab.y0 + ab.y1) / 2;
			d = s.dir === "right" ? bracePath(ab.x1, ab.x0, ab.y0, ab.y1, tip, false) : bracePath(ab.x0, ab.x1, ab.y0, ab.y1, tip, false);
		} else {
			const tip = (ab.x0 + ab.x1) / 2;
			d = s.dir === "down" ? bracePath(ab.y1, ab.y0, ab.x0, ab.x1, tip, true) : bracePath(ab.y0, ab.y1, ab.x0, ab.x1, tip, true);
		}
		const g = svgEl("g", { class: "xs-summary" + (opts.selectedSummary === s.data.id ? " is-selected" : ""), "data-summary": s.data.id, "data-owner": n.id }, parent);
		if (opts.interactive) svgEl("path", { d, stroke: "transparent", "stroke-width": 14, fill: "none", class: "xs-hit" }, g);
		svgEl("path", { d, stroke: color, "stroke-width": 1.8, fill: "none", "stroke-linecap": "round", class: "xs-summary-line", "data-key": `s:${s.data.id}` }, g);
	}
}

function drawBoundaries(n: LNode, layout: MapLayout, parent: SVGGElement, opts: RenderOptions): void {
	const th = layout.theme.boundary;
	for (const b of n.boundaries) {
		const x = n.x + b.box.x0;
		const y = n.y + b.box.y0;
		const w = b.box.x1 - b.box.x0;
		const h = b.box.y1 - b.box.y0;
		const props = b.data.style?.properties ?? {};
		const stroke = props["line-color"] ?? th.stroke;
		const fill = props["svg:fill"] ?? th.fill;
		const g = svgEl("g", { class: "xs-boundary" + (opts.selectedBoundary === b.data.id ? " is-selected" : ""), "data-boundary": b.data.id, "data-owner": n.id }, parent);
		const d = roundedRectPath(x, y, w, h, 12);
		svgEl("path", { d, fill, stroke, "stroke-width": th.width, "stroke-dasharray": th.dash ? "6 4" : undefined, class: "xs-boundary-shape", "data-key": `b:${b.data.id}` }, g);
		if (opts.interactive) svgEl("path", { d, fill: "none", stroke: "transparent", "stroke-width": 12, class: "xs-hit xs-boundary-hit" }, g);
		if (b.data.title) {
			const fs = 12;
			const tw = Math.min(textWidth(b.data.title, `600 ${fs}px sans-serif`) + 16, w);
			const tg = translated("g", `bt:${b.data.id}`, x, y, { class: "xs-boundary-title" }, g);
			svgEl("rect", { x: 0, y: 0, width: fmt(tw), height: 20, rx: 8, fill: stroke, class: "xs-boundary-title-bg" }, tg);
			const t = svgEl("text", { x: 8, y: 14, "font-size": fs, "font-weight": 600, fill: th.titleColor }, tg);
			t.textContent = b.data.title;
		}
	}
}

/* ---------------- relationships ---------------- */

function center(n: LNode): Pt {
	return { x: n.x + n.w / 2, y: n.y + n.h / 2 };
}

function clipToBox(n: LNode, from: Pt, toward: Pt): Pt {
	const c = from;
	const dx = toward.x - c.x;
	const dy = toward.y - c.y;
	if (!dx && !dy) return c;
	const hw = n.w / 2 + 3;
	const hh = n.h / 2 + 3;
	const tx = dx ? hw / Math.abs(dx) : Infinity;
	const ty = dy ? hh / Math.abs(dy) : Infinity;
	const t = Math.min(tx, ty);
	return { x: c.x + dx * t, y: c.y + dy * t };
}

export function relGeometry(rel: XRelationship, layout: MapLayout): RelGeometry | null {
	const a = layout.nodes.get(rel.end1Id);
	const b = layout.nodes.get(rel.end2Id);
	if (!a || !b) return null;
	const ca = center(a);
	const cb = center(b);
	const cp0 = rel.controlPoints?.["0"];
	const cp1 = rel.controlPoints?.["1"];
	let c1: Pt;
	let c2: Pt;
	if (cp0 && cp1 && typeof cp0.x === "number" && typeof cp1.x === "number") {
		c1 = { x: ca.x + cp0.x, y: ca.y + cp0.y };
		c2 = { x: cb.x + cp1.x, y: cb.y + cp1.y };
	} else {
		const dx = cb.x - ca.x;
		const dy = cb.y - ca.y;
		const len = Math.hypot(dx, dy) || 1;
		const k = Math.min(120, len * 0.35 + 40);
		const nx = (dy / len) * k;
		const ny = (-dx / len) * k;
		c1 = { x: ca.x + dx * 0.2 + nx, y: ca.y + dy * 0.2 + ny };
		c2 = { x: cb.x - dx * 0.2 + nx, y: cb.y - dy * 0.2 + ny };
	}
	const p1 = clipToBox(a, ca, c1);
	const p2 = clipToBox(b, cb, c2);
	const mid = bezierPoint(p1, c1, c2, p2, 0.5);
	return { p1, p2, c1, c2, mid };
}

export function bezierPoint(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
	const u = 1 - t;
	return {
		x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
		y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
	};
}

function drawRelationship(rel: XRelationship, layout: MapLayout, parent: SVGGElement, opts: RenderOptions): void {
	const geo = relGeometry(rel, layout);
	if (!geo) return;
	const th = layout.theme.relationship;
	const props = rel.style?.properties ?? {};
	const color = props["line-color"] ?? th.color;
	const width = parseFloat(props["line-width"] ?? "") || th.width;
	const dash = (props["line-pattern"] ?? (th.dash ? "dash" : "solid")) === "dash";
	const { p1, p2, c1, c2, mid } = geo;
	const d = `M${fmt(p1.x)},${fmt(p1.y)} C${fmt(c1.x)},${fmt(c1.y)} ${fmt(c2.x)},${fmt(c2.y)} ${fmt(p2.x)},${fmt(p2.y)}`;
	const g = svgEl("g", { class: "xs-relationship" + (opts.selectedRel === rel.id ? " is-selected" : ""), "data-rel": rel.id }, parent);
	if (opts.interactive) svgEl("path", { d, stroke: "transparent", "stroke-width": 14, fill: "none", class: "xs-hit" }, g);
	svgEl("path", { d, stroke: color, "stroke-width": width, fill: "none", "stroke-dasharray": dash ? "7 5" : undefined, "stroke-linecap": "round", class: "xs-rel-line", "data-key": `r:${rel.id}` }, g);
	const ang = Math.atan2(p2.y - c2.y, p2.x - c2.x);
	const al = 11;
	const aw = 5.5;
	const bx = p2.x - Math.cos(ang) * al;
	const by = p2.y - Math.sin(ang) * al;
	const px = -Math.sin(ang) * aw;
	const py = Math.cos(ang) * aw;
	svgEl("path", { d: `M${fmt(p2.x)},${fmt(p2.y)} L${fmt(bx + px)},${fmt(by + py)} L${fmt(bx - px)},${fmt(by - py)} Z`, fill: color, class: "xs-rel-arrow", "data-key": `ra:${rel.id}` }, g);
	const title = rel.title ?? "";
	if (title) {
		const fs = 12.5;
		const tw = textWidth(title, `${fs}px sans-serif`) + 12;
		const tg = translated("g", `rt:${rel.id}`, mid.x, mid.y, { class: "xs-rel-title-group" }, g);
		svgEl("rect", { x: fmt(-tw / 2), y: -10, width: fmt(tw), height: 20, rx: 5, fill: layout.theme.background, opacity: 0.92 }, tg);
		const t = svgEl("text", { x: 0, y: 4.5, "text-anchor": "middle", "font-size": fs, fill: th.textColor, class: "xs-rel-title" }, tg);
		t.textContent = title;
	}
}

/** Builds a standalone SVG of the whole sheet (for export / thumbnails / embeds). */
export function buildStandaloneSvg(layout: MapLayout, sheet: XSheet, options: StandaloneOptions | number = {}): SVGSVGElement {
	const o: StandaloneOptions = typeof options === "number" ? { padding: options } : options;
	const padding = o.padding ?? 40;
	const b = layout.bounds;
	let x0 = b.x0;
	let y0 = b.y0;
	let x1 = b.x1;
	let y1 = b.y1;
	for (const rel of sheet.relationships ?? []) {
		const geo = relGeometry(rel, layout);
		if (!geo) continue;
		for (const p of [geo.c1, geo.c2, geo.mid]) {
			x0 = Math.min(x0, p.x);
			y0 = Math.min(y0, p.y);
			x1 = Math.max(x1, p.x);
			y1 = Math.max(y1, p.y);
		}
	}
	x0 -= padding;
	y0 -= padding;
	x1 += padding;
	y1 += padding;
	const w = x1 - x0;
	const h = y1 - y0;
	const svg = svgEl("svg", { xmlns: "http://www.w3.org/2000/svg", viewBox: `${fmt(x0)} ${fmt(y0)} ${fmt(w)} ${fmt(h)}`, width: fmt(w), height: fmt(h) });
	if (!o.transparent) svgEl("rect", { x: fmt(x0), y: fmt(y0), width: fmt(w), height: fmt(h), fill: layout.theme.background }, svg);
	const g = svgEl("g", {}, svg);
	renderLayout(layout, sheet, g, { interactive: false, collapsedBadges: o.collapsedBadges, toggles: o.toggles, scale: o.scale });
	return svg;
}
