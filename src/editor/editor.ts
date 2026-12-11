import { App, Component, Menu, Notice, Platform, setIcon } from "obsidian";
import type { XRelationship, XSheet, XTopic, XWorkbook } from "../model/types";
import { childList, cleanupChildren, cloneWithNewIds, newId, newTopic, peekChildren, plainNote, setPlainNote, TopicIndex, walk, formatRange } from "../model/tree";
import { createSheet } from "../model/xmind-io";
import { layoutSheet, STRUCTURES, getSheetFlag, setSheetFlag, type LNode, type MapLayout, type SheetFlag } from "../render/layout";
import { renderLayout, relGeometry, buildStandaloneSvg, translated, topicRadius, type Pt } from "../render/renderer";
import { buildXMindTheme, getTheme, THEMES, THEME_PREFIX } from "../render/themes";
import { svgEl, fmt } from "../render/svg";
import { t, themeName, structureName } from "../i18n";
import { addBoundary, addSummary, insertAttached, outlineToTopics, pruneRelationships, removeTopic, sheetToMarkdown, topicsToOutline, getRightNumber, setRightNumber } from "./ops";
import { confirmAction, editNote, linkModal, promptText } from "./modals";
import { bytesToDataUrl, mimeFor, svgToPng, svgToString } from "./export";
import { FormatPanel } from "./panel";

export interface EditorHost {
	app: App;
	onChange(): void;
	openHref(href: string): void;
	pickNoteLink(): Promise<string | null>;
	pickVaultImage(): Promise<{ bytes: Uint8Array; name: string } | null>;
	exportFile(name: string, data: string | Uint8Array): Promise<string>;
	createNote(name: string, content: string): Promise<void>;
	baseName(): string;
	showPanel: boolean;
	defaultTheme: string;
	/** "right": right-drag pans and left-drag box-selects; "left": left-drag pans and Shift+left-drag box-selects. */
	panMode(): "right" | "left";
	/** Zoom change per mouse-wheel notch, in percent. */
	zoomStep(): number;
	showGrid(): boolean;
	setShowGrid(on: boolean): void;
	autoMaxWidth: number;
	panelWidth: number;
	onPanelResize(width: number): void;
}

interface Snapshot {
	sheets: string;
	sheetIdx: number;
	sel: string[];
}

type DragMode =
	| { kind: "none" }
	| { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean; clear: boolean; button: number; target: EventTarget | null }
	| { kind: "marquee"; sx: number; sy: number; moved: boolean; base: Set<string>; clear: boolean }
	| { kind: "topic"; id: string; sx: number; sy: number; moved: boolean; collapseSel: boolean; toggle: string | null; icon: string | null; clone: SVGGElement | null }
	| { kind: "cp"; relId: string; cp: "0" | "1"; snap: Snapshot; moved: boolean }
	| { kind: "resize"; id: string; sx: number; startW: number; sign: number; snap: Snapshot; moved: boolean }
	| { kind: "imgResize"; id: string; sx: number; sy: number; startW: number; ratio: number; factor: number; snap: Snapshot; moved: boolean }
	| { kind: "pinch"; d0: number; k0: number; cx: number; cy: number };

interface DropTarget {
	id: string | null;
	mode: "child" | "before" | "after" | "float";
	x: number;
	y: number;
}

interface Hit {
	topic?: string;
	toggle?: string;
	icon?: string;
	rel?: string;
	cp?: "0" | "1";
	resize?: string;
	imgResize?: string;
	boundary?: { owner: string; id: string };
	summary?: { owner: string; id: string };
}

const EASE = "cubic-bezier(0.22, 0.8, 0.24, 1)";
const SUPPORTS_D = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("d", 'path("M0 0")');
const DOUBLE_MS = 420;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;

export class MindMapEditor extends Component {
	readonly el: HTMLElement;
	private toolbar: HTMLElement;
	private zoomBar: HTMLElement;
	private canvas: HTMLElement;
	private svg: SVGSVGElement;
	private viewport: SVGGElement;
	private exitLayer: SVGGElement;
	private content: SVGGElement;
	private selLayer: SVGGElement;
	private dragLayer: SVGGElement;
	private overlay: HTMLElement;
	private sheetBar: HTMLElement;
	private hintEl: HTMLElement;
	private zoomLabel: HTMLElement | null = null;
	panel: FormatPanel;

	wb!: XWorkbook;
	sheetIdx = 0;
	layout!: MapLayout;
	sel = new Set<string>();
	selRel: string | null = null;
	selBoundary: { owner: string; id: string } | null = null;
	selSummary: { owner: string; id: string } | null = null;

	private view = { x: 0, y: 0, k: 1 };
	private viewAnim = 0;
	private views = new Map<string, { x: number; y: number; k: number }>();
	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	private editing: { id: string; ta: HTMLTextAreaElement; original: string; snap: Snapshot } | null = null;
	private relFrom: string | null = null;
	private drag: DragMode = { kind: "none" };
	private pointers = new Map<number, { x: number; y: number }>();
	private imageUrls = new Map<string, string>();
	private clipboard: { text: string; topics: XTopic[] } | null = null;
	private lastDown: { t: number; x: number; y: number; key: string } | null = null;
	private reducedMotion = false;
	private zoomTarget: { x: number; y: number; k: number } | null = null;
	private layoutSheetId: string | null = null;
	/** Whether Ctrl/⌘ is physically held (a trackpad pinch sends ctrlKey without it). */
	private modifierDown = false;
	private applyQueued = 0;
	private gridEl: HTMLElement;
	private suppressMenuUntil = 0;

	constructor(parent: HTMLElement, readonly host: EditorHost) {
		super();
		this.el = parent.createDiv({ cls: "xs-editor" });
		const body = this.el.createDiv({ cls: "xs-body" });
		this.canvas = body.createDiv({ cls: "xs-canvas", attr: { tabindex: "0" } });
		this.gridEl = this.canvas.createDiv({ cls: "xs-grid" });
		this.svg = svgEl("svg", { class: "xs-svg" }, this.canvas);
		this.viewport = svgEl("g", { class: "xs-viewport" }, this.svg);
		this.exitLayer = svgEl("g", { class: "xs-exit-layer" }, this.viewport);
		this.content = svgEl("g", { class: "xs-content" }, this.viewport);
		this.selLayer = svgEl("g", { class: "xs-selection-layer" }, this.viewport);
		this.dragLayer = svgEl("g", { class: "xs-drag-layer" }, this.viewport);
		this.overlay = this.canvas.createDiv({ cls: "xs-overlay" });
		this.hintEl = this.canvas.createDiv({ cls: "xs-hint" });
		this.toolbar = this.canvas.createDiv({ cls: "xs-toolbar" });
		this.zoomBar = this.canvas.createDiv({ cls: "xs-zoombar" });
		this.panel = new FormatPanel(this, body);
		this.panel.setVisible(host.showPanel && !Platform.isPhone, false);
		this.sheetBar = this.el.createDiv({ cls: "xs-sheetbar" });
		this.buildToolbar();
		this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
		this.applyGrid();
	}

	onload(): void {
		const c = this.canvas;
		this.registerDomEvent(c, "pointerdown", (e) => this.onPointerDown(e));
		this.registerDomEvent(c, "pointermove", (e) => this.onPointerMove(e));
		this.registerDomEvent(c, "pointerup", (e) => this.onPointerUp(e));
		this.registerDomEvent(c, "pointercancel", (e) => this.onPointerUp(e));
		this.registerDomEvent(c, "dblclick", (e) => e.preventDefault());
		this.registerDomEvent(c, "mousedown", (e) => {
			if (e.button === 1) e.preventDefault(); // no autoscroll / paste on middle click
		});
		this.registerDomEvent(c, "contextmenu", (e) => this.onContextMenu(e));
		this.registerDomEvent(c, "wheel", (e) => this.onWheel(e), { passive: false });
		this.registerDomEvent(c, "keydown", (e) => this.onKeyDown(e));
		const win = c.ownerDocument.defaultView ?? window;
		const trackMods = (e: KeyboardEvent) => (this.modifierDown = e.ctrlKey || e.metaKey);
		this.registerDomEvent(win, "keydown", trackMods, true);
		this.registerDomEvent(win, "keyup", trackMods, true);
		this.registerDomEvent(win, "blur", () => (this.modifierDown = false));
		// clipboard events target <body> when a non-editable element has focus, so listen on the document
		const doc = c.ownerDocument;
		const mine = () => doc.activeElement === c;
		this.registerDomEvent(doc, "copy", (e) => mine() && this.onCopy(e, false));
		this.registerDomEvent(doc, "cut", (e) => mine() && this.onCopy(e, true));
		this.registerDomEvent(doc, "paste", (e) => mine() && this.onPaste(e));
		this.registerDomEvent(c, "dragover", (e) => e.preventDefault());
		this.registerDomEvent(c, "drop", (e) => this.onFileDrop(e));
		const ro = new ResizeObserver(() => this.applyView());
		ro.observe(c);
		this.register(() => ro.disconnect());
	}

	onunload(): void {
		cancelAnimationFrame(this.viewAnim);
		cancelAnimationFrame(this.applyQueued);
		for (const url of this.imageUrls.values()) URL.revokeObjectURL(url);
		this.imageUrls.clear();
		this.el.remove();
	}

	/* ================================================================ */
	/* loading                                                           */
	/* ================================================================ */

	loadWorkbook(wb: XWorkbook, keepView = false): void {
		for (const url of this.imageUrls.values()) URL.revokeObjectURL(url);
		this.imageUrls.clear();
		this.wb = wb;
		if (this.sheetIdx >= wb.sheets.length) this.sheetIdx = 0;
		if (!keepView) {
			this.undoStack = [];
			this.redoStack = [];
			this.sel.clear();
		}
		this.cancelEdit();
		this.relayout(keepView);
		if (!keepView) {
			this.fit(1, false);
			this.fadeInContent();
		}
		this.renderSheetBar();
		this.panel.refresh();
	}

	get sheet(): XSheet {
		return this.wb.sheets[this.sheetIdx];
	}

	focus(): void {
		this.canvas.focus({ preventScroll: true });
	}

	/* ================================================================ */
	/* rendering                                                         */
	/* ================================================================ */

