import type { ExportSettings } from "./exporting";
import { App, Component, FuzzySuggestModal, MarkdownRenderer, Modal, Setting, TFile } from "obsidian";
import { t, bare, fmtT } from "../i18n";

export function promptText(app: App, title: string, value: string, placeholder = ""): Promise<string | null> {
	return new Promise((resolve) => {
		new PromptModal(app, title, value, placeholder, resolve).open();
	});
}

class PromptModal extends Modal {
	private result: string | null = null;
	constructor(app: App, private heading: string, private value: string, private placeholder: string, private done: (v: string | null) => void) {
		super(app);
	}
	override onOpen(): void {
		this.titleEl.setText(this.heading);
		const input = this.contentEl.createEl("input", { type: "text", cls: "xs-modal-input", value: this.value, placeholder: this.placeholder });
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.result = input.value;
				this.close();
			}
		});
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(t().cancel).onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(t().ok)
					.setCta()
					.onClick(() => {
						this.result = input.value;
						this.close();
					}),
			);
		window.setTimeout(() => {
			input.focus();
			input.select();
		}, 10);
	}
	override onClose(): void {
		this.contentEl.empty();
		this.done(this.result);
	}
}

export function confirmAction(app: App, message: string): Promise<boolean> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let ok = false;
		m.titleEl.setText(message);
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(t().cancel).onClick(() => m.close()))
			.addButton((b) =>
				b
					.setButtonText(t().delete)
					.onClick(() => {
						ok = true;
						m.close();
					})
					// the look of a destructive button in every version of Obsidian
					.buttonEl.addClass("mod-warning"),
			);
		m.onClose = () => resolve(ok);
		m.open();
	});
}

/** Wraps the textarea selection in a Markdown marker (Mod+B, Mod+I). */
export function wrapSelection(ta: HTMLTextAreaElement, mark: string): void {
	const { selectionStart: a, selectionEnd: b, value } = ta;
	const sel = value.slice(a, b);
	ta.setRangeText(`${mark}${sel}${mark}`, a, b, "end");
	if (!sel) ta.setSelectionRange(a + mark.length, a + mark.length);
	ta.dispatchEvent(new Event("input"));
}

export function markdownShortcuts(ta: HTMLTextAreaElement, e: KeyboardEvent): boolean {
	const mod = e.metaKey || e.ctrlKey;
	if (!mod || e.altKey) return false;
	const k = e.key.toLowerCase();
	if (k === "b") wrapSelection(ta, "**");
	else if (k === "i") wrapSelection(ta, "*");
	else return false;
	e.preventDefault();
	return true;
}

export function editNote(app: App, title: string, value: string, sourcePath: string): Promise<string | null> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		const comp = new Component();
		comp.load();
		// Escape or a click next to the dialog keeps what was written (undo takes it back); only Cancel discards it
		let keep = true;
		m.titleEl.setText(`${t().note} · ${title}`);
		m.modalEl.addClass("xs-note-modal");
		const tabs = m.contentEl.createDiv({ cls: "xs-note-tabs" });
		const editTab = tabs.createDiv({ cls: "xs-note-tab is-active", text: t().noteEditTab });
		const previewTab = tabs.createDiv({ cls: "xs-note-tab", text: t().notePreviewTab });
		const ta = m.contentEl.createEl("textarea", { cls: "xs-note-textarea", placeholder: t().noteHint });
		const preview = m.contentEl.createDiv({ cls: "xs-note-preview markdown-rendered" });
		preview.hide();
		m.contentEl.createDiv({ cls: "xs-panel-hint", text: t().noteMarkdownHint });
		ta.value = value;
		const show = (p: boolean) => {
			editTab.toggleClass("is-active", !p);
			previewTab.toggleClass("is-active", p);
			ta.toggle(!p);
			preview.toggle(p);
			if (p) {
				preview.empty();
				void MarkdownRenderer.render(app, ta.value || " ", preview, sourcePath, comp);
			} else ta.focus();
		};
		editTab.addEventListener("click", () => show(false));
		previewTab.addEventListener("click", () => show(true));
		ta.addEventListener("keydown", (e) => {
			if (markdownShortcuts(ta, e)) return;
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				m.close();
			}
		});
		new Setting(m.contentEl)
			.addButton((b) =>
				b.setButtonText(t().cancel).onClick(() => {
					keep = false;
					m.close();
				}),
			)
			.addButton((b) =>
				b
					.setButtonText(t().save)
					.setCta()
					.onClick(() => m.close()),
			);
		m.onClose = () => {
			comp.unload();
			resolve(keep ? ta.value : null);
		};
		m.open();
		window.setTimeout(() => ta.focus(), 10);
	});
}

export class FilePickModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private files: TFile[], placeholder: string, private onPick: (f: TFile | null) => void) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	private picked = false;
	getItems(): TFile[] {
		return this.files;
	}
	getItemText(item: TFile): string {
		return item.path;
	}
	onChooseItem(item: TFile): void {
		this.picked = true;
		this.onPick(item);
	}
	override onClose(): void {
		super.onClose();
		// onChooseItem runs after onClose in some versions; defer.
		window.setTimeout(() => {
			if (!this.picked) this.onPick(null);
		}, 50);
	}
}

