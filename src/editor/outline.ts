import { setIcon } from "obsidian";
import { childList, newTopic, peekChildren } from "../model/tree";
import { t } from "../i18n";
import { insertAttached, removeTopic } from "./ops";
import { asElement, cssEscape } from "./util";
import type { XTopic } from "../model/types";
import type { MindMapEditor } from "./editor";

interface Row {
	readonly id: string;
	readonly el: HTMLElement;
	readonly fold: HTMLElement;
	readonly bullet: HTMLElement;
	readonly text: HTMLElement;
	readonly meta: HTMLElement;
	depth: number;
	/** What the parts of the row were drawn from. */
	title: string;
	foldState: string;
	metaState: string;
}

/**
 * Outline view: the current sheet as an editable indented list.
 *  Enter new sibling · Tab / Shift+Tab indent / outdent · Backspace on an empty row deletes it
 *  ↑ / ↓ move between rows · Alt+↑ / Alt+↓ reorder · Mod+. fold / unfold
 */
export class OutlineView {
	readonly el: HTMLElement;
	private list: HTMLElement;
	private rows: Row[] = [];
	/** Heading above the floating topics. */
	private sectionEl: HTMLElement | null = null;
	active = false;

	constructor(private ed: MindMapEditor) {
		this.el = ed.canvas.createDiv({ cls: "xs-outline is-hidden" });
		this.list = this.el.createDiv({ cls: "xs-outline-list" });
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.el.addEventListener("wheel", (e) => e.stopPropagation());
		this.el.addEventListener("keydown", (e) => this.onKeyDown(e));
		this.el.addEventListener("focusout", (e) => {
			const row = this.rowOf(e.target);
			if (row) this.commit(row);
		});
		this.el.addEventListener("focusin", (e) => {
			const row = this.rowOf(e.target);
			if (!row) return;
			// keep the map selection (and the format panel) in step with the focused row
			if (this.ed.sel.size !== 1 || !this.ed.sel.has(row.id)) {
				this.ed.sel = new Set([row.id]);
				this.ed.selRel = this.ed.selBoundary = this.ed.selSummary = null;
				this.ed.paintSelection();
				this.ed.panel.refresh();
			}
		});
	}

	toggle(on = !this.active): void {
		this.active = on;
		this.el.toggleClass("is-hidden", !on);
		this.ed.canvas.toggleClass("is-outline", on);
		this.ed.toolButtons.outline?.toggleClass("is-active", on);
		if (on) {
			if (this.ed.editing) this.ed.commitEdit();
			this.render();
			this.focusRow(this.ed.primary() ?? this.ed.sheet.rootTopic.id);
		} else {
			this.clear();
			const id = this.ed.primary();
			if (id) this.ed.ensureVisible(id);
			this.ed.focus();
		}
	}

	private clear(): void {
		this.list.empty();
		this.rows = [];
		this.sectionEl = null;
	}

	/** Re-renders after the map changed, keeping focus and caret where they were. */
	refresh(): void {
		if (!this.active) return;
		const doc = this.el.ownerDocument;
		const focused = this.rowOf(doc.activeElement);
		const caret = focused ? caretOffset(focused.text) : null;
		this.render();
		// a row that stayed where it was still has the focus
		if (focused && doc.activeElement !== focused.text) this.focusRow(focused.id, caret);
	}

	/** Brings the list in line with the map. Rows are kept, moved and updated; only new topics get new ones. */
	private render(): void {
		const root = this.ed.sheet.rootTopic;
		const old = new Map(this.rows.map((r) => [r.id, r]));
		const rows: Row[] = [];
		let cursor = this.list.firstElementChild;
		const place = (el: HTMLElement) => {
			if (el === cursor) cursor = el.nextElementSibling;
			else this.list.insertBefore(el, cursor);
		};
		const plan: { topic: XTopic; depth: number }[] = [];
		const visit = (topic: XTopic, depth: number) => {
			plan.push({ topic, depth });
			if (topic.branch === "folded" && topic !== root) return;
			for (const c of peekChildren(topic, "attached")) visit(c, depth + 1);
		};
		visit(root, 0);
		const firstFloating = plan.length;
		for (const f of peekChildren(root, "detached")) visit(f, 1);
		// rows of topics that are gone (or hidden) first, so the others need not move
		const shown = new Set(plan.map((p) => p.topic.id));
		for (const [id, row] of old) if (!shown.has(id)) row.el.remove();
		if (plan.length === firstFloating) {
			this.sectionEl?.remove();
			this.sectionEl = null;
		}
		cursor = this.list.firstElementChild;
		plan.forEach(({ topic, depth }, i) => {
			if (i === firstFloating) place((this.sectionEl ??= this.list.createDiv({ cls: "xs-outline-section", text: t().floatingTopics })));
			const row = old.get(topic.id) ?? this.createRow(topic.id, topic === root);
			this.updateRow(row, topic, depth, topic === root);
			place(row.el);
			rows.push(row);
		});
		this.rows = rows;
	}

