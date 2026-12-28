import { Platform, ToggleComponent } from "obsidian";
import type { MindMapEditor } from "./editor";
import { t, bare, currentLang, fmtT, themeName, structureName, markerGroupName } from "../i18n";
import { THEMES, parseColor, lineToXMind, shapeToXMind, themeFont, type ShapeKind, type LineKind } from "../render/themes";
import { familyCss, familyList, fontEntries, isInstalled, isSymbolFont, knownFonts, readFonts, searchFonts, type FontEntry, type FontList } from "../render/fonts";
import { MARKER_GROUPS, drawMarker } from "../render/markers";
import { STRUCTURES } from "../render/layout";
import { svgEl } from "../render/svg";
import { noteMarkdown, setNoteMarkdown } from "../model/notes";
import { markdownShortcuts } from "./modals";
import { setIconFallback } from "./util";
import type { XBoundary } from "../model/types";

type Tab = "style" | "topic";

export class FormatPanel {
	readonly root: HTMLElement;
	private el: HTMLElement;
	visible = true;
	private tab: Tab = "style";
	private width: number;

	constructor(private ed: MindMapEditor, parent: HTMLElement) {
		this.root = parent.createDiv({ cls: "xs-panel" });
		const resizer = this.root.createDiv({ cls: "xs-panel-resizer", attr: { "aria-label": t().resizeHint, "data-tooltip-position": "left" } });
		this.el = this.root.createDiv({ cls: "xs-panel-inner" });
		this.width = clampWidth(ed.host.panelWidth);
		this.applyWidth();
		this.makeResizable(resizer);
	}

	private applyWidth(): void {
		this.root.setCssProps({ "--xs-panel-width": `${this.width}px` });
		this.fitSections();
	}

	/**
	 * Cards normally put labels beside their controls. When a card's longest label
	 * would take too much of the width (narrow panel, long words in some languages),
	 * the labels go above the controls instead of being broken mid-word.
	 */
	private fitSections(): void {
		for (const sec of Array.from(this.el.querySelectorAll<HTMLElement>(".xs-panel-section"))) {
			const labels = Array.from(sec.querySelectorAll<HTMLElement>(":scope > .xs-panel-row > .xs-panel-label"));
			if (!labels.length) continue;
			sec.removeClass("is-stacked");
			const widest = Math.max(...labels.map((l) => l.scrollWidth));
			if (widest > sec.clientWidth * 0.34) sec.addClass("is-stacked");
		}
	}

