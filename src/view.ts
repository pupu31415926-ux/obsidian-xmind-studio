import { FileView, type HoverParent, type HoverPopover, Menu, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type XMindStudioPlugin from "./main";
import { MindMapEditor } from "./editor/editor";
import { readWorkbook, writeWorkbook } from "./model/xmind-io";
import { resolveSubpath } from "./model/tree";
import { t } from "./i18n";
import { chooseConflict } from "./editor/modals";

const THUMB = "Thumbnails/thumbnail.png";

export const VIEW_TYPE = "xmind-studio-view";

export class XMindView extends FileView implements HoverParent {
	editor: MindMapEditor | null = null;
	hoverPopover: HoverPopover | null = null;
	private saveTimer: number | null = null;
	private dirty = false;
	private saving = false;
	private conflictOpen = false;
	/** mtime of the file as we last read or wrote it. */
	private knownMtime: number | null = null;
	private legacyOriginal: ArrayBuffer | null = null;
	private lastThumbAt = 0;
	/** Content of the file as we last read or wrote it. */
	private knownBytes: ArrayBuffer | null = null;
	/** Sheet or topic to show once the file is loaded ("#…" of the link that opened it). */
	private pendingSubpath: string | null = null;
	private savePromise: Promise<void> | null = null;
	private thumbStale = false;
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
			vaultDrop: (e) => plugin.vaultDrop(e, this.file?.path ?? ""),
			hoverLink: (e, el, href) => plugin.hoverLink(e, el, href, this),
			pickNoteLink: () => plugin.pickNoteLink(),
			pickVaultImage: () => plugin.pickVaultImage(),
			exportFiles: (files) => plugin.exportFiles(this.file, files),
			exportSettings: () => ({ ...plugin.settings.exportOptions }),
			setExportSettings: (o) => {
				plugin.settings.exportOptions = { ...o };
				void plugin.saveSettings();
			},
			createNote: (name, content) => plugin.createNote(this.file, name, content),
			baseName: () => this.file?.basename ?? "mind map",
			sourcePath: () => this.file?.path ?? "",
			vaultLink: (href, title) => plugin.vaultLink(href, title, this.file?.path ?? ""),
			copyTopicLink: (id, title) => plugin.copyTopicLink(this.file, id, title),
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
			showGuides: () => plugin.settings.showGuides,
			setShowGuides: (on) => {
				plugin.settings.showGuides = on;
				void plugin.saveSettings();
				plugin.refreshPanels();
			},
			get autoMaxWidth() {
				return plugin.settings.autoMaxWidth;
			},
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
		ed.commitPending();
		await this.flush();
		this.dropEditor();
		const next = this.ensureEditor();
		next.loadWorkbook(ed.wb, false, ed.sheetIdx);
		next.undoStack = ed.undoStack;
		next.redoStack = ed.redoStack;
		next.updateToolbarState();
	}

	private dropEditor(): void {
		if (this.editor) this.removeChild(this.editor);
		this.editor = null;
	}

	/** Links such as [[map.xmind#Sheet 2]] or [[map.xmind#^topic-id]] open at that place. */
	setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const { subpath, focus } = (state ?? {}) as { subpath?: unknown; focus?: unknown };
		// the tab was activated with the keyboard: shortcuts should work without a click first
		if (focus && this.editor && !this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) this.editor.focus();
		if (typeof subpath !== "string" || !subpath) return;
		this.pendingSubpath = subpath;
		if (this.editor?.wb) this.showSubpath();
	}

	private showSubpath(): void {
		const ed = this.editor;
		const target = ed && this.pendingSubpath ? resolveSubpath(ed.wb.sheets, this.pendingSubpath) : null;
		this.pendingSubpath = null;
		if (!ed || !target) return;
		ed.switchSheet(target.sheet);
		if (target.topicId) ed.reveal(target.topicId);
	}

	async onLoadFile(file: TFile): Promise<void> {
		this.errorEl?.remove();
		this.errorEl = null;
		try {
			const data = await this.app.vault.readBinary(file);
			const wb = readWorkbook(data);
			// keep the original bytes of an XMind 8 file so it can be backed up before the first save
			this.legacyOriginal = wb.legacy ? data : null;
			this.knownMtime = file.stat.mtime;
			this.knownBytes = data;
			this.thumbStale = false;
			this.dirty = false;
			const ed = this.ensureEditor();
			ed.loadWorkbook(wb);
			if (wb.legacy) new Notice(t().legacyConverted);
			this.showSubpath();
			// maps opened in the background (at startup, in another pane) must not take the keyboard
			window.setTimeout(() => {
				if (this.editor === ed && this.app.workspace.getActiveViewOfType(XMindView) === this) ed.focus();
			}, 50);
		} catch (e) {
			console.error("XMind Studio:", e);
			// the editor may still hold the previous file, which must never be written into this one
			this.dropEditor();
			this.dirty = false;
			this.thumbStale = false;
			this.knownMtime = file.stat.mtime;
			this.knownBytes = null;
			this.errorEl = this.contentEl.createDiv({ cls: "xs-error" });
			this.errorEl.createEl("h3", { text: t().loadFailed });
			this.errorEl.createEl("pre", { text: String((e as Error).message ?? e) });
		}
	}

	async onUnloadFile(file: TFile): Promise<void> {
		await this.flush(file, true);
	}

	async onClose(): Promise<void> {
		await this.flush(undefined, true);
	}

	/** True when the file on disk was changed by someone else since we last read or wrote it. */
	private changedOnDisk(file: TFile): boolean {
		return this.knownMtime !== null && Math.abs(file.stat.mtime - this.knownMtime) > 2;
	}

	/**
	 * True when someone else wrote the file since we last read or wrote it. A changed
	 * timestamp alone is not enough (sync tools touch files, file systems round times):
	 * the bytes must differ from the ones we know.
	 */
	private async externallyChanged(file: TFile): Promise<boolean> {
		if (!this.changedOnDisk(file)) return false;
		if (this.knownBytes) {
			const data = await this.app.vault.readBinary(file);
			if (sameBytes(data, this.knownBytes)) {
				this.knownMtime = file.stat.mtime;
				return false;
			}
		}
		return true;
	}

	/** Called when the file changed on disk (sync, another pane, XMind...). */
	async reloadFromDisk(): Promise<void> {
		const file = this.file;
		if (!file || this.saving || this.conflictOpen) return;
		if (this.errorEl) {
			// it could not be read before, e.g. because sync had only written part of it
			if (this.changedOnDisk(file)) await this.onLoadFile(file);
			return;
		}
		if (!this.editor) return;
		if (!(await this.externallyChanged(file))) return; // our own write
		// text that is still being typed counts as an unsaved edit
		this.editor.commitPending();
		if (this.dirty) {
			if ((await this.resolveConflict(file)) === "mine") await this.save(file, false, true);
			return;
		}
		await this.loadExternal(file);
	}

	private async loadExternal(file: TFile): Promise<void> {
		try {
			const data = await this.app.vault.readBinary(file);
			const wb = readWorkbook(data);
			this.knownMtime = file.stat.mtime;
			this.knownBytes = data;
			this.legacyOriginal = wb.legacy ? data : null;
			this.dirty = false;
			this.editor?.loadWorkbook(wb, true);
		} catch (e) {
			console.error("XMind Studio: reload failed", e);
		}
	}

	/**
	 * Both this editor and someone else changed the file: let the user decide.
	 * Returns "mine" when the caller should overwrite the file with the editor's version.
	 */
	private async resolveConflict(file: TFile): Promise<"mine" | "done"> {
		const ed = this.editor;
		if (!ed) return "done";
		this.conflictOpen = true;
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		let choice: "mine" | "theirs" | "copy";
		try {
			choice = await chooseConflict(this.app, file.name);
		} finally {
			this.conflictOpen = false;
		}
		if (choice === "mine") {
			this.knownMtime = file.stat.mtime;
			this.dirty = true;
			return "mine";
		}
		if (choice === "copy") {
			try {
				const copyPath = await this.plugin.writeCopy(file, writeWorkbook(ed.wb, { pluginVersion: this.plugin.manifest.version }), t().conflictCopySuffix);
				new Notice(`${t().conflictCopySaved} ${copyPath}`);
			} catch (e) {
				console.error("XMind Studio: could not save the copy", e);
				new Notice(t().saveFailed);
				return "done"; // keep the edits in the editor
			}
		}
		await this.loadExternal(file);
		return "done";
	}

	requestSave(): void {
		this.dirty = true;
		if (this.conflictOpen) return;
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.save();
		}, this.plugin.settings.autosaveDelay);
	}

	/** Saves right away, e.g. because the app is about to quit or was sent to the background. */
	async saveNow(): Promise<void> {
		// a topic's text is in the map while it is typed; only its "unsaved" mark is missing
		if (this.editor?.hasPendingText()) this.dirty = true;
		this.editor?.outline.commitPending();
		await this.flush();
	}

	private async flush(file?: TFile, final = false): Promise<void> {
		// closing the tab with the keyboard does not take the focus out of a text field first
		if (final) this.editor?.commitPending();
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		// on close, write once more if the stored preview is out of date
		if (this.dirty || (final && this.thumbStale)) await this.save(file, final);
	}

	/**
	 * Writes the workbook. The preview image is costly for big maps, so it is
	 * refreshed at most once a minute while editing and always when the file is closed.
	 */
	async save(file?: TFile | null, forceThumb = false, overwrite = false): Promise<void> {
		// one write at a time: a save requested while another runs waits for it
		while (this.savePromise) await this.savePromise;
		const run = this.writeNow(file, forceThumb, overwrite);
		this.savePromise = run;
		try {
			await run;
		} finally {
			if (this.savePromise === run) this.savePromise = null;
		}
	}

	private async writeNow(file: TFile | null | undefined, forceThumb: boolean, overwrite: boolean): Promise<void> {
		const target = file ?? this.file;
		const ed = this.editor;
		if (!target || !ed || !ed.wb || this.conflictOpen) return;
		if (this.app.vault.getAbstractFileByPath(target.path) !== target) {
			// the file was deleted: writing now would bring it back
			this.dirty = false;
			return;
		}
		if (!overwrite && (await this.externallyChanged(target))) {
			// "keep mine" continues below and overwrites the file
			if ((await this.resolveConflict(target)) !== "mine") return;
		}
		this.dirty = false;
		this.saving = true;
		const known = { mtime: this.knownMtime, bytes: this.knownBytes };
		try {
			if (ed.wb.legacy && this.legacyOriginal && this.plugin.settings.backupLegacy) {
				const backup = await this.plugin.writeCopy(target, this.legacyOriginal, t().legacyBackupSuffix);
				new Notice(`${t().legacyBackupSaved} ${backup}`);
				this.legacyOriginal = null;
			}
			if (this.plugin.settings.writeThumbnail) {
				const due = forceThumb || Date.now() - this.lastThumbAt > 60000 || !ed.wb.files.has(THUMB);
				if (due) {
					const thumb = await ed.thumbnail();
					if (thumb) ed.wb.files.set(THUMB, thumb);
					this.lastThumbAt = Date.now();
					this.thumbStale = false;
				} else this.thumbStale = true;
			}
			const data = writeWorkbook(ed.wb, { pluginVersion: this.plugin.manifest.version, activeSheetId: ed.sheet.id });
			// write with an explicit mtime so our own change can be recognised in the "modify" event
			const mtime = Date.now();
			this.knownMtime = mtime;
			this.knownBytes = data;
			await this.app.vault.modifyBinary(target, data, { mtime });
			this.knownMtime = target.stat.mtime;
			ed.wb.legacy = false;
		} catch (e) {
			console.error("XMind Studio: save failed", e);
			new Notice(t().saveFailed);
			this.dirty = true;
			this.knownMtime = known.mtime;
			this.knownBytes = known.bytes;
		} finally {
			this.saving = false;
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

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
	if (a.byteLength !== b.byteLength) return false;
	const x = new Uint8Array(a);
	const y = new Uint8Array(b);
	for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
	return true;
}