	resolveImage = (src: string): string | null => {
		if (src.startsWith("xap:")) {
			const path = src.slice(4);
			const cached = this.imageUrls.get(path);
			if (cached) return cached;
			const bytes = this.wb.files.get(path);
			if (!bytes) return null;
			const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mimeFor(path) }));
			this.imageUrls.set(path, url);
			return url;
		}
		if (/^(https?:|data:)/.test(src)) return src;
		return null;
	};

	private resolveImageData = (src: string): string | null => {
		if (src.startsWith("xap:")) {
			const path = src.slice(4);
			const bytes = this.wb.files.get(path);
			return bytes ? bytesToDataUrl(bytes, mimeFor(path)) : null;
		}
		if (src.startsWith("data:")) return src;
		return null;
	};

	private layoutOptions() {
		return { resolveImage: this.resolveImage, autoMaxWidth: this.host.autoMaxWidth };
	}

	/** Recomputes the layout and redraws; animates topics from their previous positions. */
	relayout(animate: boolean | "fast" = true): void {
		const prev = this.layout;
		// never animate between two different sheets: their contents are unrelated
		const prevSheet = this.layoutSheetId;
		const sameSheet = prevSheet === this.sheet.id;
		let fitAfter = false;
		if (!sameSheet) {
			animate = false;
			this.stopTransitions();
			this.stopViewAnimation();
			// each sheet keeps its own view; a sheet seen for the first time is fitted
			if (prevSheet) {
				this.views.set(prevSheet, { ...this.view });
				const v = this.views.get(this.sheet.id);
				if (v) this.view = { ...v };
				else fitAfter = true;
			}
		}
		this.layoutSheetId = this.sheet.id;
		this.layout = layoutSheet(this.sheet, this.layoutOptions());
		for (const id of [...this.sel]) if (!this.layout.nodes.has(id)) this.sel.delete(id);
		if (this.selRel && !this.sheet.relationships?.some((r) => r.id === this.selRel)) this.selRel = null;
		this.paint(animate && prev ? { prev, fast: animate === "fast" } : null);
		if (fitAfter) this.fit(1, false);
	}

	/** Ends running topic transitions immediately (e.g. when the sheet changes). */
	private stopTransitions(): void {
		this.exitLayer.empty();
		for (const el of Array.from(this.content.querySelectorAll("[data-key]"))) for (const a of el.getAnimations()) a.cancel();
		this.content.getAnimations().forEach((a) => a.cancel());
	}

	/** Full redraw of the current layout. */
	paint(anim: { prev: MapLayout; fast: boolean } | null = null): void {
		const canAnimate = !!anim && !this.reducedMotion && this.layout.all.length < 900;
		const oldKeyed = new Map<string, Element>();
		if (canAnimate) {
			this.content.querySelectorAll("[data-key]").forEach((el) => oldKeyed.set(el.getAttribute("data-key") as string, el));
			this.selLayer.querySelectorAll("[data-key]").forEach((el) => oldKeyed.set(el.getAttribute("data-key") as string, el));
		}
		renderLayout(this.layout, this.sheet, this.content, {
			interactive: true,
			selectedRel: this.selRel,
			selectedBoundary: this.selBoundary?.id ?? null,
			selectedSummary: this.selSummary?.id ?? null,
			editingId: this.editing?.id ?? null,
		});
		this.paintSelection();
		this.canvas.setCssProps({ "--xs-map-bg": this.layout.theme.background });
		this.el.toggleClass("xs-dark-map", isDarkColor(this.layout.theme.background));
		this.applyView();
		this.updateToolbarState();
		if (canAnimate && anim) this.animateTransition(anim.prev, oldKeyed, anim.fast ? 140 : 260);
	}

	/** Redraws only selection rings, handles and selected states. */
	paintSelection(): void {
		const layer = this.selLayer;
		layer.empty();
		const editingId = this.editing?.id ?? null;
		this.content.querySelectorAll(".xs-topic.is-selected").forEach((el) => el.removeClass("is-selected"));
		for (const id of this.sel) {
			const n = this.layout.nodes.get(id);
			if (!n) continue;
			this.content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`)?.addClass("is-selected");
			const g = translated("g", `sel:${id}`, n.x, n.y, { class: "xs-sel" + (id === editingId ? " is-editing" : "") }, layer);
			const r = topicRadius(n) + 1;
			svgEl("rect", { x: -6, y: -6, width: fmt(n.w + 12), height: fmt(n.h + 12), rx: fmt(r + 2), class: "xs-sel-glow" }, g);
			svgEl("rect", { x: -4, y: -4, width: fmt(n.w + 8), height: fmt(n.h + 8), rx: fmt(r), class: "xs-sel-ring" }, g);
		}
		// width handle for a single selected topic
		const only = this.sel.size === 1 ? this.layout.nodes.get([...this.sel][0]) : undefined;
		if (only && only.id !== editingId) {
			const left = this.handleOnLeft(only);
			const hx = left ? only.x - 4 : only.x + only.w + 4;
			const hg = translated("g", `rh:${only.id}`, hx, only.y + only.h / 2, { class: "xs-resize" + (only.fixedWidth ? " is-fixed" : ""), "data-resize": only.id }, layer);
			svgEl("rect", { x: -7, y: -14, width: 14, height: 28, fill: "transparent" }, hg);
			svgEl("rect", { x: -2.5, y: -10, width: 5, height: 20, rx: 2.5, class: "xs-resize-grip" }, hg);
			const tip = svgEl("title", {}, hg);
			tip.textContent = t().resizeHint;
		}
		// image frame and corner handle for a single selected topic with an image
		if (only?.image && only.id !== editingId) {
			const im = only.image;
			const ig = translated("g", `ih:${only.id}`, only.x + im.x, only.y + im.y, { class: "xs-img-handle-group" }, layer);
			svgEl("rect", { x: -1.5, y: -1.5, width: fmt(im.w + 3), height: fmt(im.h + 3), rx: 3, class: "xs-img-frame" }, ig);
			const hg = svgEl("g", { class: "xs-img-resize", "data-img-resize": only.id, transform: `translate(${fmt(im.w)},${fmt(im.h)})` }, ig);
			svgEl("rect", { x: -9, y: -9, width: 18, height: 18, fill: "transparent" }, hg);
			svgEl("rect", { x: -5, y: -5, width: 10, height: 10, rx: 2.5, class: "xs-img-grip" }, hg);
			const tip = svgEl("title", {}, hg);
			tip.textContent = t().imageResizeHint;
		}
		// relationship control points
		const rel = this.selRel ? this.sheet.relationships?.find((r) => r.id === this.selRel) : undefined;
		const geo = rel ? relGeometry(rel, this.layout) : null;
		if (rel && geo) {
			const g = svgEl("g", { class: "xs-cp-group", "data-rel": rel.id }, layer);
			svgEl("path", { d: `M${fmt(geo.p1.x)},${fmt(geo.p1.y)} L${fmt(geo.c1.x)},${fmt(geo.c1.y)} M${fmt(geo.p2.x)},${fmt(geo.p2.y)} L${fmt(geo.c2.x)},${fmt(geo.c2.y)}`, class: "xs-cp-line" }, g);
			svgEl("circle", { cx: fmt(geo.c1.x), cy: fmt(geo.c1.y), r: 6, class: "xs-cp", "data-cp": "0" }, g);
			svgEl("circle", { cx: fmt(geo.c2.x), cy: fmt(geo.c2.y), r: 6, class: "xs-cp", "data-cp": "1" }, g);
		}
		const toggleSel = (selector: string, attr: string, id: string | null) => {
			this.content.querySelectorAll(selector).forEach((el) => el.toggleClass("is-selected", !!id && el.getAttribute(attr) === id));
		};
		toggleSel(".xs-relationship", "data-rel", this.selRel);
		toggleSel(".xs-boundary", "data-boundary", this.selBoundary?.id ?? null);
		toggleSel(".xs-summary", "data-summary", this.selSummary?.id ?? null);
		this.updateToolbarState();
	}

	private handleOnLeft(n: LNode): boolean {
		return n.side === "left" || (n.parent?.struct === "tree" && n.parent.dir === "left");
	}

	/**
	 * FLIP-style transition between two renders. Topics that appear or disappear are
	 * animated level by level: expanding shows one level, then the next; collapsing
	 * folds the deepest level first and works back up.
	 */
	private animateTransition(prev: MapLayout, oldKeyed: Map<string, Element>, duration: number): void {
		const fast = duration < 200;
		const levelDur = fast ? duration : 230;
		const S0 = 0.2;
		const newEls = [...Array.from(this.content.querySelectorAll("[data-key]")), ...Array.from(this.selLayer.querySelectorAll("[data-key]"))];

		// ---- appearing topics: depth below the nearest topic that already existed ----
		const spawn = new Map<string, { depth: number; cx: number; cy: number }>();
		const spawnOf = (id: string): { depth: number; cx: number; cy: number } | null => {
			if (prev.nodes.has(id)) return null;
			const hit = spawn.get(id);
			if (hit) return hit;
			const n = this.layout.nodes.get(id);
			const p = n?.parent;
			if (!n || !p) return null;
			let info: { depth: number; cx: number; cy: number };
			const old = prev.nodes.get(p.id);
			if (old) info = { depth: 1, cx: old.x + old.w / 2, cy: old.y + old.h / 2 };
			else {
				const ps = spawnOf(p.id);
				info = { depth: (ps?.depth ?? 0) + 1, cx: p.x + p.w / 2, cy: p.y + p.h / 2 };
			}
			spawn.set(id, info);
			return info;
		};
		for (const n of this.layout.all) spawnOf(n.id);

		// ---- disappearing topics: depth below the nearest surviving ancestor ----
		const exit = new Map<string, { depth: number; cx: number; cy: number }>();
		const exitOf = (id: string): { depth: number; cx: number; cy: number } | null => {
			if (this.layout.nodes.has(id)) return null;
			const hit = exit.get(id);
			if (hit) return hit;
			const o = prev.nodes.get(id);
			const p = o?.parent;
			if (!o || !p) return null;
			let info: { depth: number; cx: number; cy: number };
			const now = this.layout.nodes.get(p.id);
			if (now) info = { depth: 1, cx: now.x + now.w / 2, cy: now.y + now.h / 2 };
			else {
				const pe = exitOf(p.id);
				// fold into the parent while it is still visible, at its old place
				info = { depth: (pe?.depth ?? 0) + 1, cx: p.x + p.w / 2, cy: p.y + p.h / 2 };
			}
			exit.set(id, info);
			return info;
		};
		for (const n of prev.all) exitOf(n.id);

		const maxSpawn = Math.max(0, ...[...spawn.values()].map((v) => v.depth));
		const maxExit = Math.max(0, ...[...exit.values()].map((v) => v.depth));
		const depthMax = Math.max(maxSpawn, maxExit, 1);
		const step = fast ? 0 : Math.min(150, 560 / depthMax);
		const exitDelay = (depth: number) => (maxExit - depth) * step;
		const exitSpan = maxExit ? (maxExit - 1) * step + levelDur * 0.55 : 0;
		const moveDelay = maxExit > 1 ? (maxExit - 1) * step : 0;
		const spawnDelay = (depth: number) => (depth - 1) * step;
		const spawnSpan = maxSpawn ? (maxSpawn - 1) * step + levelDur * 0.6 : 0;
		const timing = (delay: number, dur = duration): KeyframeAnimationOptions => ({ duration: dur, delay, easing: EASE, fill: delay ? "backwards" : "none" });

		const seen = new Set<string>();
		for (const el of newEls) {
			const key = el.getAttribute("data-key") as string;
			seen.add(key);
			const old = oldKeyed.get(key);
			if (el.hasAttribute("data-tx")) {
				const nx = parseFloat(el.getAttribute("data-tx") as string);
				const ny = parseFloat(el.getAttribute("data-ty") as string);
				if (old?.hasAttribute("data-tx")) {
					const ox = parseFloat(old.getAttribute("data-tx") as string);
					const oy = parseFloat(old.getAttribute("data-ty") as string);
					if (Math.abs(ox - nx) > 0.5 || Math.abs(oy - ny) > 0.5) {
						el.animate([{ transform: `translate(${ox}px, ${oy}px)` }, { transform: `translate(${nx}px, ${ny}px)` }], timing(moveDelay));
					}
				} else if (key.startsWith("t:")) {
					const n = this.layout.nodes.get(key.slice(2));
					if (!n) continue;
					const sp = spawn.get(n.id);
					const c = sp ?? { cx: nx + n.w / 2, cy: ny + n.h / 2, depth: 1 };
					const from = `translate(${c.cx - (n.w * S0) / 2}px, ${c.cy - (n.h * S0) / 2}px) scale(${S0})`;
					el.animate(
						[
							{ transform: from, opacity: 0 },
							{ opacity: 1, offset: 0.5 },
							{ transform: `translate(${nx}px, ${ny}px) scale(1)`, opacity: 1 },
						],
						timing(spawnDelay(c.depth), levelDur),
					);
				} else if (!key.startsWith("sel:") && !key.startsWith("rh:") && !key.startsWith("ih:")) {
					el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnSpan + moveDelay, 200));
				}
			} else {
				const nd = el.getAttribute("d") ?? "";
				const od = old?.getAttribute("d");
				if (od && od !== nd) {
					if (SUPPORTS_D && commands(od) === commands(nd)) el.animate([{ d: `path("${od}")` }, { d: `path("${nd}")` }], timing(moveDelay));
				} else if (!od) {
					const sp = key.startsWith("c:") ? spawn.get(key.slice(2)) : undefined;
					if (sp && SUPPORTS_D) {
						el.animate([{ d: `path("${collapsePath(nd)}")`, opacity: 0 }, { opacity: 1, offset: 0.25 }, { d: `path("${nd}")`, opacity: 1 }], timing(spawnDelay(sp.depth), levelDur));
					} else if (sp) {
						el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnDelay(sp.depth) + levelDur * 0.4, levelDur));
					} else {
						el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnSpan + moveDelay, 220));
					}
				}
			}
		}

		// ---- exits ----
		for (const [key, el] of oldKeyed) {
			if (seen.has(key)) continue;
			const exitOpts = (delay: number, dur: number): KeyframeAnimationOptions => ({ duration: dur, delay, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "both" });
			if (key.startsWith("t:")) {
				const id = key.slice(2);
				const on = prev.nodes.get(id);
				const info = exit.get(id);
				const ox = parseFloat(el.getAttribute("data-tx") ?? "0");
				const oy = parseFloat(el.getAttribute("data-ty") ?? "0");
				const w = on?.w ?? 0;
				const h = on?.h ?? 0;
				const cx = info ? info.cx : ox + w / 2;
				const cy = info ? info.cy : oy + h / 2;
				this.exitLayer.appendChild(el);
				const a = el.animate(
					[
						{ transform: `translate(${ox}px, ${oy}px) scale(1)`, opacity: 1 },
						{ opacity: 0.9, offset: 0.4 },
						{ transform: `translate(${cx - (w * S0) / 2}px, ${cy - (h * S0) / 2}px) scale(${S0})`, opacity: 0 },
					],
					exitOpts(info ? exitDelay(info.depth) : 0, levelDur),
				);
				a.onfinish = () => el.remove();
			} else if (key.startsWith("c:")) {
				const info = exit.get(key.slice(2));
				const d0 = el.getAttribute("d") ?? "";
				this.exitLayer.appendChild(el);
				const delay = info ? exitDelay(info.depth) : 0;
				const a = SUPPORTS_D
					? el.animate([{ d: `path("${d0}")`, opacity: 1 }, { opacity: 0.8, offset: 0.55 }, { d: `path("${collapsePath(d0)}")`, opacity: 0 }], exitOpts(delay, levelDur))
					: el.animate([{ opacity: 1 }, { opacity: 0 }], exitOpts(delay, levelDur * 0.8));
				a.onfinish = () => el.remove();
			} else if (key.startsWith("b:") || key.startsWith("s:") || key.startsWith("r:") || key.startsWith("ra:")) {
				this.exitLayer.appendChild(el);
				const a = el.animate([{ opacity: 1 }, { opacity: 0 }], exitOpts(0, Math.max(160, exitSpan * 0.5)));
				a.onfinish = () => el.remove();
			}
		}
	}

	private fadeInContent(): void {
		if (this.reducedMotion) return;
		this.content.animate([{ opacity: 0, transform: "scale(0.985)" }, { opacity: 1, transform: "scale(1)" }], { duration: 280, easing: EASE });
	}

	/** Coalesces many view changes (wheel, drag) into one update per frame. */
	private scheduleApply(): void {
		if (this.applyQueued) return;
		this.applyQueued = requestAnimationFrame(() => {
			this.applyQueued = 0;
			this.applyView();
		});
	}

	private applyView(): void {
		if (!isFinite(this.view.x) || !isFinite(this.view.y) || !isFinite(this.view.k) || this.view.k <= 0) this.view = { x: 0, y: 0, k: 1 };
		const { x, y, k } = this.view;
		// full precision: rounding the scale (e.g. to 0.01) makes the content wobble around the zoom anchor
		this.viewport.setAttribute("transform", `translate(${x.toFixed(3)},${y.toFixed(3)}) scale(${k.toFixed(6)})`);
		if (this.zoomLabel && !this.zoomLabel.hasClass("is-editing")) this.zoomLabel.setText(`${Math.round(k * 100)}%`);
		// the dot grid follows the canvas; it lives on its own element so updating it does not restyle the map
		if (this.gridEl.isShown()) {
			const size = gridSize(k);
			this.gridEl.setCssProps({ "background-size": `${fmt(size)}px ${fmt(size)}px`, "background-position": `${fmt(mod(x, size))}px ${fmt(mod(y, size))}px` });
		}
		if (this.editing) this.positionEditor();
	}

	/** Moves the view to a target, animated unless motion is reduced. */
	private setView(target: { x: number; y: number; k: number }, animate = true, duration = 280): void {
		cancelAnimationFrame(this.viewAnim);
		if (!animate || this.reducedMotion) {
			this.view = { ...target };
			this.zoomTarget = null;
			this.applyView();
			return;
		}
		const from = { ...this.view };
		const start = performance.now();
		const step = (now: number) => {
			const p = Math.min(1, (now - start) / duration);
			const e = 1 - Math.pow(1 - p, 3);
			this.view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
			this.applyView();
			if (p < 1) this.viewAnim = requestAnimationFrame(step);
			else this.zoomTarget = null;
		};
		this.viewAnim = requestAnimationFrame(step);
	}

	private stopViewAnimation(): void {
		cancelAnimationFrame(this.viewAnim);
		this.zoomTarget = null;
	}

	/** Smooth wheel zoom: successive wheel steps accumulate on the target, not the animated value. */
	private wheelZoom(f: number, px: number, py: number, animate = true): void {
		if (!isFinite(f) || f <= 0) return;
		const base = this.zoomTarget ?? this.view;
		const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, base.k * f));
		const r = k / base.k;
		const target = { k, x: px - (px - base.x) * r, y: py - (py - base.y) * r };
		if (!animate) {
			this.stopViewAnimation();
			this.view = target;
			this.scheduleApply();
			return;
		}
		cancelAnimationFrame(this.viewAnim);
		this.zoomTarget = target;
		this.setView(target, true, 120);
	}

	/** Zooms to an absolute level (1 = 100%) around the centre of the canvas. */
	zoomTo(k: number): void {
		const rect = this.canvas.getBoundingClientRect();
		this.zoomBy(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, k)) / this.view.k, rect.width / 2, rect.height / 2, true);
	}

	fit(maxK = 1.5, animate = true): void {
		const b = this.layout.bounds;
		const rect = this.canvas.getBoundingClientRect();
		const cw = rect.width || 800;
		const ch = rect.height || 600;
		const bw = b.x1 - b.x0 + 120;
		const bh = b.y1 - b.y0 + 140;
		const k = Math.max(0.1, Math.min(maxK, cw / bw, ch / bh));
		this.setView({ k, x: cw / 2 - ((b.x0 + b.x1) / 2) * k, y: ch / 2 - ((b.y0 + b.y1) / 2) * k }, animate);
	}

	centerRoot(): void {
		const rect = this.canvas.getBoundingClientRect();
		this.setView({ k: this.view.k, x: rect.width / 2, y: rect.height / 2 });
	}

	zoomBy(f: number, cx?: number, cy?: number, animate = false): void {
		const rect = this.canvas.getBoundingClientRect();
		const px = cx ?? rect.width / 2;
		const py = cy ?? rect.height / 2;
		const base = animate ? this.view : this.view;
		const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, base.k * f));
		const r = k / base.k;
		this.setView({ k, x: px - (px - base.x) * r, y: py - (py - base.y) * r }, animate);
	}

	private toMap(clientX: number, clientY: number): Pt {
		const rect = this.canvas.getBoundingClientRect();
		return { x: (clientX - rect.left - this.view.x) / this.view.k, y: (clientY - rect.top - this.view.y) / this.view.k };
	}

	private ensureVisible(id: string): void {
		const n = this.layout.nodes.get(id);
		if (!n) return;
		const rect = this.canvas.getBoundingClientRect();
		const { k } = this.view;
		const x0 = n.x * k + this.view.x;
		const y0 = n.y * k + this.view.y;
		const x1 = x0 + n.w * k;
		const y1 = y0 + n.h * k;
		const m = 48;
		let { x, y } = this.view;
		if (x0 < m) x += m - x0;
		else if (x1 > rect.width - m) x -= Math.min(x1 - (rect.width - m), x0 - m);
		if (y0 < m + 40) y += m + 40 - y0;
		else if (y1 > rect.height - m) y -= Math.min(y1 - (rect.height - m), y0 - m);
		if (x !== this.view.x || y !== this.view.y) this.setView({ x, y, k });
	}

	/** Topic under a map point (with optional padding), using the layout rather than the DOM. */
	private topicAt(p: Pt, pad = 0): LNode | null {
		for (let i = this.layout.all.length - 1; i >= 0; i--) {
			const n = this.layout.all[i];
			if (p.x >= n.x - pad && p.x <= n.x + n.w + pad && p.y >= n.y - pad && p.y <= n.y + n.h + pad) return n;
		}
		return null;
	}

	/* ================================================================ */
	/* mutation & history                                                */
	/* ================================================================ */

	private snapshot(): Snapshot {
		return { sheets: JSON.stringify(this.wb.sheets), sheetIdx: this.sheetIdx, sel: [...this.sel] };
	}

	private restore(s: Snapshot): void {
		this.wb.sheets = JSON.parse(s.sheets) as XSheet[];
		this.sheetIdx = Math.min(s.sheetIdx, this.wb.sheets.length - 1);
		this.sel = new Set(s.sel);
		this.selRel = null;
		this.selBoundary = null;
		this.selSummary = null;
		this.relayout();
		this.renderSheetBar();
		this.panel.refresh();
		this.host.onChange();
	}

	pushUndo(s: Snapshot): void {
		this.undoStack.push(s);
		if (this.undoStack.length > 200) this.undoStack.shift();
		this.redoStack = [];
	}

	/** Runs fn as one undoable change. */
	mutate(fn: () => void, opts: { refreshPanel?: boolean; sheets?: boolean } = {}): void {
		if (this.editing) this.commitEdit();
		const snap = this.snapshot();
		fn();
		this.pushUndo(snap);
		this.relayout();
		if (opts.sheets) this.renderSheetBar();
		if (opts.refreshPanel !== false) this.panel.refresh();
		this.host.onChange();
	}

	undo(): void {
		if (this.editing) this.commitEdit();
		const s = this.undoStack.pop();
		if (!s) return;
		this.redoStack.push(this.snapshot());
		this.restore(s);
	}

	redo(): void {
		if (this.editing) this.commitEdit();
		const s = this.redoStack.pop();
		if (!s) return;
		this.undoStack.push(this.snapshot());
		this.restore(s);
	}

	index(): TopicIndex {
		return new TopicIndex(this.sheet);
	}

	selectedTopics(): XTopic[] {
		const idx = this.index();
		return [...this.sel].map((id) => idx.topic(id)).filter((x): x is XTopic => !!x);
	}

	/** Selected topics without those whose ancestor is also selected. */
	private topLevelSelection(includeRoot = false): string[] {
		const idx = this.index();
		const ids = [...this.sel].filter((id) => idx.get(id) && (includeRoot || id !== this.sheet.rootTopic.id));
		return ids.filter((id) => !ids.some((o) => o !== id && idx.isAncestor(o, id)));
	}

	select(id: string | null, add = false): void {
		if (!add) this.sel.clear();
		if (id) this.sel.add(id);
		this.selRel = null;
		this.selBoundary = null;
		this.selSummary = null;
		this.paintSelection();
		this.panel.refresh();
		if (id) this.ensureVisible(id);
	}

	/* ================================================================ */
	/* topic operations                                                  */
	/* ================================================================ */

	private defaultTitle(parent: XTopic): string {
		const isRoot = parent.id === this.sheet.rootTopic.id;
		const n = peekChildren(parent, "attached").length + 1;
		return isRoot ? `${t().mainTopic} ${n}` : `${t().subtopic} ${n}`;
	}

	addChildTopic(): void {
		const id = this.primary() ?? this.sheet.rootTopic.id;
		let created: XTopic | null = null;
		this.mutate(() => {
			const parent = this.index().topic(id);
			if (!parent) return;
			created = newTopic(this.defaultTitle(parent));
			insertAttached(parent, peekChildren(parent, "attached").length, created);
			this.keepRootBalance(parent, 1);
		});
		if (created) this.afterCreate((created as XTopic).id);
	}

	addSibling(before = false): void {
		const id = this.primary();
		if (!id) return this.addChildTopic();
		const idx = this.index();
		const ref = idx.get(id);
		if (!ref || !ref.parent || ref.kind !== "attached") return this.addChildTopic();
		let created: XTopic | null = null;
		this.mutate(() => {
			const parent = ref.parent as XTopic;
			created = newTopic(this.defaultTitle(parent));
			insertAttached(parent, ref.index + (before ? 0 : 1), created);
			this.keepRootBalance(parent, 1, ref.index);
		});
		if (created) this.afterCreate((created as XTopic).id);
	}

	/** For unbalanced maps keep right/left split stable when inserting on the right side. */
	private keepRootBalance(parent: XTopic, delta: number, refIndex?: number): void {
		if (parent.id !== this.sheet.rootTopic.id) return;
		const cls = parent.structureClass ?? "";
		if (!cls.includes("unbalanced")) return;
		const rn = getRightNumber(parent);
		const count = peekChildren(parent, "attached").length;
		const current = rn ?? Math.ceil((count - delta) / 2);
		if (refIndex === undefined) setRightNumber(parent, Math.ceil(count / 2));
		else if (refIndex < current) setRightNumber(parent, Math.max(0, Math.min(count, current + delta)));
		else setRightNumber(parent, Math.min(count, current));
	}

	addParent(): void {
		const id = this.primary();
		if (!id) return;
		const ref = this.index().get(id);
		if (!ref?.parent || ref.kind !== "attached") return;
		let created: XTopic | null = null;
		this.mutate(() => {
			const parent = ref.parent as XTopic;
			const list = childList(parent, "attached");
			const topic = list[ref.index];
			created = newTopic(parent.id === this.sheet.rootTopic.id ? t().mainTopic : t().subtopic);
			created.children = { attached: [topic] };
			list[ref.index] = created;
		});
		if (created) this.afterCreate((created as XTopic).id);
	}

	addFloating(at?: Pt): void {
		let created: XTopic | null = null;
		this.mutate(() => {
			const root = this.sheet.rootTopic;
			const list = childList(root, "detached");
			const pos = at ?? { x: this.layout.root.w / 2 + 160, y: -this.layout.root.h / 2 - 90 - list.length * 50 };
			created = newTopic(t().floatingTopic, { position: { x: Math.round(pos.x), y: Math.round(pos.y) } });
			list.push(created);
		});
		if (created) this.afterCreate((created as XTopic).id);
	}

	private afterCreate(id: string): void {
		this.select(id);
		this.startEdit(id, undefined, true);
	}

	deleteSelection(): void {
		if (this.selRel) {
			const id = this.selRel;
			this.mutate(() => {
				this.sheet.relationships = this.sheet.relationships?.filter((r) => r.id !== id);
				if (!this.sheet.relationships?.length) delete this.sheet.relationships;
			});
			this.selRel = null;
			this.panel.refresh();
			return;
		}
		if (this.selBoundary) {
			const { owner, id } = this.selBoundary;
			this.mutate(() => {
				const t0 = this.index().topic(owner);
				if (!t0) return;
				t0.boundaries = t0.boundaries?.filter((b) => b.id !== id);
				if (!t0.boundaries?.length) delete t0.boundaries;
			});
			this.selBoundary = null;
			this.panel.refresh();
			return;
		}
		if (this.selSummary) {
			const { owner, id } = this.selSummary;
			this.mutate(() => {
				const t0 = this.index().topic(owner);
				if (!t0) return;
				const s = t0.summaries?.find((x) => x.id === id);
				t0.summaries = t0.summaries?.filter((x) => x.id !== id);
				if (!t0.summaries?.length) delete t0.summaries;
				if (s) {
					const list = peekChildren(t0, "summary");
					const i = list.findIndex((x) => x.id === s.topicId);
					if (i >= 0) list.splice(i, 1);
					cleanupChildren(t0);
				}
				pruneRelationships(this.sheet);
			});
			this.selSummary = null;
			this.panel.refresh();
			return;
		}
		const ids = this.topLevelSelection();
		if (!ids.length) return;
		const idx = this.index();
		// choose next selection
		const firstRef = idx.get(ids[0]);
		let next: string | null = null;
		if (firstRef?.parent) {
			const sib = peekChildren(firstRef.parent, "attached");
			if (firstRef.kind === "attached") {
				const after = sib[firstRef.index + 1];
				const prev = sib[firstRef.index - 1];
				next = (after && !ids.includes(after.id) ? after.id : prev && !ids.includes(prev.id) ? prev.id : null) ?? firstRef.parent.id;
			} else next = firstRef.parent.id;
		}
		this.mutate(() => {
			for (const id of ids) {
				const ref = this.index().get(id);
				if (ref?.parent?.id === this.sheet.rootTopic.id && ref.kind === "attached") this.keepRootBalance(ref.parent, -1, ref.index);
				removeTopic(this.sheet, id);
			}
			pruneRelationships(this.sheet);
			this.sel.clear();
		});
		this.select(next);
	}

	toggleFold(id?: string, force?: boolean): void {
		const ids = id ? [id] : [...this.sel];
		this.mutate(() => {
			const idx = this.index();
			for (const i of ids) {
				const topic = idx.topic(i);
				if (!topic || topic.id === this.sheet.rootTopic.id || !peekChildren(topic, "attached").length) continue;
				const fold = force ?? topic.branch !== "folded";
				if (fold) topic.branch = "folded";
				else delete topic.branch;
			}
		});
	}

	foldAll(fold: boolean): void {
		this.mutate(() => {
			walk(this.sheet.rootTopic, (x, parent) => {
				if (!parent) return;
				if (fold && peekChildren(x, "attached").length) {
					if (parent.id === this.sheet.rootTopic.id) x.branch = "folded";
				} else delete x.branch;
			});
		});
	}

	moveSibling(delta: -1 | 1): void {
		const id = this.primary();
		if (!id) return;
		const ref = this.index().get(id);
		if (!ref?.parent || ref.kind !== "attached") return;
		const list = peekChildren(ref.parent, "attached");
		const j = ref.index + delta;
		if (j < 0 || j >= list.length) return;
		this.mutate(() => {
			const l = childList(ref.parent as XTopic, "attached");
			[l[ref.index], l[j]] = [l[j], l[ref.index]];
		});
	}

	addBoundaryToSelection(): void {
		const ids = this.topLevelSelection(true);
		if (!ids.length) return;
		let bid: { owner: string; id: string } | null = null;
		this.mutate(() => {
			const idx = this.index();
			const groups = new Map<string, number[]>();
			for (const id of ids) {
				const ref = idx.get(id);
				if (!ref) continue;
				if (!ref.parent || ref.kind !== "attached") {
					bid = { owner: id, id: addBoundary(ref.topic, "master") };
					continue;
				}
				const arr = groups.get(ref.parent.id) ?? [];
				arr.push(ref.index);
				groups.set(ref.parent.id, arr);
			}
			for (const [pid, list] of groups) {
				const p = idx.topic(pid) as XTopic;
				bid = { owner: pid, id: addBoundary(p, formatRange(Math.min(...list), Math.max(...list))) };
			}
		});
		if (bid) {
			this.sel.clear();
			this.selBoundary = bid;
			this.paintSelection();
			this.panel.refresh();
		}
	}

	addSummaryToSelection(): void {
		const ids = this.topLevelSelection();
		const idx = this.index();
		const refs = ids.map((id) => idx.get(id)).filter((r) => r && r.kind === "attached" && r.parent);
		if (!refs.length || new Set(refs.map((r) => r?.parent?.id)).size !== 1) {
			new Notice(t().summaryNeedsSiblings);
			return;
		}
		const parentId = refs[0]?.parent?.id as string;
		const list = refs.map((r) => r?.index ?? 0);
		let created: XTopic | null = null;
		this.mutate(() => {
			const p = this.index().topic(parentId) as XTopic;
			created = addSummary(p, Math.min(...list), Math.max(...list), t().summary);
		});
		if (created) this.afterCreate((created as XTopic).id);
	}

	startRelationship(): void {
		const id = this.primary();
		if (!id) {
			new Notice(t().relationshipNeedsTopic);
			return;
		}
		this.relFrom = id;
		this.canvas.addClass("is-linking");
		this.showHint(t().relationshipHint);
	}

	private finishRelationship(target: string): void {
		const from = this.relFrom;
		this.cancelRelationship();
		if (!from || from === target) return;
		const rel: XRelationship = { id: newId(), end1Id: from, end2Id: target, title: "" };
		this.mutate(() => {
			if (!this.sheet.relationships) this.sheet.relationships = [];
			this.sheet.relationships.push(rel);
		});
		this.sel.clear();
		this.selRel = rel.id;
		this.paintSelection();
		this.panel.refresh();
	}

	private cancelRelationship(): void {
		this.relFrom = null;
		this.canvas.removeClass("is-linking");
		this.showHint(null);
	}

	private showHint(text: string | null): void {
		this.hintEl.setText(text ?? "");
		this.hintEl.toggleClass("is-visible", !!text);
	}

	async editNoteFor(id?: string): Promise<void> {
		const tid = id ?? this.primary();
		if (!tid) return;
		const topic = this.index().topic(tid);
		if (!topic) return;
		const v = await editNote(this.host.app, topic.title ?? "", plainNote(topic));
		if (v === null || v === plainNote(topic)) return;
		this.mutate(() => {
			const t0 = this.index().topic(tid);
			if (t0) setPlainNote(t0, v);
		});
	}

	async editLink(): Promise<void> {
		const id = this.primary();
		if (!id) return;
		const topic = this.index().topic(id);
		if (!topic) return;
		const v = await linkModal(this.host.app, topic.href ?? "", () => this.host.pickNoteLink());
		if (v === null) return;
		this.setLink(id, v);
	}

	setLink(id: string, v: string): void {
		this.mutate(() => {
			const t0 = this.index().topic(id);
			if (!t0) return;
			const val = v.trim();
			if (val) t0.href = val;
			else delete t0.href;
		});
	}

	async editLabels(): Promise<void> {
		const topics = this.selectedTopics();
		if (!topics.length) return;
		const current = (topics[0].labels ?? []).join(", ");
		const v = await promptText(this.host.app, t().labels, current, t().labelsHint);
		if (v === null) return;
		this.setLabels([...this.sel], v);
	}

	setLabels(ids: string[], v: string): void {
		const labels = v
			.split(/[,，]/)
			.map((s) => s.trim())
			.filter(Boolean);
		this.mutate(() => {
			const idx = this.index();
			for (const id of ids) {
				const t0 = idx.topic(id);
				if (!t0) continue;
				if (labels.length) t0.labels = labels;
				else delete t0.labels;
			}
		});
	}

	toggleMarker(markerId: string): void {
		const group = markerId.split("-")[0];
		const topics = this.selectedTopics();
		if (!topics.length) return;
		const has = topics[0].markers?.some((m) => m.markerId === markerId) ?? false;
		this.mutate(() => {
			const idx = this.index();
			for (const id of this.sel) {
				const t0 = idx.topic(id);
				if (!t0) continue;
				const list = (t0.markers ?? []).filter((m) => m.markerId.split("-")[0] !== group);
				if (!has) list.push({ markerId });
				if (list.length) t0.markers = list;
				else delete t0.markers;
			}
		});
	}

	clearMarkers(): void {
		this.mutate(() => {
			for (const t0 of this.selectedTopics()) delete t0.markers;
		});
	}

	setStyleProp(key: string, value: string | null, ids?: string[]): void {
		const targets = ids ?? [...this.sel];
		if (!targets.length) return;
		this.mutate(() => {
			const idx = this.index();
			for (const id of targets) {
				const t0 = idx.topic(id);
				if (!t0) continue;
				if (!t0.style) t0.style = { id: newId(), properties: {} };
				if (!t0.style.properties) t0.style.properties = {};
				if (value === null || value === "") delete t0.style.properties[key];
				else t0.style.properties[key] = value;
				if (!Object.keys(t0.style.properties).length) delete t0.style;
			}
		});
	}

	resetStyle(): void {
		this.mutate(() => {
			for (const t0 of this.selectedTopics()) delete t0.style;
		});
	}

	setStructure(cls: string): void {
		const ids = this.sel.size ? [...this.sel] : [this.sheet.rootTopic.id];
		this.mutate(() => {
			const idx = this.index();
			for (const id of ids) {
				const t0 = idx.topic(id);
				if (!t0) continue;
				const def = STRUCTURES.find((s) => s.cls === cls);
				if (def?.rootOnly && t0.id !== this.sheet.rootTopic.id) continue;
				t0.structureClass = cls;
				if (cls === "org.xmind.ui.map.clockwise" || cls === "org.xmind.ui.map.unbalanced") {
					t0.extensions = t0.extensions?.filter((e) => e.provider !== "org.xmind.ui.map.unbalanced");
					if (!t0.extensions?.length) delete t0.extensions;
				}
			}
		});
	}

	clearStructure(): void {
		this.mutate(() => {
			for (const t0 of this.selectedTopics()) if (t0.id !== this.sheet.rootTopic.id) delete t0.structureClass;
		});
	}

	setTheme(id: string): void {
		this.mutate(() => {
			this.sheet.theme = buildXMindTheme(id);
		});
	}

	/** Turns a per-map layout option on or off (compact layout, equal sibling widths). */
	setLayoutFlag(name: SheetFlag, on: boolean): void {
		this.mutate(() => setSheetFlag(this.sheet, name, on));
	}

	layoutFlag(name: SheetFlag): boolean {
		return getSheetFlag(this.sheet, name);
	}

	/** Map background colour; null restores the theme's own background. */
	setBackground(color: string | null): void {
		this.mutate(() => {
			const th = this.sheet.theme ?? (this.sheet.theme = buildXMindTheme(this.currentThemeId() || this.host.defaultTheme));
			if (!th.map) th.map = { properties: {} };
			if (!th.map.properties) th.map.properties = {};
			const own = getTheme(th.id);
			if (color === null) {
				if (own) th.map.properties["svg:fill"] = own.background;
				else delete th.map.properties["svg:fill"];
			} else th.map.properties["svg:fill"] = color;
		});
	}

	setGrid(on: boolean): void {
		this.host.setShowGrid(on);
		this.applyGrid();
	}

	applyGrid(): void {
		const on = this.host.showGrid();
		this.canvas.toggleClass("has-grid", on);
		this.gridEl.toggle(on);
		if (on) this.applyView();
	}

	setTextAlign(align: "left" | "center" | "right"): void {
		this.setStyleProp("fo:text-align", align === "center" ? null : align);
	}

	/** Gives each selected topic's siblings the width of the widest one. */
	equalizeSiblings(): void {
		const idx = this.index();
		const parents = new Set<string>();
		for (const id of this.sel) {
			const p = idx.parent(id);
			if (p && idx.get(id)?.kind === "attached") parents.add(p.id);
		}
		if (!parents.size) return;
		this.mutate(() => {
			for (const pid of parents) {
				const kids = this.layout.nodes.get(pid)?.children ?? [];
				if (kids.length < 2) continue;
				const w = Math.max(...kids.map((k) => k.w));
				for (const k of kids) {
					const topic = this.index().topic(k.id);
					if (topic) topic.width = Math.round(k.textW + (w - k.w));
				}
			}
		});
	}

	private editZoom(): void {
		const label = this.zoomLabel;
		if (!label || label.hasClass("is-editing")) return;
		label.addClass("is-editing");
		label.empty();
		const input = label.createEl("input", { type: "text", cls: "xs-zoom-input", value: String(Math.round(this.view.k * 100)) });
		let done = false;
		const finish = (apply: boolean) => {
			if (done) return;
			done = true;
			const v = parseFloat(input.value.replace(/[^\d.]/g, ""));
			label.removeClass("is-editing");
			label.empty();
			if (apply && !isNaN(v) && v > 0) this.zoomTo(v / 100);
			label.setText(`${Math.round((this.zoomTarget ?? this.view).k * 100)}%`);
			this.focus();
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

	currentThemeId(): string {
		const id = this.sheet.theme?.id ?? "";
		return id.startsWith(THEME_PREFIX) ? id.slice(THEME_PREFIX.length) : getTheme(id) ? id : "";
	}

	async insertImageFromVault(): Promise<void> {
		const id = this.primary();
		if (!id) return;
		const img = await this.host.pickVaultImage();
		if (img) await this.insertImageBytes(id, img.bytes, img.name);
	}

	insertImageFromComputer(): void {
		const id = this.primary();
		if (!id) return;
		const input = document.body.createEl("input", { type: "file", attr: { accept: "image/*" } });
		input.addClass("xs-hidden-input");
		input.addEventListener("change", () => {
			const f = input.files?.[0];
			input.remove();
			if (!f) return;
			void f.arrayBuffer().then((buf) => this.insertImageBytes(id, new Uint8Array(buf), f.name));
		});
		input.click();
	}

	async insertImageBytes(id: string, bytes: Uint8Array, name: string): Promise<void> {
		const ext = (name.split(".").pop() ?? "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
		const path = `resources/${newId()}.${ext}`;
		const size = await imageSize(bytes, mimeFor(path));
		let w = size.w;
		let h = size.h;
		const max = 240;
		if (w > max || h > max) {
			const r = Math.min(max / w, max / h);
			w = Math.round(w * r);
			h = Math.round(h * r);
		}
		this.wb.files.set(path, bytes);
		this.mutate(() => {
			const t0 = this.index().topic(id);
			if (t0) t0.image = { src: `xap:${path}`, width: w, height: h };
		});
	}

	removeImage(): void {
		this.mutate(() => {
			for (const t0 of this.selectedTopics()) delete t0.image;
		});
	}

	setImageSize(id: string, w: number): void {
		const t0 = this.index().topic(id);
		if (!t0?.image) return;
		const ratio = (t0.image.height ?? 1) / (t0.image.width ?? 1);
		this.mutate(() => {
			const x = this.index().topic(id);
			if (!x?.image) return;
			x.image.width = Math.round(w);
			x.image.height = Math.round(w * ratio);
		});
	}

	/** Back to the picture's own proportions at a comfortable default size. */
	async resetImageSize(id: string): Promise<void> {
		const topic = this.index().topic(id);
		const src = topic?.image?.src;
		if (!src) return;
		let size = { w: topic?.image?.width ?? 160, h: topic?.image?.height ?? 120 };
		if (src.startsWith("xap:")) {
			const path = src.slice(4);
			const bytes = this.wb.files.get(path);
			if (bytes) size = await imageSize(bytes, mimeFor(path));
		}
		const max = 240;
		const r = Math.min(1, max / size.w, max / size.h);
		this.mutate(() => {
			const x = this.index().topic(id);
			if (!x?.image) return;
			x.image.width = Math.round(size.w * r);
			x.image.height = Math.round(size.h * r);
		});
	}

	detachSelection(): void {
		const ids = this.topLevelSelection().filter((id) => this.index().get(id)?.kind === "attached");
		if (!ids.length) return;
		this.mutate(() => {
			for (const id of ids) {
				const n = this.layout.nodes.get(id);
				const ref = this.index().get(id);
				if (!ref || !n) continue;
				removeTopic(this.sheet, id);
				ref.topic.position = { x: Math.round(n.x + n.w / 2 + 40), y: Math.round(n.y + n.h / 2 + 40) };
				delete ref.topic.branch;
				childList(this.sheet.rootTopic, "detached").push(ref.topic);
			}
		});
	}

	duplicateSelection(): void {
		const ids = this.topLevelSelection();
		const created: string[] = [];
		this.mutate(() => {
			for (const id of ids) {
				const ref = this.index().get(id);
				if (!ref?.parent) continue;
				const copy = cloneWithNewIds(ref.topic);
				created.push(copy.id);
				if (ref.kind === "attached") insertAttached(ref.parent, ref.index + 1, copy);
				else if (ref.kind === "detached") {
					copy.position = { x: (ref.topic.position?.x ?? 0) + 30, y: (ref.topic.position?.y ?? 0) + 30 };
					childList(ref.parent, "detached").push(copy);
				}
			}
		});
		if (created.length) {
			this.sel = new Set(created);
			this.paintSelection();
			this.panel.refresh();
		}
	}

	/* ---------------- clipboard ---------------- */

	private copyTopics(): { text: string; topics: XTopic[] } | null {
		const ids = this.topLevelSelection(true);
		const idx = this.index();
		const topics = ids.map((id) => idx.topic(id)).filter((x): x is XTopic => !!x);
		if (!topics.length) return null;
		const clones = topics.map((x) => JSON.parse(JSON.stringify(x)) as XTopic);
		const text = topicsToOutline(topics, false);
		return { text, topics: clones };
	}

	private onCopy(e: ClipboardEvent, cut: boolean): void {
		if (this.editing || isInput(e.target)) return;
		const data = this.copyTopics();
		if (!data) return;
		e.preventDefault();
		this.clipboard = data;
		e.clipboardData?.setData("text/plain", data.text);
		if (cut) this.deleteSelection();
	}

	private onPaste(e: ClipboardEvent): void {
		if (this.editing || isInput(e.target)) return;
		e.preventDefault();
		const target = this.primary() ?? this.sheet.rootTopic.id;
		const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
		if (file && this.primary()) {
			void file.arrayBuffer().then((buf) => this.insertImageBytes(target, new Uint8Array(buf), file.name || "pasted.png"));
			return;
		}
		const text = e.clipboardData?.getData("text/plain") ?? "";
		let topics: XTopic[];
		if (this.clipboard && (text === this.clipboard.text || !text)) topics = this.clipboard.topics.map(cloneWithNewIds);
		else topics = outlineToTopics(text);
		if (!topics.length) return;
		this.pasteTopics(target, topics);
	}

	private pasteTopics(targetId: string, topics: XTopic[]): void {
		this.mutate(() => {
			const p = this.index().topic(targetId);
			if (!p) return;
			for (const x of topics) {
				delete x.position;
				insertAttached(p, peekChildren(p, "attached").length, x);
			}
		});
		this.sel = new Set(topics.map((x) => x.id));
		this.paintSelection();
		this.panel.refresh();
	}

	pasteFromMenu(): void {
		const target = this.primary() ?? this.sheet.rootTopic.id;
		if (this.clipboard) this.pasteTopics(target, this.clipboard.topics.map(cloneWithNewIds));
	}

	copyFromMenu(cut: boolean): void {
		const data = this.copyTopics();
		if (!data) return;
		this.clipboard = data;
		void navigator.clipboard?.writeText(data.text).catch(() => undefined);
		if (cut) this.deleteSelection();
	}

	/* ---------------- sheets ---------------- */

	switchSheet(i: number): void {
		if (i === this.sheetIdx || i < 0 || i >= this.wb.sheets.length) return;
		this.commitEdit();
		this.sheetIdx = i;
		this.sel.clear();
		this.selRel = this.selBoundary = this.selSummary = null;
		this.relayout(false);
		this.renderSheetBar();
		this.panel.refresh();
	}

	addSheet(): void {
		this.mutate(
			() => {
				const s = createSheet(t().centralTopic, `${t().sheet} ${this.wb.sheets.length + 1}`, this.currentThemeId() || this.host.defaultTheme);
				for (const c of peekChildren(s.rootTopic, "attached")) c.title = c.title?.replace("Main topic", t().mainTopic);
				this.wb.sheets.push(s);
				this.sheetIdx = this.wb.sheets.length - 1;
			},
			{ sheets: true },
		);
	}

	async renameSheet(i: number): Promise<void> {
		const s = this.wb.sheets[i];
		const v = await promptText(this.host.app, t().sheetName, s.title);
		if (!v || v === s.title) return;
		this.mutate(() => (this.wb.sheets[i].title = v), { sheets: true });
	}

	duplicateSheet(i: number): void {
		this.mutate(
			() => {
				const copy = JSON.parse(JSON.stringify(this.wb.sheets[i])) as XSheet;
				copy.id = newId();
				const idMap = new Map<string, string>();
				walk(copy.rootTopic, (x) => {
					const nid = newId();
					idMap.set(x.id, nid);
					x.id = nid;
				});
				walk(copy.rootTopic, (x) => x.summaries?.forEach((s) => (s.topicId = idMap.get(s.topicId) ?? s.topicId)));
				copy.relationships?.forEach((r) => {
					r.id = newId();
					r.end1Id = idMap.get(r.end1Id) ?? r.end1Id;
					r.end2Id = idMap.get(r.end2Id) ?? r.end2Id;
				});
				copy.title = `${copy.title} (2)`;
				this.wb.sheets.splice(i + 1, 0, copy);
				this.sheetIdx = i + 1;
			},
			{ sheets: true },
		);
	}

	async deleteSheet(i: number): Promise<void> {
		if (this.wb.sheets.length <= 1) return;
		if (!(await confirmAction(this.host.app, t().confirmDeleteSheet))) return;
		this.mutate(
			() => {
				this.wb.sheets.splice(i, 1);
				this.sheetIdx = Math.min(this.sheetIdx, this.wb.sheets.length - 1);
				this.sel.clear();
			},
			{ sheets: true },
		);
	}

	moveSheet(i: number, delta: number): void {
		const j = i + delta;
		if (j < 0 || j >= this.wb.sheets.length) return;
		this.mutate(
			() => {
				const s = this.wb.sheets;
				[s[i], s[j]] = [s[j], s[i]];
				this.sheetIdx = j;
			},
			{ sheets: true },
		);
	}

	private tabDragged = false;

	/** Hold the left button on a sheet tab and drag it sideways to reorder the sheets. */
	private startTabDrag(e: PointerEvent, tab: HTMLElement, from: number): void {
		if (e.button !== 0 || this.wb.sheets.length < 2) return;
		this.tabDragged = false;
		const bar = this.sheetBar;
		const tabs = Array.from(bar.querySelectorAll<HTMLElement>(".xs-sheet-tab"));
		const rects = tabs.map((t0) => t0.getBoundingClientRect());
		const me = rects[from];
		const gap = from + 1 < rects.length ? rects[from + 1].left - me.right : from > 0 ? me.left - rects[from - 1].right : 3;
		const shiftW = me.width + gap;
		const sx = e.clientX;
		let to = from;
		let active = false;
		tab.setPointerCapture(e.pointerId);
		const move = (ev: PointerEvent) => {
			const dx = ev.clientX - sx;
			if (!active) {
				if (Math.abs(dx) < 5) return;
				active = true;
				this.tabDragged = true;
				bar.addClass("is-reordering");
				tab.addClass("is-dragging");
			}
			// keep the dragged tab inside the bar
			const minDx = rects[0].left - me.left;
			const maxDx = rects[rects.length - 1].right - me.right;
			const cdx = Math.max(minDx, Math.min(maxDx, dx));
			tab.setCssProps({ transform: `translateX(${cdx}px)` });
			// the leading edge of the dragged tab decides: past a neighbour's middle swaps with it
			const right = me.right + cdx;
			const left = me.left + cdx;
			to = from;
			for (let j = 0; j < rects.length; j++) {
				const mid = rects[j].left + rects[j].width / 2;
				if (j > from && right > mid) to = j;
				if (j < from && left < mid && to === from) to = j;
			}
			tabs.forEach((t0, j) => {
				if (j === from) return;
				let shift = 0;
				if (from < to && j > from && j <= to) shift = -shiftW;
				if (to < from && j >= to && j < from) shift = shiftW;
				t0.setCssProps({ transform: shift ? `translateX(${shift}px)` : "" });
			});
		};
		const up = (ev: PointerEvent) => {
			tab.removeEventListener("pointermove", move);
			tab.removeEventListener("pointerup", up);
			tab.removeEventListener("pointercancel", up);
			if (tab.hasPointerCapture(ev.pointerId)) tab.releasePointerCapture(ev.pointerId);
			bar.removeClass("is-reordering");
			tab.removeClass("is-dragging");
			tabs.forEach((t0) => t0.setCssProps({ transform: "" }));
			if (active && to !== from) this.moveSheetTo(from, to);
			// the click that follows a drag must not switch sheets
			window.setTimeout(() => (this.tabDragged = false), 0);
		};
		tab.addEventListener("pointermove", move);
		tab.addEventListener("pointerup", up);
		tab.addEventListener("pointercancel", up);
	}

	moveSheetTo(from: number, to: number): void {
		if (from === to || from < 0 || to < 0 || from >= this.wb.sheets.length || to >= this.wb.sheets.length) return;
		this.mutate(
			() => {
				const current = this.wb.sheets[this.sheetIdx];
				const [s] = this.wb.sheets.splice(from, 1);
				this.wb.sheets.splice(to, 0, s);
				this.sheetIdx = this.wb.sheets.indexOf(current);
			},
			{ sheets: true },
		);
	}

	private renderSheetBar(): void {
		const bar = this.sheetBar;
		bar.empty();
		this.wb.sheets.forEach((s, i) => {
			const tab = bar.createDiv({ cls: "xs-sheet-tab" + (i === this.sheetIdx ? " is-active" : ""), text: s.title || `${t().sheet} ${i + 1}` });
			tab.addEventListener("click", () => {
				if (this.tabDragged) return;
				this.switchSheet(i);
			});
			tab.addEventListener("pointerdown", (e) => this.startTabDrag(e, tab, i));
			tab.addEventListener("dblclick", () => void this.renameSheet(i));
			tab.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				const m = new Menu();
				m.addItem((it) => it.setTitle(t().rename).setIcon("pencil").onClick(() => void this.renameSheet(i)));
				m.addItem((it) => it.setTitle(t().duplicateSheet).setIcon("copy").onClick(() => this.duplicateSheet(i)));
				m.addItem((it) => it.setTitle(t().moveLeft).setIcon("arrow-left").onClick(() => this.moveSheet(i, -1)));
				m.addItem((it) => it.setTitle(t().moveRight).setIcon("arrow-right").onClick(() => this.moveSheet(i, 1)));
				if (this.wb.sheets.length > 1) {
					m.addSeparator();
					m.addItem((it) => it.setTitle(t().deleteSheet).setIcon("trash-2").onClick(() => void this.deleteSheet(i)));
				}
				m.showAtMouseEvent(e);
			});
		});
		const add = bar.createDiv({ cls: "xs-sheet-add clickable-icon", attr: { "aria-label": t().addSheet } });
		setIcon(add, "plus");
		add.addEventListener("click", () => this.addSheet());
	}

	/* ================================================================ */
	/* inline text editing                                               */
	/* ================================================================ */

	/** Edits a topic in place: the topic grows live as you type, like XMind. */
	startEdit(id: string, initial?: string, selectAll = false): void {
		if (this.editing) this.commitEdit();
		const n = this.layout.nodes.get(id);
		if (!n) return;
		const original = n.topic.title ?? "";
		const ta = this.overlay.createEl("textarea", { cls: "xs-inline-editor" });
		ta.value = initial ?? original;
		ta.spellcheck = false;
		this.editing = { id, ta, original, snap: this.snapshot() };
		if (!this.sel.has(id) || this.sel.size !== 1) this.sel = new Set([id]);
		if (initial !== undefined) n.topic.title = initial;
		this.relayout(initial !== undefined ? "fast" : false);
		this.positionEditor();
		ta.focus({ preventScroll: true });
		if (initial !== undefined) ta.setSelectionRange(ta.value.length, ta.value.length);
		else if (selectAll) ta.select();
		else ta.setSelectionRange(0, ta.value.length);
		ta.addEventListener("input", () => {
			const ed = this.editing;
			if (!ed || ed.ta !== ta) return;
			const topic = this.index().topic(ed.id);
			if (topic) topic.title = ta.value;
			this.relayout("fast");
		});
		ta.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.isComposing || e.keyCode === 229) return;
			if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
				e.preventDefault();
				const withMod = e.metaKey || e.ctrlKey;
				this.commitEdit();
				if (withMod) this.addParent();
				else this.focus();
			} else if (e.key === "Escape") {
				e.preventDefault();
				this.cancelEdit();
				this.focus();
			} else if (e.key === "Tab") {
				e.preventDefault();
				this.commitEdit();
				this.addChildTopic();
			}
		});
		ta.addEventListener("blur", () => {
			if (this.editing?.ta === ta) this.commitEdit();
		});
	}

	private positionEditor(): void {
		const ed = this.editing;
		if (!ed) return;
		const n = this.layout.nodes.get(ed.id);
		if (!n) return;
		const { k, x, y } = this.view;
		const slack = 6;
		const h = Math.max(n.lines.length, 1) * n.lineHeight;
		const ta = ed.ta;
		ta.setCssProps({
			"--xs-ed-left": `${(n.x + n.textX - slack / 2) * k + x}px`,
			"--xs-ed-top": `${(n.y + n.textY) * k + y}px`,
			"--xs-ed-width": `${(n.textW + slack) * k}px`,
			"--xs-ed-height": `${h * k}px`,
			"--xs-ed-font": n.font.replace(/(\d+(\.\d+)?)px/, `${n.style.fontSize * k}px`),
			"--xs-ed-line": `${n.lineHeight * k}px`,
			"--xs-ed-color": n.text,
			"--xs-ed-decoration": n.style.textDecoration !== "none" ? n.style.textDecoration : "none",
			"--xs-ed-align": n.style.textAlign,
		});
		if (ta.scrollHeight > ta.clientHeight + 1) ta.setCssProps({ "--xs-ed-height": `${ta.scrollHeight}px` });
	}

	commitEdit(): void {
		const ed = this.editing;
		if (!ed) return;
		this.editing = null;
		const value = ed.ta.value;
		ed.ta.remove();
		const topic = this.index().topic(ed.id);
		if (topic) topic.title = value;
		if (value !== ed.original) {
			if (topic) delete topic.titleUnedited;
			this.pushUndo(ed.snap);
			this.relayout(false);
			this.panel.refresh();
			this.host.onChange();
		} else this.paint();
	}

	cancelEdit(): void {
		const ed = this.editing;
		if (!ed) return;
		this.editing = null;
		ed.ta.remove();
		const topic = this.index().topic(ed.id);
		if (topic) topic.title = ed.original;
		this.relayout("fast");
	}

	isEditing(): boolean {
		return !!this.editing;
	}

	/* ================================================================ */
	/* topic width                                                       */
	/* ================================================================ */

	/** Sets a custom text width (null = fit to content). */
	setTopicWidth(ids: string[], width: number | null): void {
		if (!ids.length) return;
		this.mutate(() => {
			const idx = this.index();
			for (const id of ids) {
				const topic = idx.topic(id);
				if (!topic) continue;
				if (width === null) delete topic.width;
				else topic.width = Math.round(Math.max(24, Math.min(2000, width)));
			}
		});
	}

	autoWidthSelection(): void {
		this.setTopicWidth([...this.sel], null);
	}

	/* ================================================================ */
	/* pointer handling                                                  */
	/* ================================================================ */

	private hit(target: EventTarget | null): Hit {
		const el = target instanceof Element ? target : null;
		if (!el) return {};
		const imgResize = el.closest("[data-img-resize]")?.getAttribute("data-img-resize");
		if (imgResize) return { imgResize };
		const resize = el.closest("[data-resize]")?.getAttribute("data-resize");
		if (resize) return { resize };
		const cp = el.closest("[data-cp]");
		if (cp) return { cp: cp.getAttribute("data-cp") as "0" | "1", rel: cp.closest("[data-rel]")?.getAttribute("data-rel") ?? undefined };
		const toggle = el.closest("[data-toggle]")?.getAttribute("data-toggle");
		if (toggle) return { toggle };
		const topicEl = el.closest(".xs-topic");
		if (topicEl) {
			return { topic: topicEl.getAttribute("data-id") ?? undefined, icon: el.closest("[data-icon]")?.getAttribute("data-icon") ?? undefined };
		}
		const rel = el.closest("[data-rel]")?.getAttribute("data-rel");
		if (rel) return { rel };
		const sum = el.closest("[data-summary]");
		if (sum) return { summary: { owner: sum.getAttribute("data-owner") ?? "", id: sum.getAttribute("data-summary") ?? "" } };
		const b = el.closest("[data-boundary]");
		if (b) return { boundary: { owner: b.getAttribute("data-owner") ?? "", id: b.getAttribute("data-boundary") ?? "" } };
		return {};
	}

	private isChrome(target: EventTarget | null): boolean {
		return target instanceof Element && !!target.closest(".xs-toolbar, .xs-zoombar, .xs-hint, .xs-inline-editor");
	}

	/** Identity of what a click landed on, used to recognise double clicks robustly. */
	private clickKey(h: Hit, p: Pt): string {
		if (h.imgResize) return `ir:${h.imgResize}`;
		if (h.resize) return `rh:${h.resize}`;
		if (h.toggle) return `tg:${h.toggle}`;
		if (h.cp) return "cp";
		// topics are matched geometrically so a redraw between the two clicks does not matter
		const near = this.topicAt(p, 6);
		if (near) return `t:${near.id}`;
		if (h.rel) return `r:${h.rel}`;
		if (h.boundary) return `b:${h.boundary.id}`;
		if (h.summary) return `s:${h.summary.id}`;
		return "blank";
	}

	private onPointerDown(e: PointerEvent): void {
		if (isInput(e.target) || this.isChrome(e.target)) return;
		this.stopViewAnimation();
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			const rect = this.canvas.getBoundingClientRect();
			this.drag = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), k0: this.view.k, cx: (a.x + b.x) / 2 - rect.left, cy: (a.y + b.y) / 2 - rect.top };
			this.clearDragLayer();
			return;
		}
		const mode = this.host.panMode();
		if (e.button === 1 || (e.button === 2 && mode === "right")) {
			if (this.editing) this.commitEdit();
			this.focus();
			this.lastDown = null;
			this.canvas.setPointerCapture(e.pointerId);
			this.drag = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false, clear: false, button: e.button, target: e.target };
			return;
		}
		if (e.button !== 0) return;
		const p = this.toMap(e.clientX, e.clientY);
		const h = this.hit(e.target);
		// double click / double tap detection (the native dblclick target can be a removed node)
		const key = this.clickKey(h, p);
		const now = performance.now();
		const last = this.lastDown;
		const isDouble = !!last && now - last.t < DOUBLE_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8 && last.key === key;
		this.lastDown = isDouble ? null : { t: now, x: e.clientX, y: e.clientY, key };
		if (this.editing) this.commitEdit();
		this.focus();
		if (isDouble) {
			e.preventDefault();
			this.drag = { kind: "none" };
			this.onDoubleClick(key, h, p);
			return;
		}
		this.canvas.setPointerCapture(e.pointerId);
		const multi = e.shiftKey || e.metaKey || e.ctrlKey;

		if (h.imgResize) {
			const n = this.layout.nodes.get(h.imgResize);
			if (!n?.image) return;
			// a centred image grows on both sides, so the corner moves half as fast as the width changes
			const dominant = n.image.w >= n.w - n.style.padX * 2 - 1;
			const factor = dominant && n.kind !== "root" && n.side !== "down" && n.side !== "up" ? 1 : 2;
			this.drag = { kind: "imgResize", id: n.id, sx: e.clientX, sy: e.clientY, startW: n.image.w, ratio: n.image.h / Math.max(1, n.image.w), factor, snap: this.snapshot(), moved: false };
			this.canvas.addClass("is-resizing-image");
			return;
		}
		if (h.resize) {
			const n = this.layout.nodes.get(h.resize);
			if (!n) return;
			const sign = this.handleOnLeft(n) ? -1 : 1;
			this.drag = { kind: "resize", id: n.id, sx: e.clientX, startW: n.textW, sign: n.kind === "root" ? sign * 2 : sign, snap: this.snapshot(), moved: false };
			this.canvas.addClass("is-resizing");
			return;
		}
		if (h.cp && h.rel) {
			this.drag = { kind: "cp", relId: h.rel, cp: h.cp, snap: this.snapshot(), moved: false };
			return;
		}
		if (h.toggle) {
			this.drag = { kind: "topic", id: h.toggle, sx: e.clientX, sy: e.clientY, moved: false, collapseSel: false, toggle: h.toggle, icon: null, clone: null };
			return;
		}
		if (h.topic) {
			if (this.relFrom) {
				this.finishRelationship(h.topic);
				this.drag = { kind: "none" };
				return;
			}
			let collapseSel = false;
			if (multi) {
				if (this.sel.has(h.topic)) this.sel.delete(h.topic);
				else this.sel.add(h.topic);
				this.selRel = this.selBoundary = this.selSummary = null;
				this.paintSelection();
				this.panel.refresh();
			} else if (!this.sel.has(h.topic)) this.select(h.topic);
			else collapseSel = this.sel.size > 1;
			this.drag = { kind: "topic", id: h.topic, sx: e.clientX, sy: e.clientY, moved: false, collapseSel, toggle: null, icon: h.icon ?? null, clone: null };
			return;
		}
		if (this.relFrom) this.cancelRelationship();
		if (h.rel) {
			this.sel.clear();
			this.selRel = h.rel;
			this.selBoundary = this.selSummary = null;
			this.paintSelection();
			this.panel.refresh();
		} else if (h.summary) {
			this.sel.clear();
			this.selSummary = h.summary;
			this.selRel = this.selBoundary = null;
			this.paintSelection();
			this.panel.refresh();
		} else if (h.boundary) {
			this.sel.clear();
			this.selBoundary = h.boundary;
			this.selRel = this.selSummary = null;
			this.paintSelection();
			this.panel.refresh();
		}
		const clear = !h.rel && !h.boundary && !h.summary;
		const touch = e.pointerType === "touch";
		const marquee = !touch && (mode === "right" || e.shiftKey);
		if (marquee) {
			this.drag = { kind: "marquee", sx: e.clientX, sy: e.clientY, moved: false, base: multi ? new Set(this.sel) : new Set(), clear: clear && !multi };
		} else {
			this.drag = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false, clear, button: e.button, target: e.target };
		}
	}

	private clearSelection(): void {
		if (!this.sel.size && !this.selRel && !this.selBoundary && !this.selSummary) return;
		this.sel.clear();
		this.selRel = this.selBoundary = this.selSummary = null;
		this.paintSelection();
		this.panel.refresh();
	}

	private onDoubleClick(key: string, h: Hit, p: Pt): void {
		if (key.startsWith("rh:")) {
			this.setTopicWidth([key.slice(3)], null);
			return;
		}
		if (key.startsWith("ir:")) {
			void this.resetImageSize(key.slice(3));
			return;
		}
		if (key.startsWith("t:")) {
			const id = key.slice(2);
			this.select(id);
			this.startEdit(id);
			return;
		}
		if (key.startsWith("r:") && h.rel) {
			void this.editRelationshipTitle(h.rel);
			return;
		}
		if (key.startsWith("b:") && h.boundary) {
			void this.editBoundaryTitle(h.boundary);
			return;
		}
		if (key === "blank") this.addFloating(p);
	}

	private onPointerMove(e: PointerEvent): void {
		if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const d = this.drag;
		if (d.kind === "pinch") {
			const pts = [...this.pointers.values()];
			if (pts.length < 2) return;
			const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
			const target = Math.max(0.1, Math.min(4, (d.k0 * dist) / (d.d0 || 1)));
			this.zoomBy(target / this.view.k, d.cx, d.cy);
			return;
		}
		if (d.kind === "pan") {
			const dx = e.clientX - d.sx;
			const dy = e.clientY - d.sy;
			if (!d.moved && Math.hypot(dx, dy) < 3) return;
			d.moved = true;
			this.canvas.addClass("is-panning");
			this.view.x = d.vx + dx;
			this.view.y = d.vy + dy;
			this.scheduleApply();
		} else if (d.kind === "marquee") {
			if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
			d.moved = true;
			this.canvas.addClass("is-selecting");
			const a = this.toMap(d.sx, d.sy);
			const b = this.toMap(e.clientX, e.clientY);
			const x0 = Math.min(a.x, b.x);
			const y0 = Math.min(a.y, b.y);
			const x1 = Math.max(a.x, b.x);
			const y1 = Math.max(a.y, b.y);
			this.clearDragLayer();
			svgEl("rect", { x: fmt(x0), y: fmt(y0), width: fmt(x1 - x0), height: fmt(y1 - y0), rx: 4, class: "xs-marquee" }, this.dragLayer);
			const next = new Set(d.base);
			for (const n of this.layout.all) if (n.x < x1 && n.x + n.w > x0 && n.y < y1 && n.y + n.h > y0) next.add(n.id);
			this.sel = next;
			this.paintSelection();
		} else if (d.kind === "topic") {
			if (d.toggle) return;
			const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
			if (!d.moved && (dist < 5 || d.id === this.sheet.rootTopic.id)) return;
			if (!d.moved) {
				d.moved = true;
				this.lastDown = null;
				d.clone = this.makeDragClone();
				this.canvas.addClass("is-dragging");
			}
			this.drawDragFeedback(e, d.clone);
		} else if (d.kind === "resize") {
			const dx = (e.clientX - d.sx) / this.view.k;
			if (!d.moved && Math.abs(dx) < 2) return;
			d.moved = true;
			this.lastDown = null;
			const w = Math.round(Math.max(24, Math.min(2000, d.startW + dx * d.sign)));
			const topic = this.index().topic(d.id);
			if (!topic || topic.width === w) return;
			topic.width = w;
			this.relayout(false);
			this.showHint(`${t().width}: ${w}px · ${t().resizeHint}`);
		} else if (d.kind === "imgResize") {
			// follow the larger of the two pointer movements, keeping the aspect ratio
			const dx = (e.clientX - d.sx) / this.view.k;
			const dy = (e.clientY - d.sy) / this.view.k / Math.max(0.05, d.ratio);
			const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
			if (!d.moved && Math.abs(delta) < 2) return;
			d.moved = true;
			this.lastDown = null;
			const w = Math.round(Math.max(24, Math.min(1600, d.startW + delta * d.factor)));
			const topic = this.index().topic(d.id);
			if (!topic?.image || topic.image.width === w) return;
			topic.image.width = w;
			topic.image.height = Math.max(8, Math.round(w * d.ratio));
			this.relayout(false);
			this.showHint(`${t().image}: ${w} × ${topic.image.height}px · ${t().imageResizeHint}`);
		} else if (d.kind === "cp") {
			d.moved = true;
			const rel = this.sheet.relationships?.find((r) => r.id === d.relId);
			if (!rel) return;
			const p = this.toMap(e.clientX, e.clientY);
			const geo = relGeometry(rel, this.layout);
			const a = this.layout.nodes.get(rel.end1Id);
			const b = this.layout.nodes.get(rel.end2Id);
			if (!geo || !a || !b) return;
			const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
			const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
			const cps = {
				"0": { x: geo.c1.x - ca.x, y: geo.c1.y - ca.y },
				"1": { x: geo.c2.x - cb.x, y: geo.c2.y - cb.y },
			};
			const base = d.cp === "0" ? ca : cb;
			cps[d.cp] = { x: Math.round(p.x - base.x), y: Math.round(p.y - base.y) };
			rel.controlPoints = cps;
			this.paint();
		}
	}

	private onPointerUp(e: PointerEvent): void {
		this.pointers.delete(e.pointerId);
		const d = this.drag;
		this.drag = { kind: "none" };
		this.canvas.removeClass("is-panning");
		this.canvas.removeClass("is-dragging");
		this.canvas.removeClass("is-resizing");
		this.canvas.removeClass("is-resizing-image");
		this.canvas.removeClass("is-selecting");
		this.content.querySelectorAll(".is-drag-source").forEach((el) => el.removeClass("is-drag-source"));
		if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
		if (d.kind === "pinch") return;
		this.clearDragLayer();
		if (d.kind === "pan") {
			if (d.button === 2) {
				this.suppressMenuUntil = performance.now() + 500;
				if (!d.moved) this.showContextMenu({ x: e.clientX, y: e.clientY }, d.target);
				return;
			}
			if (!d.moved && d.clear) this.clearSelection();
		} else if (d.kind === "marquee") {
			if (!d.moved && d.clear) this.clearSelection();
			else this.panel.refresh();
		} else if (d.kind === "topic") {
			if (d.toggle) {
				this.toggleFold(d.toggle);
				return;
			}
			if (!d.moved) {
				if (d.collapseSel) this.select(d.id);
				if (d.icon === "note") void this.editNoteFor(d.id);
				else if (d.icon === "link") {
					const href = this.index().topic(d.id)?.href;
					if (href) this.followLink(href);
				}
				return;
			}
			const drop = this.computeDrop(e);
			this.performDrop(drop);
		} else if (d.kind === "resize" || d.kind === "imgResize") {
			this.showHint(null);
			if (d.moved) {
				this.pushUndo(d.snap);
				this.host.onChange();
				this.panel.refresh();
			}
		} else if (d.kind === "cp") {
			if (d.moved) {
				this.pushUndo(d.snap);
				this.host.onChange();
			}
		}
	}

	async editRelationshipTitle(id: string): Promise<void> {
		const rel = this.sheet.relationships?.find((r) => r.id === id);
		if (!rel) return;
		const v = await promptText(this.host.app, t().title, rel.title ?? "");
		if (v === null) return;
		this.mutate(() => {
			const r = this.sheet.relationships?.find((x) => x.id === id);
			if (r) r.title = v;
		});
	}

	async editBoundaryTitle(b: { owner: string; id: string }): Promise<void> {
		const owner = this.index().topic(b.owner);
		const bd = owner?.boundaries?.find((x) => x.id === b.id);
		if (!bd) return;
		const v = await promptText(this.host.app, t().title, bd.title ?? "");
		if (v === null) return;
		this.mutate(() => {
			const x = this.index().topic(b.owner)?.boundaries?.find((y) => y.id === b.id);
			if (!x) return;
			if (v) x.title = v;
			else delete x.title;
		});
	}

	private onWheel(e: WheelEvent): void {
		if (isInput(e.target) && !(e.target instanceof Element && e.target.closest(".xs-inline-editor"))) return;
		if (this.isChrome(e.target) && !(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		const rect = this.canvas.getBoundingClientRect();
		if (e.ctrlKey || e.metaKey) {
			// Wheel deltas differ a lot between devices (100, 120, 133.33… per notch on Windows depending on
			// display scaling, 3 "lines" in some setups, many small events on hi-res wheels), so normalise
			// them to pixels and scale the zoom by distance, capped per event.
			let dy = e.deltaY;
			if (e.deltaMode === 1) dy *= 40;
			else if (e.deltaMode === 2) dy *= 400;
			if (!isFinite(dy) || dy === 0) return;
			const stepPct = Math.max(1, Math.min(25, this.host.zoomStep() || 6));
			const maxLog = Math.log(1 + stepPct / 100);
			const pinch = e.ctrlKey && !this.modifierDown;
			// a real Ctrl/⌘ + wheel: one notch (~100px) = one step; a trackpad pinch: continuous
			const logF = pinch ? clamp(-dy * 0.01, -maxLog, maxLog) : clamp((-dy / 100) * maxLog, -maxLog, maxLog);
			this.wheelZoom(Math.exp(logF), e.clientX - rect.left, e.clientY - rect.top, !pinch);
		} else {
			this.stopViewAnimation();
			const m = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
			this.view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * m;
			this.view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * m;
			this.scheduleApply();
		}
	}

	private async onFileDrop(e: DragEvent): Promise<void> {
		const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
		if (!files.length) return;
		e.preventDefault();
		const h = this.hit(e.target);
		const id = h.topic ?? this.primary();
		if (!id) return;
		const buf = await files[0].arrayBuffer();
		await this.insertImageBytes(id, new Uint8Array(buf), files[0].name);
	}

	/* ---------------- drag & drop of topics ---------------- */

	private draggedIds(): string[] {
		const d = this.drag;
		const base = d.kind === "topic" ? d.id : null;
		const ids = this.topLevelSelection();
		if (base && !ids.includes(base)) return [base];
		return ids;
	}

	private computeDrop(e: PointerEvent): DropTarget {
		const p = this.toMap(e.clientX, e.clientY);
		const idx = this.index();
		const dragged = this.draggedIds();
		const excluded = (id: string) => dragged.some((d) => d === id || idx.isAncestor(d, id));
		let best: LNode | null = null;
		const pad = 14;
		for (let i = this.layout.all.length - 1; i >= 0; i--) {
			const n = this.layout.all[i];
			if (excluded(n.id)) continue;
			if (p.x >= n.x - pad && p.x <= n.x + n.w + pad && p.y >= n.y - pad && p.y <= n.y + n.h + pad) {
				best = n;
				break;
			}
		}
		if (!best) return { id: null, mode: "float", x: p.x, y: p.y };
		if (best.kind === "root" || best.kind === "detached" || best.kind === "summary") return { id: best.id, mode: "child", x: p.x, y: p.y };
		const vertical = best.side === "down" || best.side === "up" ? best.parent?.struct === "org" || best.parent?.struct === "timeline" : false;
		const rel = vertical ? (p.x - best.x) / best.w : (p.y - best.y) / best.h;
		const mode = rel < 0.28 ? "before" : rel > 0.72 ? "after" : "child";
		return { id: best.id, mode, x: p.x, y: p.y };
	}

	private clearDragLayer(): void {
		this.dragLayer.empty();
	}

	/** A translucent copy of the dragged topic that follows the pointer. */
	private makeDragClone(): SVGGElement | null {
		const ids = this.draggedIds();
		for (const id of ids) this.content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`)?.addClass("is-drag-source");
		const src = this.content.querySelector(`.xs-topic[data-id="${cssEscape(ids[0])}"]`);
		if (!src) return null;
		const clone = src.cloneNode(true) as SVGGElement;
		clone.removeAttribute("data-id");
		clone.removeAttribute("data-key");
		clone.removeClass("is-drag-source");
		clone.querySelectorAll(".xs-toggle, .xs-hover-ring").forEach((x) => x.remove());
		clone.setAttribute("class", "xs-drag-clone");
		if (ids.length > 1) {
			const n = this.layout.nodes.get(ids[0]);
			if (n) {
				const badge = svgEl("g", { transform: `translate(${fmt(n.w + 2)},-6)` }, clone);
				svgEl("circle", { r: 10, class: "xs-drag-count-bg" }, badge);
				const tx = svgEl("text", { y: 4, "text-anchor": "middle", "font-size": 11, "font-weight": 700, class: "xs-drag-count" }, badge);
				tx.textContent = String(ids.length);
			}
		}
		return clone;
	}

	private drawDragFeedback(e: PointerEvent, clone: SVGGElement | null): void {
		this.clearDragLayer();
		const drop = this.computeDrop(e);
		const p = this.toMap(e.clientX, e.clientY);
		const first = this.layout.nodes.get(this.draggedIds()[0]);
		if (drop.id) {
			const n = this.layout.nodes.get(drop.id);
			if (n) {
				if (drop.mode === "child") {
					svgEl("rect", { x: fmt(n.x - 6), y: fmt(n.y - 6), width: fmt(n.w + 12), height: fmt(n.h + 12), rx: fmt(topicRadius(n) + 2), class: "xs-drop-target" }, this.dragLayer);
				} else {
					const vertical = (n.side === "down" || n.side === "up") && (n.parent?.struct === "org" || n.parent?.struct === "timeline");
					const before = drop.mode === "before";
					const g = svgEl("g", { class: "xs-drop-indicator" }, this.dragLayer);
					if (vertical) {
						const x = before ? n.x - 8 : n.x + n.w + 8;
						svgEl("path", { d: `M${fmt(x)},${fmt(n.y - 2)} L${fmt(x)},${fmt(n.y + n.h + 2)}`, class: "xs-drop-line" }, g);
						svgEl("circle", { cx: fmt(x), cy: fmt(n.y - 2), r: 4, class: "xs-drop-dot" }, g);
					} else {
						const y = before ? n.y - 8 : n.y + n.h + 8;
						svgEl("path", { d: `M${fmt(n.x)},${fmt(y)} L${fmt(n.x + n.w)},${fmt(y)}`, class: "xs-drop-line" }, g);
						svgEl("circle", { cx: fmt(n.x), cy: fmt(y), r: 4, class: "xs-drop-dot" }, g);
					}
				}
			}
		}
		if (clone && first) {
			clone.setAttribute("transform", `translate(${fmt(p.x - first.w / 2)},${fmt(p.y - first.h / 2)})`);
			this.dragLayer.appendChild(clone);
		} else if (first) {
			svgEl("rect", { x: fmt(p.x - first.w / 2), y: fmt(p.y - first.h / 2), width: fmt(first.w), height: fmt(first.h), rx: 6, class: "xs-drag-ghost" }, this.dragLayer);
		}
	}

	private performDrop(drop: DropTarget): void {
		const ids = this.draggedIds();
		if (!ids.length) return;
		const idx0 = this.index();
		// floating topic simply moved
		if (drop.mode === "float") {
			this.mutate(() => {
				ids.forEach((id, i) => {
					const ref = this.index().get(id);
					if (!ref) return;
					if (ref.kind === "detached") {
						ref.topic.position = { x: Math.round(drop.x), y: Math.round(drop.y + i * 40) };
					} else {
						removeTopic(this.sheet, id);
						delete ref.topic.branch;
						ref.topic.position = { x: Math.round(drop.x), y: Math.round(drop.y + i * 40) };
						childList(this.sheet.rootTopic, "detached").push(ref.topic);
					}
				});
				pruneRelationships(this.sheet);
			});
			return;
		}
		if (!drop.id) return;
		if (ids.some((id) => id === drop.id || idx0.isAncestor(id, drop.id as string))) return;
		this.mutate(() => {
			const topics: XTopic[] = [];
			for (const id of ids) {
				const ref = this.index().get(id);
				if (!ref) continue;
				removeTopic(this.sheet, id);
				delete ref.topic.position;
				topics.push(ref.topic);
			}
			const idx = this.index();
			const target = idx.get(drop.id as string);
			if (!target) return;
			if (drop.mode === "child" || !target.parent || target.kind !== "attached") {
				for (const x of topics) insertAttached(target.topic, peekChildren(target.topic, "attached").length, x);
			} else {
				let at = target.index + (drop.mode === "after" ? 1 : 0);
				for (const x of topics) insertAttached(target.parent, at++, x);
			}
			pruneRelationships(this.sheet);
		});
	}

	/* ================================================================ */
	/* keyboard                                                          */
	/* ================================================================ */

	primary(): string | null {
		const arr = [...this.sel];
		return arr.length ? arr[arr.length - 1] : null;
	}

	private onKeyDown(e: KeyboardEvent): void {
		this.lastDown = null;
		if (this.editing || isInput(e.target)) return;
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key;
		const handled = () => {
			e.preventDefault();
			e.stopPropagation();
		};
		if (mod && !e.shiftKey && key.toLowerCase() === "z") {
			handled();
			return this.undo();
		}
		if (mod && ((e.shiftKey && key.toLowerCase() === "z") || key.toLowerCase() === "y")) {
			handled();
			return this.redo();
		}
		if (key === "Escape") {
			handled();
			if (this.relFrom) return this.cancelRelationship();
			this.sel.clear();
			this.selRel = this.selBoundary = this.selSummary = null;
			this.paintSelection();
			this.panel.refresh();
			return;
		}
		if (mod && key.toLowerCase() === "l") {
			handled();
			return this.startRelationship();
		}
		if (mod && key.toLowerCase() === "b") {
			handled();
			return this.addBoundaryToSelection();
		}
		if (mod && key === "]") {
			handled();
			return this.addSummaryToSelection();
		}
		if (mod && key.toLowerCase() === "k") {
			handled();
			void this.editLink();
			return;
		}
		if (mod && key.toLowerCase() === "d") {
			handled();
			return this.duplicateSelection();
		}
		if (mod && (key === "/" || key === "\\")) {
			handled();
			return this.toggleFold();
		}
		if (mod && (key === "=" || key === "+")) {
			handled();
			return this.zoomBy(1.2);
		}
		if (mod && key === "-") {
			handled();
			return this.zoomBy(1 / 1.2);
		}
		if (this.selRel || this.selBoundary || this.selSummary) {
			if (key === "Delete" || key === "Backspace") {
				handled();
				return this.deleteSelection();
			}
			if (key === "F2" || key === "Enter") {
				handled();
				if (this.selRel) void this.editRelationshipTitle(this.selRel);
				else if (this.selBoundary) void this.editBoundaryTitle(this.selBoundary);
				return;
			}
		}
		const id = this.primary();
		if (!id) {
			if (key.startsWith("Arrow") || key === "Enter" || key === "Tab") {
				handled();
				this.select(this.sheet.rootTopic.id);
			}
			return;
		}
		if (key === "Tab") {
			handled();
			return this.addChildTopic();
		}
		if (key === "Enter") {
			handled();
			if (mod) return this.addParent();
			return this.addSibling(e.shiftKey);
		}
		if (key === "Delete" || key === "Backspace") {
			handled();
			return this.deleteSelection();
		}
		if (key === "F2" || (key === " " && !mod)) {
			handled();
			return this.startEdit(id);
		}
		if (e.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
			handled();
			return this.moveSibling(key === "ArrowUp" ? -1 : 1);
		}
		if (key.startsWith("Arrow")) {
			handled();
			const next = this.navigate(id, key.slice(5).toLowerCase() as "up" | "down" | "left" | "right");
			if (next) {
				if (e.shiftKey) {
					this.sel.add(next);
					this.sel.delete(next);
					this.sel.add(next);
					this.paintSelection();
					this.panel.refresh();
					this.ensureVisible(next);
				} else this.select(next);
			}
			return;
		}
		if (!mod && !e.altKey && (key.length === 1 || key === "Process" || e.keyCode === 229)) {
			// typing replaces the title, like XMind
			e.stopPropagation();
			if (key === "Process" || e.keyCode === 229) this.startEdit(id, "");
			else {
				e.preventDefault();
				this.startEdit(id, key);
			}
		}
	}

	private navigate(id: string, dir: "up" | "down" | "left" | "right"): string | null {
		const cur = this.layout.nodes.get(id);
		if (!cur) return null;
		// structural shortcuts
		if ((dir === "right" && cur.dir === "right") || (dir === "left" && cur.dir === "left") || (dir === "down" && cur.struct === "org" && cur.vsign > 0)) {
			if (cur.children.length && cur.kind !== "root" && cur.struct !== "tree") return cur.children[Math.floor((cur.children.length - 1) / 2)].id;
		}
		const cx = cur.x + cur.w / 2;
		const cy = cur.y + cur.h / 2;
		let best: LNode | null = null;
		let bestScore = Infinity;
		for (const n of this.layout.all) {
			if (n === cur) continue;
			const nx = n.x + n.w / 2;
			const ny = n.y + n.h / 2;
			const dx = nx - cx;
			const dy = ny - cy;
			let main: number;
			let cross: number;
			if (dir === "right") {
				main = n.x - (cur.x + cur.w);
				cross = Math.abs(dy);
				if (dx <= 0 || main < -cur.w / 2) continue;
			} else if (dir === "left") {
				main = cur.x - (n.x + n.w);
				cross = Math.abs(dy);
				if (dx >= 0 || main < -cur.w / 2) continue;
			} else if (dir === "down") {
				main = n.y - (cur.y + cur.h);
				cross = Math.abs(dx);
				if (dy <= 0 || main < -cur.h / 2) continue;
			} else {
				main = cur.y - (n.y + n.h);
				cross = Math.abs(dx);
				if (dy >= 0 || main < -cur.h / 2) continue;
			}
			const score = Math.max(0, main) + cross * 2.2;
			if (score < bestScore) {
				bestScore = score;
				best = n;
			}
		}
		return best?.id ?? null;
	}

	/* ================================================================ */
	/* menus                                                             */
	/* ================================================================ */

	private onContextMenu(e: MouseEvent): void {
		if (isInput(e.target) || this.isChrome(e.target)) return;
		e.preventDefault();
		const d = this.drag;
		// right-button panning: the menu opens on release if the pointer did not move (macOS fires this on press)
		if (d.kind === "pan" && d.button === 2) return;
		if (performance.now() < this.suppressMenuUntil) return;
		this.showContextMenu({ x: e.clientX, y: e.clientY }, e.target);
	}

	private showContextMenu(at: { x: number; y: number }, target: EventTarget | null): void {
		const e = at;
		const h = this.hit(target);
		const m = new Menu();
		const tr = t();
		if (h.topic) {
			if (!this.sel.has(h.topic)) this.select(h.topic);
			const ref = this.index().get(h.topic);
			const isRoot = h.topic === this.sheet.rootTopic.id;
			m.addItem((i) => i.setTitle(tr.addSubtopic).setIcon("corner-down-right").onClick(() => this.addChildTopic()));
			if (ref?.kind === "attached") {
				m.addItem((i) => i.setTitle(tr.addSibling).setIcon("list-plus").onClick(() => this.addSibling()));
				m.addItem((i) => i.setTitle(tr.addParent).setIcon("corner-left-up").onClick(() => this.addParent()));
			}
			m.addItem((i) => i.setTitle(tr.edit).setIcon("pencil").onClick(() => this.startEdit(h.topic as string)));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.note).setIcon("sticky-note").onClick(() => void this.editNoteFor()));
			m.addItem((i) => i.setTitle(tr.hyperlink).setIcon("link").onClick(() => void this.editLink()));
			m.addItem((i) => i.setTitle(tr.labels).setIcon("tag").onClick(() => void this.editLabels()));
			m.addItem((i) => i.setTitle(`${tr.insertImage} · ${tr.fromVault}`).setIcon("image-plus").onClick(() => void this.insertImageFromVault()));
			m.addItem((i) => i.setTitle(`${tr.insertImage} · ${tr.fromComputer}`).setIcon("upload").onClick(() => this.insertImageFromComputer()));
			if (ref?.topic.image) m.addItem((i) => i.setTitle(tr.removeImage).setIcon("image-off").onClick(() => this.removeImage()));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.relationship).setIcon("spline").onClick(() => this.startRelationship()));
			if (!isRoot && ref?.kind === "attached") m.addItem((i) => i.setTitle(tr.addSummary).setIcon("braces").onClick(() => this.addSummaryToSelection()));
			m.addItem((i) => i.setTitle(tr.addBoundary).setIcon("square-dashed").onClick(() => this.addBoundaryToSelection()));
			if (ref && !isRoot && peekChildren(ref.topic, "attached").length) {
				const folded = ref.topic.branch === "folded";
				m.addItem((i) => i.setTitle(folded ? tr.unfold : tr.fold).setIcon(folded ? "chevrons-up-down" : "chevrons-down-up").onClick(() => this.toggleFold()));
			}
			if (ref?.kind === "attached") m.addItem((i) => i.setTitle(tr.detach).setIcon("move").onClick(() => this.detachSelection()));
			if (ref?.topic.width) m.addItem((i) => i.setTitle(tr.autoWidth).setIcon("move-horizontal").onClick(() => this.autoWidthSelection()));
			if (ref?.kind === "attached" && ref.parent && peekChildren(ref.parent, "attached").length > 1) m.addItem((i) => i.setTitle(tr.equalizeSiblings).setIcon("columns-3").onClick(() => this.equalizeSiblings()));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.copy).setIcon("copy").onClick(() => this.copyFromMenu(false)));
			if (!isRoot) m.addItem((i) => i.setTitle(tr.cut).setIcon("scissors").onClick(() => this.copyFromMenu(true)));
			if (this.clipboard) m.addItem((i) => i.setTitle(tr.paste).setIcon("clipboard-paste").onClick(() => this.pasteFromMenu()));
			if (!isRoot) m.addItem((i) => i.setTitle(tr.duplicate).setIcon("copy-plus").onClick(() => this.duplicateSelection()));
			if (!isRoot) {
				m.addSeparator();
				m.addItem((i) => i.setTitle(tr.delete).setIcon("trash-2").onClick(() => this.deleteSelection()));
			}
		} else if (h.rel || h.boundary || h.summary) {
			if (h.rel) {
				this.sel.clear();
				this.selRel = h.rel;
				m.addItem((i) => i.setTitle(tr.title).setIcon("pencil").onClick(() => void this.editRelationshipTitle(h.rel as string)));
			} else if (h.boundary) {
				this.sel.clear();
				this.selBoundary = h.boundary;
				m.addItem((i) => i.setTitle(tr.title).setIcon("pencil").onClick(() => void this.editBoundaryTitle(h.boundary as { owner: string; id: string })));
			} else this.selSummary = h.summary ?? null;
			this.paintSelection();
			this.panel.refresh();
			m.addItem((i) => i.setTitle(tr.delete).setIcon("trash-2").onClick(() => this.deleteSelection()));
		} else {
			const p = this.toMap(e.x, e.y);
			m.addItem((i) => i.setTitle(tr.addFloating).setIcon("plus-circle").onClick(() => this.addFloating(p)));
			if (this.clipboard) m.addItem((i) => i.setTitle(tr.paste).setIcon("clipboard-paste").onClick(() => this.pasteFromMenu()));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.foldAll).setIcon("chevrons-down-up").onClick(() => this.foldAll(true)));
			m.addItem((i) => i.setTitle(tr.unfoldAll).setIcon("chevrons-up-down").onClick(() => this.foldAll(false)));
			m.addItem((i) => i.setTitle(tr.fit).setIcon("maximize").onClick(() => this.fit()));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.compactLayout).setIcon("shrink").setChecked(this.layoutFlag("compact")).onClick(() => this.setLayoutFlag("compact", !this.layoutFlag("compact"))));
			m.addItem((i) => i.setTitle(tr.equalWidth).setIcon("columns-3").setChecked(this.layoutFlag("equal-width")).onClick(() => this.setLayoutFlag("equal-width", !this.layoutFlag("equal-width"))));
			m.addItem((i) => i.setTitle(tr.dotGrid).setIcon("grip").setChecked(this.host.showGrid()).onClick(() => this.setGrid(!this.host.showGrid())));
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.theme).setIcon("palette").onClick(() => this.showThemeMenu(e)));
			m.addItem((i) => i.setTitle(tr.structure).setIcon("network").onClick(() => this.showStructureMenu(e)));
			m.addItem((i) => i.setTitle(tr.exportMenu).setIcon("download").onClick(() => this.showExportMenu(e)));
		}
		m.showAtPosition(at);
	}

	showThemeMenu(e: MouseEvent | { x: number; y: number }): void {
		const m = new Menu();
		const cur = this.currentThemeId();
		for (const th of THEMES) {
			m.addItem((i) =>
				i
					.setTitle(themeName(th.id, th.name.en))
					.setChecked(th.id === cur)
					.onClick(() => this.setTheme(th.id)),
			);
		}
		showMenu(m, e);
	}

	showStructureMenu(e: MouseEvent | { x: number; y: number }): void {
		const m = new Menu();
		const target = this.primary() ?? this.sheet.rootTopic.id;
		const isRoot = target === this.sheet.rootTopic.id;
		const cur = this.index().topic(target)?.structureClass;
		for (const s of STRUCTURES) {
			if (s.rootOnly && !isRoot) continue;
			m.addItem((i) =>
				i
					.setTitle(structureName(s.key, s.en))
					.setChecked(cur === s.cls)
					.onClick(() => {
						if (!this.sel.size) this.sel.add(target);
						this.setStructure(s.cls);
					}),
			);
		}
		if (!isRoot) {
			m.addSeparator();
			m.addItem((i) => i.setTitle(t().default).onClick(() => this.clearStructure()));
		}
		showMenu(m, e);
	}

	showExportMenu(e: MouseEvent | { x: number; y: number }): void {
		const m = new Menu();
		m.addItem((i) => i.setTitle(t().exportPng).setIcon("image").onClick(() => void this.exportPng()));
		m.addItem((i) => i.setTitle(t().exportSvg).setIcon("file-code").onClick(() => void this.exportSvg()));
		m.addItem((i) => i.setTitle(t().exportMarkdown).setIcon("file-text").onClick(() => void this.exportMarkdown()));
		m.addItem((i) => i.setTitle(t().copyOutline).setIcon("clipboard-copy").onClick(() => void this.copyOutline()));
		showMenu(m, e);
	}

	/* ================================================================ */
	/* export                                                            */
	/* ================================================================ */

	buildExportSvg(): SVGSVGElement {
		const layout = layoutSheet(this.sheet, { resolveImage: this.resolveImageData, autoMaxWidth: this.host.autoMaxWidth });
		return buildStandaloneSvg(layout, this.sheet);
	}

	private exportName(ext: string): string {
		const base = this.host.baseName();
		const sheet = this.wb.sheets.length > 1 ? ` - ${this.sheet.title}` : "";
		return `${base}${sheet}.${ext}`.replace(/[\\/:*?"<>|]/g, "_");
	}

	async exportPng(): Promise<void> {
		const bytes = await svgToPng(this.buildExportSvg(), 2);
		const path = await this.host.exportFile(this.exportName("png"), bytes);
		new Notice(`${t().exported} ${path}`);
	}

	async exportSvg(): Promise<void> {
		const path = await this.host.exportFile(this.exportName("svg"), svgToString(this.buildExportSvg()));
		new Notice(`${t().exported} ${path}`);
	}

	async exportMarkdown(): Promise<void> {
		await this.host.createNote(this.exportName("md"), sheetToMarkdown(this.sheet));
	}

	async copyOutline(): Promise<void> {
		await navigator.clipboard.writeText(sheetToMarkdown(this.sheet));
		new Notice(t().copied);
	}

	async thumbnail(): Promise<Uint8Array | null> {
		try {
			const svg = this.buildExportSvg();
			const w = parseFloat(svg.getAttribute("width") ?? "1");
			const h = parseFloat(svg.getAttribute("height") ?? "1");
			return await svgToPng(svg, Math.min(1, 800 / Math.max(w, h)), 1600);
		} catch {
			return null;
		}
	}

	followLink(href: string): void {
		const m = /^xmind:#(.+)$/.exec(href);
		if (m) {
			const id = m[1];
			const si = this.wb.sheets.findIndex((s) => {
				let found = false;
				walk(s.rootTopic, (x) => {
					if (x.id === id) found = true;
				});
				return found;
			});
			if (si >= 0) {
				this.switchSheet(si);
				this.select(id);
			}
			return;
		}
		this.host.openHref(href);
	}

	/* ================================================================ */
	/* toolbar                                                           */
	/* ================================================================ */

	private toolButtons: Record<string, HTMLElement> = {};

	private buildToolbar(): void {
		const tr = t();
		const tb = this.toolbar;
		const btn = (key: string, icons: string[], label: string, fn: (e: MouseEvent) => void, group: HTMLElement) => {
			const b = group.createDiv({ cls: "xs-tool clickable-icon", attr: { "aria-label": label, "data-tooltip-position": "bottom" } });
			setIconFallback(b, icons, label);
			b.addEventListener("click", (e) => {
				fn(e);
			});
			this.toolButtons[key] = b;
			return b;
		};
		const g1 = tb.createDiv({ cls: "xs-tool-group" });
		btn("undo", ["undo-2", "undo"], tr.undo, () => this.undo(), g1);
		btn("redo", ["redo-2", "redo"], tr.redo, () => this.redo(), g1);
		const g2 = tb.createDiv({ cls: "xs-tool-group" });
		btn("child", ["corner-down-right"], tr.addSubtopic, () => this.addChildTopic(), g2);
		btn("sibling", ["list-plus", "plus"], tr.addSibling, () => this.addSibling(), g2);
		btn("floating", ["plus-circle", "circle-plus"], tr.addFloating, () => this.addFloating(), g2);
		const g3 = tb.createDiv({ cls: "xs-tool-group" });
		btn("rel", ["spline", "waypoints", "share-2"], tr.relationship, () => this.startRelationship(), g3);
		btn("summary", ["braces"], tr.addSummary, () => this.addSummaryToSelection(), g3);
		btn("boundary", ["square-dashed", "box-select", "square"], tr.addBoundary, () => this.addBoundaryToSelection(), g3);
		btn("note", ["sticky-note", "file-text"], tr.note, () => void this.editNoteFor(), g3);
		btn("link", ["link"], tr.hyperlink, () => void this.editLink(), g3);
		btn("label", ["tag"], tr.labels, () => void this.editLabels(), g3);
		btn("image", ["image-plus", "image"], tr.insertImage, (e) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle(tr.fromVault).setIcon("vault").onClick(() => void this.insertImageFromVault()));
			m.addItem((i) => i.setTitle(tr.fromComputer).setIcon("upload").onClick(() => this.insertImageFromComputer()));
			m.showAtMouseEvent(e);
		}, g3);
		const g4 = tb.createDiv({ cls: "xs-tool-group" });
		btn("width", ["move-horizontal", "arrow-left-right"], tr.autoWidth, () => this.autoWidthSelection(), g4);
		btn("structure", ["network", "git-fork"], tr.structure, (e) => this.showStructureMenu(e), g4);
		btn("theme", ["palette"], tr.theme, (e) => this.showThemeMenu(e), g4);
		const g6 = tb.createDiv({ cls: "xs-tool-group" });
		btn("export", ["download", "share"], tr.exportMenu, (e) => this.showExportMenu(e), g6);
		btn("panel", ["panel-right", "sidebar"], tr.togglePanel, () => {
			this.panel.setVisible(!this.panel.visible);
			this.updateToolbarState();
		}, g6);

		const zb = this.zoomBar;
		const zbtn = (key: string, icons: string[], label: string, fn: () => void) => {
			const b = zb.createDiv({ cls: "xs-tool clickable-icon", attr: { "aria-label": label, "data-tooltip-position": "top" } });
			setIconFallback(b, icons, label);
			b.addEventListener("click", fn);
			this.toolButtons[key] = b;
		};
		zbtn("zoomout", ["zoom-out", "minus"], tr.zoomOut, () => this.zoomBy(1 / 1.25, undefined, undefined, true));
		this.zoomLabel = zb.createDiv({ cls: "xs-zoom-label", text: "100%", attr: { "aria-label": tr.zoomInputHint, "data-tooltip-position": "top" } });
		this.zoomLabel.addEventListener("click", () => this.editZoom());
		zbtn("zoomin", ["zoom-in", "plus"], tr.zoomIn, () => this.zoomBy(1.25, undefined, undefined, true));
		zb.createDiv({ cls: "xs-zoom-sep" });
		zbtn("fit", ["maximize", "expand"], tr.fit, () => this.fit());
		zbtn("center", ["locate-fixed", "crosshair"], tr.center, () => this.centerRoot());
	}

	private updateToolbarState(): void {
		const has = this.sel.size > 0;
		const b = this.toolButtons;
		b.undo?.toggleClass("is-disabled", !this.undoStack.length);
		b.redo?.toggleClass("is-disabled", !this.redoStack.length);
		for (const k of ["note", "link", "label", "image", "rel", "summary"]) b[k]?.toggleClass("is-disabled", !has);
		const fixed = has && [...this.sel].some((id) => this.layout?.nodes.get(id)?.fixedWidth);
		b.width?.toggleClass("is-disabled", !fixed);
		b.panel?.toggleClass("is-active", this.panel.visible);
	}
}

