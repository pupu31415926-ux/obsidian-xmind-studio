import { App, FuzzySuggestModal, Modal, Setting, TFile } from "obsidian";
import { t, bare } from "../i18n";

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
	onOpen(): void {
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
	onClose(): void {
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
					.setWarning()
					.onClick(() => {
						ok = true;
						m.close();
					}),
			);
		m.onClose = () => resolve(ok);
		m.open();
	});
}

export function editNote(app: App, title: string, value: string): Promise<string | null> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let result: string | null = null;
		m.titleEl.setText(`${t().note} · ${title}`);
		m.modalEl.addClass("xs-note-modal");
		const ta = m.contentEl.createEl("textarea", { cls: "xs-note-textarea", placeholder: t().noteHint });
		ta.value = value;
		ta.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				result = ta.value;
				m.close();
			}
		});
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(t().cancel).onClick(() => m.close()))
			.addButton((b) =>
				b
					.setButtonText(t().save)
					.setCta()
					.onClick(() => {
						result = ta.value;
						m.close();
					}),
			);
		m.onClose = () => resolve(result);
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
	onClose(): void {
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
