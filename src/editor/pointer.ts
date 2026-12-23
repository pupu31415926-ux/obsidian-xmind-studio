import type { XSheet, XTopic } from "../model/types";
import { childList, peekChildren } from "../model/tree";
import { reversedOrder, sideBySide, type LNode } from "../render/layout";
import { relGeometry, topicRadius, type Pt } from "../render/renderer";
import { svgEl, fmt } from "../render/svg";
import { t } from "../i18n";
import { insertAttached, keepSides, pruneRelationships, removeTopic, rightSide } from "./ops";
import { DOUBLE_MS, asElement, isInput, cssEscape } from "./util";
import type { DropTarget, Hit } from "./types";
import type { MindMapEditor } from "./editor";

export function hit(ed: MindMapEditor, target: EventTarget | null): Hit {
	const el = asElement(target);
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

export function isChrome(ed: MindMapEditor, target: EventTarget | null): boolean {
	return !!asElement(target)?.closest(".xs-toolbar, .xs-zoombar, .xs-hint, .xs-inline-editor, .xs-search, .xs-outline");
}

/** Identity of what a click landed on, used to recognise double clicks robustly. */
export function clickKey(ed: MindMapEditor, h: Hit, p: Pt): string {
	if (h.imgResize) return `ir:${h.imgResize}`;
	if (h.resize) return `rh:${h.resize}`;
	if (h.toggle) return `tg:${h.toggle}`;
	if (h.cp) return "cp";
	// topics are matched geometrically so a redraw between the two clicks does not matter
	const near = ed.topicAt(p, 6);
	if (near) return `t:${near.id}`;
	if (h.rel) return `r:${h.rel}`;
	if (h.boundary) return `b:${h.boundary.id}`;
	if (h.summary) return `s:${h.summary.id}`;
	return "blank";
}

export function onPointerDown(ed: MindMapEditor, e: PointerEvent): void {
	if (isInput(e.target) || ed.isChrome(e.target)) return;
	ed.stopViewAnimation();
	ed.stopLongPress();
	ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
	if (ed.pointers.size === 2) {
		const [a, b] = [...ed.pointers.values()];
		const rect = ed.canvas.getBoundingClientRect();
		ed.drag = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), k0: ed.view.k, cx: (a.x + b.x) / 2 - rect.left, cy: (a.y + b.y) / 2 - rect.top };
		ed.clearDragLayer();
		return;
	}
	const mode = ed.host.panMode();
	if (e.button === 1 || (e.button === 2 && mode === "right")) {
		if (ed.editing) ed.commitEdit();
		ed.focus();
		ed.lastDown = null;
		ed.canvas.setPointerCapture(e.pointerId);
		ed.drag = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: ed.view.x, vy: ed.view.y, moved: false, clear: false, button: e.button, target: e.target };
		return;
	}
	if (e.button !== 0) return;
	const p = ed.toMap(e.clientX, e.clientY);
	const h = ed.hit(e.target);
	if (ed.painter && !h.toggle) {
		if (ed.editing) ed.commitEdit();
		ed.lastDown = null;
		ed.drag = { kind: "none" };
		ed.paintClick(h.topic ?? null);
		return;
	}
	// double click / double tap detection (the native dblclick target can be a removed node)
	const key = ed.clickKey(h, p);
	const now = performance.now();
	const last = ed.lastDown;
	const isDouble = !!last && now - last.t < DOUBLE_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8 && last.key === key;
	ed.lastDown = isDouble ? null : { t: now, x: e.clientX, y: e.clientY, key };
	if (ed.editing) ed.commitEdit();
	ed.focus();
	if (isDouble) {
		e.preventDefault();
		ed.drag = { kind: "none" };
		ed.onDoubleClick(key, h, p);
		return;
	}
	ed.canvas.setPointerCapture(e.pointerId);
	if (e.pointerType === "touch") ed.startLongPress({ x: e.clientX, y: e.clientY }, e.target);
	const multi = e.shiftKey || e.metaKey || e.ctrlKey;

	if (h.imgResize) {
		const n = ed.layout.nodes.get(h.imgResize);
		if (!n?.image) return;
		// a centred image grows on both sides, so the corner moves half as fast as the width changes
		const dominant = n.image.w >= n.w - n.style.padX * 2 - 1;
		const factor = dominant && n.kind !== "root" && n.side !== "down" && n.side !== "up" ? 1 : 2;
		ed.drag = { kind: "imgResize", id: n.id, sx: e.clientX, sy: e.clientY, startW: n.image.w, ratio: n.image.h / Math.max(1, n.image.w), factor, snap: ed.snapshot(), moved: false };
		ed.canvas.addClass("is-resizing-image");
		return;
	}
	if (h.resize) {
		const n = ed.layout.nodes.get(h.resize);
		if (!n) return;
		const sign = ed.handleOnLeft(n) ? -1 : 1;
		ed.drag = { kind: "resize", id: n.id, sx: e.clientX, startW: n.textW, sign: n.kind === "root" ? sign * 2 : sign, snap: ed.snapshot(), moved: false };
		ed.canvas.addClass("is-resizing");
		return;
	}
	if (h.cp && h.rel) {
		ed.drag = { kind: "cp", relId: h.rel, cp: h.cp, snap: ed.snapshot(), moved: false };
		return;
	}
	if (h.toggle) {
		ed.drag = { kind: "topic", id: h.toggle, sx: e.clientX, sy: e.clientY, moved: false, collapseSel: false, toggle: h.toggle, icon: null, clone: null };
		return;
	}
	if (h.topic) {
		if (ed.relFrom) {
			ed.finishRelationship(h.topic);
			ed.drag = { kind: "none" };
			return;
		}
		let collapseSel = false;
		if (multi) {
			if (ed.sel.has(h.topic)) ed.sel.delete(h.topic);
			else ed.sel.add(h.topic);
			ed.selRel = ed.selBoundary = ed.selSummary = null;
			ed.paintSelection();
			ed.panel.refresh();
		} else if (!ed.sel.has(h.topic)) ed.select(h.topic);
		else collapseSel = ed.sel.size > 1;
		ed.drag = { kind: "topic", id: h.topic, sx: e.clientX, sy: e.clientY, moved: false, collapseSel, toggle: null, icon: h.icon ?? null, clone: null };
		return;
	}
	if (ed.relFrom) ed.cancelRelationship();
	if (h.rel) {
		ed.sel.clear();
		ed.selRel = h.rel;
		ed.selBoundary = ed.selSummary = null;
		ed.paintSelection();
		ed.panel.refresh();
	} else if (h.summary) {
		ed.sel.clear();
		ed.selSummary = h.summary;
		ed.selRel = ed.selBoundary = null;
		ed.paintSelection();
		ed.panel.refresh();
	} else if (h.boundary) {
		ed.sel.clear();
		ed.selBoundary = h.boundary;
		ed.selRel = ed.selSummary = null;
		ed.paintSelection();
		ed.panel.refresh();
	}
	const clear = !h.rel && !h.boundary && !h.summary;
	const touch = e.pointerType === "touch";
	const marquee = !touch && (mode === "right" || e.shiftKey);
	if (marquee) {
		ed.drag = { kind: "marquee", sx: e.clientX, sy: e.clientY, moved: false, base: multi ? new Set(ed.sel) : new Set(), clear: clear && !multi };
	} else {
		ed.drag = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: ed.view.x, vy: ed.view.y, moved: false, clear, button: e.button, target: e.target };
	}
}

