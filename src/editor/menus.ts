import { Menu } from "obsidian";
import { peekChildren } from "../model/tree";
import { STRUCTURES } from "../render/layout";
import { THEMES } from "../render/themes";
import { t, themeName, structureName } from "../i18n";
import { cssEscape, isInput, setIconFallback, showMenu } from "./util";
import type { MindMapEditor } from "./editor";

export function onContextMenu(ed: MindMapEditor, e: MouseEvent): void {
	if (e.target === ed.ime) {
		// the menu key: open the menu at the selected topic
		e.preventDefault();
		const id = ed.primary();
		const el = id ? ed.content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`) : null;
		if (!el) return;
		const box = el.getBoundingClientRect();
		ed.showContextMenu({ x: box.left + 8, y: box.bottom }, el);
		return;
	}
	if (isInput(e.target) || ed.isChrome(e.target)) return;
	e.preventDefault();
	const d = ed.drag;
	// right-button panning: the menu opens on release if the pointer did not move (macOS fires ed on press)
	if (d.kind === "pan" && d.button === 2) return;
	if (performance.now() < ed.suppressMenuUntil) return;
	ed.stopLongPress();
	ed.showContextMenu({ x: e.clientX, y: e.clientY }, e.target);
}

export function showContextMenu(ed: MindMapEditor, at: { x: number; y: number }, target: EventTarget | null): void {
	const e = at;
	const h = ed.hit(target);
	const m = new Menu();
	const tr = t();
	if (h.topic) {
		if (!ed.sel.has(h.topic)) ed.select(h.topic);
		const ref = ed.index().get(h.topic);
		const isRoot = h.topic === ed.sheet.rootTopic.id;
		m.addItem((i) => i.setTitle(tr.addSubtopic).setIcon("corner-down-right").onClick(() => ed.addChildTopic()));
		if (ref?.kind === "attached") {
			m.addItem((i) => i.setTitle(tr.addSibling).setIcon("list-plus").onClick(() => ed.addSibling()));
			m.addItem((i) => i.setTitle(tr.addParent).setIcon("corner-left-up").onClick(() => ed.addParent()));
		}
		m.addItem((i) => i.setTitle(tr.edit).setIcon("pencil").onClick(() => ed.startEdit(h.topic as string)));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.note).setIcon("sticky-note").onClick(() => void ed.editNoteFor()));
		m.addItem((i) => i.setTitle(tr.hyperlink).setIcon("link").onClick(() => void ed.editLink()));
		m.addItem((i) => i.setTitle(tr.labels).setIcon("tag").onClick(() => void ed.editLabels()));
		m.addItem((i) => i.setTitle(`${tr.insertImage} · ${tr.fromVault}`).setIcon("image-plus").onClick(() => void ed.insertImageFromVault()));
		m.addItem((i) => i.setTitle(`${tr.insertImage} · ${tr.fromComputer}`).setIcon("upload").onClick(() => ed.insertImageFromComputer()));
		if (ref?.topic.image) m.addItem((i) => i.setTitle(tr.removeImage).setIcon("image-off").onClick(() => ed.removeImage()));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.relationship).setIcon("spline").onClick(() => ed.startRelationship()));
		if (!isRoot && ref?.kind === "attached") m.addItem((i) => i.setTitle(tr.addSummary).setIcon("braces").onClick(() => ed.addSummaryToSelection()));
		m.addItem((i) => i.setTitle(tr.addBoundary).setIcon("square-dashed").onClick(() => ed.addBoundaryToSelection()));
		if (ref && !isRoot && peekChildren(ref.topic, "attached").length) {
			const folded = ref.topic.branch === "folded";
			m.addItem((i) => i.setTitle(folded ? tr.unfold : tr.fold).setIcon(folded ? "chevrons-up-down" : "chevrons-down-up").onClick(() => ed.toggleFold()));
		}
		if (ref?.kind === "attached") m.addItem((i) => i.setTitle(tr.detach).setIcon("move").onClick(() => ed.detachSelection()));
		if (ref?.topic.width) m.addItem((i) => i.setTitle(tr.autoWidth).setIcon("move-horizontal").onClick(() => ed.autoWidthSelection()));
		if (ref?.kind === "attached" && ref.parent && peekChildren(ref.parent, "attached").length > 1) m.addItem((i) => i.setTitle(tr.equalizeSiblings).setIcon("columns-3").onClick(() => ed.equalizeSiblings()));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.copy).setIcon("copy").onClick(() => ed.copyFromMenu(false)));
		if (!isRoot) m.addItem((i) => i.setTitle(tr.cut).setIcon("scissors").onClick(() => ed.copyFromMenu(true)));
		if (ed.clipboard) m.addItem((i) => i.setTitle(tr.paste).setIcon("clipboard-paste").onClick(() => ed.pasteFromMenu()));
		if (!isRoot) m.addItem((i) => i.setTitle(tr.duplicate).setIcon("copy-plus").onClick(() => ed.duplicateSelection()));
		if (ref && ed.host.copyTopicLink) m.addItem((i) => i.setTitle(tr.copyTopicLink).setIcon("link-2").onClick(() => ed.host.copyTopicLink?.(ref.topic.id, ref.topic.title ?? "")));
		m.addItem((i) => i.setTitle(tr.copyStyle).setIcon("paintbrush").onClick(() => ed.copyStyle()));
		if (ed.styleClip) m.addItem((i) => i.setTitle(tr.pasteStyle).setIcon("paint-bucket").onClick(() => ed.pasteStyle()));
		if (!isRoot) {
			m.addSeparator();
			m.addItem((i) => i.setTitle(tr.delete).setIcon("trash-2").onClick(() => ed.deleteSelection()));
		}
	} else if (h.rel || h.boundary || h.summary) {
		if (h.rel) {
			ed.sel.clear();
			ed.selRel = h.rel;
			m.addItem((i) => i.setTitle(tr.title).setIcon("pencil").onClick(() => void ed.editRelationshipTitle(h.rel as string)));
		} else if (h.boundary) {
			ed.sel.clear();
			ed.selBoundary = h.boundary;
			m.addItem((i) => i.setTitle(tr.title).setIcon("pencil").onClick(() => void ed.editBoundaryTitle(h.boundary as { owner: string; id: string })));
		} else {
			ed.sel.clear();
			ed.selSummary = h.summary ?? null;
		}
		ed.paintSelection();
		ed.panel.refresh();
		m.addItem((i) => i.setTitle(tr.delete).setIcon("trash-2").onClick(() => ed.deleteSelection()));
	} else {
		const p = ed.toMap(e.x, e.y);
		m.addItem((i) => i.setTitle(tr.addFloating).setIcon("plus-circle").onClick(() => ed.addFloating(p)));
		if (ed.clipboard) m.addItem((i) => i.setTitle(tr.paste).setIcon("clipboard-paste").onClick(() => ed.pasteFromMenu()));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.foldAll).setIcon("chevrons-down-up").onClick(() => ed.foldAll(true)));
		m.addItem((i) => i.setTitle(tr.unfoldAll).setIcon("chevrons-up-down").onClick(() => ed.foldAll(false)));
		m.addItem((i) => i.setTitle(tr.fit).setIcon("maximize").onClick(() => ed.fit()));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.compactLayout).setIcon("shrink").setChecked(ed.layoutFlag("compact")).onClick(() => ed.setLayoutFlag("compact", !ed.layoutFlag("compact"))));
		m.addItem((i) => i.setTitle(tr.equalWidth).setIcon("columns-3").setChecked(ed.layoutFlag("equal-width")).onClick(() => ed.setLayoutFlag("equal-width", !ed.layoutFlag("equal-width"))));
		m.addItem((i) => i.setTitle(tr.dotGrid).setIcon("grip").setChecked(ed.host.showGrid()).onClick(() => ed.setGrid(!ed.host.showGrid())));
		m.addItem((i) => i.setTitle(tr.alignGuides).setIcon("align-center-vertical").setChecked(ed.host.showGuides()).onClick(() => ed.host.setShowGuides(!ed.host.showGuides())));
		m.addSeparator();
		m.addItem((i) => i.setTitle(tr.theme).setIcon("palette").onClick(() => ed.showThemeMenu(e)));
		m.addItem((i) => i.setTitle(tr.structure).setIcon("network").onClick(() => ed.showStructureMenu(e)));
		m.addItem((i) => i.setTitle(tr.exportMenu).setIcon("download").onClick(() => ed.showExportMenu(e)));
	}
	m.showAtPosition(at, ed.canvas.ownerDocument);
}

export function showThemeMenu(ed: MindMapEditor, e: MouseEvent | { x: number; y: number }): void {
	const m = new Menu();
	const cur = ed.currentThemeId();
	for (const th of THEMES) {
		m.addItem((i) =>
			i
				.setTitle(themeName(th.id, th.name.en))
				.setChecked(th.id === cur)
				.onClick(() => ed.setTheme(th.id)),
		);
	}
	showMenu(m, e, ed.canvas.ownerDocument);
}

export function showStructureMenu(ed: MindMapEditor, e: MouseEvent | { x: number; y: number }): void {
	const m = new Menu();
	const target = ed.primary() ?? ed.sheet.rootTopic.id;
	const isRoot = target === ed.sheet.rootTopic.id;
	const cur = ed.index().topic(target)?.structureClass;
	for (const s of STRUCTURES) {
		if (s.rootOnly && !isRoot) continue;
		m.addItem((i) =>
			i
				.setTitle(structureName(s.key, s.en))
				.setChecked(cur === s.cls)
				.onClick(() => {
					if (!ed.sel.size) ed.sel.add(target);
					ed.setStructure(s.cls);
				}),
		);
	}
	if (!isRoot) {
		m.addSeparator();
		m.addItem((i) => i.setTitle(t().default).onClick(() => ed.clearStructure()));
	}
	showMenu(m, e, ed.canvas.ownerDocument);
}

export function showExportMenu(ed: MindMapEditor, e: MouseEvent | { x: number; y: number }): void {
	const m = new Menu();
	m.addItem((i) => i.setTitle(t().exportPng).setIcon("image").onClick(() => void ed.exportPng()));
	m.addItem((i) => i.setTitle(t().exportSvg).setIcon("file-code").onClick(() => void ed.exportSvg()));
	m.addItem((i) => i.setTitle(t().exportMarkdown).setIcon("file-text").onClick(() => void ed.exportMarkdown()));
	m.addItem((i) => i.setTitle(t().copyOutline).setIcon("clipboard-copy").onClick(() => void ed.copyOutline()));
	showMenu(m, e, ed.canvas.ownerDocument);
}

export function buildToolbar(ed: MindMapEditor): void {
	const tr = t();
	const tb = ed.toolbar;
	const btn = (key: string, icons: string[], label: string, fn: (e: MouseEvent) => void, group: HTMLElement) => {
		const b = group.createDiv({ cls: "xs-tool clickable-icon", attr: { "aria-label": label, "data-tooltip-position": "bottom" } });
		setIconFallback(b, icons, label);
		b.addEventListener("click", (e) => {
			fn(e);
		});
		ed.toolButtons[key] = b;
		return b;
	};
	const g1 = tb.createDiv({ cls: "xs-tool-group" });
	btn("undo", ["undo-2", "undo"], tr.undo, () => ed.undo(), g1);
	btn("redo", ["redo-2", "redo"], tr.redo, () => ed.redo(), g1);
	btn("search", ["search"], tr.find, () => ed.search.open(), g1);
	btn("outline", ["list-tree", "list"], tr.outlineView, () => ed.outline.toggle(), g1);
	const g2 = tb.createDiv({ cls: "xs-tool-group" });
	btn("child", ["corner-down-right"], tr.addSubtopic, () => ed.addChildTopic(), g2);
	btn("sibling", ["list-plus", "plus"], tr.addSibling, () => ed.addSibling(), g2);
	btn("floating", ["plus-circle", "circle-plus"], tr.addFloating, () => ed.addFloating(), g2);
	const g3 = tb.createDiv({ cls: "xs-tool-group" });
	btn("rel", ["spline", "waypoints", "share-2"], tr.relationship, () => ed.startRelationship(), g3);
	btn("summary", ["braces"], tr.addSummary, () => ed.addSummaryToSelection(), g3);
	btn("boundary", ["square-dashed", "box-select", "square"], tr.addBoundary, () => ed.addBoundaryToSelection(), g3);
	btn("note", ["sticky-note", "file-text"], tr.note, () => void ed.editNoteFor(), g3);
	btn("link", ["link"], tr.hyperlink, () => void ed.editLink(), g3);
	btn("label", ["tag"], tr.labels, () => void ed.editLabels(), g3);
	btn("image", ["image-plus", "image"], tr.insertImage, (e) => {
		const m = new Menu();
		m.addItem((i) => i.setTitle(tr.fromVault).setIcon("vault").onClick(() => void ed.insertImageFromVault()));
		m.addItem((i) => i.setTitle(tr.fromComputer).setIcon("upload").onClick(() => ed.insertImageFromComputer()));
		m.showAtMouseEvent(e);
	}, g3);
	const g4 = tb.createDiv({ cls: "xs-tool-group" });
	btn("painter", ["paintbrush", "brush"], tr.formatPainter, () => ed.startPainter(), g4);
	btn("width", ["move-horizontal", "arrow-left-right"], tr.autoWidth, () => ed.autoWidthSelection(), g4);
	btn("structure", ["network", "git-fork"], tr.structure, (e) => ed.showStructureMenu(e), g4);
	btn("theme", ["palette"], tr.theme, (e) => ed.showThemeMenu(e), g4);
	const g6 = tb.createDiv({ cls: "xs-tool-group" });
	btn("export", ["download", "share"], tr.exportMenu, (e) => ed.showExportMenu(e), g6);
	btn("panel", ["panel-right", "sidebar"], tr.togglePanel, () => {
		ed.panel.setVisible(!ed.panel.visible);
		ed.updateToolbarState();
	}, g6);

	const zb = ed.zoomBar;
	const zbtn = (key: string, icons: string[], label: string, fn: () => void) => {
		const b = zb.createDiv({ cls: "xs-tool clickable-icon", attr: { "aria-label": label, "data-tooltip-position": "top" } });
		setIconFallback(b, icons, label);
		b.addEventListener("click", fn);
		ed.toolButtons[key] = b;
	};
	zbtn("zoomout", ["zoom-out", "minus"], tr.zoomOut, () => ed.zoomBy(1 / 1.25, undefined, undefined, true));
	ed.zoomLabel = zb.createDiv({ cls: "xs-zoom-label", text: "100%", attr: { "aria-label": tr.zoomInputHint, "data-tooltip-position": "top" } });
	ed.zoomLabel.addEventListener("click", () => ed.editZoom());
	zbtn("zoomin", ["zoom-in", "plus"], tr.zoomIn, () => ed.zoomBy(1.25, undefined, undefined, true));
	zb.createDiv({ cls: "xs-zoom-sep" });
	zbtn("fit", ["maximize", "expand"], tr.fit, () => ed.fit());
	zbtn("center", ["locate-fixed", "crosshair"], tr.center, () => ed.centerRoot());
}

export function updateToolbarState(ed: MindMapEditor): void {
	const has = ed.sel.size > 0;
	const b = ed.toolButtons;
	b.undo?.toggleClass("is-disabled", !ed.undoStack.length);
	b.redo?.toggleClass("is-disabled", !ed.redoStack.length);
	for (const k of ["note", "link", "label", "image", "rel", "summary"]) b[k]?.toggleClass("is-disabled", !has);
	b.painter?.toggleClass("is-disabled", !has && !ed.painter);
	const fixed = has && [...ed.sel].some((id) => ed.layout?.nodes.get(id)?.fixedWidth);
	b.width?.toggleClass("is-disabled", !fixed);
	b.panel?.toggleClass("is-active", ed.panel.visible);
}
