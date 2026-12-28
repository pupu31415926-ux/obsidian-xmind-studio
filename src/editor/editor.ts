import { App, Component, Notice, Platform } from "obsidian";
import type { XImage, XRelationship, XSheet, XTopic, XWorkbook } from "../model/types";
import { childList, cleanupChildren, cloneTopics, newId, newTopic, peekChildren, TOPIC_LINK, TopicIndex, type TopicRef, walk, formatRange } from "../model/tree";
import { noteMarkdown, setNoteMarkdown } from "../model/notes";
import { layoutSheet, reversedOrder, STRUCTURES, getSheetFlag, setSheetFlag, type LNode, type MapLayout, type SheetFlag } from "../render/layout";
import { renderLayout, relGeometry, topicElement, translated, topicRadius, type Pt } from "../render/renderer";
import { buildXMindTheme, getTheme, THEME_PREFIX, setThemeFont, themeFont } from "../render/themes";
import { svgEl, fmt } from "../render/svg";
import { t } from "../i18n";
import { addBoundary, addSummary, insertAttached, keepSides, pruneRelationships, removeTopic, rightSide, getRightNumber, setRightNumber } from "./ops";
import { editNote, linkModal, promptText } from "./modals";
import { bytesToDataUrl, mimeFor } from "./export";
import { SearchBar } from "./search";
import { OutlineView } from "./outline";
import { onDragLeave, onDragOver, onDrop, onHover } from "./vault-drop";
import { copyStyle, pasteStyle, paintClick, startPainter, stopPainter } from "./painter";
import { FormatPanel } from "./panel";
import { animateTransition as animateTransitionImpl, fadeInContent as fadeInContentImpl } from "./animation";
import { scheduleApply as scheduleApplyImpl, applyView as applyViewImpl, setView as setViewImpl, fitView, stopViewAnimation as stopViewAnimationImpl, wheelZoom as wheelZoomImpl, zoomTo as zoomToImpl, fit as fitImpl, centerRoot as centerRootImpl, zoomBy as zoomByImpl, toMap as toMapImpl, ensureVisible as ensureVisibleImpl, topicAt as topicAtImpl, editZoom as editZoomImpl, onWheel as onWheelImpl } from "./viewport";
import { switchSheet as switchSheetImpl, addSheet as addSheetImpl, renameSheet as renameSheetImpl, duplicateSheet as duplicateSheetImpl, deleteSheet as deleteSheetImpl, moveSheet as moveSheetImpl, startTabDrag as startTabDragImpl, moveSheetTo as moveSheetToImpl, renderSheetBar as renderSheetBarImpl } from "./sheets";
import { createImeInput, focusImeInput, startEdit as startEditImpl, positionEditor as positionEditorImpl, commitEdit as commitEditImpl, cancelEdit as cancelEditImpl } from "./text-edit";
import { cancelDrag as cancelDragImpl, hit as hitImpl, isChrome as isChromeImpl, clickKey as clickKeyImpl, onPointerDown as onPointerDownImpl, clearSelection as clearSelectionImpl, onDoubleClick as onDoubleClickImpl, onPointerMove as onPointerMoveImpl, onPointerUp as onPointerUpImpl, draggedIds as draggedIdsImpl, computeDrop as computeDropImpl, clearDragLayer as clearDragLayerImpl, makeDragClone as makeDragCloneImpl, drawDragFeedback as drawDragFeedbackImpl, performDrop as performDropImpl } from "./pointer";
import { onKeyDown as onKeyDownImpl, navigate as navigateImpl } from "./keyboard";
import { onContextMenu as onContextMenuImpl, showContextMenu as showContextMenuImpl, showThemeMenu as showThemeMenuImpl, showStructureMenu as showStructureMenuImpl, showExportMenu as showExportMenuImpl, buildToolbar as buildToolbarImpl, updateToolbarState as updateToolbarStateImpl } from "./menus";
import { copyTopics as copyTopicsImpl, onCopy as onCopyImpl, onPaste as onPasteImpl, pasteTopics as pasteTopicsImpl, pasteFromMenu as pasteFromMenuImpl, copyFromMenu as copyFromMenuImpl, sharedClips, type TopicClip } from "./clipboard";
import type { ExportSettings } from "./exporting";
import { buildExportSvg as buildExportSvgImpl, exportName as exportNameImpl, exportPng as exportPngImpl, exportSvg as exportSvgImpl, exportMarkdown as exportMarkdownImpl, copyOutline as copyOutlineImpl, thumbnail as thumbnailImpl } from "./exporting";
import { isDarkColor, isInput, imageSize } from "./util";
import type { Snapshot, DragMode, DropTarget, Hit } from "./types";

/** A vault file dropped onto the map. */
export interface VaultDropItem {
	title: string;
	href: string;
	image?: { bytes: Uint8Array; name: string };
}

export interface EditorHost {
	app: App;
	onChange(): void;
	openHref(href: string): void;
	/** Vault files being dropped (empty when the drop comes from outside Obsidian). */
	vaultDrop(e: DragEvent): Promise<VaultDropItem[]>;
	/** Shows the page preview for a link that points to a vault note. */
	hoverLink(e: MouseEvent, el: HTMLElement, href: string): void;
	pickNoteLink(): Promise<string | null>;
	pickVaultImage(): Promise<{ bytes: Uint8Array; name: string } | null>;
	/** Writes exported files next to the map; asks before replacing existing ones. Returns the written paths, or null when cancelled. */
	exportFiles(files: { name: string; data: string | Uint8Array }[]): Promise<string[] | null>;
	exportSettings(): ExportSettings;
	setExportSettings(s: ExportSettings): void;
	createNote(name: string, content: string): Promise<void>;
	baseName(): string;
	/** Path of the .xmind file (for resolving links in note previews). */
	sourcePath(): string;
	/** A link as Markdown when it points to a file of the vault, otherwise null (for Markdown exports). */
	vaultLink?(href: string, title: string): string | null;
	/** Copies a link to a topic of this map for use in notes. */
	copyTopicLink?(topicId: string, title: string): void;
	showPanel: boolean;
	defaultTheme: string;
	/** "right": right-drag pans and left-drag box-selects; "left": left-drag pans and Shift+left-drag box-selects. */
	panMode(): "right" | "left";
	/** Zoom change per mouse-wheel notch, in percent. */
	zoomStep(): number;
	showGrid(): boolean;
	setShowGrid(on: boolean): void;
	/** Alignment guides while floating topics are dragged. */
	showGuides(): boolean;
	setShowGuides(on: boolean): void;
	autoMaxWidth: number;
	panelWidth: number;
	onPanelResize(width: number): void;
}

