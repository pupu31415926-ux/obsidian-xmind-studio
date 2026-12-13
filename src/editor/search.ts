import { setIcon } from "obsidian";
import { walk } from "../model/tree";
import { notePlain } from "../model/notes";
import { t } from "../i18n";
import { cssEscape } from "./util";
import type { XTopic } from "../model/types";
import type { MindMapEditor } from "./editor";

/** Lower-cased text a topic can be found by: title, labels, note and link. */
function haystack(topic: XTopic): string {
	return [topic.title ?? "", ...(topic.labels ?? []), notePlain(topic), topic.href ?? ""].join("\n").toLowerCase();
}

/**
 * Find bar (Mod+F). Matches are highlighted on the map; Enter / Shift+Enter step
 * through them, unfolding collapsed branches so the current match becomes visible.
 */
export class SearchBar {
	readonly el: HTMLElement;
	private input: HTMLInputElement;
	private countEl: HTMLElement;
	private matches: string[] = [];
	private current = -1;
	private query = "";

	constructor(private ed: MindMapEditor) {
		this.el = ed.canvas.createDiv({ cls: "xs-search is-hidden" });
		const icon = this.el.createDiv({ cls: "xs-search-icon" });
		setIcon(icon, "search");
		this.input = this.el.createEl("input", { cls: "xs-search-input", attr: { type: "search", placeholder: t().searchPlaceholder, spellcheck: "false" } });
		this.countEl = this.el.createDiv({ cls: "xs-search-count" });
		const btn = (icons: string, label: string, fn: () => void) => {
			const b = this.el.createDiv({ cls: "xs-search-btn clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icons);
			b.addEventListener("click", fn);
		};
		btn("chevron-up", t().searchPrev, () => this.step(-1));
		btn("chevron-down", t().searchNext, () => this.step(1));
		btn("x", t().close, () => this.close());
		this.input.addEventListener("input", () => this.update(this.input.value, true));
		this.input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") {
				e.preventDefault();
				this.step(e.shiftKey ? -1 : 1);
			} else if (e.key === "Escape") {
				e.preventDefault();
				this.close();
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
				e.preventDefault();
				this.input.select();
			}
		});
		// keep pointer events on the bar away from the canvas handlers
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
	}

	get active(): boolean {
		return !this.el.hasClass("is-hidden");
	}

	open(): void {
		this.el.removeClass("is-hidden");
		this.input.focus();
		this.input.select();
		if (this.input.value) this.update(this.input.value, false);
	}

	close(): void {
		this.el.addClass("is-hidden");
		this.matches = [];
		this.current = -1;
		this.query = "";
		this.decorate();
		this.ed.focus();
	}

	/** Recomputes matches (after typing or after the map changed). */
	update(query: string, jump: boolean): void {
		this.query = query.trim().toLowerCase();
		const prev = this.matches[this.current];
		this.matches = [];
		if (this.query) {
			walk(this.ed.sheet.rootTopic, (topic) => {
				if (haystack(topic).includes(this.query)) this.matches.push(topic.id);
			});
		}
		const keep = prev ? this.matches.indexOf(prev) : -1;
		this.current = keep >= 0 ? keep : this.matches.length ? 0 : -1;
		this.renderCount();
		if (jump && this.current >= 0) this.reveal(this.matches[this.current]);
		else this.decorate();
	}

	/** Re-applies highlight classes after the map was redrawn. */
	refresh(): void {
		if (!this.active || !this.query) return;
		this.update(this.query, false);
	}

	step(delta: number): void {
		if (!this.matches.length) return;
		this.current = (this.current + delta + this.matches.length) % this.matches.length;
		this.renderCount();
		this.reveal(this.matches[this.current]);
	}

	private renderCount(): void {
		this.countEl.setText(this.query ? (this.matches.length ? `${this.current + 1}/${this.matches.length}` : t().searchNone) : "");
		this.el.toggleClass("is-empty", !!this.query && !this.matches.length);
	}

	/** Unfolds the ancestors of a match, selects it and scrolls it into view. */
	private reveal(id: string): void {
		const ed = this.ed;
		const idx = ed.index();
		const folded: string[] = [];
		let p = idx.parent(id);
		while (p) {
			if (p.branch === "folded") folded.push(p.id);
			p = idx.parent(p.id);
		}
		if (folded.length) {
			ed.mutate(() => {
				const i2 = ed.index();
				for (const f of folded) {
					const topic = i2.topic(f);
					if (topic) delete topic.branch;
				}
			});
		}
		ed.select(id);
		this.decorate();
	}

	/** Marks matching topics on the map. */
	decorate(): void {
		const content = this.ed.content;
		content.querySelectorAll(".xs-topic.is-search-match").forEach((el) => el.removeClass("is-search-match", "is-search-current"));
		if (!this.active) return;
		this.matches.forEach((id, i) => {
			const el = content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`);
			if (!el) return;
			el.addClass("is-search-match");
			if (i === this.current) el.addClass("is-search-current");
		});
	}
}
