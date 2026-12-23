import { Menu, setIcon } from "obsidian";
import type { XSheet } from "../model/types";
import { newId, peekChildren, walk } from "../model/tree";
import { createSheet } from "../model/xmind-io";
import { t } from "../i18n";
import { confirmAction, promptText } from "./modals";
import type { MindMapEditor } from "./editor";

export function switchSheet(ed: MindMapEditor, i: number): void {
	if (i === ed.sheetIdx || i < 0 || i >= ed.wb.sheets.length) return;
	ed.commitEdit();
	// a relationship cannot end on another sheet
	ed.cancelRelationship();
	ed.sheetIdx = i;
	ed.sel.clear();
	ed.selRel = ed.selBoundary = ed.selSummary = null;
	ed.relayout(false);
	ed.renderSheetBar();
	ed.panel.refresh();
}

export function addSheet(ed: MindMapEditor): void {
	ed.mutate(
		() => {
			const s = createSheet(t().centralTopic, `${t().sheet} ${ed.wb.sheets.length + 1}`, ed.currentThemeId() || ed.host.defaultTheme);
			for (const c of peekChildren(s.rootTopic, "attached")) c.title = c.title?.replace("Main topic", t().mainTopic);
			ed.wb.sheets.push(s);
			ed.sheetIdx = ed.wb.sheets.length - 1;
		},
		{ sheets: true },
	);
}

export async function renameSheet(ed: MindMapEditor, i: number): Promise<void> {
	const s = ed.wb.sheets[i];
	const v = await promptText(ed.host.app, t().sheetName, s.title);
	if (!v || v === s.title) return;
	ed.mutate(() => (ed.wb.sheets[i].title = v), { sheets: true });
}

export function duplicateSheet(ed: MindMapEditor, i: number): void {
	ed.mutate(
		() => {
			const copy = JSON.parse(JSON.stringify(ed.wb.sheets[i])) as XSheet;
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
			ed.wb.sheets.splice(i + 1, 0, copy);
			ed.sheetIdx = i + 1;
		},
		{ sheets: true },
	);
}

export async function deleteSheet(ed: MindMapEditor, i: number): Promise<void> {
	if (ed.wb.sheets.length <= 1) return;
	if (!(await confirmAction(ed.host.app, t().confirmDeleteSheet))) return;
	ed.mutate(
		() => {
			ed.wb.sheets.splice(i, 1);
			// stay on the sheet being viewed unless it is the one that was deleted
			if (i < ed.sheetIdx) ed.sheetIdx--;
			else if (i === ed.sheetIdx) ed.sel.clear();
			ed.sheetIdx = Math.min(ed.sheetIdx, ed.wb.sheets.length - 1);
		},
		{ sheets: true },
	);
}

export function moveSheet(ed: MindMapEditor, i: number, delta: number): void {
	ed.moveSheetTo(i, i + delta);
}

/** Hold the left button on a sheet tab and drag it sideways to reorder the sheets. */
export function startTabDrag(ed: MindMapEditor, e: PointerEvent, tab: HTMLElement, from: number): void {
	if (e.button !== 0 || ed.wb.sheets.length < 2) return;
	ed.tabDragged = false;
	const bar = ed.sheetBar;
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
			ed.tabDragged = true;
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
		if (active && to !== from) ed.moveSheetTo(from, to);
		// the click that follows a drag must not switch sheets
		window.setTimeout(() => (ed.tabDragged = false), 0);
	};
	tab.addEventListener("pointermove", move);
	tab.addEventListener("pointerup", up);
	tab.addEventListener("pointercancel", up);
}

export function moveSheetTo(ed: MindMapEditor, from: number, to: number): void {
	if (from === to || from < 0 || to < 0 || from >= ed.wb.sheets.length || to >= ed.wb.sheets.length) return;
	ed.mutate(
		() => {
			const current = ed.wb.sheets[ed.sheetIdx];
			const [s] = ed.wb.sheets.splice(from, 1);
			ed.wb.sheets.splice(to, 0, s);
			ed.sheetIdx = ed.wb.sheets.indexOf(current);
		},
		{ sheets: true },
	);
}

export function renderSheetBar(ed: MindMapEditor): void {
	const bar = ed.sheetBar;
	bar.empty();
	ed.wb.sheets.forEach((s, i) => {
		const tab = bar.createDiv({ cls: "xs-sheet-tab" + (i === ed.sheetIdx ? " is-active" : ""), text: s.title || `${t().sheet} ${i + 1}` });
		tab.addEventListener("click", () => {
			if (ed.tabDragged) return;
			ed.switchSheet(i);
		});
		tab.addEventListener("pointerdown", (e) => ed.startTabDrag(e, tab, i));
		tab.addEventListener("dblclick", () => void ed.renameSheet(i));
		tab.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			const m = new Menu();
			m.addItem((it) => it.setTitle(t().rename).setIcon("pencil").onClick(() => void ed.renameSheet(i)));
			m.addItem((it) => it.setTitle(t().duplicateSheet).setIcon("copy").onClick(() => ed.duplicateSheet(i)));
			m.addItem((it) => it.setTitle(t().moveLeft).setIcon("arrow-left").onClick(() => ed.moveSheet(i, -1)));
			m.addItem((it) => it.setTitle(t().moveRight).setIcon("arrow-right").onClick(() => ed.moveSheet(i, 1)));
			if (ed.wb.sheets.length > 1) {
				m.addSeparator();
				m.addItem((it) => it.setTitle(t().deleteSheet).setIcon("trash-2").onClick(() => void ed.deleteSheet(i)));
			}
			m.showAtMouseEvent(e);
		});
	});
	const add = bar.createDiv({ cls: "xs-sheet-add clickable-icon", attr: { "aria-label": t().addSheet } });
	setIcon(add, "plus");
	add.addEventListener("click", () => ed.addSheet());
}
