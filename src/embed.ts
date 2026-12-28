import { App, Component, setIcon, TFile } from "obsidian";
import type XMindStudioPlugin from "./main";
import { equalBytes, errorText, MapFileError, readWorkbook } from "./model/xmind-io";
import { resolveSubpath, TOPIC_LINK, TopicIndex, walk } from "./model/tree";
import { layoutSheet, type MapLayout } from "./render/layout";
import { renderLayout } from "./render/renderer";
import { shrunkPicture } from "./render/pictures";
import { svgEl } from "./render/svg";
import { bytesToDataUrl, mimeFor } from "./editor/export";
import { asElement } from "./editor/util";
import { t } from "./i18n";
import type { XSheet, XWorkbook } from "./model/types";

const MIN_K = 0.1;
const MAX_K = 4;

/**
 * Interactive preview of a .xmind file inside a note: ![[map.xmind]] or ![[map.xmind#Sheet 2]].
 * Drag to pan, Ctrl/⌘ + wheel or pinch to zoom, click the fold buttons to expand or collapse
 * branches (only in this preview: the file is not changed). Double-click or "Open" opens the editor.
 */
export class XMindEmbed extends Component {
	private el: HTMLElement;
	private svg: SVGSVGElement | null = null;
	private viewportG: SVGGElement | null = null;
	private contentG: SVGGElement | null = null;
	private sheetsEl: HTMLElement | null = null;
	private wb: XWorkbook | null = null;
	private sheetIdx = 0;
	private layout: MapLayout | null = null;
	private view = { x: 0, y: 0, k: 1 };
	private fitted = false;
	/** Folds changed in this preview, re-applied when the file is reloaded. */
	private localFolds = new Map<string, boolean>();
	private drag: { id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean; target: EventTarget | null } | null = null;
	private pointers = new Map<number, { x: number; y: number }>();
	private pinch: { d0: number; k0: number } | null = null;
	private lastClick = 0;
	/** Pictures of the loaded file, scaled down and ready to draw. */
	private pictures = new Map<string, string>();
	/** Counts loads, so one that finishes late is recognised. */
	private turn = 0;
	private timer = 0;
	private stale = false;
	private visible = true;

	constructor(private plugin: XMindStudioPlugin, private app: App, container: HTMLElement, private file: TFile, private subpath: string) {
		super();
		this.el = container.createDiv({ cls: "xs-embed" });
	}