/** Undo history limit in characters (about twice as many bytes). */
const UNDO_CHARS = 40_000_000;

export class MindMapEditor extends Component {
	readonly el: HTMLElement;
	toolbar: HTMLElement;
	zoomBar: HTMLElement;
	canvas: HTMLElement;
	svg: SVGSVGElement;
	viewport: SVGGElement;
	exitLayer: SVGGElement;
	content: SVGGElement;
	selLayer: SVGGElement;
	private ringLayer: SVGGElement;
	private handleLayer: SVGGElement;
	dragLayer: SVGGElement;
	overlay: HTMLElement;
	sheetBar: HTMLElement;
	hintEl: HTMLElement;
	zoomLabel: HTMLElement | null = null;
	panel: FormatPanel;
	search: SearchBar;
	outline: OutlineView;

	wb!: XWorkbook;
	sheetIdx = 0;
	layout!: MapLayout;
	sel = new Set<string>();
	selRel: string | null = null;
	selBoundary: { owner: string; id: string } | null = null;
	selSummary: { owner: string; id: string } | null = null;

	view = { x: 0, y: 0, k: 1 };
	viewAnim = 0;
	views = new Map<string, { x: number; y: number; k: number }>();
	undoStack: Snapshot[] = [];
	redoStack: Snapshot[] = [];
	/** `typed`: editing began by typing over the selected topic rather than by opening its text. */
	editing: { id: string; ta: HTMLTextAreaElement; original: string; snap: Snapshot; typed: boolean } | null = null;
	relFrom: string | null = null;
	drag: DragMode = { kind: "none" };
	pointers = new Map<number, { x: number; y: number }>();
	imageUrls = new Map<string, string>();
	/** Off-screen text field that has the keyboard while topics are selected, so input methods work. */
	ime: HTMLTextAreaElement | null = null;
	/** Sheet strings of the latest snapshot, shared with the next one where nothing changed. */
	private lastSheets: string[] = [];
	private longPress = 0;
	lastDown: { t: number; x: number; y: number; key: string } | null = null;
	reducedMotion = false;
	zoomTarget: { x: number; y: number; k: number } | null = null;
	layoutSheetId: string | null = null;
	/** Whether Ctrl/⌘ is physically held (a trackpad pinch sends ctrlKey without it). */
	modifierDown = false;
	applyQueued = 0;
	gridEl: HTMLElement;
	gridOn = false;
	suppressMenuUntil = 0;
	/** View last written to the SVG (differs from `view` while a large map zooms as a bitmap). */
	committedView: { x: number; y: number; k: number } | null = null;
	liveTimer = 0;
	painter: { sticky: boolean; started: number } | null = null;

	/** Topics copied in any open map. */
	get clipboard(): TopicClip | null {
		return sharedClips.topics;
	}
	set clipboard(c: TopicClip | null) {
		sharedClips.topics = c;
	}