	private createRow(id: string, isRoot: boolean): Row {
		const el = createDiv({ cls: "xs-outline-row" + (isRoot ? " is-root" : ""), attr: { "data-id": id } });
		const fold = el.createDiv({ cls: "xs-outline-fold" });
		fold.addEventListener("click", () => {
			if (fold.hasClass("clickable-icon")) this.toggleFold(id);
		});
		const bullet = el.createDiv({ cls: "xs-outline-bullet" });
		const text = el.createDiv({ cls: "xs-outline-text", attr: { contenteditable: plainTextOnly() ? "plaintext-only" : "true", spellcheck: "true" } });
		const meta = el.createDiv({ cls: "xs-outline-meta" });
		return { id, el, fold, bullet, text, meta, depth: -1, title: "", foldState: "", metaState: "" };
	}

	private updateRow(row: Row, topic: XTopic, depth: number, isRoot: boolean): void {
		if (row.depth !== depth) {
			row.depth = depth;
			row.el.setCssProps({ "--xs-depth": String(depth) });
		}
		const title = topic.title ?? "";
		if (row.title !== title) {
			row.title = title;
			// text that was just typed here is there already; writing it again would move the caret
			if (rowText(row) !== title) row.text.setText(title);
		}
		const foldState = isRoot || !peekChildren(topic, "attached").length ? "" : topic.branch === "folded" ? "folded" : "open";
		if (row.foldState !== foldState) {
			row.foldState = foldState;
			row.fold.empty();
			row.fold.toggleClass("clickable-icon", !!foldState);
			row.bullet.toggleClass("is-folded", foldState === "folded");
			if (foldState) {
				setIcon(row.fold, foldState === "folded" ? "chevron-right" : "chevron-down");
				row.fold.setAttr("aria-label", foldState === "folded" ? t().unfold : t().fold);
			} else row.fold.removeAttribute("aria-label");
		}
		const metaState = `${topic.notes ? "note" : ""} ${topic.href ? "link" : ""}`;
		if (row.metaState !== metaState) {
			row.metaState = metaState;
			row.meta.empty();
			if (topic.notes) setIcon(row.meta.createSpan(), "sticky-note");
			if (topic.href) setIcon(row.meta.createSpan(), "link");
		}
	}

	private rowOf(target: EventTarget | Element | null): Row | null {
		const el = asElement(target)?.closest(".xs-outline-row") ?? null;
		if (!el) return null;
		return this.rows.find((r) => r.el === el) ?? null;
	}

	focusRow(id: string, caret: number | null = null, selectAll = false): void {
		const row = this.rows.find((r) => r.id === id);
		if (!row) return;
		row.text.focus({ preventScroll: true });
		row.el.scrollIntoView({ block: "nearest" });
		const sel = row.text.ownerDocument.getSelection();
		if (!sel) return;
		const range = row.text.ownerDocument.createRange();
		if (selectAll) range.selectNodeContents(row.text);
		else {
			const node = row.text.firstChild;
			const len = node?.textContent?.length ?? 0;
			const at = caret === null ? len : Math.min(caret, len);
			if (node) range.setStart(node, at);
			else range.setStart(row.text, 0);
			range.collapse(true);
		}
		sel.removeAllRanges();
		sel.addRange(range);
	}

	/** Writes a row's text back to its topic (one undo step). */
	private commit(row: Row): void {
		const topic = this.ed.index().topic(row.id);
		if (!topic) return;
		const value = rowText(row);
		if (value === (topic.title ?? "")) return;
		this.ed.mutate(() => {
			const t0 = this.ed.index().topic(row.id);
			if (t0) {
				t0.title = value;
				delete t0.titleUnedited;
			}
		});
	}

	/** Saves the row being typed in, without leaving it. */
	commitPending(): void {
		if (this.active) this.commitFocused();
	}

	private commitFocused(): Row | null {
		const row = this.rowOf(this.el.ownerDocument.activeElement);
		if (row) this.commit(row);
		return row;
	}

