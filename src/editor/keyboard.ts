import { type LNode } from "../render/layout";
import { isInput } from "./util";
import { placeImeInput } from "./text-edit";
import type { MindMapEditor } from "./editor";

export function onKeyDown(ed: MindMapEditor, e: KeyboardEvent): void {
	ed.lastDown = null;
	if (ed.editing || (isInput(e.target) && e.target !== ed.ime)) return;
	const mod = e.metaKey || e.ctrlKey;
	const key = e.key;
	const handled = () => {
		e.preventDefault();
		e.stopPropagation();
	};
	if (mod && !e.shiftKey && key.toLowerCase() === "z") {
		handled();
		return ed.undo();
	}
	if (mod && ((e.shiftKey && key.toLowerCase() === "z") || key.toLowerCase() === "y")) {
		handled();
		return ed.redo();
	}
	if (key === "Escape") {
		handled();
		if ("moved" in ed.drag && ed.drag.moved && ed.drag.kind !== "pan") {
			ed.cancelDrag();
			return;
		}
		if (ed.painter) return ed.stopPainter();
		if (ed.relFrom) return ed.cancelRelationship();
		ed.sel.clear();
		ed.selRel = ed.selBoundary = ed.selSummary = null;
		ed.paintSelection();
		ed.panel.refresh();
		return;
	}
	if (mod && e.altKey && e.code === "KeyC") {
		handled();
		return ed.copyStyle();
	}
	if (mod && e.altKey && e.code === "KeyV") {
		handled();
		return ed.pasteStyle();
	}
	if (mod && e.shiftKey && key.toLowerCase() === "o") {
		handled();
		return ed.outline.toggle();
	}
	if (mod && !e.shiftKey && !e.altKey && key.toLowerCase() === "f") {
		handled();
		return ed.search.open();
	}
	if (mod && key.toLowerCase() === "l") {
		handled();
		return ed.startRelationship();
	}
	if (mod && key.toLowerCase() === "b") {
		handled();
		return ed.addBoundaryToSelection();
	}
	if (mod && key === "]") {
		handled();
		return ed.addSummaryToSelection();
	}
	if (mod && key.toLowerCase() === "k") {
		handled();
		void ed.editLink();
		return;
	}
	if (mod && key.toLowerCase() === "d") {
		handled();
		return ed.duplicateSelection();
	}
	if (mod && !e.shiftKey && !e.altKey && key.toLowerCase() === "a") {
		handled();
		return ed.selectAll();
	}
	if (mod && (key === "/" || key === "\\")) {
		handled();
		return ed.toggleFold();
	}
	if (mod && (key === "=" || key === "+")) {
		handled();
		return ed.zoomBy(1.2);
	}
	if (mod && key === "-") {
		handled();
		return ed.zoomBy(1 / 1.2);
	}
	if (ed.selRel || ed.selBoundary || ed.selSummary) {
		if (key === "Delete" || key === "Backspace") {
			handled();
			return ed.deleteSelection();
		}
		if (key === "F2" || key === "Enter") {
			handled();
			if (ed.selRel) void ed.editRelationshipTitle(ed.selRel);
			else if (ed.selBoundary) void ed.editBoundaryTitle(ed.selBoundary);
			return;
		}
	}
	const id = ed.primary();
	if (!id) {
		if (key.startsWith("Arrow") || key === "Enter" || key === "Tab") {
			handled();
			ed.select(ed.sheet.rootTopic.id);
		}
		return;
	}
	if (key === "Tab") {
		handled();
		return ed.addChildTopic();
	}
	if (key === "Enter") {
		handled();
		if (mod) return ed.addParent();
		return ed.addSibling(e.shiftKey);
	}
	if (key === "Delete" || key === "Backspace") {
		handled();
		return ed.deleteSelection();
	}
	if (key === "F2" || (key === " " && !mod)) {
		handled();
		return ed.startEdit(id);
	}
	if (e.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
		handled();
		return ed.moveSibling(key === "ArrowUp" ? -1 : 1);
	}
	if (key.startsWith("Arrow")) {
		handled();
		const next = ed.navigate(id, key.slice(5).toLowerCase() as "up" | "down" | "left" | "right");
		if (next) {
			if (e.shiftKey) {
				ed.sel.add(next);
				ed.sel.delete(next);
				ed.sel.add(next);
				ed.paintSelection();
				ed.panel.refresh();
				ed.ensureVisible(next);
			} else ed.select(next);
		}
		return;
	}
	if (!mod && !e.altKey && (key.length === 1 || key === "Process")) {
		// typing replaces the title, like XMind
		e.stopPropagation();
		// the focused text field receives the key (or the input method does); see createImeInput
		if (e.target === ed.ime) return placeImeInput(ed, id);
		if (key === "Process") ed.startEdit(id, "");
		else {
			e.preventDefault();
			ed.startEdit(id, key);
		}
	}
}

export function navigate(ed: MindMapEditor, id: string, dir: "up" | "down" | "left" | "right"): string | null {
	const cur = ed.layout.nodes.get(id);
	if (!cur) return null;
	// structural shortcuts
	if ((dir === "right" && cur.dir === "right") || (dir === "left" && cur.dir === "left") || (dir === "down" && cur.struct === "org" && cur.vsign > 0)) {
		const middle = cur.children[Math.floor((cur.children.length - 1) / 2)];
		if (middle && cur.kind !== "root" && cur.struct !== "tree") return middle.id;
	}
	const cx = cur.x + cur.w / 2;
	const cy = cur.y + cur.h / 2;
	let best: LNode | null = null;
	let bestScore = Infinity;
	for (const n of ed.layout.all) {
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
