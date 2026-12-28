import { Platform } from "obsidian";
import type { MindMapEditor } from "./editor";

/*
 * Input methods (Chinese, Japanese, Korean, dead keys…) only work while a text field has the
 * keyboard. While topics are selected, an invisible one inside the canvas has it: ordinary keys
 * bubble up to the canvas as shortcuts, and as soon as text arrives in the field, that same field
 * becomes the topic's editor. It is never replaced or refocused, so a composition that has just
 * begun carries on and no keystroke is lost.
 */

export function createImeInput(ed: MindMapEditor): void {
	// a focused text field would open the on-screen keyboard on phones and tablets
	if (Platform.isMobile) return;
	const ta = ed.overlay.createEl("textarea", { cls: "xs-ime-input", attr: { "aria-label": "XMind Studio", rows: "1" } });
	ta.spellcheck = false;
	ed.ime = ta;
	const begin = () => {
		if (ed.ime !== ta) return;
		const id = ed.primary();
		if (!id || ed.painter || ed.relFrom || ed.drag.kind !== "none") return;
		startEdit(ed, id, ta.value, ta);
	};
	ta.addEventListener("compositionstart", begin);
	ta.addEventListener("input", (e) => {
		if (ed.ime !== ta) return;
		begin();
		// nothing selected to write into
		if (ed.ime === ta && !(e as InputEvent).isComposing) ta.value = "";
	});
	ta.addEventListener("compositionend", () => {
		if (ed.ime === ta) ta.value = "";
	});
}

export function focusImeInput(ed: MindMapEditor): void {
	ed.ime?.focus({ preventScroll: true });
}

/** Moves the invisible field to the topic about to be edited, so the input method's window opens there. */
export function placeImeInput(ed: MindMapEditor, id: string): void {
	const n = ed.layout.nodes.get(id);
	if (!n || !ed.ime) return;
	const { k, x, y } = ed.view;
	ed.ime.setCssProps({ "--xs-ed-left": `${(n.x + n.textX) * k + x}px`, "--xs-ed-top": `${(n.y + n.textY) * k + y}px` });
}

/**
 * Edits a topic in place: the topic grows live as you type, like XMind.
 * `field` is the invisible text field when typing started in it.
 */
export function startEdit(ed: MindMapEditor, id: string, initial?: string, field?: HTMLTextAreaElement): void {
	if (ed.editing) ed.commitEdit();
	const n = ed.layout.nodes.get(id);
	if (!n) return;
	const original = n.topic.title ?? "";
	const ta = field ?? ed.overlay.createEl("textarea", { cls: "xs-inline-editor" });
	if (field) {
		ed.ime = null;
		field.removeAttribute("aria-label"); // Obsidian would show it as a tooltip
		field.removeClass("xs-ime-input");
		field.addClass("xs-inline-editor");
	} else ta.value = initial ?? original;
	ta.spellcheck = false;
	ed.editing = { id, ta, original, snap: ed.snapshot(), typed: initial !== undefined };
	if (!ed.sel.has(id) || ed.sel.size !== 1) ed.sel = new Set([id]);
	if (initial !== undefined) n.topic.title = initial;
	ed.relayout(initial !== undefined ? "fast" : false);
	ed.positionEditor();
	if (!field) ta.focus({ preventScroll: true });
	if (field) {
		// leave the caret alone: the input method may be in the middle of a word
	} else if (initial !== undefined) ta.setSelectionRange(ta.value.length, ta.value.length);
	else ta.select();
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
	// typed over a topic and took it back: that is not meant to empty the title
	if (cur.typed && !cur.ta.value) return cancelEdit(ed);
	ed.editing = null;
	const value = cur.ta.value;
	cur.ta.remove();
	if (!ed.ime) createImeInput(ed);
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
	if (!ed.ime) createImeInput(ed);
	const topic = ed.index().topic(cur.id);
	if (topic) topic.title = cur.original;
	ed.relayout("fast");
	// what had been typed may have been saved in the meantime
	if (cur.ta.value !== cur.original) ed.takenBack();
}