	/** Style copied with the format painter / "Copy style" in any open map. */
	get styleClip(): Record<string, string> | null {
		return sharedClips.style;
	}
	set styleClip(s: Record<string, string> | null) {
		sharedClips.style = s;
	}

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
		this.ringLayer = svgEl("g", {}, this.selLayer);
		this.handleLayer = svgEl("g", {}, this.selLayer);
		this.dragLayer = svgEl("g", { class: "xs-drag-layer" }, this.viewport);
		this.overlay = this.canvas.createDiv({ cls: "xs-overlay" });
		this.hintEl = this.canvas.createDiv({ cls: "xs-hint" });
		this.toolbar = this.canvas.createDiv({ cls: "xs-toolbar" });
		this.zoomBar = this.canvas.createDiv({ cls: "xs-zoombar" });
		this.panel = new FormatPanel(this, body);
		this.search = new SearchBar(this);
		this.outline = new OutlineView(this);
		this.panel.setVisible(host.showPanel && !Platform.isPhone, false);
		this.sheetBar = this.el.createDiv({ cls: "xs-sheetbar" });
		this.buildToolbar();
		this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
		createImeInput(this);
		this.applyGrid();
	}

	override onload(): void {
		const c = this.canvas;
		this.registerDomEvent(c, "pointerdown", (e) => this.onPointerDown(e));
		this.registerDomEvent(c, "pointermove", (e) => this.onPointerMove(e));
		this.registerDomEvent(c, "pointerup", (e) => this.onPointerUp(e));
		this.registerDomEvent(c, "pointercancel", (e) => {
			// the system took the pointer away (gesture, pen lifted, alert): nothing was dropped
			this.cancelDrag();
			this.onPointerUp(e);
		});
		// the canvas passes the keyboard on to the text field input methods need
		this.registerDomEvent(c, "focus", () => focusImeInput(this));
		this.registerDomEvent(c, "dblclick", (e) => e.preventDefault());
		this.registerDomEvent(c, "mousedown", (e) => {
			if (e.button === 1) e.preventDefault(); // no autoscroll / paste on middle click
		});
		this.registerDomEvent(c, "contextmenu", (e) => this.onContextMenu(e));
		this.registerDomEvent(c, "wheel", (e) => this.onWheel(e), { passive: false });
		this.registerDomEvent(c, "keydown", (e) => this.onKeyDown(e));
		this.listenToWindow();
		// moving the tab to its own window (or back) gives it another window and document
		this.register(c.onWindowMigrated(() => this.listenToWindow()));
		this.registerDomEvent(c, "dragover", (e) => onDragOver(this, e));
		this.registerDomEvent(c, "dragleave", (e) => onDragLeave(this, e));
		this.registerDomEvent(c, "drop", (e) => void onDrop(this, e));
		this.registerDomEvent(c, "mouseover", (e) => onHover(this, e));
		const ro = new ResizeObserver(() => this.applyView());
		ro.observe(c);
		this.register(() => ro.disconnect());
	}

	private unlistenWindow: () => void = () => undefined;

	/** Listeners that live on the window and document the map is shown in. */
	private listenToWindow(): void {
		this.unlistenWindow();
		const c = this.canvas;
		const doc = c.ownerDocument;
		const win = doc.defaultView ?? window;
		const trackMods = (e: KeyboardEvent) => (this.modifierDown = e.ctrlKey || e.metaKey);
		const blur = () => (this.modifierDown = false);
		win.addEventListener("keydown", trackMods, true);
		win.addEventListener("keyup", trackMods, true);
		win.addEventListener("blur", blur);
		// clipboard events target <body> when a non-editable element has focus, so listen on the document
		const mine = () => doc.activeElement === c || (!!this.ime && doc.activeElement === this.ime);
		const copy = (e: ClipboardEvent) => void (mine() && this.onCopy(e, false));
		const cut = (e: ClipboardEvent) => void (mine() && this.onCopy(e, true));
		const paste = (e: ClipboardEvent) => void (mine() && this.onPaste(e));
		doc.addEventListener("copy", copy);
		doc.addEventListener("cut", cut);
		doc.addEventListener("paste", paste);
		this.unlistenWindow = () => {
			win.removeEventListener("keydown", trackMods, true);
			win.removeEventListener("keyup", trackMods, true);
			win.removeEventListener("blur", blur);
			doc.removeEventListener("copy", copy);
			doc.removeEventListener("cut", cut);
			doc.removeEventListener("paste", paste);
		};
	}

	/** The map was closed; what still arrives (a dialog, a picture being read) must not touch it any more. */
	private closed = false;

	override onunload(): void {
		this.closed = true;
		this.unlistenWindow();
		this.panel.close();
		this.stopLongPress();
		window.cancelAnimationFrame(this.viewAnim);
		window.cancelAnimationFrame(this.applyQueued);
		window.clearTimeout(this.liveTimer);
		for (const url of this.imageUrls.values()) URL.revokeObjectURL(url);
		this.imageUrls.clear();
		this.el.remove();
	}

	/* ================================================================ */
	/* loading                                                           */
	/* ================================================================ */

	/**
	 * Shows a workbook. With keepView it is another version of the open file (changed on disk):
	 * sheet, view and undo history stay, and undo brings back the version shown before.
	 */
	loadWorkbook(wb: XWorkbook, keepView = false, sheetIdx?: number): void {
		// a topic being edited or dragged belongs to the old workbook
		this.replacing = true;
		this.cancelDrag();
		this.cancelEdit();
		this.replacing = false;
		this.stopPainter();
		this.cancelRelationship();
		for (const url of this.imageUrls.values()) URL.revokeObjectURL(url);
		this.imageUrls.clear();
		const old = this.wb as XWorkbook | undefined;
		if (keepView && old) {
			this.pushUndo(this.snapshot());
			// pictures the older version needs; unused ones are not written to the file
			for (const [path, bytes] of old.files) if (path.startsWith("resources/") && !wb.files.has(path)) wb.files.set(path, bytes);
			const shown = old.sheets[this.sheetIdx]?.id;
			const same = wb.sheets.findIndex((s) => s.id === shown);
			if (same >= 0) this.sheetIdx = same;
		}
		this.wb = wb;
		if (!keepView) {
			const active = wb.sheets.findIndex((s) => s.id === wb.metadata.activeSheetId);
			this.sheetIdx = sheetIdx ?? Math.max(0, active);
			this.undoStack = [];
			this.redoStack = [];
			this.lastSheets = [];
			this.sel.clear();
			this.selRel = this.selBoundary = this.selSummary = null;
		}
		if (this.sheetIdx >= wb.sheets.length) this.sheetIdx = 0;
		if (!keepView) {
			// a view of its own: another file may have used the same sheet id
			this.layoutSheetId = null;
			this.views.clear();
		}
		this.relayout(keepView);
		if (!keepView) this.fadeInContent();
		this.renderSheetBar();
		this.panel.refresh();
	}

	private replacing = false;

	/** Something was taken back that may have been saved halfway: the file has to be brought in line. */
	takenBack(): void {
		if (!this.replacing) this.host.onChange();
	}

	get sheet(): XSheet {
		const sheet = this.wb.sheets[this.sheetIdx] ?? this.wb.sheets[0];
		if (!sheet) throw new Error("The workbook has no sheets");
		return sheet;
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

	resolveImageData = (src: string): string | null => {
		if (src.startsWith("xap:")) {
			const path = src.slice(4);
			const bytes = this.wb.files.get(path);
			return bytes ? bytesToDataUrl(bytes, mimeFor(path)) : null;
		}
		if (src.startsWith("data:")) return src;
		return null;
	};

	layoutOptions() {
		return { resolveImage: this.resolveImage, autoMaxWidth: this.host.autoMaxWidth };
	}

	/** Recomputes the layout and redraws; animates topics from their previous positions. */
	relayout(animate: boolean | "fast" = true): void {
		const prev = this.layout;
		// never animate between two different sheets: their contents are unrelated
		const prevSheet = this.layoutSheetId;
		const sameSheet = prevSheet === this.sheet.id;
		if (!sameSheet) {
			animate = false;
			this.stopTransitions();
			this.stopViewAnimation();
			if (prevSheet) this.views.set(prevSheet, { ...this.view });
		}
		this.layoutSheetId = this.sheet.id;
		this.layout = layoutSheet(this.sheet, this.layoutOptions());
		// Each sheet keeps its own view; one seen for the first time is fitted. The view is set before
		// drawing: at another scale the browser would have to lay out all text a second time.
		if (!sameSheet) this.view = { ...(this.views.get(this.sheet.id) ?? fitView(this, 1)) };
		for (const id of [...this.sel]) if (!this.layout.nodes.has(id)) this.sel.delete(id);
		if (this.selRel && !this.sheet.relationships?.some((r) => r.id === this.selRel)) this.selRel = null;
		this.paint(animate && prev ? { prev, fast: animate === "fast" } : null);
	}

	/** Ends running topic transitions immediately (e.g. when the sheet changes). */
	stopTransitions(): void {
		this.exitLayer.empty();
		for (const el of Array.from(this.content.querySelectorAll("[data-key]"))) for (const a of el.getAnimations()) a.cancel();
		this.content.getAnimations().forEach((a) => a.cancel());
	}

	/** Full redraw of the current layout. */
	paint(anim: { prev: MapLayout; fast: boolean } | null = null): void {
		const canAnimate = !!anim && !this.reducedMotion && this.layout.all.length < 900;
		const oldKeyed = new Map<string, Element>();
		// previous positions / paths, recorded before unchanged topics are reused and moved
		const oldGeo = new Map<string, { tx: string | null; ty: string | null; d: string | null }>();
		if (canAnimate) {
			const record = (el: Element) => {
				const key = el.getAttribute("data-key") as string;
				oldKeyed.set(key, el);
				oldGeo.set(key, { tx: el.getAttribute("data-tx"), ty: el.getAttribute("data-ty"), d: el.getAttribute("d") });
			};
			this.content.querySelectorAll("[data-key]").forEach(record);
			this.selLayer.querySelectorAll("[data-key]").forEach(record);
		}
		renderLayout(this.layout, this.sheet, this.content, {
			interactive: true,
			reuse: true,
			selectedRel: this.selRel,
			selectedBoundary: this.selBoundary?.id ?? null,
			selectedSummary: this.selSummary?.id ?? null,
			editingId: this.editing?.id ?? null,
		});
		this.markedOther = this.otherSelection();
		this.paintSelection();
		this.search?.refresh();
		this.outline?.refresh();
		this.canvas.setCssProps({ "--xs-map-bg": this.layout.theme.background });
		this.el.toggleClass("xs-dark-map", isDarkColor(this.layout.theme.background));
		this.applyView();
		this.updateToolbarState();
		if (canAnimate && anim) this.animateTransition(anim.prev, oldKeyed, anim.fast ? 140 : 260, oldGeo);
	}

	/** The element a topic is drawn in; null while it is hidden in a collapsed branch. */
	topicEl(id: string): SVGElement | null {
		return topicElement(this.content, id);
	}

	/** Topic elements that look selected, and the rings around them, by topic. */
	private marked = new Set<SVGElement>();
	private rings = new Map<string, { el: SVGElement; size: string; at: string }>();
	private markedOther = "";

	/** The selected relationship, boundary or summary. */
	private otherSelection(): string {
		return [this.selRel, this.selBoundary?.id, this.selSummary?.id].join("|");
	}

	/** Rings around the selected topics. What did not change stays: a box selection may hold thousands. */
	private paintRings(): void {
		const editingId = this.editing?.id ?? null;
		const marked = new Set<SVGElement>();
		for (const id of this.sel) {
			const el = this.topicEl(id);
			if (!el) continue;
			marked.add(el);
			if (!this.marked.has(el)) el.addClass("is-selected");
		}
		for (const el of this.marked) if (!marked.has(el)) el.removeClass("is-selected");
		this.marked = marked;

		const rings = new Map<string, { el: SVGElement; size: string; at: string }>();
		for (const id of this.sel) {
			const n = this.layout.nodes.get(id);
			if (!n) continue;
			const r = topicRadius(n) + 1;
			const size = `${n.w},${n.h},${r},${id === editingId}`;
			const at = `translate(${fmt(n.x)},${fmt(n.y)})`;
			let ring = this.rings.get(id);
			if (ring?.size === size) {
				this.rings.delete(id);
				if (ring.at !== at) {
					ring.at = at;
					ring.el.setAttribute("data-tx", fmt(n.x));
					ring.el.setAttribute("data-ty", fmt(n.y));
					ring.el.setAttribute("transform", at);
				}
			} else {
				const el = translated("g", `sel:${id}`, n.x, n.y, { class: "xs-sel" + (id === editingId ? " is-editing" : "") }, this.ringLayer);
				svgEl("rect", { x: -6, y: -6, width: fmt(n.w + 12), height: fmt(n.h + 12), rx: fmt(r + 2), class: "xs-sel-glow" }, el);
				svgEl("rect", { x: -4, y: -4, width: fmt(n.w + 8), height: fmt(n.h + 8), rx: fmt(r), class: "xs-sel-ring" }, el);
				ring = { el, size, at };
			}
			rings.set(id, ring);
		}
		for (const old of this.rings.values()) old.el.remove();
		this.rings = rings;
	}

	/** Redraws only selection rings, handles and selected states. */
	paintSelection(): void {
		this.paintRings();
		const layer = this.handleLayer;
		layer.empty();
		const editingId = this.editing?.id ?? null;
		// width handle for a single selected topic
		const only = this.sel.size === 1 ? this.layout.nodes.get(this.primary() ?? "") : undefined;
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
		const other = this.otherSelection();
		if (other !== this.markedOther) {
			this.markedOther = other;
			const toggleSel = (selector: string, attr: string, id: string | null) => {
				this.content.querySelectorAll(selector).forEach((el) => el.toggleClass("is-selected", !!id && el.getAttribute(attr) === id));
			};
			toggleSel(".xs-relationship", "data-rel", this.selRel);
			toggleSel(".xs-boundary", "data-boundary", this.selBoundary?.id ?? null);
			toggleSel(".xs-summary", "data-summary", this.selSummary?.id ?? null);
		}
		this.updateToolbarState();
	}

	handleOnLeft(n: LNode): boolean {
		return n.side === "left" || (n.parent?.struct === "tree" && n.parent.dir === "left");
	}

	animateTransition(prev: MapLayout, oldKeyed: Map<string, Element>, duration: number, oldGeo: Map<string, { tx: string | null; ty: string | null; d: string | null }>): void {
		return animateTransitionImpl(this, prev, oldKeyed, duration, oldGeo);
	}

	fadeInContent(): void {
		return fadeInContentImpl(this);
	}

	scheduleApply(): void {
		return scheduleApplyImpl(this);
	}

	applyView(): void {
		return applyViewImpl(this);
	}

	setView(target: { x: number; y: number; k: number }, animate = true, duration = 280): void {
		return setViewImpl(this, target, animate, duration);
	}

	stopViewAnimation(): void {
		return stopViewAnimationImpl(this);
	}

	wheelZoom(f: number, px: number, py: number, animate = true): void {
		return wheelZoomImpl(this, f, px, py, animate);
	}

	zoomTo(k: number): void {
		return zoomToImpl(this, k);
	}

	fit(maxK = 1.5, animate = true): void {
		return fitImpl(this, maxK, animate);
	}

	centerRoot(): void {
		return centerRootImpl(this);
	}

	zoomBy(f: number, cx?: number, cy?: number, animate = false): void {
		return zoomByImpl(this, f, cx, cy, animate);
	}

	toMap(clientX: number, clientY: number): Pt {
		return toMapImpl(this, clientX, clientY);
	}

	ensureVisible(id: string): void {
		return ensureVisibleImpl(this, id);
	}

	topicAt(p: Pt, pad = 0, except?: ReadonlySet<LNode>): LNode | null {
		return topicAtImpl(this, p, pad, except);
	}

	/* ================================================================ */
	/* mutation & history                                                */
	/* ================================================================ */

	snapshot(): Snapshot {
		const known = this.lastSheets;
		this.lastSheets = this.wb.sheets.map((s, i) => {
			const json = JSON.stringify(s);
			return known[i] === json ? known[i] : json;
		});
		return { sheets: this.lastSheets, sheetIdx: this.sheetIdx, sel: [...this.sel] };
	}

	restore(s: Snapshot): void {
		this.wb.sheets = s.sheets.map((x) => JSON.parse(x) as XSheet);
		this.sheetIdx = Math.min(s.sheetIdx, this.wb.sheets.length - 1);
		this.sel = new Set(s.sel);
		this.selRel = null;
		this.selBoundary = null;
		this.selSummary = null;
		this.relayout();
		this.renderSheetBar();
		this.panel.refresh();
	}

	/**
	 * Adds a step to the undo or redo history: at most 200, and fewer (but at least 20) when a big
	 * map would fill the memory. Sheets that did not change share their text with the step before.
	 */
	private remember(stack: Snapshot[], s: Snapshot): void {
		const before = stack[stack.length - 1]?.sheets;
		s.size = s.sheets.reduce((sum, x, i) => sum + (before?.[i] === x ? 0 : x.length), 0);
		stack.push(s);
		let total = 0;
		let keep = 0;
		for (let i = stack.length - 1; i >= 0; i--) {
			total += stack[i]?.size ?? 0;
			if (keep >= 200 || (keep >= 20 && total > UNDO_CHARS)) break;
			keep++;
		}
		stack.splice(0, stack.length - keep);
	}

	pushUndo(s: Snapshot): void {
		this.remember(this.undoStack, s);
		this.redoStack = [];
	}

	/**
	 * Runs fn as one undoable change, completely or not at all: when it fails halfway, the map goes
	 * back to what it was. When nothing changed, no undo step is added and nothing is saved.
	 */
	mutate(fn: () => void, opts: { refreshPanel?: boolean; sheets?: boolean; animate?: boolean } = {}): void {
		// a dialog of this map may still have been open when it was closed
		if (this.closed) return;
		if (this.editing) this.commitEdit();
		const snap = this.snapshot();
		let changed: boolean;
		try {
			fn();
			// relationships go with the topics they belong to
			if (!opts.sheets) pruneRelationships(this.sheet, snap.sheets[snap.sheetIdx] ?? "");
			const now = this.snapshot().sheets;
			changed = now.length !== snap.sheets.length || now.some((s, i) => s !== snap.sheets[i]);
			this.relayout(opts.animate ?? true);
		} catch (e) {
			this.restore(snap);
			new Notice(t().actionFailed);
			throw e;
		}
		if (changed) {
			this.pushUndo(snap);
			this.updateToolbarState();
		}
		if (opts.sheets) this.renderSheetBar();
		if (opts.refreshPanel !== false) this.panel.refresh();
		if (changed) this.host.onChange();
	}

	undo(): void {
		this.travel(this.undoStack, this.redoStack);
	}

	redo(): void {
		this.travel(this.redoStack, this.undoStack);
	}

	private travel(from: Snapshot[], to: Snapshot[]): void {
		if (this.editing) this.commitEdit();
		// committing the text above may have started a new history
		const s = (from === this.undoStack || from === this.redoStack ? from : []).pop();
		if (!s) return;
		this.remember(to, this.snapshot());
		this.restore(s);
		this.host.onChange();
	}

	index(): TopicIndex {
		return new TopicIndex(this.sheet);
	}

	selectedTopics(): XTopic[] {
		const idx = this.index();
		return [...this.sel].map((id) => idx.topic(id)).filter((x): x is XTopic => !!x);
	}

	/** Selected topics without those whose ancestor is also selected. */
	topLevelSelection(includeRoot = false): string[] {
		const idx = this.index();
		const ids = new Set([...this.sel].filter((id) => idx.get(id) && (includeRoot || id !== this.sheet.rootTopic.id)));
		return [...ids].filter((id) => {
			for (let p = idx.parent(id); p; p = idx.parent(p.id)) if (ids.has(p.id)) return false;
			return true;
		});
	}

	selectAll(): void {
		this.sel = new Set(this.layout.all.map((n) => n.id));
		this.selRel = this.selBoundary = this.selSummary = null;
		this.paintSelection();
		this.panel.refresh();
	}

	/** Selects a topic and brings it into view, unfolding the branches it is hidden in. */
	reveal(id: string): void {
		const idx = this.index();
		const folded: string[] = [];
		for (let p = idx.parent(id); p; p = idx.parent(p.id)) if (p.branch === "folded") folded.push(p.id);
		if (folded.length) {
			this.mutate(() => {
				const i2 = this.index();
				for (const f of folded) delete i2.topic(f)?.branch;
			});
		}
		this.select(id);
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

	defaultTitle(parent: XTopic): string {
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
	keepRootBalance(parent: XTopic, delta: number, refIndex?: number): void {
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
			created = newTopic(parent.id === this.sheet.rootTopic.id ? t().mainTopic : t().subtopic);
			created.children = { attached: [ref.topic] };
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

	afterCreate(id: string): void {
		if (this.outline.active) {
			this.sel = new Set([id]);
			this.outline.focusRow(id, null, true);
			return;
		}
		this.select(id);
		this.startEdit(id);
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
			});
			this.selSummary = null;
			this.panel.refresh();
			return;
		}
		const ids = this.topLevelSelection();
		const [firstId] = ids;
		if (!firstId) return;
		// choose next selection
		const firstRef = this.index().get(firstId);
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
			const all = this.index();
			const sides = rightSide(this.sheet.rootTopic);
			for (const id of ids) removeTopic(this.sheet, id, all);
			keepSides(this.sheet.rootTopic, sides);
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

	/** Moves a topic up (-1) or down (1) among its siblings: as drawn on the map, or in list order. */
	moveSibling(delta: -1 | 1, asDrawn = true): void {
		const id = this.primary();
		if (!id) return;
		const ref = this.index().get(id);
		if (!ref?.parent || ref.kind !== "attached") return;
		const list = peekChildren(ref.parent, "attached");
		const n = this.layout.nodes.get(id);
		const j = ref.index + (asDrawn && n && reversedOrder(n) ? -delta : delta);
		if (j < 0 || j >= list.length) return;
		this.mutate(() => {
			const l = childList(ref.parent as XTopic, "attached");
			const other = l[j];
			if (!other) return;
			l[j] = ref.topic;
			l[ref.index] = other;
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

	finishRelationship(target: string): void {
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

	cancelRelationship(): void {
		this.relFrom = null;
		this.canvas.removeClass("is-linking");
		this.showHint(null);
	}

	showHint(text: string | null): void {
		this.hintEl.setText(text ?? "");
		this.hintEl.toggleClass("is-visible", !!text);
	}

	async editNoteFor(id?: string): Promise<void> {
		const tid = id ?? this.primary();
		if (!tid) return;
		const topic = this.index().topic(tid);
		if (!topic) return;
		const v = await editNote(this.host.app, topic.title ?? "", noteMarkdown(topic), this.host.sourcePath());
		if (v === null || v === noteMarkdown(topic)) return;
		this.mutate(() => {
			const t0 = this.index().topic(tid);
			if (t0) setNoteMarkdown(t0, v);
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
		const [first] = this.selectedTopics();
		if (!first) return;
		const current = (first.labels ?? []).join(", ");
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
		const [first] = this.selectedTopics();
		if (!first) return;
		const has = first.markers?.some((m) => m.markerId === markerId) ?? false;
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
		this.setStyleProps({ [key]: value }, ids);
	}

	/** Sets several style properties in one step; null removes one. Without ids, for the selected topics. */
	setStyleProps(change: Record<string, string | null>, ids?: string[]): void {
		const targets = ids ?? [...this.sel];
		if (!targets.length) return;
		this.mutate(() => {
			const idx = this.index();
			for (const id of targets) {
				const t0 = idx.topic(id);
				if (!t0) continue;
				const props = { ...t0.style?.properties };
				for (const [key, value] of Object.entries(change)) {
					if (value === null || value === "") delete props[key];
					else props[key] = value;
				}
				if (Object.keys(props).length) t0.style = { ...(t0.style ?? { id: newId() }), properties: props };
				else delete t0.style;
			}
		});
	}

	copyStyle(): void {
		copyStyle(this);
	}

	pasteStyle(): void {
		pasteStyle(this);
	}

	startPainter(): void {
		startPainter(this);
	}

	stopPainter(): void {
		stopPainter(this);
	}

	paintClick(topicId: string | null): boolean {
		return paintClick(this, topicId);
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
			// a font chosen for the map is not part of our themes: keep it (but not the font of a theme from XMind)
			const font = this.currentThemeId() ? themeFont(this.sheet.theme) : "";
			this.sheet.theme = buildXMindTheme(id);
			if (font) setThemeFont(this.sheet.theme, font);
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

	/** Font of all topics that have none of their own; null goes back to the default. */
	setMapFont(font: string | null): void {
		this.mutate(() => setThemeFont((this.sheet.theme ??= buildXMindTheme(this.host.defaultTheme)), font));
	}

	setGrid(on: boolean): void {
		this.host.setShowGrid(on);
		this.applyGrid();
	}

	applyGrid(): void {
		const on = this.host.showGrid();
		this.canvas.toggleClass("has-grid", on);
		this.gridEl.toggle(on);
		this.gridOn = on;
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
					const topic = idx.topic(k.id);
					if (topic) topic.width = Math.round(k.textW + (w - k.w));
				}
			}
		});
	}

	editZoom(): void {
		return editZoomImpl(this);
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

	private fileInput: HTMLInputElement | null = null;

	insertImageFromComputer(): void {
		const id = this.primary();
		if (!id) return;
		// inside the editor, so it is gone at the latest when the map is closed
		this.fileInput?.remove();
		const input = (this.fileInput = this.overlay.createEl("input", { type: "file", cls: "xs-hidden-input", attr: { accept: "image/*" } }));
		input.addEventListener("cancel", () => input.remove());
		input.addEventListener("change", () => {
			const f = input.files?.[0];
			input.remove();
			if (f) void f.arrayBuffer().then((buf) => this.insertImageBytes(id, new Uint8Array(buf), f.name));
		});
		input.click();
	}

	async insertImageBytes(id: string, bytes: Uint8Array, name: string): Promise<void> {
		const image = await this.addPicture(bytes, name);
		this.mutate(() => {
			const t0 = this.index().topic(id);
			if (t0) t0.image = image;
		});
	}

	/** Puts a picture into the file, for a topic to show at a comfortable size. */
	async addPicture(bytes: Uint8Array, name: string): Promise<XImage> {
		const ext = (name.split(".").pop() ?? "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
		const path = `resources/${newId()}.${ext}`;
		const size = await imageSize(bytes, mimeFor(path));
		const r = Math.min(1, 240 / size.w, 240 / size.h);
		this.wb.files.set(path, bytes);
		return { src: `xap:${path}`, width: Math.max(1, Math.round(size.w * r)), height: Math.max(1, Math.round(size.h * r)) };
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
		const all = this.index();
		const ids = this.topLevelSelection().filter((id) => all.get(id)?.kind === "attached");
		if (!ids.length) return;
		this.mutate(() => {
			const idx = this.index();
			const sides = rightSide(this.sheet.rootTopic);
			for (const id of ids) {
				const n = this.layout.nodes.get(id);
				const ref = idx.get(id);
				if (!ref || !n) continue;
				removeTopic(this.sheet, id, idx);
				ref.topic.position = { x: Math.round(n.x + n.w / 2 + 40), y: Math.round(n.y + n.h / 2 + 40) };
				delete ref.topic.branch;
				childList(this.sheet.rootTopic, "detached").push(ref.topic);
			}
			keepSides(this.sheet.rootTopic, sides);
		});
	}

	duplicateSelection(): void {
		const ids = this.topLevelSelection();
		const created: string[] = [];
		this.mutate(() => {
			const idx = this.index();
			// a summary belongs to its brace and cannot stand next to itself
			const refs = ids.map((id) => idx.get(id)).filter((r): r is TopicRef & { parent: XTopic } => !!r?.parent && r.kind !== "summary");
			const copies = cloneTopics(refs.map((r) => r.topic));
			for (const [i, ref] of refs.entries()) {
				const { id } = ref.topic;
				const copy = copies[i];
				if (!copy) continue;
				created.push(copy.id);
				if (ref.kind === "attached") {
					const root = this.sheet.rootTopic;
					const sides = ref.parent === root ? rightSide(root) : null;
					// earlier copies have moved the topics behind them
					insertAttached(ref.parent, childList(ref.parent, "attached").indexOf(ref.topic) + 1, copy);
					keepSides(root, sides, [copy.id], sides?.has(id));
				} else if (ref.kind === "detached") {
					copy.position = { x: (ref.topic.position?.x ?? 0) + 30, y: (ref.topic.position?.y ?? 0) + 30 };
					childList(ref.parent, "detached").push(copy);
				} else if (ref.kind === "callout") childList(ref.parent, "callout").push(copy);
			}
		});
		if (created.length) {
			this.sel = new Set(created);
			this.paintSelection();
			this.panel.refresh();
		}
	}

	/* ---------------- clipboard ---------------- */

	copyTopics(): TopicClip | null {
		return copyTopicsImpl(this);
	}

	onCopy(e: ClipboardEvent, cut: boolean): void {
		return onCopyImpl(this, e, cut);
	}

	onPaste(e: ClipboardEvent): void {
		return onPasteImpl(this, e);
	}

	pasteTopics(targetId: string, topics: XTopic[]): void {
		return pasteTopicsImpl(this, targetId, topics);
	}

	pasteFromMenu(): void {
		return pasteFromMenuImpl(this);
	}

	copyFromMenu(cut: boolean): void {
		return copyFromMenuImpl(this, cut);
	}

	/* ---------------- sheets ---------------- */

	switchSheet(i: number): void {
		return switchSheetImpl(this, i);
	}

	addSheet(): void {
		return addSheetImpl(this);
	}

	async renameSheet(i: number): Promise<void> {
		return renameSheetImpl(this, i);
	}

	duplicateSheet(i: number): void {
		return duplicateSheetImpl(this, i);
	}

	async deleteSheet(i: number): Promise<void> {
		return deleteSheetImpl(this, i);
	}

	moveSheet(i: number, delta: number): void {
		return moveSheetImpl(this, i, delta);
	}

	tabDragged = false;

	startTabDrag(e: PointerEvent, tab: HTMLElement, from: number): void {
		return startTabDragImpl(this, e, tab, from);
	}

	moveSheetTo(from: number, to: number): void {
		return moveSheetToImpl(this, from, to);
	}

	renderSheetBar(): void {
		return renderSheetBarImpl(this);
	}

	/* ================================================================ */
	/* inline text editing                                               */
	/* ================================================================ */

	startEdit(id: string, initial?: string): void {
		return startEditImpl(this, id, initial);
	}

	positionEditor(): void {
		return positionEditorImpl(this);
	}

	commitEdit(): void {
		return commitEditImpl(this);
	}

	cancelEdit(): void {
		return cancelEditImpl(this);
	}

	isEditing(): boolean {
		return !!this.editing;
	}

	/** True while a topic's text differs from what was last committed (it is still being typed). */
	hasPendingText(): boolean {
		return !!this.editing && this.editing.ta.value !== this.editing.original;
	}

	/** Puts text that is still being typed (topic, outline row, panel field) into the map. */
	commitPending(): void {
		if (this.editing) this.commitEdit();
		this.outline.commitPending();
		const a = this.el.ownerDocument.activeElement as HTMLElement | null;
		// panel fields apply their value on "change", which leaving the field triggers
		if (a && a !== this.ime && this.el.contains(a) && isInput(a)) a.blur();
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

	hit(target: EventTarget | null): Hit {
		return hitImpl(target);
	}

	isChrome(target: EventTarget | null): boolean {
		return isChromeImpl(target);
	}

	clickKey(h: Hit, p: Pt): string {
		return clickKeyImpl(this, h, p);
	}

	onPointerDown(e: PointerEvent): void {
		return onPointerDownImpl(this, e);
	}

	clearSelection(): void {
		return clearSelectionImpl(this);
	}

	onDoubleClick(key: string, h: Hit, p: Pt): void {
		return onDoubleClickImpl(this, key, h, p);
	}

	onPointerMove(e: PointerEvent): void {
		return onPointerMoveImpl(this, e);
	}

	onPointerUp(e: PointerEvent): void {
		return onPointerUpImpl(this, e);
	}

	/** Drops the drag in progress and undoes what it changed so far. Returns false when there was none. */
	cancelDrag(): boolean {
		return cancelDragImpl(this);
	}

	/** Touch screens: holding a finger still opens the context menu. */
	startLongPress(at: { x: number; y: number }, target: EventTarget | null): void {
		this.stopLongPress();
		this.longPress = window.setTimeout(() => {
			this.longPress = 0;
			const d = this.drag;
			if (this.pointers.size !== 1 || d.kind === "none" || ("moved" in d && d.moved)) return;
			this.drag = { kind: "none" };
			this.lastDown = null;
			this.showContextMenu(at, target);
			// Android sends its own contextmenu event as well
			this.suppressMenuUntil = performance.now() + 1000;
		}, 550);
	}

	stopLongPress(): void {
		window.clearTimeout(this.longPress);
		this.longPress = 0;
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

	onWheel(e: WheelEvent): void {
		return onWheelImpl(this, e);
	}

	/* ---------------- drag & drop of topics ---------------- */

	draggedIds(): string[] {
		return draggedIdsImpl(this);
	}

	computeDrop(e: PointerEvent): DropTarget {
		return computeDropImpl(this, e);
	}

	clearDragLayer(): void {
		return clearDragLayerImpl(this);
	}

	makeDragClone(): SVGGElement | null {
		return makeDragCloneImpl(this);
	}

	drawDragFeedback(e: PointerEvent, clone: SVGGElement | null): void {
		return drawDragFeedbackImpl(this, e, clone);
	}

	performDrop(drop: DropTarget): void {
		return performDropImpl(this, drop);
	}

	/* ================================================================ */
	/* keyboard                                                          */
	/* ================================================================ */

	primary(): string | null {
		return [...this.sel].pop() ?? null;
	}

	onKeyDown(e: KeyboardEvent): void {
		return onKeyDownImpl(this, e);
	}

	navigate(id: string, dir: "up" | "down" | "left" | "right"): string | null {
		return navigateImpl(this, id, dir);
	}

	/* ================================================================ */
	/* menus                                                             */
	/* ================================================================ */

	onContextMenu(e: MouseEvent): void {
		return onContextMenuImpl(this, e);
	}

	showContextMenu(at: { x: number; y: number }, target: EventTarget | null): void {
		return showContextMenuImpl(this, at, target);
	}

	showThemeMenu(e: MouseEvent | { x: number; y: number }): void {
		return showThemeMenuImpl(this, e);
	}

	showStructureMenu(e: MouseEvent | { x: number; y: number }): void {
		return showStructureMenuImpl(this, e);
	}

	showExportMenu(e: MouseEvent | { x: number; y: number }): void {
		return showExportMenuImpl(this, e);
	}

	/* ================================================================ */
	/* export                                                            */
	/* ================================================================ */

	buildExportSvg(sheet?: XSheet, o?: Partial<ExportSettings>): SVGSVGElement {
		return buildExportSvgImpl(this, sheet, o);
	}

	exportName(ext: string): string {
		return exportNameImpl(this, ext);
	}

	async exportPng(): Promise<void> {
		return exportPngImpl(this);
	}

	async exportSvg(): Promise<void> {
		return exportSvgImpl(this);
	}

	async exportMarkdown(): Promise<void> {
		return exportMarkdownImpl(this);
	}

	async copyOutline(): Promise<void> {
		return copyOutlineImpl(this);
	}

	async thumbnail(): Promise<Uint8Array | null> {
		return thumbnailImpl(this);
	}

	followLink(href: string): void {
		if (!href.startsWith(TOPIC_LINK)) return this.host.openHref(href);
		const id = href.slice(TOPIC_LINK.length);
		// the shown sheet first: files put together by other tools may use an id twice
		const has = (s: XSheet) => new TopicIndex(s).get(id) !== undefined;
		const sheet = has(this.sheet) ? this.sheetIdx : this.wb.sheets.findIndex(has);
		if (sheet < 0) return;
		this.switchSheet(sheet);
		this.reveal(id);
	}

	/* ================================================================ */
	/* toolbar                                                           */
	/* ================================================================ */

	toolButtons: Record<string, HTMLElement> = {};

	buildToolbar(): void {
		return buildToolbarImpl(this);
	}

	updateToolbarState(): void {
		return updateToolbarStateImpl(this);
	}
}
