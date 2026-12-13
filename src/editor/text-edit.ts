import type { MindMapEditor } from "./editor";

/** Edits a topic in place: the topic grows live as you type, like XMind. */
export function startEdit(ed: MindMapEditor, id: string, initial?: string, selectAll = false): void {
	if (ed.editing) ed.commitEdit();
	const n = ed.layout.nodes.get(id);
	if (!n) return;
	const original = n.topic.title ?? "";
	const ta = ed.overlay.createEl("textarea", { cls: "xs-inline-editor" });
	ta.value = initial ?? original;
	ta.spellcheck = false;
	ed.editing = { id, ta, original, snap: ed.snapshot() };
	if (!ed.sel.has(id) || ed.sel.size !== 1) ed.sel = new Set([id]);
	if (initial !== undefined) n.topic.title = initial;
	ed.relayout(initial !== undefined ? "fast" : false);
	ed.positionEditor();
	ta.focus({ preventScroll: true });
	if (initial !== undefined) ta.setSelectionRange(ta.value.length, ta.value.length);
	else if (selectAll) ta.select();
	else ta.setSelectionRange(0, ta.value.length);
	ta.addEventListener("input", () => {
		const cur = ed.editing;
		if (!cur || cur.ta !== ta) return;
		const topic = ed.index().topic(cur.id);
		if (topic) topic.title = ta.value;
		ed.relayout("fast");
	});
	ta.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.isComposing) return;
		if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
			e.preventDefault();
			const withMod = e.metaKey || e.ctrlKey;
			ed.commitEdit();
			if (withMod) ed.addParent();
			else ed.focus();
		} else if (e.key === "Escape") {
			e.preventDefault();
			ed.cancelEdit();
			ed.focus();
		} else if (e.key === "Tab") {
			e.preventDefault();
			ed.commitEdit();
			ed.addChildTopic();
		}
	});
	ta.addEventListener("blur", () => {
		if (ed.editing?.ta === ta) ed.commitEdit();
	});
}

export function positionEditor(ed: MindMapEditor): void {
	const cur = ed.editing;
	if (!cur) return;
	const n = ed.layout.nodes.get(cur.id);
	if (!n) return;
	const { k, x, y } = ed.view;
	const slack = 6;
	const h = Math.max(n.lines.length, 1) * n.lineHeight;
	const ta = cur.ta;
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

export function commitEdit(ed: MindMapEditor): void {
	const cur = ed.editing;
	if (!cur) return;
	ed.editing = null;
	const value = cur.ta.value;
	cur.ta.remove();
	const topic = ed.index().topic(cur.id);
	if (topic) topic.title = value;
	if (value !== cur.original) {
		if (topic) delete topic.titleUnedited;
		ed.pushUndo(cur.snap);
		ed.relayout(false);
		ed.panel.refresh();
		ed.host.onChange();
	} else ed.paint();
}

export function cancelEdit(ed: MindMapEditor): void {
	const cur = ed.editing;
	if (!cur) return;
	ed.editing = null;
	cur.ta.remove();
	const topic = ed.index().topic(cur.id);
	if (topic) topic.title = cur.original;
	ed.relayout("fast");
}