	/** Drag the left edge to resize the panel; double-click resets it. */
	private makeResizable(handle: HTMLElement): void {
		let start: { x: number; w: number } | null = null;
		handle.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			start = { x: e.clientX, w: this.width };
			handle.setPointerCapture(e.pointerId);
			this.root.addClass("is-resizing");
		});
		handle.addEventListener("pointermove", (e) => {
			if (!start) return;
			this.width = clampWidth(start.w - (e.clientX - start.x));
			this.applyWidth();
		});
		const end = (e: PointerEvent) => {
			if (!start) return;
			start = null;
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
			this.root.removeClass("is-resizing");
			this.ed.host.onPanelResize(this.width);
		};
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
		handle.addEventListener("dblclick", () => {
			this.width = 280;
			this.applyWidth();
			this.ed.host.onPanelResize(this.width);
		});
	}

	setVisible(v: boolean, animate = true): void {
		this.visible = v;
		this.root.toggleClass("no-anim", !animate);
		this.root.toggleClass("is-hidden", !v);
		if (v) this.refresh();
	}

	/** Puts a note that is still being typed into the map, without leaving its field. */
	commitNote: () => void = () => undefined;

	refresh(): void {
		if (!this.visible || !this.ed.wb) return;
		this.commitNote = () => undefined;
		this.closePalette();
		const el = this.el;
		const scroll = el.scrollTop;
		el.empty();
		window.requestAnimationFrame(() => (el.scrollTop = scroll));
		const ed = this.ed;
		if (ed.selRel || ed.selBoundary || ed.selSummary || !ed.sel.size) {
			if (ed.selRel) this.relationshipPanel(ed.selRel);
			else if (ed.selBoundary) this.boundaryPanel();
			else if (ed.selSummary) this.summaryPanel();
			else this.mapPanel();
			this.fitSections();
			return;
		}
		const tabs = el.createDiv({ cls: "xs-panel-tabs" });
		const mk = (id: Tab, label: string) => {
			const b = tabs.createDiv({ cls: "xs-panel-tab" + (this.tab === id ? " is-active" : ""), text: label });
			b.addEventListener("click", () => {
				this.tab = id;
				this.refresh();
			});
		};
		mk("style", t().styleTab);
		mk("topic", t().topicTab);
		if (ed.sel.size > 1) el.createDiv({ cls: "xs-panel-note", text: fmtT(t().selectMultiple, { n: ed.sel.size }) });
		if (this.tab === "style") this.stylePanel();
		else this.topicPanel();
		this.fitSections();
	}

	/* ---------------- helpers ---------------- */

	/** A titled card that groups related settings. */
	private section(title: string, icon?: string): HTMLElement {
		const s = this.el.createDiv({ cls: "xs-panel-section" });
		const h = s.createDiv({ cls: "xs-panel-heading" });
		if (icon) setIconFallback(h.createSpan({ cls: "xs-panel-heading-icon" }), [icon], "");
		h.createSpan({ text: title });
		return s;
	}

	/** A "label | control" row; returns the control cell. */
	private row(parent: HTMLElement, label: string): HTMLElement {
		const r = parent.createDiv({ cls: "xs-panel-row" });
		r.createDiv({ cls: "xs-panel-label", text: label });
		return r.createDiv({ cls: "xs-panel-control" });
	}

	private select(parent: HTMLElement, options: [string, string][], value: string, onChange: (v: string) => void, cls = ""): HTMLSelectElement {
		const s = parent.createEl("select", { cls: `dropdown xs-select ${cls}` });
		for (const [v, label] of options) s.createEl("option", { value: v, text: label });
		s.value = value;
		s.addEventListener("change", () => onChange(s.value));
		return s;
	}

	/**
	 * Colour field: a swatch with the colour's code that opens a palette
	 * (theme colours, standard colours, none / default / custom).
	 */
	private color(parent: HTMLElement, value: string, onChange: (v: string | null) => void, allowNone = true, custom = true): void {
		const tr = t();
		const isNone = value === "none" || value === "transparent";
		const hex = isNone ? null : toHex(value);
		const field = parent.createDiv({ cls: "xs-color-field", attr: { role: "button", tabindex: "0", "aria-haspopup": "dialog" } });
		const sw = field.createDiv({ cls: "xs-swatch" + (isNone ? " is-none" : "") });
		if (hex) sw.setCssProps({ "--xs-swatch": hex });
		field.createSpan({ cls: "xs-color-code", text: isNone ? tr.none : (hex ?? "").toUpperCase() });
		if (!custom && !isNone) field.createSpan({ cls: "xs-color-default", text: tr.default });
		setIconFallback(field.createSpan({ cls: "xs-color-chevron" }), ["chevron-down"], "");
		// native picker for "Custom…"; kept in the field so it survives the palette closing
		const native = field.createEl("input", { type: "color", cls: "xs-color-native", attr: { tabindex: "-1", "aria-hidden": "true" } });
		native.value = hex ?? "#ffffff";
		native.addEventListener("change", () => onChange(native.value.toUpperCase()));
		const open = () => this.openPalette(field, hex, isNone, allowNone, onChange, native);
		field.addEventListener("click", (e) => {
			if (e.target === native) return;
			open();
		});
		field.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				open();
			}
		});
	}

	private popover: { el: HTMLElement; anchor: HTMLElement; cleanup: () => void } | null = null;

	/** The map is being closed: the listeners an open popover has on the document would keep all of it in memory. */
	close(): void {
		this.closePalette();
	}

	private closePalette(): void {
		this.popover?.cleanup();
		this.popover = null;
	}

	private openPalette(anchor: HTMLElement, current: string | null, isNone: boolean, allowNone: boolean, onChange: (v: string | null) => void, native: HTMLInputElement): void {
		// a second click on the same field closes its palette
		const wasOpenHere = this.popover?.anchor === anchor;
		this.closePalette();
		if (wasOpenHere) return;
		const tr = t();
		const pop = this.root.createDiv({ cls: "xs-palette", attr: { role: "dialog", "aria-label": tr.colorLabel } });
		anchor.addClass("is-open");
		const pick = (v: string | null) => {
			this.closePalette();
			onChange(v);
		};
		const swatches = (title: string, colors: string[]) => {
			if (!colors.length) return;
			pop.createDiv({ cls: "xs-palette-title", text: title });
			const grid = pop.createDiv({ cls: "xs-palette-grid" });
			for (const c of colors) {
				const b = grid.createDiv({ cls: "xs-palette-swatch", attr: { role: "button", tabindex: "0", "aria-label": c.toUpperCase() } });
				b.setCssProps({ "--xs-swatch": c });
				if (current && c.toLowerCase() === current.toLowerCase()) b.addClass("is-active");
				b.addEventListener("click", () => pick(c.toUpperCase()));
				b.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						pick(c.toUpperCase());
					}
				});
			}
		};
		const themeColors = [...new Set((this.ed.layout?.theme.branchColors ?? []).map((c) => toHex(c) ?? c))].slice(0, 8);
		swatches(tr.themeColors, themeColors);
		swatches(tr.standardColors, PALETTE);
		const actions = pop.createDiv({ cls: "xs-palette-actions" });
		const action = (icon: string, label: string, fn: () => void, active = false) => {
			const b = actions.createDiv({ cls: "xs-palette-action" + (active ? " is-active" : ""), attr: { role: "button", tabindex: "0" } });
			setIconFallback(b.createSpan(), [icon], "");
			b.createSpan({ text: label });
			b.addEventListener("click", fn);
		};
		if (allowNone) action("ban", tr.none, () => pick("none"), isNone);
		action("rotate-ccw", tr.default, () => pick(null));
		action("pipette", tr.customColor, () => {
			this.closePalette();
			native.click();
		});

		this.showPopover(anchor, pop);
		// keyboard users land on the current colour (or the palette itself)
		pop.setAttr("tabindex", "-1");
		(pop.querySelector<HTMLElement>(".xs-palette-swatch.is-active") ?? pop).focus({ preventScroll: true });
	}

	/** Places a popover at its field and closes it on Escape or a click elsewhere. */
	private showPopover(anchor: HTMLElement, pop: HTMLElement): void {
		// place under the field, or above it when there is no room below
		const rootBox = this.root.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		const ph = pop.offsetHeight;
		const below = a.bottom - rootBox.top + 6;
		const top = below + ph > rootBox.height - 8 ? Math.max(8, a.top - rootBox.top - ph - 6) : below;
		pop.setCssProps({ "--xs-pop-top": `${Math.round(top)}px` });

		const doc = this.root.ownerDocument;
		const onDown = (e: PointerEvent) => {
			const tgt = e.target as Node | null;
			if (tgt && (pop.contains(tgt) || anchor.contains(tgt))) return;
			this.closePalette();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			this.closePalette();
			anchor.focus();
		};
		doc.addEventListener("pointerdown", onDown, true);
		doc.addEventListener("keydown", onKey, true);
		this.popover = {
			el: pop,
			anchor,
			cleanup: () => {
				doc.removeEventListener("pointerdown", onDown, true);
				doc.removeEventListener("keydown", onKey, true);
				anchor.removeClass("is-open");
				pop.remove();
			},
		};
	}

	/**
	 * Font field: shows the font in use and opens the list of fonts on this computer.
	 * `own` is false when the font comes from the map or theme rather than from the topic.
	 */
	private font(parent: HTMLElement, value: string, own: boolean, onChange: (v: string | null) => void): void {
		const tr = t();
		const names = familyList(value);
		const used = names.find(isInstalled) ?? names[0] ?? "";
		const field = parent.createDiv({ cls: "xs-color-field xs-font-field", attr: { role: "button", tabindex: "0", "aria-haspopup": "listbox" } });
		field.createSpan({ cls: "xs-color-code", text: used ? fontEntry(used).label : tr.default });
		if (used && !isInstalled(used)) field.createSpan({ cls: "xs-color-default", text: tr.fontMissing });
		else if (used && !own) field.createSpan({ cls: "xs-color-default", text: tr.default });
		setIconFallback(field.createSpan({ cls: "xs-color-chevron" }), ["chevron-down"], "");
		const open = () => this.openFonts(field, own ? used : "", onChange);
		field.addEventListener("click", open);
		field.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
				e.preventDefault();
				open();
			}
		});
	}

	private openFonts(anchor: HTMLElement, current: string, onChange: (v: string | null) => void): void {
		const wasOpenHere = this.popover?.anchor === anchor;
		this.closePalette();
		if (wasOpenHere) return;
		const tr = t();
		const pop = this.root.createDiv({ cls: "xs-palette xs-fonts", attr: { role: "dialog", "aria-label": tr.font } });
		anchor.addClass("is-open");
		const input = pop.createEl("input", { type: "text", cls: "xs-input xs-font-search", placeholder: tr.fontSearch, attr: { "aria-label": tr.fontSearch, spellcheck: "false" } });
		const list = pop.createDiv({ cls: "xs-font-list", attr: { role: "listbox" } });
		const note = pop.createDiv({ cls: "xs-panel-hint xs-font-note" });
		const pick = (v: string | null) => {
			this.closePalette();
			onChange(v);
			this.ed.focus();
		};

		let rows: { el: HTMLElement; value: string | null }[] = [];
		let active = -1;
		const setActive = (i: number) => {
			rows[active]?.el.removeClass("is-active");
			active = Math.max(0, Math.min(rows.length - 1, i));
			rows[active]?.el.addClass("is-active");
			rows[active]?.el.scrollIntoView({ block: "nearest" });
		};
		const addRow = (text: string, value: string | null, f?: FontEntry) => {
			const isCurrent = (value ?? "") === current;
			const el = list.createDiv({ cls: "xs-font-row" + (isCurrent ? " is-current" : ""), attr: { role: "option", "aria-selected": String(isCurrent) } });
			const name = el.createSpan({ cls: "xs-font-name", text });
			if (f && !isSymbolFont(f.family)) name.setCssProps({ "--xs-font": familyCss(f.family, "var(--font-interface, sans-serif)") });
			if (f && !isInstalled(f.family)) el.createSpan({ cls: "xs-font-alias", text: tr.fontMissing });
			else if (f?.alias) el.createSpan({ cls: "xs-font-alias", text: f.alias });
			el.addEventListener("click", () => pick(value));
			rows.push({ el, value });
		};
		const group = (title: string, fonts: FontEntry[]) => {
			if (!fonts.length) return;
			list.createDiv({ cls: "xs-palette-title xs-font-group", text: title });
			for (const f of fonts) addRow(f.label, f.family, f);
		};
		const used = [...new Set((this.ed.layout?.all ?? []).flatMap((n) => familyList(n.style.fontFamily).slice(0, 1)))];
		const show = (fonts: FontList | null) => {
			list.empty();
			rows = [];
			active = -1;
			const query = input.value.trim();
			const all = fontEntries(fonts?.families ?? [], usesNativeNames());
			note.setText(!fonts ? tr.fontsLoading : fonts.complete ? "" : tr.fontsPartial);
			note.toggle(!fonts?.complete);
			if (!query) {
				addRow(tr.default, null);
				group(tr.fontsInMap, fontEntries(used, usesNativeNames()));
				group(tr.fontsAll, all);
				const at = rows.map((r) => r.value ?? "").lastIndexOf(current);
				setActive(at);
				if (at > 0) rows[at]?.el.scrollIntoView({ block: "center" });
				return;
			}
			const found = searchFonts(all, query);
			for (const f of found) addRow(f.label, f.family, f);
			if (!found.some((f) => [f.label, f.alias, f.family].some((x) => x?.toLowerCase() === query.toLowerCase()))) {
				// fonts missing from an incomplete list can be entered by name
				if (isInstalled(query) || (fonts && !fonts.complete)) addRow(fmtT(tr.fontUse, { name: query }), query);
				else if (!found.length && fonts) {
					const none = list.createDiv({ cls: "xs-font-row is-none" });
					none.createSpan({ cls: "xs-font-name", text: query });
					none.createSpan({ cls: "xs-font-alias", text: tr.fontMissing });
				}
			}
			if (rows.length) setActive(0);
		};
		input.addEventListener("input", () => show(knownFonts));
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.isComposing) return;
			if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive(active + (e.key === "ArrowDown" ? 1 : -1));
			else if (e.key === "PageDown" || e.key === "PageUp") setActive(active + (e.key === "PageDown" ? 8 : -8));
			else if (e.key === "Enter") {
				const row = rows[active];
				if (row) pick(row.value);
			} else return;
			e.preventDefault();
		});
		this.showPopover(anchor, pop);
		show(knownFonts);
		input.focus({ preventScroll: true });
		let shown = knownFonts?.families.join();
		void readFonts(this.root.ownerDocument.defaultView ?? window, (fonts) => {
			const now = fonts.families.join();
			if (pop.isConnected && now !== shown) show(fonts);
			shown = now;
		});
	}

	/** A group of icon buttons that reads as one segmented control. */
	private segment(parent: HTMLElement): HTMLElement {
		return parent.createDiv({ cls: "xs-seg" });
	}

	private toggle(parent: HTMLElement, icons: string | string[], label: string, active: boolean, onClick: () => void): void {
		const b = parent.createDiv({ cls: "xs-seg-btn" + (active ? " is-active" : ""), attr: { "aria-label": label, role: "button", "aria-pressed": String(active) } });
		setIconFallback(b, Array.isArray(icons) ? icons : [icons], label);
		b.addEventListener("click", onClick);
	}

	private button(parent: HTMLElement, text: string, onClick: () => void, cls = ""): HTMLButtonElement {
		const b = parent.createEl("button", { text, cls: `xs-btn ${cls}` });
		b.addEventListener("click", onClick);
		return b;
	}

	/* ---------------- map ---------------- */

	/** An on/off switch row using Obsidian's toggle component. */
	private switchRow(parent: HTMLElement, label: string, on: boolean, onChange: (v: boolean) => void): void {
		const r = parent.createDiv({ cls: "xs-panel-row xs-switch-row" });
		r.createDiv({ cls: "xs-panel-label xs-switch-label", text: label });
		new ToggleComponent(r).setValue(on).onChange(onChange);
	}

	private mapPanel(): void {
		const ed = this.ed;
		const tr = t();
		const cv = this.section(tr.canvasSection, "layout-template");
		this.color(this.row(cv, tr.background), ed.layout.theme.background, (v) => ed.setBackground(v === "none" ? null : v), false);
		const mapFont = themeFont(ed.sheet.theme);
		this.font(this.row(cv, tr.font), mapFont, true, (v) => ed.setMapFont(v));
		this.switchRow(cv, tr.dotGrid, ed.host.showGrid(), (v) => ed.setGrid(v));
		this.switchRow(cv, tr.alignGuides, ed.host.showGuides(), (v) => ed.host.setShowGuides(v));
		this.switchRow(cv, tr.compactLayout, ed.layoutFlag("compact"), (v) => ed.setLayoutFlag("compact", v));
		this.switchRow(cv, tr.equalWidth, ed.layoutFlag("equal-width"), (v) => ed.setLayoutFlag("equal-width", v));

		const s = this.section(t().theme, "palette");
		const grid = s.createDiv({ cls: "xs-theme-grid" });
		const cur = ed.currentThemeId();
		for (const th of THEMES) {
			const card = grid.createDiv({ cls: "xs-theme-card" + (th.id === cur ? " is-active" : ""), attr: { "aria-label": themeName(th.id, th.name.en) } });
			const svg = svgEl("svg", { viewBox: "0 0 100 56", class: "xs-theme-preview" }, card);
			svgEl("rect", { x: 0, y: 0, width: 100, height: 56, fill: th.background }, svg);
			const colors = th.branchColors;
			const ys = [12, 28, 44];
			ys.forEach((y, i) => {
				const c = colors[i % colors.length];
				svgEl("path", { d: `M50,28 C60,28 60,${y} 70,${y}`, stroke: c, "stroke-width": 2, fill: "none" }, svg);
				const mf = th.main.fill === "branch" ? c : th.main.fill === "branch-light" ? c : th.main.fill === "none" ? "none" : th.main.fill;
				svgEl("rect", { x: 70, y: y - 4, width: 22, height: 8, rx: th.main.shape === "capsule" ? 4 : 2, fill: mf, opacity: th.main.fill === "branch-light" ? 0.35 : 1, stroke: th.main.borderWidth ? c : "none" }, svg);
				svgEl("path", { d: `M40,28 C30,28 30,${y} 20,${y}`, stroke: colors[(i + 3) % colors.length], "stroke-width": 2, fill: "none" }, svg);
				svgEl("path", { d: `M8,${y + 3} L20,${y + 3}`, stroke: colors[(i + 3) % colors.length], "stroke-width": 1.5 }, svg);
			});
			const cf = th.central.fill === "none" ? th.background : th.central.fill;
			svgEl("rect", { x: 34, y: 21, width: 32, height: 14, rx: th.central.shape === "capsule" ? 7 : 3, fill: cf, stroke: th.central.borderWidth ? th.central.borderColor : "none" }, svg);
			card.createDiv({ cls: "xs-theme-name", text: themeName(th.id, th.name.en) });
			card.addEventListener("click", () => ed.setTheme(th.id));
		}

		const st = this.section(t().structure, "git-fork");
		const root = ed.sheet.rootTopic;
		this.select(
			st,
			STRUCTURES.map((x) => [x.cls, structureName(x.key, x.en)]),
			STRUCTURES.some((x) => x.cls === root.structureClass) ? (root.structureClass as string) : "",
			// nothing is selected here: this is the structure of the whole map
			(v) => ed.setStructure(v),
		);

		const sh = this.section(t().sheetName, "file");
		const input = sh.createEl("input", { type: "text", cls: "xs-input", value: ed.sheet.title });
		input.addEventListener("change", () => {
			const v = input.value.trim();
			if (v && v !== ed.sheet.title) ed.mutate(() => (ed.sheet.title = v), { sheets: true });
		});

		const help = this.section(t().shortcutsTitle, "keyboard");
		const list = help.createDiv({ cls: "xs-shortcuts" });
		const mod = Platform.isMacOS ? "⌘" : "Ctrl";
		const items: [string, string][] = [
			["Tab", bare(t().addSubtopic)],
			["Enter", bare(t().addSibling)],
			["Shift+Enter", bare(t().addSiblingBefore)],
			[`${mod}+Enter`, bare(t().addParent)],
			["F2 / Space", bare(t().edit)],
			["Delete", t().delete],
			[`${mod}+L`, bare(t().relationship)],
			[`${mod}+B`, bare(t().addBoundary)],
			[`${mod}+]`, bare(t().addSummary)],
			[`${mod}+K`, bare(t().hyperlink)],
			[`${mod}+/`, `${t().fold} / ${t().unfold}`],
			["Alt+↑/↓", t().moveUpDown],
			[`${mod}+Z / ${mod}+Shift+Z`, `${t().undo} / ${t().redo}`],
			[`${mod}+D`, t().duplicate],
			[`${mod}+F`, t().shortcutFind],
			[`${mod}+Shift+O`, t().shortcutOutline],
			[`${mod}+Alt+C / V`, t().shortcutStyle],
		];
		const tr0 = t();
		if (ed.host.panMode() === "right") items.unshift([tr0.rightDrag, tr0.moveCanvas], [tr0.leftDragBlank, tr0.boxSelect]);
		else items.unshift([tr0.leftDragBlank, tr0.moveCanvas], [tr0.shiftDrag, tr0.boxSelect]);
		for (const [k, v] of items) {
			const r = list.createDiv({ cls: "xs-shortcut" });
			r.createEl("kbd", { text: k });
			r.createSpan({ text: v });
		}
	}

	/* ---------------- topic style ---------------- */

	private stylePanel(): void {
		const ed = this.ed;
		const id = ed.primary();
		const n = id ? ed.layout.nodes.get(id) : undefined;
		if (!n) return;
		const props = n.topic.style?.properties ?? {};
		const has = (k: string) => props[k] !== undefined;
		const tr = t();

		if (n.kind !== "summary") {
			const st = this.section(tr.structure, "git-fork");
			const isRoot = n.kind === "root";
			const opts: [string, string][] = [];
			if (!isRoot) opts.push(["", tr.default]);
			for (const s of STRUCTURES) if (!s.rootOnly || isRoot) opts.push([s.cls, structureName(s.key, s.en)]);
			this.select(st, opts, n.topic.structureClass ?? "", (v) => (v ? ed.setStructure(v) : ed.clearStructure()));
		}

		// shape: outline, fill, border colour + thickness
		const shape = this.section(tr.shape, "shapes");
		const shapeOpts: [string, string][] = (["roundedRect", "rect", "capsule", "ellipse", "diamond", "hexagon", "parallelogram", "underline", "none"] as ShapeKind[]).map((k) => [k, tr.shapes[k] ?? k]);
		this.select(this.row(shape, tr.shape), shapeOpts, n.style.shape, (v) => ed.setStyleProp("shape-class", shapeToXMind(v as ShapeKind)));
		this.color(this.row(shape, tr.fill), n.style.shape === "underline" ? "none" : n.fill, (v) => ed.setStyleProp("svg:fill", v), true, has("svg:fill"));
		const br = this.row(shape, tr.border);
		br.addClass("is-pair");
		this.color(br, n.style.borderWidth > 0 ? n.border : "none", (v) => {
			// a colour alone would not show
			const change: Record<string, string | null> = { "border-line-color": v };
			if (v && v !== "none" && !(n.style.borderWidth > 0)) change["border-line-width"] = "2pt";
			ed.setStyleProps(change);
		}, true, has("border-line-color"));
		this.select(
			br,
			widthOptions([0, 1, 1.5, 2, 3, 4], n.style.borderWidth).map((w) => [w, w === "0" ? tr.none : `${w} pt`]),
			String(n.style.borderWidth),
			(v) => ed.setStyleProp("border-line-width", `${v}pt`),
			"xs-select-narrow",
		).setAttr("aria-label", tr.borderWidth);

		// width
		const size = this.section(tr.width, "move-horizontal");
		const wr = this.row(size, tr.width);
		const numWrap = wr.createDiv({ cls: "xs-num" });
		const num = numWrap.createEl("input", { type: "number", cls: "xs-input xs-width-input", attr: { min: "24", max: "2000", step: "10", "aria-label": tr.width } });
		num.value = String(Math.round(n.textW));
		num.addEventListener("change", () => {
			const v = parseInt(num.value, 10);
			if (!isNaN(v)) ed.setTopicWidth([...ed.sel], v);
		});
		numWrap.createSpan({ cls: "xs-unit", text: "px" });
		const autoSeg = this.segment(wr);
		const auto = autoSeg.createDiv({ cls: "xs-seg-btn xs-seg-text xs-auto-btn" + (n.fixedWidth ? "" : " is-active"), text: tr.autoWidthShort, attr: { "aria-label": tr.autoWidth, role: "button" } });
		auto.addEventListener("click", () => ed.setTopicWidth([...ed.sel], null));
		size.createDiv({ cls: "xs-panel-hint", text: tr.resizeHint });
		if (n.kind === "attached" && n.parent && n.parent.children.length > 1) {
			this.button(size, tr.equalizeSiblings, () => ed.equalizeSiblings(), "xs-btn-block");
		}

		// text
		const text = this.section(tr.textSection, "type");
		this.font(this.row(text, tr.font), n.style.fontFamily, has("fo:font-family"), (v) => ed.setStyleProp("fo:font-family", v));
		const sizes = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 48];
		if (!sizes.includes(n.style.fontSize)) sizes.push(n.style.fontSize);
		sizes.sort((a, b) => a - b);
		const fr = this.row(text, tr.fontSize);
		fr.addClass("is-pair");
		this.select(fr, sizes.map((s) => [String(s), String(s)]), String(n.style.fontSize), (v) => ed.setStyleProp("fo:font-size", `${v}pt`), "xs-select-narrow");
		const fmt = this.segment(fr);
		const bold = n.style.fontWeight === "bold" || parseInt(n.style.fontWeight, 10) >= 600;
		this.toggle(fmt, "bold", tr.bold, bold, () => ed.setStyleProp("fo:font-weight", bold ? "normal" : "bold"));
		const italic = n.style.fontStyle === "italic";
		this.toggle(fmt, "italic", tr.italic, italic, () => ed.setStyleProp("fo:font-style", italic ? "normal" : "italic"));
		const strike = n.style.textDecoration.includes("line-through");
		this.toggle(fmt, "strikethrough", tr.strike, strike, () => ed.setStyleProp("fo:text-decoration", strike ? "none" : "line-through"));
		const alignSeg = this.segment(this.row(text, tr.align));
		alignSeg.addClass("is-fill");
		const al = n.style.textAlign;
		this.toggle(alignSeg, ["align-left", "text-align-start"], tr.alignLeft, al === "left", () => ed.setTextAlign("left"));
		this.toggle(alignSeg, ["align-center", "text-align-center"], tr.alignCenter, al === "center", () => ed.setTextAlign("center"));
		this.toggle(alignSeg, ["align-right", "text-align-end"], tr.alignRight, al === "right", () => ed.setTextAlign("right"));
		this.color(this.row(text, tr.colorLabel), n.text, (v) => ed.setStyleProp("fo:color", v), false, has("fo:color"));

		// branch line
		const line = this.section(tr.line, "spline");
		const lineOpts: [string, string][] = (["curve", "straight", "elbow", "roundedElbow"] as LineKind[]).map((k) => [k, tr.lines[k] ?? k]);
		this.select(this.row(line, tr.styleLabel), lineOpts, n.style.lineClass, (v) => ed.setStyleProp("line-class", lineToXMind(v as LineKind)));
		const lr = this.row(line, tr.colorLabel);
		lr.addClass("is-pair");
		this.color(lr, n.line, (v) => ed.setStyleProp("line-color", v), false, has("line-color"));
		this.select(
			lr,
			widthOptions([1, 1.5, 2, 3, 4, 5], n.style.lineWidth).map((w) => [w, `${w} pt`]),
			String(n.style.lineWidth),
			(v) => ed.setStyleProp("line-width", `${v}pt`),
			"xs-select-narrow",
		).setAttr("aria-label", tr.lineWidth);

		if (Object.keys(props).length) {
			const foot = this.el.createDiv({ cls: "xs-panel-footer" });
			const b = this.button(foot, tr.resetStyle, () => ed.resetStyle(), "xs-btn-block xs-btn-danger");
			setIconFallback(b.createSpan({ cls: "xs-btn-icon" }), ["rotate-ccw"], "");
			b.prepend(b.lastChild as Node);
		}
	}

	/* ---------------- topic content ---------------- */

	private topicPanel(): void {
		const ed = this.ed;
		const id = ed.primary();
		if (!id) return;
		const topic = ed.index().topic(id);
		if (!topic) return;
		const tr = t();

		const note = this.section(tr.note, "sticky-note");
		const ta = note.createEl("textarea", { cls: "xs-textarea", placeholder: tr.noteHint });
		ta.value = noteMarkdown(topic);
		ta.addEventListener("keydown", (e) => {
			e.stopPropagation();
			markdownShortcuts(ta, e);
		});
		this.commitNote = () => {
			const now = ed.index().topic(id);
			if (!now || ta.value === noteMarkdown(now)) return;
			ed.mutate(() => {
				const t0 = ed.index().topic(id);
				if (t0) setNoteMarkdown(t0, ta.value);
			}, { refreshPanel: false });
		};
		ta.addEventListener("change", this.commitNote);
		const nr = note.createDiv({ cls: "xs-btn-row" });
		this.button(nr, tr.noteOpenEditor, () => void ed.editNoteFor(id));
		note.createDiv({ cls: "xs-panel-hint", text: tr.noteMarkdownHint });

		const labels = this.section(tr.labels, "tag");
		const li = labels.createEl("input", { type: "text", cls: "xs-input", placeholder: tr.labelsHint, value: (topic.labels ?? []).join(", ") });
		const labelled = [...ed.sel];
		li.addEventListener("change", () => ed.setLabels(labelled, li.value));

		const link = this.section(bare(tr.hyperlink), "link");
		const lk = link.createEl("input", { type: "text", cls: "xs-input", placeholder: tr.linkHint, value: topic.href ?? "" });
		lk.addEventListener("change", () => ed.setLink(id, lk.value));
		const lr = link.createDiv({ cls: "xs-btn-row" });
		this.button(lr, tr.linkNote, () => {
			void ed.host.pickNoteLink().then((v) => {
				if (v) ed.setLink(id, v);
			});
		});
		if (topic.href) this.button(lr, tr.openLink, () => ed.followLink(topic.href as string));

		const mk = this.section(tr.markers, "flag");
		const active = new Set((topic.markers ?? []).map((m) => m.markerId));
		for (const g of MARKER_GROUPS) {
			const row = mk.createDiv({ cls: "xs-marker-row" });
			row.createDiv({ cls: "xs-marker-group-name", text: markerGroupName(g.id, g.name.en) });
			const grid = row.createDiv({ cls: "xs-marker-grid" });
			for (const m of g.markers) {
				const b = grid.createDiv({ cls: "xs-marker-btn" + (active.has(m) ? " is-active" : ""), attr: { "aria-label": m } });
				const svg = svgEl("svg", { viewBox: "0 0 20 20", width: 20, height: 20 }, b);
				drawMarker(svg, m, 0, 0, 20);
				b.addEventListener("click", () => ed.toggleMarker(m));
			}
		}
		if (active.size) this.button(mk, tr.clearMarkers, () => ed.clearMarkers());

		const img = this.section(tr.image, "image");
		const ir = img.createDiv({ cls: "xs-btn-row" });
		if (topic.image) {
			const w = topic.image.width ?? 160;
			const slider = img.createEl("input", { type: "range", cls: "xs-range", attr: { min: "24", max: "1200", step: "4" } });
			slider.value = String(w);
			slider.addEventListener("change", () => ed.setImageSize(id, parseInt(slider.value, 10)));
			this.button(ir, tr.removeImage, () => ed.removeImage(), "xs-btn-danger");
		}
		this.button(ir, tr.fromVault, () => void ed.insertImageFromVault());
		this.button(ir, tr.fromComputer, () => ed.insertImageFromComputer());
	}

	/* ---------------- relationship / boundary / summary ---------------- */

	private relationshipPanel(relId: string): void {
		const ed = this.ed;
		const rel = ed.sheet.relationships?.find((r) => r.id === relId);
		if (!rel) return;
		const tr = t();
		const s = this.section(bare(tr.relationship), "arrow-up-right");
		const title = s.createEl("input", { type: "text", cls: "xs-input", value: rel.title ?? "", placeholder: tr.title });
		title.addEventListener("change", () =>
			ed.mutate(() => {
				const r = ed.sheet.relationships?.find((x) => x.id === relId);
				if (r) r.title = title.value;
			}),
		);
		const setProp = (k: string, v: string | null) =>
			ed.mutate(() => {
				const r = ed.sheet.relationships?.find((x) => x.id === relId);
				if (!r) return;
				if (!r.style) r.style = { properties: {} };
				if (!r.style.properties) r.style.properties = {};
				if (v === null) delete r.style.properties[k];
				else r.style.properties[k] = v;
			});
		const props = rel.style?.properties ?? {};
		this.color(this.row(s, tr.line), props["line-color"] ?? ed.layout.theme.relationship.color, (v) => setProp("line-color", v), false);
		const relWidth = parseFloat(props["line-width"] ?? "") || ed.layout.theme.relationship.width;
		this.select(this.row(s, tr.lineWidth), widthOptions([1, 1.5, 2, 3, 4], relWidth).map((w) => [w, `${w} pt`]), String(relWidth), (v) => setProp("line-width", `${v}pt`));
		const dashed = (props["line-pattern"] ?? (ed.layout.theme.relationship.dash ? "dash" : "solid")) === "dash";
		const tg = this.segment(this.row(s, tr.dashed));
		this.toggle(tg, "minus", tr.solid, !dashed, () => setProp("line-pattern", "solid"));
		this.toggle(tg, ["more-horizontal", "ellipsis"], tr.dashed, dashed, () => setProp("line-pattern", "dash"));
		const br = s.createDiv({ cls: "xs-btn-row" });
		this.button(br, tr.default, () =>
			ed.mutate(() => {
				const r = ed.sheet.relationships?.find((x) => x.id === relId);
				if (r) delete r.controlPoints;
			}),
		);
		this.button(br, tr.delete, () => ed.deleteSelection(), "xs-btn-danger");
	}

	private boundaryPanel(): void {
		const ed = this.ed;
		const sb = ed.selBoundary;
		if (!sb) return;
		const owner = ed.index().topic(sb.owner);
		const b = owner?.boundaries?.find((x) => x.id === sb.id);
		if (!b) return;
		const tr = t();
		const s = this.section(bare(tr.addBoundary), "square-dashed");
		const title = s.createEl("input", { type: "text", cls: "xs-input", value: b.title ?? "", placeholder: tr.title });
		const edit = (fn: (x: XBoundary) => void) =>
			ed.mutate(() => {
				const x = ed.index().topic(sb.owner)?.boundaries?.find((y) => y.id === sb.id);
				if (x) fn(x);
			});
		title.addEventListener("change", () =>
			edit((x) => {
				if (title.value) x.title = title.value;
				else delete x.title;
			}),
		);
		const props = b.style?.properties ?? {};
		this.color(this.row(s, tr.border), props["line-color"] ?? ed.layout.theme.boundary.stroke, (v) =>
			edit((x) => {
				if (!x.style) x.style = { properties: {} };
				if (!x.style.properties) x.style.properties = {};
				if (v === null) {
					delete x.style.properties["line-color"];
					delete x.style.properties["svg:fill"];
				} else {
					x.style.properties["line-color"] = v;
					const c = parseColor(v);
					x.style.properties["svg:fill"] = c ? `rgba(${c[0]},${c[1]},${c[2]},0.1)` : "none";
				}
			}),
		false);
		this.button(s, tr.delete, () => ed.deleteSelection(), "xs-btn-danger");
	}

	private summaryPanel(): void {
		const s = this.section(t().summary, "brackets");
		this.button(s, t().delete, () => this.ed.deleteSelection(), "xs-btn-danger");
	}
}