/* ------------------------------------------------------------------ */

function isInput(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT" || target.isContentEditable);
}

function isDarkColor(c: string): boolean {
	const m = /^#([0-9a-f]{6})$/i.exec(c);
	if (!m) return false;
	const v = parseInt(m[1], 16);
	const r = (v >> 16) & 255;
	const g = (v >> 8) & 255;
	const b = v & 255;
	return r * 0.299 + g * 0.587 + b * 0.114 < 110;
}

export function setIconFallback(el: HTMLElement, icons: string[], label: string): void {
	for (const name of icons) {
		el.empty();
		setIcon(el, name);
		if (el.querySelector("svg")) return;
	}
	el.setText(label.slice(0, 1));
}

async function imageSize(bytes: Uint8Array, mime: string): Promise<{ w: number; h: number }> {
	const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
	try {
		const img = new Image();
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new Error("bad image"));
			img.src = url;
		});
		return { w: img.naturalWidth || 160, h: img.naturalHeight || 120 };
	} catch {
		return { w: 160, h: 120 };
	} finally {
		URL.revokeObjectURL(url);
	}
}


function commands(d: string): string {
	return d.replace(/[^A-Za-z]/g, "");
}

function cssEscape(s: string): string {
	return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&");
}

function showMenu(m: Menu, at: MouseEvent | { x: number; y: number }): void {
	if (at instanceof MouseEvent) m.showAtMouseEvent(at);
	else m.showAtPosition(at);
}

function collapsePath(d: string): string {
	const re = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
	const nums = d.match(re);
	if (!nums || nums.length < 2) return d;
	let i = 0;
	return d.replace(re, () => (i++ % 2 === 0 ? nums[0] : nums[1]));
}

function mod(a: number, n: number): number {
	return ((a % n) + n) % n;
}

/** Grid spacing on screen: keeps dots between ~14 and ~44 px apart at any zoom. */
function gridSize(k: number): number {
	if (!isFinite(k) || k <= 0) return 24;
	let s = 24 * k;
	while (s < 14) s *= 2;
	while (s > 44) s /= 2;
	return s;
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}