export function pickFile(app: App, files: TFile[], placeholder: string): Promise<TFile | null> {
	return new Promise((resolve) => {
		let done = false;
		new FilePickModal(app, files, placeholder, (f) => {
			if (done) return;
			done = true;
			resolve(f);
		}).open();
	});
}

export function linkModal(app: App, current: string, onPickNote: () => Promise<string | null>): Promise<string | null> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let result: string | null = null;
		m.titleEl.setText(bare(t().hyperlink));
		const input = m.contentEl.createEl("input", { type: "text", cls: "xs-modal-input", value: current, placeholder: t().linkHint });
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				result = input.value;
				m.close();
			}
		});
		new Setting(m.contentEl)
			.addButton((b) =>
				b.setButtonText(t().linkNote).onClick(async () => {
					const v = await onPickNote();
					if (v) input.value = v;
					input.focus();
				}),
			)
			.addButton((b) =>
				b.setButtonText(t().removeLink).onClick(() => {
					result = "";
					m.close();
				}),
			)
			.addButton((b) =>
				b
					.setButtonText(t().ok)
					.setCta()
					.onClick(() => {
						result = input.value;
						m.close();
					}),
			);
		m.onClose = () => resolve(result);
		m.open();
		window.setTimeout(() => input.focus(), 10);
	});
}

/** Asks what to do when the file changed on disk while there are unsaved edits. */
export function chooseConflict(app: App, fileName: string): Promise<"mine" | "theirs" | "copy"> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let result: "mine" | "theirs" | "copy" = "copy";
		m.titleEl.setText(t().conflictTitle);
		m.contentEl.createEl("p", { text: fmtT(t().conflictBody, { file: fileName }) });
		const pick = (r: "mine" | "theirs" | "copy") => {
			result = r;
			m.close();
		};
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(t().conflictTheirs).onClick(() => pick("theirs")))
			.addButton((b) => b.setButtonText(t().conflictCopy).onClick(() => pick("copy")))
			.addButton((b) => b.setButtonText(t().conflictMine).setCta().onClick(() => pick("mine")));
		// closing the dialog without choosing keeps both versions
		m.onClose = () => resolve(result);
		m.open();
	});
}

/** Export options dialog. Resolves with the chosen options, or null when cancelled. */
export function exportOptionsModal(app: App, format: "png" | "svg", current: ExportSettings, sheetCount: number): Promise<ExportSettings | null> {
	return new Promise((resolve) => {
		const tr = t();
		const m = new Modal(app);
		const o: ExportSettings = { ...current };
		let done = false;
		m.titleEl.setText(format === "png" ? tr.exportPng : tr.exportSvg);
		const c = m.contentEl;
		if (format === "png") {
			new Setting(c).setName(tr.exportScale).addDropdown((d) => {
				for (const s of [1, 2, 3]) d.addOption(String(s), `${s}×`);
				d.setValue(String(o.scale)).onChange((v) => (o.scale = Number(v)));
			});
		}
		new Setting(c).setName(tr.exportTransparent).addToggle((tg) => tg.setValue(o.transparent).onChange((v) => (o.transparent = v)));
		new Setting(c)
			.setName(tr.exportBadges)
			.setDesc(tr.exportBadgesDesc)
			.addToggle((tg) => tg.setValue(o.collapsedBadges).onChange((v) => (o.collapsedBadges = v)));
		if (sheetCount > 1) {
			new Setting(c).setName(tr.exportScope).addDropdown((d) => {
				d.addOption("current", tr.exportCurrentSheet);
				d.addOption("all", tr.exportAllSheets.replace("{n}", String(sheetCount)));
				d.setValue(o.allSheets ? "all" : "current").onChange((v) => (o.allSheets = v === "all"));
			});
		} else o.allSheets = false;
		new Setting(c)
			.addButton((b) => b.setButtonText(tr.cancel).onClick(() => m.close()))
			.addButton((b) =>
				b
					.setButtonText(tr.exportAction)
					.setCta()
					.onClick(() => {
						done = true;
						m.close();
					}),
			);
		m.onClose = () => resolve(done ? o : null);
		m.open();
	});
}

/** Asks what to do when export targets already exist. */
export function askOverwrite(app: App, paths: string[]): Promise<"replace" | "keep" | null> {
	return new Promise((resolve) => {
		const tr = t();
		const m = new Modal(app);
		let result: "replace" | "keep" | null = null;
		m.titleEl.setText(tr.overwriteTitle);
		m.contentEl.createEl("p", { text: paths.length === 1 ? tr.overwriteOne : tr.overwriteMany.replace("{n}", String(paths.length)) });
		const list = m.contentEl.createEl("ul", { cls: "xs-overwrite-list" });
		for (const p of paths.slice(0, 8)) list.createEl("li", { text: p });
		if (paths.length > 8) list.createEl("li", { text: "…" });
		const pick = (r: "replace" | "keep" | null) => {
			result = r;
			m.close();
		};
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(tr.cancel).onClick(() => pick(null)))
			.addButton((b) => b.setButtonText(tr.overwriteKeep).onClick(() => pick("keep")))
			.addButton((b) => b.setButtonText(tr.overwriteReplace).setCta().onClick(() => pick("replace")));
		m.onClose = () => resolve(result);
		m.open();
	});
}