/** Chinese, Japanese and Korean users know their fonts by the native names. */
function usesNativeNames(): boolean {
	return /^(zh|ja|ko)/.test(currentLang());
}

function fontEntry(family: string): FontEntry {
	return fontEntries([family], usesNativeNames())[0] ?? { family, label: family, alias: null };
}

/** Widths to choose from, including the current one when a theme or XMind uses another value. */
function widthOptions(common: number[], current: number): string[] {
	return [...new Set([...common, current])].sort((a, b) => a - b).map(String);
}

function toHex(c: string): string | null {
	const p = parseColor(c);
	if (!p) return null;
	return "#" + [p[0], p[1], p[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

function clampWidth(w: number): number {
	return Math.max(220, Math.min(560, Math.round(w || 280)));
}

/** Standard palette: neutrals, vivid colours, light tints. */
const PALETTE = [
	"#FFFFFF", "#F3F4F6", "#D1D5DB", "#9CA3AF", "#6B7280", "#374151", "#1F2937", "#000000",
	"#EF4444", "#F97316", "#F59E0B", "#EAB308", "#22C55E", "#14B8A6", "#3B82F6", "#8B5CF6",
	"#FEE2E2", "#FFEDD5", "#FEF3C7", "#FEF9C3", "#DCFCE7", "#CCFBF1", "#DBEAFE", "#EDE9FE",
];