export function clearSelection(ed: MindMapEditor): void {
	if (!ed.sel.size && !ed.selRel && !ed.selBoundary && !ed.selSummary) return;
	ed.sel.clear();
	ed.selRel = ed.selBoundary = ed.selSummary = null;
	ed.paintSelection();
	ed.panel.refresh();
}

export function onDoubleClick(ed: MindMapEditor, key: string, h: Hit, p: Pt): void {
	if (key.startsWith("rh:")) {
		ed.setTopicWidth([key.slice(3)], null);
		return;
	}
	if (key.startsWith("ir:")) {
		void ed.resetImageSize(key.slice(3));
		return;
	}
	if (key.startsWith("t:")) {
		const id = key.slice(2);
		ed.select(id);
		ed.startEdit(id);
		return;
	}
	if (key.startsWith("r:") && h.rel) {
		void ed.editRelationshipTitle(h.rel);
		return;
	}
	if (key.startsWith("b:") && h.boundary) {
		void ed.editBoundaryTitle(h.boundary);
		return;
	}
	if (key === "blank") ed.addFloating(p);
}

export function onPointerMove(ed: MindMapEditor, e: PointerEvent): void {
	if (ed.pointers.has(e.pointerId)) ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
	const d = ed.drag;
	if (d.kind === "pinch") {
		const pts = [...ed.pointers.values()];
		if (pts.length < 2) return;
		const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
		const target = Math.max(0.1, Math.min(4, (d.k0 * dist) / (d.d0 || 1)));
		ed.zoomBy(target / ed.view.k, d.cx, d.cy);
		return;
	}
	if (d.kind === "pan") {
		const dx = e.clientX - d.sx;
		const dy = e.clientY - d.sy;
		if (!d.moved && Math.hypot(dx, dy) < 3) return;
		d.moved = true;
		ed.canvas.addClass("is-panning");
		ed.view.x = d.vx + dx;
		ed.view.y = d.vy + dy;
		ed.scheduleApply();
	} else if (d.kind === "marquee") {
		if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
		d.moved = true;
		ed.canvas.addClass("is-selecting");
		const a = ed.toMap(d.sx, d.sy);
		const b = ed.toMap(e.clientX, e.clientY);
		const x0 = Math.min(a.x, b.x);
		const y0 = Math.min(a.y, b.y);
		const x1 = Math.max(a.x, b.x);
		const y1 = Math.max(a.y, b.y);
		ed.clearDragLayer();
		svgEl("rect", { x: fmt(x0), y: fmt(y0), width: fmt(x1 - x0), height: fmt(y1 - y0), rx: 4, class: "xs-marquee" }, ed.dragLayer);
		const next = new Set(d.base);
		for (const n of ed.layout.all) if (n.x < x1 && n.x + n.w > x0 && n.y < y1 && n.y + n.h > y0) next.add(n.id);
		ed.sel = next;
		ed.paintSelection();
	} else if (d.kind === "topic") {
		if (d.toggle) return;
		const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
		if (!d.moved && (dist < 5 || d.id === ed.sheet.rootTopic.id)) return;
		if (!d.moved) {
			d.moved = true;
			ed.lastDown = null;
			d.clone = ed.makeDragClone();
			ed.canvas.addClass("is-dragging");
		}
		ed.drawDragFeedback(e, d.clone);
	} else if (d.kind === "resize") {
		const dx = (e.clientX - d.sx) / ed.view.k;
		if (!d.moved && Math.abs(dx) < 2) return;
		d.moved = true;
		ed.lastDown = null;
		const w = Math.round(Math.max(24, Math.min(2000, d.startW + dx * d.sign)));
		const topic = ed.index().topic(d.id);
		if (!topic || topic.width === w) return;
		topic.width = w;
		ed.relayout(false);
		ed.showHint(`${t().width}: ${w}px · ${t().resizeHint}`);
	} else if (d.kind === "imgResize") {
		// follow the larger of the two pointer movements, keeping the aspect ratio
		const dx = (e.clientX - d.sx) / ed.view.k;
		const dy = (e.clientY - d.sy) / ed.view.k / Math.max(0.05, d.ratio);
		const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
		if (!d.moved && Math.abs(delta) < 2) return;
		d.moved = true;
		ed.lastDown = null;
		const w = Math.round(Math.max(24, Math.min(1600, d.startW + delta * d.factor)));
		const topic = ed.index().topic(d.id);
		if (!topic?.image || topic.image.width === w) return;
		topic.image.width = w;
		topic.image.height = Math.max(8, Math.round(w * d.ratio));
		ed.relayout(false);
		ed.showHint(`${t().image}: ${w} × ${topic.image.height}px · ${t().imageResizeHint}`);
	} else if (d.kind === "cp") {
		d.moved = true;
		const rel = ed.sheet.relationships?.find((r) => r.id === d.relId);
		if (!rel) return;
		const p = ed.toMap(e.clientX, e.clientY);
		const geo = relGeometry(rel, ed.layout);
		const a = ed.layout.nodes.get(rel.end1Id);
		const b = ed.layout.nodes.get(rel.end2Id);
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
		ed.paint();
	}
}

