import { type LNode } from "../render/layout";
import { type Pt } from "../render/renderer";
import { fmt } from "../render/svg";
import { MIN_ZOOM, MAX_ZOOM, asElement, isInput, mod, gridSize, clamp } from "./util";
import type { MindMapEditor } from "./editor";

/** Coalesces many view changes (wheel, drag) into one update per frame. */
export function scheduleApply(ed: MindMapEditor): void {
	if (ed.applyQueued) return;
	ed.applyQueued = window.requestAnimationFrame(() => {
		ed.applyQueued = 0;
		ed.applyView();
	});
}

/** Maps with at least this many topics zoom on a cached bitmap and are redrawn sharp when idle. */
export const LIVE_ZOOM_TOPICS = 300;
const LIVE_IDLE_MS = 140;

/** Writes the real viewport transform (the SVG is re-rasterised at the new scale). */
export function commitView(ed: MindMapEditor): void {
	window.clearTimeout(ed.liveTimer);
	ed.liveTimer = 0;
	const { x, y, k } = ed.view;
	// full precision: rounding the scale (e.g. to 0.01) makes the content wobble around the zoom anchor
	ed.viewport.setAttribute("transform", `translate(${x.toFixed(3)},${y.toFixed(3)}) scale(${k.toFixed(6)})`);
	ed.committedView = { x, y, k };
	if (ed.svg.hasClass("is-live")) {
		ed.svg.removeClass("is-live");
		ed.svg.setCssProps({ "--xs-live-transform": "none" });
	}
}

export function applyView(ed: MindMapEditor): void {
	if (!isFinite(ed.view.x) || !isFinite(ed.view.y) || !isFinite(ed.view.k) || ed.view.k <= 0) ed.view = { x: 0, y: 0, k: 1 };
	const { x, y, k } = ed.view;
	const c = ed.committedView;
	const large = (ed.layout?.all.length ?? 0) >= LIVE_ZOOM_TOPICS && !ed.editing;
	if (large && c && Math.abs(k / c.k - 1) > 1e-6) {
		// zooming a big map: scale the already rendered picture (GPU) instead of redrawing
		// every topic each frame; the sharp redraw happens once the zoom pauses
		const s = k / c.k;
		ed.svg.setCssProps({ "--xs-live-transform": `translate(${(x - c.x * s).toFixed(2)}px, ${(y - c.y * s).toFixed(2)}px) scale(${s.toFixed(5)})` });
		ed.svg.addClass("is-live");
		window.clearTimeout(ed.liveTimer);
		ed.liveTimer = window.setTimeout(() => commitView(ed), LIVE_IDLE_MS);
	} else commitView(ed);
	if (ed.zoomLabel && !ed.zoomLabel.hasClass("is-editing")) ed.zoomLabel.setText(`${Math.round(k * 100)}%`);
	// the dot grid follows the canvas; it lives on its own element so updating it does not restyle the map
	if (ed.gridOn) {
		const size = gridSize(k);
		ed.gridEl.setCssProps({ "--xs-grid-size": `${fmt(size)}px`, "--xs-grid-x": `${fmt(mod(x, size))}px`, "--xs-grid-y": `${fmt(mod(y, size))}px` });
	}
	if (ed.editing) ed.positionEditor();
}

/** Moves the view to a target, animated unless motion is reduced. */
export function setView(ed: MindMapEditor, target: { x: number; y: number; k: number }, animate = true, duration = 280): void {
	window.cancelAnimationFrame(ed.viewAnim);
	if (!animate || ed.reducedMotion) {
		ed.view = { ...target };
		ed.zoomTarget = null;
		ed.applyView();
		return;
	}
	const from = { ...ed.view };
	const start = performance.now();
	const step = (now: number) => {
		const p = Math.min(1, (now - start) / duration);
		const e = 1 - Math.pow(1 - p, 3);
		ed.view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
		ed.applyView();
		if (p < 1) ed.viewAnim = window.requestAnimationFrame(step);
		else ed.zoomTarget = null;
	};
	ed.viewAnim = window.requestAnimationFrame(step);
}

export function stopViewAnimation(ed: MindMapEditor): void {
	window.cancelAnimationFrame(ed.viewAnim);
	ed.zoomTarget = null;
}

/** Smooth wheel zoom: successive wheel steps accumulate on the target, not the animated value. */
export function wheelZoom(ed: MindMapEditor, f: number, px: number, py: number, animate = true): void {
	if (!isFinite(f) || f <= 0) return;
	const base = ed.zoomTarget ?? ed.view;
	const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, base.k * f));
	const r = k / base.k;
	const target = { k, x: px - (px - base.x) * r, y: py - (py - base.y) * r };
	if (!animate) {
		ed.stopViewAnimation();
		ed.view = target;
		ed.scheduleApply();
		return;
	}
	window.cancelAnimationFrame(ed.viewAnim);
	ed.zoomTarget = target;
	ed.setView(target, true, 120);
}

/** Zooms to an absolute level (1 = 100%) around the centre of the canvas. */
export function zoomTo(ed: MindMapEditor, k: number): void {
	const rect = ed.canvas.getBoundingClientRect();
	ed.zoomBy(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, k)) / ed.view.k, rect.width / 2, rect.height / 2, true);
}

/** The view that shows the whole map. */
export function fitView(ed: MindMapEditor, maxK = 1.5): { x: number; y: number; k: number } {
	const b = ed.layout.bounds;
	const rect = ed.canvas.getBoundingClientRect();
	const cw = rect.width || 800;
	const ch = rect.height || 600;
	const bw = b.x1 - b.x0 + 120;
	const bh = b.y1 - b.y0 + 140;
	const k = Math.max(0.1, Math.min(maxK, cw / bw, ch / bh));
	return { k, x: cw / 2 - ((b.x0 + b.x1) / 2) * k, y: ch / 2 - ((b.y0 + b.y1) / 2) * k };
}

