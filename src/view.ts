import { FileView, Menu, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type XMindStudioPlugin from "./main";
import { MindMapEditor } from "./editor/editor";
import { readWorkbook, writeWorkbook } from "./model/xmind-io";
import { t } from "./i18n";

export const VIEW_TYPE = "xmind-studio-view";

export class XMindView extends FileView {
	editor: MindMapEditor | null = null;
	private saveTimer: number | null = null;
	private dirty = false;
	private lastSaveAt = 0;
	private errorEl: HTMLElement | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: XMindStudioPlugin) {
		super(leaf);
		this.allowNoFile = false;
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "XMind";
	}

	getIcon(): string {
		return "network";
	}

	canAcceptExtension(extension: string): boolean {
		return extension === "xmind";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("xs-view");
	}

	private ensureEditor(): MindMapEditor {
		if (this.editor) return this.editor;
		const plugin = this.plugin;
		const editor = new MindMapEditor(this.contentEl, {
			app: this.app,
			onChange: () => this.requestSave(),
			openHref: (href) => plugin.openHref(href, this.file?.path ?? ""),
			pickNoteLink: () => plugin.pickNoteLink(),
			pickVaultImage: () => plugin.pickVaultImage(),
			exportFile: (name, data) => plugin.exportFile(this.file, name, data),
			createNote: (name, content) => plugin.createNote(this.file, name, content),
			baseName: () => this.file?.basename ?? "mind map",
			showPanel: plugin.settings.showPanel,
			defaultTheme: plugin.settings.defaultTheme,
			panMode: () => plugin.settings.panMode,
			zoomStep: () => plugin.settings.zoomStep,
			showGrid: () => plugin.settings.showGrid,
			setShowGrid: (on) => {
				plugin.settings.showGrid = on;
				void plugin.saveSettings();
				plugin.refreshGrid();
			},
			autoMaxWidth: plugin.settings.autoMaxWidth,
			panelWidth: plugin.settings.panelWidth,
			onPanelResize: (w) => {
				plugin.settings.panelWidth = w;
				void plugin.saveSettings();
			},
		});
		this.addChild(editor);
		this.editor = editor;
		return editor;
	}

	/** Recreates the editor (used after the interface language changes). */
	async rebuildEditor(): Promise<void> {
		const ed = this.editor;
		if (!ed?.wb) return;
		await this.flush();
		const wb = ed.wb;
		const sheet = ed.sheetIdx;
		this.removeChild(ed);
		this.editor = null;
		const next = this.ensureEditor();
		next.sheetIdx = sheet;
		next.loadWorkbook(wb);
	}

	async onLoadFile(file: TFile): Promise<void> {
		this.errorEl?.remove();
		this.errorEl = null;
		try {
			const data = await this.app.vault.readBinary(file);
			const wb = readWorkbook(data);
			const ed = this.ensureEditor();
			ed.el.removeClass("is-hidden");
			ed.loadWorkbook(wb);
			if (wb.legacy) new Notice(t().legacyConverted);
			window.setTimeout(() => ed.focus(), 50);
		} catch (e) {
			console.error("XMind Studio:", e);
			this.editor?.el.addClass("is-hidden");
			this.errorEl = this.contentEl.createDiv({ cls: "xs-error" });
			this.errorEl.createEl("h3", { text: t().loadFailed });
			this.errorEl.createEl("pre", { text: String((e as Error).message ?? e) });
		}
	}

	async onUnloadFile(file: TFile): Promise<void> {
		await this.flush(file);
	}

	async onClose(): Promise<void> {
		await this.flush();
	}

	/** Reload after the file changed on disk (sync, another pane, XMind...). */
	async reloadFromDisk(): Promise<void> {
		if (!this.file || !this.editor) return;
		if (Date.now() - this.lastSaveAt < 2000 || this.dirty) return;
		try {
			const wb = readWorkbook(await this.app.vault.readBinary(this.file));
			this.editor.loadWorkbook(wb, true);
		} catch (e) {
			console.error("XMind Studio: reload failed", e);
		}
	}

	requestSave(): void {
		this.dirty = true;
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.save();
		}, this.plugin.settings.autosaveDelay);
	}

	private async flush(file?: TFile): Promise<void> {
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (this.dirty) await this.save(file);
	}

	async save(file?: TFile | null): Promise<void> {
		const target = file ?? this.file;
		const ed = this.editor;
		if (!target || !ed || !ed.wb) return;
		this.dirty = false;
		try {
			const thumb = this.plugin.settings.writeThumbnail ? await ed.thumbnail() : undefined;
			const data = writeWorkbook(ed.wb, { thumbnail: thumb, pluginVersion: this.plugin.manifest.version });
			this.lastSaveAt = Date.now();
			await this.app.vault.modifyBinary(target, data);
			this.lastSaveAt = Date.now();
			ed.wb.legacy = false;
		} catch (e) {
			console.error("XMind Studio: save failed", e);
			new Notice(t().saveFailed);
			this.dirty = true;
		}
	}

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		const ed = this.editor;
		if (!ed) return;
		menu.addItem((i) => i.setTitle(t().exportPng).setIcon("image").onClick(() => void ed.exportPng()));
		menu.addItem((i) => i.setTitle(t().exportSvg).setIcon("file-code").onClick(() => void ed.exportSvg()));
		menu.addItem((i) => i.setTitle(t().exportMarkdown).setIcon("file-text").onClick(() => void ed.exportMarkdown()));
	}
}