/** Drops the drag in progress; a resize or moved control point goes back to where it was. */
export function cancelDrag(ed: MindMapEditor): boolean {
	const d = ed.drag;
	if (d.kind === "none") return false;
	ed.drag = { kind: "none" };
	ed.stopLongPress();
	ed.clearDragLayer();
	ed.showHint(null);
	ed.canvas.removeClass("is-panning", "is-dragging", "is-resizing", "is-resizing-image", "is-selecting");
	ed.content.querySelectorAll(".is-drag-source").forEach((el) => el.removeClass("is-drag-source"));
	if ((d.kind === "resize" || d.kind === "imgResize" || d.kind === "cp") && d.moved) {
		ed.wb.sheets = d.snap.sheets.map((s) => JSON.parse(s) as XSheet);
		ed.relayout("fast");
	} else if (d.kind === "marquee" && d.moved) {
		ed.sel = new Set(d.base);
		ed.paintSelection();
	}
	return true;
}

export function onPointerUp(ed: MindMapEditor, e: PointerEvent): void {
	ed.stopLongPress();
	ed.pointers.delete(e.pointerId);
	const d = ed.drag;
	ed.drag = { kind: "none" };
	ed.canvas.removeClass("is-panning");
	ed.canvas.removeClass("is-dragging");
	ed.canvas.removeClass("is-resizing");
	ed.canvas.removeClass("is-resizing-image");
	ed.canvas.removeClass("is-selecting");
	ed.content.querySelectorAll(".is-drag-source").forEach((el) => el.removeClass("is-drag-source"));
	if (ed.canvas.hasPointerCapture(e.pointerId)) ed.canvas.releasePointerCapture(e.pointerId);
	if (d.kind === "pinch") return;
	ed.clearDragLayer();
	if (d.kind === "pan") {
		if (d.button === 2) {
			ed.suppressMenuUntil = performance.now() + 500;
			if (!d.moved) ed.showContextMenu({ x: e.clientX, y: e.clientY }, d.target);
			return;
		}
		if (!d.moved && d.clear) ed.clearSelection();
	} else if (d.kind === "marquee") {
		if (!d.moved && d.clear) ed.clearSelection();
		else ed.panel.refresh();
	} else if (d.kind === "topic") {
		if (d.toggle) {
			ed.toggleFold(d.toggle);
			return;
		}
		if (!d.moved) {
			if (d.collapseSel) ed.select(d.id);
			if (d.icon === "note") void ed.editNoteFor(d.id);
			else if (d.icon === "link") {
				const href = ed.index().topic(d.id)?.href;
				if (href) ed.followLink(href);
			}
			return;
		}
		const drop = ed.computeDrop(e);
		ed.performDrop(drop);
	} else if (d.kind === "resize" || d.kind === "imgResize") {
		ed.showHint(null);
		if (d.moved) {
			ed.pushUndo(d.snap);
			ed.host.onChange();
			ed.panel.refresh();
		}
	} else if (d.kind === "cp") {
		if (d.moved) {
			ed.pushUndo(d.snap);
			ed.host.onChange();
		}
	}
}