	private onKeyDown(e: KeyboardEvent): void {
		const row = this.rowOf(e.target);
		if (!row) return;
		e.stopPropagation();
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key;
		if (e.isComposing) return;
		const stop = () => e.preventDefault();
		const ref = this.ed.index().get(row.id);
		if (!ref) return;
		const isRoot = !ref.parent;

		if (mod && key.toLowerCase() === "z") {
			stop();
			this.commit(row);
			if (e.shiftKey) this.ed.redo();
			else this.ed.undo();
			return;
		}
		if (mod && key.toLowerCase() === "y") {
			stop();
			this.commit(row);
			this.ed.redo();
			return;
		}
		if (key === "Escape") {
			stop();
			this.commit(row);
			this.toggle(false);
			return;
		}
		if (mod && key === ".") {
			stop();
			this.toggleFold(row.id);
			return;
		}
		if (key === "Enter" && !e.shiftKey) {
			stop();
			this.commit(row);
			this.insertAfter(row.id, isRoot || mod);
			return;
		}
		if (key === "Tab") {
			stop();
			this.commit(row);
			if (e.shiftKey) this.outdent(row.id);
			else this.indent(row.id);
			return;
		}
		if (key === "Backspace" && !isRoot && row.text.textContent === "" && !peekChildren(ref.topic, "attached").length) {
			stop();
			const prev = this.neighbour(row.id, -1);
			this.ed.mutate(() => void removeTopic(this.ed.sheet, row.id));
			if (prev) this.focusRow(prev);
			return;
		}
		if (e.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
			stop();
			this.commit(row);
			this.ed.sel = new Set([row.id]);
			this.ed.moveSibling(key === "ArrowUp" ? -1 : 1, false);
			this.focusRow(row.id);
			return;
		}
		if (!e.shiftKey && (key === "ArrowUp" || key === "ArrowDown")) {
			const target = this.neighbour(row.id, key === "ArrowUp" ? -1 : 1);
			if (!target) return;
			stop();
			this.commit(row);
			this.focusRow(target, key === "ArrowUp" ? null : 0);
		}
	}

	private neighbour(id: string, delta: -1 | 1): string | null {
		const i = this.rows.findIndex((r) => r.id === id);
		return this.rows[i + delta]?.id ?? null;
	}

	/** Enter: a new sibling below (or a first child for the central topic / with Mod). */
	private insertAfter(id: string, asChild: boolean): void {
		let created: XTopic | null = null;
		this.ed.mutate(() => {
			const ref = this.ed.index().get(id);
			if (!ref) return;
			created = newTopic("");
			if (asChild || !ref.parent || ref.kind !== "attached") {
				delete ref.topic.branch;
				insertAttached(ref.topic, 0, created);
			} else insertAttached(ref.parent, ref.index + 1, created);
		});
		if (created) this.focusRow((created as XTopic).id);
	}

	/** Tab: becomes the last child of the previous sibling. */
	private indent(id: string): void {
		const ref = this.ed.index().get(id);
		if (!ref?.parent || ref.kind !== "attached" || ref.index === 0) return;
		const caret = caretOffset(this.rows.find((r) => r.id === id)?.text ?? null);
		this.ed.mutate(() => {
			const r = this.ed.index().get(id);
			if (!r?.parent) return;
			const newParent = peekChildren(r.parent, "attached")[r.index - 1];
			if (!newParent) return;
			removeTopic(this.ed.sheet, id);
			delete newParent.branch;
			insertAttached(newParent, peekChildren(newParent, "attached").length, r.topic);
		});
		this.focusRow(id, caret);
	}

	/** Shift+Tab: becomes the next sibling of its parent. */
	private outdent(id: string): void {
		const idx = this.ed.index();
		const ref = idx.get(id);
		if (!ref?.parent || ref.kind !== "attached") return;
		const pref = idx.get(ref.parent.id);
		if (!pref?.parent || pref.kind !== "attached") return;
		const caret = caretOffset(this.rows.find((r) => r.id === id)?.text ?? null);
		this.ed.mutate(() => {
			const i2 = this.ed.index();
			const r = i2.get(id);
			const p = r?.parent ? i2.get(r.parent.id) : undefined;
			if (!r || !p?.parent) return;
			// following siblings move along as children, like in most outliners
			const followers = childList(r.parent as XTopic, "attached").slice(r.index + 1);
			removeTopic(this.ed.sheet, id);
			for (const f of followers) {
				removeTopic(this.ed.sheet, f.id);
				insertAttached(r.topic, peekChildren(r.topic, "attached").length, f);
			}
			insertAttached(p.parent, p.index + 1, r.topic);
		});
		this.focusRow(id, caret);
	}

	private toggleFold(id: string): void {
		this.commitFocused();
		this.ed.toggleFold(id);
		this.focusRow(id);
	}

	/** Index of a row element, used by tests. */
	rowIds(): string[] {
		return this.rows.map((r) => r.id);
	}

	rowText(id: string): HTMLElement | null {
		return this.list.querySelector(`.xs-outline-row[data-id="${cssEscape(id)}"] .xs-outline-text`);
	}
}

let plainText: boolean | null = null;

/** Whether pasted text loses its formatting by itself; other engines get an ordinary editable element. */
function plainTextOnly(): boolean {
	if (plainText === null) {
		const el = createDiv();
		el.setAttr("contenteditable", "plaintext-only");
		plainText = el.contentEditable === "plaintext-only";
	}
	return plainText;
}

/** The text of a row as typed, with its line breaks. */
function rowText(row: Row): string {
	return (row.text.innerText ?? row.text.textContent ?? "").replace(/\n$/, "");
}

function caretOffset(el: HTMLElement | null): number | null {
	if (!el) return null;
	const sel = el.ownerDocument.getSelection();
	if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return null;
	return sel.anchorOffset;
}