	override onload(): void {
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (f.path === this.file.path) this.changed();
			}),
		);
		const el = this.el;
		this.registerDomEvent(el, "pointerdown", (e) => this.onPointerDown(e));
		this.registerDomEvent(el, "pointermove", (e) => this.onPointerMove(e));
		this.registerDomEvent(el, "pointerup", (e) => this.onPointerUp(e));
		this.registerDomEvent(el, "pointercancel", (e) => this.onPointerUp(e));
		this.registerDomEvent(el, "wheel", (e) => this.onWheel(e), { passive: false });
		// keep the editor (Live Preview) from moving the cursor into the embed while panning
		this.registerDomEvent(el, "mousedown", (e) => {
			if (!asElement(e.target)?.closest(".xs-embed-tools, .xs-embed-bar")) e.stopPropagation();
		});
		// Obsidian opens embedded files on click; the preview handles its own clicks
		this.registerDomEvent(el, "click", (e) => {
			e.preventDefault();
			e.stopPropagation();
		});
		const ro = new ResizeObserver(() => {
			if (!this.fitted && this.layout && this.el.clientWidth > 0) this.fit();
			else this.applyView();
		});
		ro.observe(el);
		this.register(() => ro.disconnect());
		const io = new IntersectionObserver((seen) => {
			this.visible = seen[seen.length - 1]?.isIntersecting ?? true;
			if (this.visible && this.stale) this.changed();
		});
		io.observe(el);
		this.register(() => io.disconnect());
	}

	override onunload(): void {
		window.clearTimeout(this.timer);
		this.turn++;
		this.wb = null;
		this.layout = null;
		this.pictures.clear();
	}

	/**
	 * The file changed. A map that is being edited is saved every other second, and reading it again
	 * takes a moment: wait for a pause, and do nothing while the preview is not on screen.
	 */
	private changed(): void {
		this.stale = true;
		window.clearTimeout(this.timer);
		if (this.visible) this.timer = window.setTimeout(() => void this.loadFile(), 400);
	}

	async loadFile(): Promise<void> {
		const turn = ++this.turn;
		this.stale = false;
		window.clearTimeout(this.timer);
		try {
			const wb = readWorkbook(await this.app.vault.readBinary(this.file), { displayOnly: true });
			// a later version was read faster, or the note was closed
			if (turn !== this.turn) return;
			// pictures that are still the same keep their identity, so they are not scaled down again
			for (const [path, bytes] of wb.files) {
				const known = this.wb?.files.get(path);
				if (known && equalBytes(known, bytes)) wb.files.set(path, known);
				else this.pictures.delete(`xap:${path}`);
			}
			this.wb = wb;
			const first = !this.svg;
			const target = first ? resolveSubpath(wb.sheets, this.subpath) : null;
			if (first) this.sheetIdx = target?.sheet ?? 0;
			if (this.sheetIdx >= wb.sheets.length) this.sheetIdx = 0;
			this.build();
			if (target?.topicId) this.unfoldTo(target.topicId);
			this.renderSheet(first || !this.fitted);
			if (target?.topicId) this.centerOn(target.topicId);
			await this.loadPictures();
		} catch (e) {
			if (turn !== this.turn) return;
			console.warn(`XMind Studio: ${this.file.path} cannot be shown`, e);
			this.el.empty();
			this.svg = null;
			this.fitted = false;
			const reason = e instanceof MapFileError ? { damaged: t().errDamaged, password: t().errPassword, empty: t().errEmpty }[e.reason] : errorText(e);
			this.el.createDiv({ cls: "xs-embed-error", text: `${this.file.name}: ${reason}` });
		}
	}

	/** Pictures come after the map itself: scaling down photos takes a moment. */
	private async loadPictures(): Promise<void> {
		const { wb, turn } = this;
		const wanted = new Map<string, number>();
		for (const n of this.layout?.all ?? []) {
			const src = n.topic.image?.src;
			if (n.image && src?.startsWith("xap:") && !this.pictures.has(src) && wb?.files.has(src.slice(4))) wanted.set(src, Math.max(wanted.get(src) ?? 0, n.image.w, n.image.h));
		}
		if (!wb || !wanted.size) return;
		await Promise.all(
			Array.from(wanted, async ([src, size]) => {
				const path = src.slice(4);
				const bytes = wb.files.get(path);
				if (!bytes) return;
				// sharp up to three times its size; animated pictures stay as they are
				const url = /\.gif$/i.test(path) ? bytesToDataUrl(bytes, mimeFor(path)) : await shrunkPicture(bytes, path, size * 3);
				if (turn === this.turn) this.pictures.set(src, url);
			}),
		);
		if (turn === this.turn) this.renderSheet(false);
	}

	/** Opens the branches a topic is hidden in, in this preview only. */
	private unfoldTo(id: string): void {
		const sheet = this.sheet;
		if (!sheet) return;
		const idx = new TopicIndex(sheet);
		for (let p = idx.parent(id); p; p = idx.parent(p.id)) if (p.branch === "folded") this.localFolds.set(p.id, false);
	}

	/** Follows a link from one topic to another within the preview. */
	private goTo(id: string): void {
		const { wb } = this;
		if (!wb) return;
		const has = (s: XSheet | null) => !!s && new TopicIndex(s).get(id) !== undefined;
		const sheet = has(this.sheet) ? this.sheetIdx : wb.sheets.findIndex(has);
		if (sheet < 0) return;
		this.sheetIdx = sheet;
		this.unfoldTo(id);
		this.renderSheet(false);
		this.centerOn(id);
		void this.loadPictures();
	}

	private get sheet(): XSheet | null {
		return this.wb?.sheets[this.sheetIdx] ?? null;
	}

	/** Creates the static parts once. */
	private build(): void {
		if (this.svg) return;
		const el = this.el;
		el.empty();
		el.setCssProps({ "--xs-embed-height": `${this.plugin.settings.embedHeight}px` });
		this.svg = svgEl("svg", { class: "xs-embed-svg" }, el);
		this.viewportG = svgEl("g", {}, this.svg);
		this.contentG = svgEl("g", {}, this.viewportG);
		const tools = el.createDiv({ cls: "xs-embed-tools" });
		const btn = (icon: string, label: string, fn: (e: MouseEvent) => void) => {
			const b = tools.createDiv({ cls: "xs-embed-btn clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				fn(e);
			});
		};
		btn("zoom-out", t().zoomOut, () => this.zoomAt(1 / 1.25));
		btn("zoom-in", t().zoomIn, () => this.zoomAt(1.25));
		btn("maximize", t().fit, () => this.fit());
		btn("external-link", t().openInEditor, (e) => void this.open(e.ctrlKey || e.metaKey));
		const bar = el.createDiv({ cls: "xs-embed-bar" });
		bar.createSpan({ cls: "xs-embed-title", text: this.file.basename });
		this.sheetsEl = bar.createDiv({ cls: "xs-embed-sheets" });
	}

	private renderSheet(fit: boolean): void {
		const sheet = this.sheet;
		const wb = this.wb;
		if (!sheet || !wb || !this.contentG) return;
		// re-apply folds the reader changed in this preview
		walk(sheet.rootTopic, (topic) => {
			const f = this.localFolds.get(topic.id);
			if (f === undefined) return;
			if (f) topic.branch = "folded";
			else delete topic.branch;
		});
		const layout = layoutSheet(sheet, {
			autoMaxWidth: this.plugin.settings.autoMaxWidth,
			resolveImage: (src) => this.pictures.get(src) ?? (/^(data:|https?:)/.test(src) ? src : null),
		});
		this.layout = layout;
		this.contentG.empty();
		renderLayout(layout, sheet, this.contentG, { interactive: false, toggles: true });
		this.el.setCssProps({ "--xs-map-bg": layout.theme.background });
		this.renderSheetTabs();
		if (fit) this.fit();
		else this.applyView();
	}

	private renderSheetTabs(): void {
		const box = this.sheetsEl;
		const wb = this.wb;
		if (!box || !wb) return;
		box.empty();
		if (wb.sheets.length < 2) return;
		wb.sheets.forEach((s, i) => {
			const tab = box.createDiv({ cls: "xs-embed-sheet" + (i === this.sheetIdx ? " is-active" : ""), text: s.title || `${t().sheet} ${i + 1}` });
			tab.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (i === this.sheetIdx) return;
				this.sheetIdx = i;
				this.renderSheet(true);
				void this.loadPictures();
			});
		});
	}

	private fit(): void {
		const b = this.layout?.bounds;
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (!b || !w || !h) return;
		const pad = 24;
		const bw = b.x1 - b.x0 + pad * 2;
		const bh = b.y1 - b.y0 + pad * 2;
		const k = Math.max(MIN_K, Math.min(1.2, w / bw, (h - 36) / bh));
		this.view = { k, x: w / 2 - ((b.x0 + b.x1) / 2) * k, y: (h - 30) / 2 - ((b.y0 + b.y1) / 2) * k };
		this.fitted = true;
		this.applyView();
	}

	/** Shows a topic in the middle at a readable size (embeds of a link to a topic). */
	private centerOn(id: string): void {
		const n = this.layout?.nodes.get(id);
		if (!n || !this.el.clientWidth) return;
		const k = Math.max(this.view.k, 0.9);
		this.view = { k, x: this.el.clientWidth / 2 - (n.x + n.w / 2) * k, y: (this.el.clientHeight - 30) / 2 - (n.y + n.h / 2) * k };
		this.applyView();
	}

	private applyView(): void {
		const v = this.view;
		this.viewportG?.setAttribute("transform", `translate(${v.x},${v.y}) scale(${v.k})`);
	}

	private zoomAt(f: number, px = this.el.clientWidth / 2, py = this.el.clientHeight / 2): void {
		const v = this.view;
		const k = Math.max(MIN_K, Math.min(MAX_K, v.k * f));
		const r = k / v.k;
		this.view = { k, x: px - (px - v.x) * r, y: py - (py - v.y) * r };
		this.applyView();
	}

	private onWheel(e: WheelEvent): void {
		// plain wheel keeps scrolling the note; Ctrl/⌘ + wheel (and trackpad pinch) zooms the map
		if (!(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		e.stopPropagation();
		const rect = this.el.getBoundingClientRect();
		const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
		const f = Math.exp(-Math.max(-60, Math.min(60, px)) * 0.004);
		this.zoomAt(f, e.clientX - rect.left, e.clientY - rect.top);
	}

	private onPointerDown(e: PointerEvent): void {
		if (asElement(e.target)?.closest(".xs-embed-tools, .xs-embed-bar")) return;
		if (e.button !== 0 && e.pointerType === "mouse") return;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const [a, b] = this.pointers.size === 2 ? [...this.pointers.values()] : [];
		if (a && b) {
			this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), k0: this.view.k };
			this.drag = null;
			return;
		}
		this.drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false, target: e.target };
	}

	private onPointerMove(e: PointerEvent): void {
		if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const [a, b] = this.pointers.size === 2 ? [...this.pointers.values()] : [];
		if (this.pinch && a && b) {
			const rect = this.el.getBoundingClientRect();
			const k = this.pinch.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, this.pinch.d0));
			this.zoomAt(k / this.view.k, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
			return;
		}
		const d = this.drag;
		if (!d || d.id !== e.pointerId) return;
		const dx = e.clientX - d.sx;
		const dy = e.clientY - d.sy;
		if (!d.moved && Math.hypot(dx, dy) < 4) return;
		if (!d.moved) {
			d.moved = true;
			this.el.setPointerCapture(e.pointerId);
			this.el.addClass("is-panning");
		}
		this.view.x = d.vx + dx;
		this.view.y = d.vy + dy;
		this.applyView();
	}

	private onPointerUp(e: PointerEvent): void {
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		const d = this.drag;
		if (!d || d.id !== e.pointerId) return;
		this.drag = null;
		this.el.removeClass("is-panning");
		if (d.moved) return;
		this.onClick(e, d.target);
	}

	private onClick(e: PointerEvent, target: EventTarget | null): void {
		const el = asElement(target);
		const toggle = el?.closest("[data-toggle]")?.getAttribute("data-toggle");
		if (toggle) {
			this.toggleFold(toggle);
			return;
		}
		const icon = el?.closest("[data-icon]")?.getAttribute("data-icon");
		const topicId = el?.closest(".xs-topic")?.getAttribute("data-id");
		if (icon === "link" && topicId) {
			let href: string | undefined;
			if (this.sheet) walk(this.sheet.rootTopic, (x) => {
				if (x.id === topicId) href = x.href;
			});
			if (href) {
				if (href.startsWith(TOPIC_LINK)) this.goTo(href.slice(TOPIC_LINK.length));
				else this.plugin.openHref(href, this.file.path);
				return;
			}
		}
		const now = performance.now();
		if (now - this.lastClick < 350) {
			this.lastClick = 0;
			void this.open(e.ctrlKey || e.metaKey);
			return;
		}
		this.lastClick = now;
	}

	private toggleFold(id: string): void {
		const sheet = this.sheet;
		const before = this.layout?.nodes.get(id);
		if (!sheet || !before) return;
		let folded = false;
		walk(sheet.rootTopic, (x) => {
			if (x.id === id) folded = x.branch !== "folded";
		});
		this.localFolds.set(id, folded);
		// keep the clicked topic where it is on screen
		const sx = before.x * this.view.k + this.view.x;
		const sy = before.y * this.view.k + this.view.y;
		this.renderSheet(false);
		const after = this.layout?.nodes.get(id);
		if (after) {
			this.view.x = sx - after.x * this.view.k;
			this.view.y = sy - after.y * this.view.k;
			this.applyView();
		}
		void this.loadPictures();
	}

	private async open(newTab: boolean): Promise<void> {
		// open the sheet that is shown here
		const sheet = this.sheet;
		const eState = sheet && (this.wb?.sheets.length ?? 0) > 1 ? { subpath: `#^${sheet.id}` } : undefined;
		await this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(this.file, eState ? { eState } : undefined);
	}
}