export function draggedIds(ed: MindMapEditor): string[] {
	const d = ed.drag;
	const base = d.kind === "topic" ? d.id : null;
	const ids = ed.topLevelSelection();
	if (base && !ids.includes(base)) return [base];
	return ids;
}

export function computeDrop(ed: MindMapEditor, e: PointerEvent): DropTarget {
	const p = ed.toMap(e.clientX, e.clientY);
	const idx = ed.index();
	const dragged = ed.draggedIds();
	const excluded = (id: string) => dragged.some((d) => d === id || idx.isAncestor(d, id));
	let best: LNode | null = null;
	const pad = 14;
	for (let i = ed.layout.all.length - 1; i >= 0; i--) {
		const n = ed.layout.all[i];
		if (excluded(n.id)) continue;
		if (p.x >= n.x - pad && p.x <= n.x + n.w + pad && p.y >= n.y - pad && p.y <= n.y + n.h + pad) {
			best = n;
			break;
		}
	}
	if (!best) return { id: null, mode: "float", x: p.x, y: p.y };
	if (best.kind === "root" || best.kind === "detached" || best.kind === "summary") return { id: best.id, mode: "child", x: p.x, y: p.y };
	const rel = sideBySide(best) ? (p.x - best.x) / best.w : (p.y - best.y) / best.h;
	const mode = rel < 0.28 ? "before" : rel > 0.72 ? "after" : "child";
	return { id: best.id, mode, x: p.x, y: p.y };
}

export function clearDragLayer(ed: MindMapEditor): void {
	ed.dragLayer.empty();
}