export function fit(ed: MindMapEditor, maxK = 1.5, animate = true): void {
	ed.setView(fitView(ed, maxK), animate);
}

export function centerRoot(ed: MindMapEditor): void {
	const rect = ed.canvas.getBoundingClientRect();
	ed.setView({ k: ed.view.k, x: rect.width / 2, y: rect.height / 2 });
}

export function zoomBy(ed: MindMapEditor, f: number, cx?: number, cy?: number, animate = false): void {
	const rect = ed.canvas.getBoundingClientRect();
	const px = cx ?? rect.width / 2;
	const py = cy ?? rect.height / 2;
	const base = ed.view;
	const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, base.k * f));
	const r = k / base.k;
	ed.setView({ k, x: px - (px - base.x) * r, y: py - (py - base.y) * r }, animate);
}

export function toMap(ed: MindMapEditor, clientX: number, clientY: number): Pt {
	const rect = ed.canvas.getBoundingClientRect();
	return { x: (clientX - rect.left - ed.view.x) / ed.view.k, y: (clientY - rect.top - ed.view.y) / ed.view.k };
}

export function ensureVisible(ed: MindMapEditor, id: string): void {
	const n = ed.layout.nodes.get(id);
	if (!n) return;
	const rect = ed.canvas.getBoundingClientRect();
	const { k } = ed.view;
	const x0 = n.x * k + ed.view.x;
	const y0 = n.y * k + ed.view.y;
	const x1 = x0 + n.w * k;
	const y1 = y0 + n.h * k;
	const m = 48;
	let { x, y } = ed.view;
	if (x0 < m) x += m - x0;
	else if (x1 > rect.width - m) x -= Math.min(x1 - (rect.width - m), x0 - m);
	if (y0 < m + 40) y += m + 40 - y0;
	else if (y1 > rect.height - m) y -= Math.min(y1 - (rect.height - m), y0 - m);
	if (x !== ed.view.x || y !== ed.view.y) ed.setView({ x, y, k });
}

/** Topmost topic at a map point (with optional padding), using the layout rather than the DOM. */
export function topicAt(ed: MindMapEditor, p: Pt, pad = 0, except?: ReadonlySet<LNode>): LNode | null {
	let hit: LNode | null = null;
	for (const n of ed.layout.all) {
		if (p.x >= n.x - pad && p.x <= n.x + n.w + pad && p.y >= n.y - pad && p.y <= n.y + n.h + pad && !except?.has(n)) hit = n;
	}
	return hit;
}

export function editZoom(ed: MindMapEditor): void {
	const label = ed.zoomLabel;
	if (!label || label.hasClass("is-editing")) return;
	label.addClass("is-editing");
	label.empty();
	const input = label.createEl("input", { type: "text", cls: "xs-zoom-input", value: String(Math.round(ed.view.k * 100)) });
	let done = false;
	const finish = (apply: boolean) => {
		if (done) return;
		done = true;
		const v = parseFloat(input.value.replace(/[^\d.]/g, ""));
		label.removeClass("is-editing");
		label.empty();
		if (apply && !isNaN(v) && v > 0) ed.zoomTo(v / 100);
		label.setText(`${Math.round((ed.zoomTarget ?? ed.view).k * 100)}%`);
		ed.focus();
	};
	input.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Enter") {
			e.preventDefault();
			finish(true);
		} else if (e.key === "Escape") {
			e.preventDefault();
			finish(false);
		} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			e.preventDefault();
			const v = parseFloat(input.value) || 100;
			input.value = String(Math.max(10, Math.min(400, Math.round(v / 10) * 10 + (e.key === "ArrowUp" ? 10 : -10))));
		}
	});
	input.addEventListener("blur", () => finish(true));
	input.focus();
	input.select();
}

export function onWheel(ed: MindMapEditor, e: WheelEvent): void {
	if (isInput(e.target) && !(e.target as HTMLElement).closest(".xs-inline-editor")) return;
	if (asElement(e.target)?.closest(".xs-outline, .xs-search")) return;
	if (ed.isChrome(e.target) && !(e.ctrlKey || e.metaKey)) return;
	e.preventDefault();
	const rect = ed.canvas.getBoundingClientRect();
	if (e.ctrlKey || e.metaKey) {
		// Wheel deltas differ a lot between devices (100, 120, 133.33… per notch on Windows depending on
		// display scaling, 3 "lines" in some setups, many small events on hi-res wheels), so normalise
		// them to pixels and scale the zoom by distance, capped per event.
		let dy = e.deltaY;
		if (e.deltaMode === 1) dy *= 40;
		else if (e.deltaMode === 2) dy *= 400;
		if (!isFinite(dy) || dy === 0) return;
		const stepPct = Math.max(1, Math.min(25, ed.host.zoomStep() || 6));
		const maxLog = Math.log(1 + stepPct / 100);
		const pinch = e.ctrlKey && !ed.modifierDown;
		// a real Ctrl/⌘ + wheel: one notch (~100px) = one step; a trackpad pinch: continuous
		const logF = pinch ? clamp(-dy * 0.01, -maxLog, maxLog) : clamp((-dy / 100) * maxLog, -maxLog, maxLog);
		ed.wheelZoom(Math.exp(logF), e.clientX - rect.left, e.clientY - rect.top, !pinch);
	} else {
		ed.stopViewAnimation();
		const m = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
		ed.view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * m;
		ed.view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * m;
		ed.scheduleApply();
	}
}
