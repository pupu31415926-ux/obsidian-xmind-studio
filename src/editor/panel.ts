import { Platform, setIcon, ToggleComponent } from "obsidian";
import type { MindMapEditor } from "./editor";
import { t, bare, fmtT, themeName, structureName, markerGroupName } from "../i18n";
import { THEMES, parseColor, lineToXMind, shapeToXMind, type ShapeKind, type LineKind } from "../render/themes";
import { MARKER_GROUPS, drawMarker } from "../render/markers";
import { STRUCTURES } from "../render/layout";
import { svgEl } from "../render/svg";
import { noteMarkdown, setNoteMarkdown } from "../model/notes";
import { markdownShortcuts } from "./modals";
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

	refresh(): void {
		if (!this.visible || !this.ed.wb) return;
		const el = this.el;
		const scroll = el.scrollTop;
		el.empty();
		window.requestAnimationFrame(() => (el.scrollTop = scroll));
		const ed = this.ed;
		if (ed.selRel) return this.relationshipPanel(ed.selRel);
		if (ed.selBoundary) return this.boundaryPanel();
		if (ed.selSummary) return this.summaryPanel();
		if (!ed.sel.size) return this.mapPanel();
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
	}

	/* ---------------- helpers ---------------- */

	private section(title: string): HTMLElement {
		const s = this.el.createDiv({ cls: "xs-panel-section" });
		s.createDiv({ cls: "xs-panel-heading", text: title });
		return s;
	}

	private row(parent: HTMLElement, label: string): HTMLElement {
		const r = parent.createDiv({ cls: "xs-panel-row" });
		r.createDiv({ cls: "xs-panel-label", text: label });
		return r.createDiv({ cls: "xs-panel-control" });
	}

	private select(parent: HTMLElement, options: [string, string][], value: string, onChange: (v: string) => void): HTMLSelectElement {
		const s = parent.createEl("select", { cls: "dropdown xs-select" });
		for (const [v, label] of options) s.createEl("option", { value: v, text: label });
		s.value = value;
		s.addEventListener("change", () => onChange(s.value));
		return s;
	}

	private color(parent: HTMLElement, value: string, onChange: (v: string | null) => void, allowNone = true): void {
		const wrap = parent.createDiv({ cls: "xs-color" });
		const input = wrap.createEl("input", { type: "color", cls: "xs-color-input" });
		input.value = toHex(value) ?? "#ffffff";
		wrap.toggleClass("is-none", value === "none" || value === "transparent");
		input.addEventListener("change", () => onChange(input.value.toUpperCase()));
		if (allowNone) {
			const none = wrap.createDiv({ cls: "xs-mini-btn clickable-icon", attr: { "aria-label": t().none } });
			setIcon(none, "ban");
			none.addEventListener("click", () => onChange("none"));
		}
		const reset = wrap.createDiv({ cls: "xs-mini-btn clickable-icon", attr: { "aria-label": t().default } });
		setIcon(reset, "rotate-ccw");
		reset.addEventListener("click", () => onChange(null));
	}

	private toggle(parent: HTMLElement, icon: string, label: string, active: boolean, onClick: () => void): void {
		const b = parent.createDiv({ cls: "xs-toggle-btn clickable-icon" + (active ? " is-active" : ""), attr: { "aria-label": label } });
		setIcon(b, icon);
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
		const cv = this.section(tr.canvasSection);
		this.color(this.row(cv, tr.background), ed.layout.theme.background, (v) => ed.setBackground(v === "none" ? null : v), false);
		this.switchRow(cv, tr.dotGrid, ed.host.showGrid(), (v) => ed.setGrid(v));
		this.switchRow(cv, tr.compactLayout, ed.layoutFlag("compact"), (v) => ed.setLayoutFlag("compact", v));
		this.switchRow(cv, tr.equalWidth, ed.layoutFlag("equal-width"), (v) => ed.setLayoutFlag("equal-width", v));

		const s = this.section(t().theme);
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

		const st = this.section(t().structure);
		const root = ed.sheet.rootTopic;
		this.select(
			st,
			STRUCTURES.map((x) => [x.cls, structureName(x.key, x.en)]),
			STRUCTURES.some((x) => x.cls === root.structureClass) ? (root.structureClass as string) : "",
			(v) => {
				ed.sel.add(root.id);
				ed.setStructure(v);
				ed.sel.clear();
				ed.paint();
				this.refresh();
			},
		);

		const sh = this.section(t().sheetName);
		const input = sh.createEl("input", { type: "text", cls: "xs-input", value: ed.sheet.title });
		input.addEventListener("change", () => {
			const v = input.value.trim();
			if (v && v !== ed.sheet.title) ed.mutate(() => (ed.sheet.title = v), { sheets: true });
		});

		const help = this.section(t().shortcutsTitle);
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
		const tr = t();

		if (n.kind !== "summary") {
			const st = this.section(tr.structure);
			const isRoot = n.kind === "root";
			const opts: [string, string][] = [];
			if (!isRoot) opts.push(["", tr.default]);
			for (const s of STRUCTURES) if (!s.rootOnly || isRoot) opts.push([s.cls, structureName(s.key, s.en)]);
			this.select(st, opts, n.topic.structureClass ?? "", (v) => (v ? ed.setStructure(v) : ed.clearStructure()));
		}

		const shape = this.section(tr.shape);
		const shapeOpts: [string, string][] = (["roundedRect", "rect", "capsule", "ellipse", "diamond", "hexagon", "parallelogram", "underline", "none"] as ShapeKind[]).map((k) => [k, tr.shapes[k]]);
		this.select(this.row(shape, tr.shape), shapeOpts, n.style.shape, (v) => ed.setStyleProp("shape-class", shapeToXMind(v as ShapeKind)));
		this.color(this.row(shape, tr.fill), n.style.shape === "underline" ? "none" : n.fill, (v) => ed.setStyleProp("svg:fill", v));
		this.color(this.row(shape, tr.border), n.style.borderWidth > 0 ? n.border : "none", (v) => {
			if (v && v !== "none" && !(n.style.borderWidth > 0)) {
				ed.setStyleProp("border-line-width", "2pt");
			}
			ed.setStyleProp("border-line-color", v);
		});
		this.select(
			this.row(shape, tr.borderWidth),
			["0", "1", "1.5", "2", "3", "4"].map((w) => [w, w === "0" ? tr.none : `${w}`]),
			String(n.style.borderWidth),
			(v) => ed.setStyleProp("border-line-width", `${v}pt`),
		);

		const size = this.section(tr.width);
		const wr = this.row(size, tr.width);
		const num = wr.createEl("input", { type: "number", cls: "xs-input xs-width-input", attr: { min: "24", max: "2000", step: "10" } });
		num.value = String(Math.round(n.textW));
		num.addEventListener("change", () => {
			const v = parseInt(num.value, 10);
			if (!isNaN(v)) ed.setTopicWidth([...ed.sel], v);
		});
		wr.createSpan({ cls: "xs-unit", text: "px" });
		const auto = wr.createEl("button", { cls: "xs-btn xs-auto-btn" + (n.fixedWidth ? "" : " is-active"), text: tr.autoWidthShort, attr: { "aria-label": tr.autoWidth } });
		auto.addEventListener("click", () => ed.setTopicWidth([...ed.sel], null));
		size.createDiv({ cls: "xs-panel-hint", text: tr.resizeHint });
		if (n.kind === "attached" && n.parent && n.parent.children.length > 1) {
			const er = size.createDiv({ cls: "xs-btn-row" });
			this.button(er, tr.equalizeSiblings, () => ed.equalizeSiblings());
		}

		const text = this.section(tr.textSection);
		const sizes = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 48];
		if (!sizes.includes(n.style.fontSize)) sizes.push(n.style.fontSize);
		sizes.sort((a, b) => a - b);
		this.select(this.row(text, tr.fontSize), sizes.map((s) => [String(s), String(s)]), String(n.style.fontSize), (v) => ed.setStyleProp("fo:font-size", `${v}pt`));
		const toggles = this.row(text, "");
		const bold = n.style.fontWeight === "bold" || parseInt(n.style.fontWeight, 10) >= 600;
		this.toggle(toggles, "bold", tr.bold, bold, () => ed.setStyleProp("fo:font-weight", bold ? "normal" : "bold"));
		const italic = n.style.fontStyle === "italic";
		this.toggle(toggles, "italic", tr.italic, italic, () => ed.setStyleProp("fo:font-style", italic ? "normal" : "italic"));
		const strike = n.style.textDecoration.includes("line-through");
		this.toggle(toggles, "strikethrough", tr.strike, strike, () => ed.setStyleProp("fo:text-decoration", strike ? "none" : "line-through"));
		const alignRow = this.row(text, tr.align);
		const al = n.style.textAlign;
		this.toggle(alignRow, "align-left", tr.alignLeft, al === "left", () => ed.setTextAlign("left"));
		this.toggle(alignRow, "align-center", tr.alignCenter, al === "center", () => ed.setTextAlign("center"));
		this.toggle(alignRow, "align-right", tr.alignRight, al === "right", () => ed.setTextAlign("right"));
		this.color(this.row(text, tr.textColor), n.text, (v) => ed.setStyleProp("fo:color", v), false);

		const line = this.section(tr.line);
		const lineOpts: [string, string][] = (["curve", "straight", "elbow", "roundedElbow"] as LineKind[]).map((k) => [k, tr.lines[k]]);
		this.select(this.row(line, tr.lineStyle), lineOpts, n.style.lineClass, (v) => ed.setStyleProp("line-class", lineToXMind(v as LineKind)));
		this.color(this.row(line, tr.line), n.line, (v) => ed.setStyleProp("line-color", v), false);
		this.select(
			this.row(line, tr.lineWidth),
			["1", "1.5", "2", "3", "4", "5"].map((w) => [w, w]),
			String(n.style.lineWidth),
			(v) => ed.setStyleProp("line-width", `${v}pt`),
		);

		if (Object.keys(props).length) {
			const r = this.el.createDiv({ cls: "xs-panel-section" });
			this.button(r, tr.resetStyle, () => ed.resetStyle(), "mod-warning");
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

		const note = this.section(tr.note);
		const ta = note.createEl("textarea", { cls: "xs-textarea", placeholder: tr.noteHint });
		ta.value = noteMarkdown(topic);
		ta.addEventListener("keydown", (e) => {
			e.stopPropagation();
			markdownShortcuts(ta, e);
		});
		ta.addEventListener("change", () => {
			if (ta.value === noteMarkdown(topic)) return;
			ed.mutate(() => {
				const t0 = ed.index().topic(id);
				if (t0) setNoteMarkdown(t0, ta.value);
			}, { refreshPanel: false });
		});
		const nr = note.createDiv({ cls: "xs-btn-row" });
		this.button(nr, tr.noteOpenEditor, () => void ed.editNoteFor(id));
		note.createDiv({ cls: "xs-panel-hint", text: tr.noteMarkdownHint });

		const labels = this.section(tr.labels);
		const li = labels.createEl("input", { type: "text", cls: "xs-input", placeholder: tr.labelsHint, value: (topic.labels ?? []).join(", ") });
		li.addEventListener("change", () => ed.setLabels([...ed.sel], li.value));

		const link = this.section(bare(tr.hyperlink));
		const lk = link.createEl("input", { type: "text", cls: "xs-input", placeholder: tr.linkHint, value: topic.href ?? "" });
		lk.addEventListener("change", () => ed.setLink(id, lk.value));
		const lr = link.createDiv({ cls: "xs-btn-row" });
		this.button(lr, tr.linkNote, () => {
			void ed.host.pickNoteLink().then((v) => {
				if (v) ed.setLink(id, v);
			});
		});
		if (topic.href) this.button(lr, tr.openLink, () => ed.followLink(topic.href as string));

		const mk = this.section(tr.markers);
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

		const img = this.section(tr.image);
		const ir = img.createDiv({ cls: "xs-btn-row" });
		if (topic.image) {
			const w = topic.image.width ?? 160;
			const slider = img.createEl("input", { type: "range", cls: "xs-range", attr: { min: "24", max: "1200", step: "4" } });
			slider.value = String(w);
			slider.addEventListener("change", () => ed.setImageSize(id, parseInt(slider.value, 10)));
			this.button(ir, tr.removeImage, () => ed.removeImage(), "mod-warning");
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
		const s = this.section(bare(tr.relationship));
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
		this.select(this.row(s, tr.lineWidth), ["1", "1.5", "2", "3", "4"].map((w) => [w, w]), String(parseFloat(props["line-width"] ?? "") || ed.layout.theme.relationship.width), (v) => setProp("line-width", `${v}pt`));
		const dashed = (props["line-pattern"] ?? (ed.layout.theme.relationship.dash ? "dash" : "solid")) === "dash";
		const tg = this.row(s, tr.dashed);
		this.toggle(tg, "more-horizontal", tr.dashed, dashed, () => setProp("line-pattern", dashed ? "solid" : "dash"));
		const br = s.createDiv({ cls: "xs-btn-row" });
		this.button(br, tr.default, () =>
			ed.mutate(() => {
				const r = ed.sheet.relationships?.find((x) => x.id === relId);
				if (r) delete r.controlPoints;
			}),
		);
		this.button(br, tr.delete, () => ed.deleteSelection(), "mod-warning");
	}

	private boundaryPanel(): void {
		const ed = this.ed;
		const sb = ed.selBoundary;
		if (!sb) return;
		const owner = ed.index().topic(sb.owner);
		const b = owner?.boundaries?.find((x) => x.id === sb.id);
		if (!b) return;
		const tr = t();
		const s = this.section(bare(tr.addBoundary));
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
		this.button(s, tr.delete, () => ed.deleteSelection(), "mod-warning");
	}

	private summaryPanel(): void {
		const s = this.section(t().summary);
		this.button(s, t().delete, () => this.ed.deleteSelection(), "mod-warning");
	}
}

function toHex(c: string): string | null {
	const p = parseColor(c);
	if (!p) return null;
	return "#" + [p[0], p[1], p[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

function clampWidth(w: number): number {
	return Math.max(220, Math.min(560, Math.round(w || 280)));
}