/** A translucent copy of the dragged topic that follows the pointer. */
export function makeDragClone(ed: MindMapEditor): SVGGElement | null {
	const ids = ed.draggedIds();
	for (const id of ids) ed.content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`)?.addClass("is-drag-source");
	const src = ed.content.querySelector(`.xs-topic[data-id="${cssEscape(ids[0])}"]`);
	if (!src) return null;
	const clone = src.cloneNode(true) as SVGGElement;
	clone.removeAttribute("data-id");
	clone.removeAttribute("data-key");
	clone.removeClass("is-drag-source");
	clone.querySelectorAll(".xs-toggle, .xs-hover-ring").forEach((x) => x.remove());
	clone.setAttribute("class", "xs-drag-clone");
	if (ids.length > 1) {
		const n = ed.layout.nodes.get(ids[0]);
		if (n) {
			const badge = svgEl("g", { transform: `translate(${fmt(n.w + 2)},-6)` }, clone);
			svgEl("circle", { r: 10, class: "xs-drag-count-bg" }, badge);
			const tx = svgEl("text", { y: 4, "text-anchor": "middle", "font-size": 11, "font-weight": 700, class: "xs-drag-count" }, badge);
			tx.textContent = String(ids.length);
		}
	}
	return clone;
}

export function drawDragFeedback(ed: MindMapEditor, e: PointerEvent, clone: SVGGElement | null): void {
	ed.clearDragLayer();
	const drop = ed.computeDrop(e);
	const p = ed.toMap(e.clientX, e.clientY);
	const first = ed.layout.nodes.get(ed.draggedIds()[0]);
	if (drop.id) {
		const n = ed.layout.nodes.get(drop.id);
		if (n) {
			if (drop.mode === "child") {
				svgEl("rect", { x: fmt(n.x - 6), y: fmt(n.y - 6), width: fmt(n.w + 12), height: fmt(n.h + 12), rx: fmt(topicRadius(n) + 2), class: "xs-drop-target" }, ed.dragLayer);
			} else {
				const vertical = sideBySide(n);
				const before = drop.mode === "before";
				const g = svgEl("g", { class: "xs-drop-indicator" }, ed.dragLayer);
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
		ed.dragLayer.appendChild(clone);
	} else if (first) {
		svgEl("rect", { x: fmt(p.x - first.w / 2), y: fmt(p.y - first.h / 2), width: fmt(first.w), height: fmt(first.h), rx: 6, class: "xs-drag-ghost" }, ed.dragLayer);
	}
}

export function performDrop(ed: MindMapEditor, drop: DropTarget): void {
	const idx0 = ed.index();
	// the central topic cannot be moved into its own map
	const ids = ed.draggedIds().filter((id) => idx0.parent(id));
	if (!ids.length) return;
	const root = ed.sheet.rootTopic;
	// floating topic simply moved
	if (drop.mode === "float") {
		ed.mutate(() => {
			const all = ed.index();
			const sides = rightSide(root);
			ids.forEach((id, i) => {
				const ref = all.get(id);
				if (!ref) return;
				if (ref.kind === "detached") {
					ref.topic.position = { x: Math.round(drop.x), y: Math.round(drop.y + i * 40) };
				} else {
					removeTopic(ed.sheet, id, all);
					delete ref.topic.branch;
					ref.topic.position = { x: Math.round(drop.x), y: Math.round(drop.y + i * 40) };
					childList(root, "detached").push(ref.topic);
				}
			});
			keepSides(root, sides);
			pruneRelationships(ed.sheet);
		});
		return;
	}
	if (!drop.id) return;
	if (ids.some((id) => id === drop.id || idx0.isAncestor(id, drop.id as string))) return;
	// "before" and "after" are meant as drawn, and some branches are drawn from the bottom up
	const over = ed.layout.nodes.get(drop.id);
	const after = (drop.mode === "after") !== (!!over && reversedOrder(over));
	ed.mutate(() => {
		const all = ed.index();
		const sides = rightSide(root);
		const topics: XTopic[] = [];
		for (const id of ids) {
			const ref = all.get(id);
			if (!ref) continue;
			removeTopic(ed.sheet, id, all);
			delete ref.topic.position;
			topics.push(ref.topic);
		}
		const idx = ed.index();
		const target = idx.get(drop.id as string);
		if (!target) return;
		if (drop.mode === "child" || !target.parent || target.kind !== "attached") {
			for (const x of topics) insertAttached(target.topic, peekChildren(target.topic, "attached").length, x);
		} else {
			let at = target.index + (after ? 1 : 0);
			for (const x of topics) insertAttached(target.parent, at++, x);
		}
		keepSides(root, sides, topics.map((x) => x.id), !!sides?.has(target.topic.id));
		pruneRelationships(ed.sheet);
	});
}
