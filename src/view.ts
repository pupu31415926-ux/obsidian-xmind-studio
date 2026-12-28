import { FileView, type HoverParent, type HoverPopover, Menu, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type XMindStudioPlugin from "./main";
import { MindMapEditor } from "./editor/editor";
import { fingerprint } from "./model/fingerprint";
import { errorText, MapFileError, readWorkbook, writeWorkbook } from "./model/xmind-io";
import { resolveSubpath } from "./model/tree";
import type { XWorkbook } from "./model/types";
import { fmtT, t } from "./i18n";
import { chooseConflict } from "./editor/modals";

const PREVIEW = "Thumbnails/thumbnail.png";

export const VIEW_TYPE = "xmind-studio-view";

/** A file and what we know of its content on disk. */
interface DiskState {
	readonly file: TFile;
	/** Modification time when we last read or wrote it. */
	mtime: number;
	/** Fingerprint of the content we last read or wrote. */
	print: Promise<string>;
}

interface SaveOptions {
	/** The map is being closed: this is the last chance. */
	final?: boolean;
	/** Draw the preview image stored in the file anew. */
	preview?: boolean;
	/** The user chose to replace a version written by someone else. */
	overwrite?: boolean;
}

export class XMindView extends FileView implements HoverParent {
	editor: MindMapEditor | null = null;
	hoverPopover: HoverPopover | null = null;
	private saveTimer: number | null = null;
	/** There are edits that are not in the file yet. */
	private dirty = false;
	/** The write in progress. */
	private saving: Promise<void> | null = null;
	/** The file changed while we were writing it. */
	private lookAgain = false;
	private conflictOpen = false;
	/** The file the editor shows; null while nothing may be saved (loading, closed, unreadable). */
	private disk: DiskState | null = null;
	/** The sheets as they are in the file. */
	private savedSheets: readonly string[] | null = null;
	/** Counts loads, so one that finishes late is recognised. */
	private turn = 0;
	/** What to keep a copy of before the first save (a converted or repaired file). */
	private original: { data: ArrayBuffer; suffix: string; notice: string } | null = null;
	/** Failed attempts to save since the last one that worked. */
	private failures = 0;
	/** How long it took to pack and write the file the last time (ms). */
	private saveCost = 0;
	private lastPreviewAt = 0;
	private previewStale = false;
	/** Sheet or topic to show once the file is loaded ("#…" of the link that opened it). */
	private pendingSubpath: string | null = null;
	private errorEl: HTMLElement | null = null;
	private unreadable: { file: TFile; mtime: number } | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: XMindStudioPlugin) {
		super(leaf);
		this.allowNoFile = false;
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	override getDisplayText(): string {
		return this.file?.basename ?? "XMind";
	}

	override getIcon(): string {
		return "network";
	}

	override canAcceptExtension(extension: string): boolean {
		return extension === "xmind";
	}

	override async onOpen(): Promise<void> {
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
			setExportSettings: (o) => plugin.changeSettings({ exportOptions: { ...o } }),
			createNote: (name, content) => plugin.createNote(this.file, name, content),
			baseName: () => this.file?.basename ?? "mind map",
			sourcePath: () => this.file?.path ?? "",
			vaultLink: (href, title) => plugin.vaultLink(href, title, this.file?.path ?? ""),
			copyTopicLink: (id, title) => plugin.copyTopicLink(this.file, id, title, this.contentEl),
			showPanel: plugin.settings.showPanel,
			defaultTheme: plugin.settings.defaultTheme,
			panMode: () => plugin.settings.panMode,
			zoomStep: () => plugin.settings.zoomStep,
			showGrid: () => plugin.settings.showGrid,
			setShowGrid: (on) => plugin.changeSettings({ showGrid: on }),
			showGuides: () => plugin.settings.showGuides,
			setShowGuides: (on) => plugin.changeSettings({ showGuides: on }),
			get autoMaxWidth() {
				return plugin.settings.autoMaxWidth;
			},
			panelWidth: plugin.settings.panelWidth,
			onPanelResize: (w) => plugin.changeSettings({ panelWidth: w }),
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
	override setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const { subpath, focus } = (state ?? {}) as { subpath?: unknown; focus?: unknown };
		// the tab was activated with the keyboard: shortcuts should work without a click first
		if (focus && !this.hasFocus()) this.editor?.focus();
		if (typeof subpath !== "string" || !subpath) return;
		this.pendingSubpath = subpath;
		// while a file is still being read, it is shown when that is done
		if (this.disk) this.showSubpath();
	}

	private showSubpath(): void {
		const ed = this.editor;
		const target = ed && this.pendingSubpath ? resolveSubpath(ed.wb.sheets, this.pendingSubpath) : null;
		this.pendingSubpath = null;
		if (!ed || !target) return;
		ed.switchSheet(target.sheet);
		if (target.topicId) ed.reveal(target.topicId);
	}

	override async onLoadFile(file: TFile): Promise<void> {
		const turn = ++this.turn;
		// until the new file is here there is nothing to save
		this.disk = null;
		this.dirty = false;
		this.errorEl?.remove();
		this.errorEl = null;
		try {
			const { mtime } = file.stat;
			const data = await this.app.vault.readBinary(file);
			// another file was opened while this one was being read
			if (turn !== this.turn) return;
			const wb = readWorkbook(data);
			this.accept(file, mtime, wb, data);
			const ed = this.ensureEditor();
			ed.loadWorkbook(wb);
			this.savedSheets = ed.snapshot().sheets;
			this.showSubpath();
			// maps opened in the background (at startup, in another pane) must not take the keyboard
			window.setTimeout(() => {
				if (this.editor === ed && !this.hasFocus() && this.app.workspace.getActiveViewOfType(XMindView) === this) ed.focus();
			}, 50);
		} catch (e) {
			if (turn === this.turn) this.showError(file, e);
		}
	}

	/** Remembers a file as it was just read (`mtime`: from before reading it). */
	private accept(file: TFile, mtime: number, wb: XWorkbook, data: ArrayBuffer): void {
		this.disk = { file, mtime, print: fingerprint(data) };
		this.dirty = false;
		this.previewStale = false;
		this.failures = 0;
		// kept until the first save, which would overwrite what could not be read or converted
		this.original = wb.legacy ? { data, suffix: t().legacyBackupSuffix, notice: t().legacyBackupSaved } : wb.dropped ? { data, suffix: t().repairedSuffix, notice: t().originalSaved } : null;
		if (wb.legacy) new Notice(t().legacyConverted);
		if (wb.dropped) new Notice(t().repaired, 12000);
	}

	private showError(file: TFile, e: unknown): void {
		console.error("XMind Studio:", e);
		// the editor may still hold the previous file, which must never be written into this one
		this.dropEditor();
		this.disk = null;
		this.unreadable = { file, mtime: file.stat.mtime };
		const reason = e instanceof MapFileError ? { damaged: t().errDamaged, password: t().errPassword, empty: t().errEmpty }[e.reason] : null;
		this.errorEl = this.contentEl.createDiv({ cls: "xs-error" });
		this.errorEl.createEl("h3", { text: t().loadFailed });
		if (reason) this.errorEl.createEl("p", { text: reason });
		this.errorEl.createEl("pre", { text: errorText(e) });
	}

	override async onUnloadFile(_file: TFile): Promise<void> {
		await this.flush(true);
		this.turn++;
		this.disk = null;
	}

	override async onClose(): Promise<void> {
		await this.flush(true);
		this.turn++;
	}

	private hasFocus(): boolean {
		return this.contentEl.contains(this.contentEl.ownerDocument.activeElement);
	}

	/* ---------------- changes made by others ---------------- */

	/**
	 * True when someone else wrote the file since we last read or wrote it. A changed
	 * timestamp alone is not enough (sync tools touch files, file systems round times):
	 * the content must differ from the one we know.
	 */
	private async externallyChanged(disk: DiskState): Promise<boolean> {
		const mtime = disk.file.stat.mtime;
		if (Math.abs(mtime - disk.mtime) <= 2) return false;
		if ((await fingerprint(await this.app.vault.readBinary(disk.file))) !== (await disk.print)) return true;
		disk.mtime = mtime;
		return false;
	}

	/** Called when the file changed on disk (sync, another pane, XMind...). */
	async reloadFromDisk(): Promise<void> {
		if (this.conflictOpen) return;
		if (this.saving) {
			// most likely our own write; looked at again when it is done
			this.lookAgain = true;
			return;
		}
		if (this.errorEl) {
			// it could not be read before, e.g. because sync had only written part of it
			const { unreadable } = this;
			if (unreadable && unreadable.file === this.file && unreadable.mtime !== unreadable.file.stat.mtime) await this.onLoadFile(unreadable.file);
			return;
		}
		const disk = this.disk;
		if (!this.editor || !disk) return;
		try {
			if (!(await this.externallyChanged(disk)) || disk !== this.disk) return;
		} catch (e) {
			// it cannot be read right now; saving checks again
			console.warn("XMind Studio: could not check the file for changes", e);
			return;
		}
		// text that is still being typed counts as an unsaved edit
		this.editor.commitPending();
		if (!this.dirty) await this.loadExternal(disk);
		else if (!this.conflictOpen && (await this.resolveConflict(disk)) === "mine") await this.save({ overwrite: true });
	}

	/** Shows the version on disk. Undo brings back the one shown before. */
	private async loadExternal(disk: DiskState): Promise<void> {
		try {
			const { mtime } = disk.file.stat;
			const data = await this.app.vault.readBinary(disk.file);
			if (disk !== this.disk || !this.editor) return;
			const wb = readWorkbook(data);
			this.accept(disk.file, mtime, wb, data);
			this.editor.loadWorkbook(wb, true);
			this.savedSheets = this.editor.snapshot().sheets;
		} catch (e) {
			console.error("XMind Studio: the changed file could not be read", e);
			new Notice(t().loadFailed);
		}
	}

	/**
	 * Both this editor and someone else changed the file: let the user decide.
	 * Returns "mine" when the caller should overwrite the file with the editor's version.
	 */
	private async resolveConflict(disk: DiskState): Promise<"mine" | "done"> {
		const ed = this.editor;
		if (!ed) return "done";
		this.conflictOpen = true;
		this.clearTimer();
		let choice: "mine" | "theirs" | "copy";
		try {
			choice = await chooseConflict(this.app, disk.file.name);
		} finally {
			this.conflictOpen = false;
		}
		if (choice === "mine") return "mine";
		if (choice === "copy") {
			try {
				const path = await this.plugin.writeCopy(disk.file, writeWorkbook(ed.wb, { pluginVersion: this.plugin.manifest.version }), t().conflictCopySuffix);
				new Notice(`${t().conflictCopySaved} ${path}`);
			} catch (e) {
				console.error("XMind Studio: could not save the copy", e);
				new Notice(t().saveFailed);
				return "done"; // keep the edits in the editor
			}
		}
		await this.loadExternal(disk);
		return "done";
	}

	/* ---------------- saving ---------------- */

	private clearTimer(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = null;
	}

	requestSave(delay?: number): void {
		this.dirty = true;
		if (this.conflictOpen) return;
		this.clearTimer();
		// a map full of photos takes a moment to write: then it is written less often
		const wait = delay ?? Math.max(this.plugin.settings.autosaveDelay, Math.min(10_000, this.saveCost * 8));
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.save();
		}, wait);
	}

	/** Saves right away: the app is about to quit or was sent to the background, where it may end any time. */
	async saveNow(quitting = false): Promise<void> {
		// a topic's text is in the map while it is typed; only its "unsaved" mark is missing
		if (this.editor?.hasPendingText()) this.dirty = true;
		this.editor?.outline.commitPending();
		this.editor?.panel.commitNote();
		await this.flush(quitting, false);
	}

	private async flush(final = false, preview = final): Promise<void> {
		// closing the tab with the keyboard does not take the focus out of a text field first
		if (final) this.editor?.commitPending();
		// a write that is under way may still fail, and stops when the map is closed under it
		while (this.saving && !this.conflictOpen) await this.saving;
		this.clearTimer();
		// on close, write once more if the stored preview is out of date
		if (!this.dirty && !(preview && this.previewStale)) return;
		await this.save({ final, preview });
		// the file may only be locked for a moment (sync, a virus scanner)
		for (const pause of final ? [300, 1200] : []) {
			if (!this.dirty || !this.failures) break;
			await sleep(pause);
			await this.save({ final, preview });
		}
		// the question which version to keep may still be open, too
		if (final && this.dirty && (this.failures || this.conflictOpen)) await this.rescue();
	}

	/** Last resort when the map closes and its file cannot be written now: the edits go into a new file. */
	private async rescue(): Promise<void> {
		const { editor, disk } = this;
		this.clearTimer();
		if (!editor || !disk) return;
		try {
			const path = await this.plugin.writeCopy(disk.file, writeWorkbook(editor.wb, { pluginVersion: this.plugin.manifest.version }), t().recoveredSuffix);
			this.dirty = false;
			new Notice(`${t().recoveredSaved} ${path}`, 0);
		} catch (e) {
			console.error("XMind Studio: the edits could not be saved anywhere", e);
			new Notice(t().saveFailed, 0);
		}
	}

	/** Writes the workbook if it differs from the file. One write at a time: later calls wait for the running one. */
	async save(opts: SaveOptions = {}): Promise<void> {
		while (this.saving && !this.conflictOpen) await this.saving;
		if (this.conflictOpen) return;
		const run = this.writeNow(opts);
		this.saving = run;
		try {
			await run;
		} finally {
			this.saving = null;
		}
		if (this.lookAgain) {
			this.lookAgain = false;
			void this.reloadFromDisk();
		}
	}

	private async writeNow(opts: SaveOptions): Promise<void> {
		const { editor: ed, disk } = this;
		if (!disk || !ed?.wb) return;
		const { file } = disk;
		if (this.app.vault.getAbstractFileByPath(file.path) !== file) {
			// the file was deleted: writing now would bring it back
			this.dirty = false;
			return;
		}
		try {
			// undone, or cancelled while it was being typed: the file is right as it is
			const edited = !!opts.overwrite || ed.wb.legacy || !sameList(ed.snapshot().sheets, this.savedSheets);
			if (!edited && !(opts.preview && this.previewStale)) {
				this.dirty = false;
				return;
			}
			await this.updatePreview(ed, !!opts.preview);
			// as late as possible, so a version that arrived in the meantime is noticed
			if (!opts.overwrite && (await this.externallyChanged(disk))) {
				if (!edited || (await this.resolveConflict(disk)) !== "mine") return;
			}
			await this.keepOriginal(file, ed.wb);
			if (this.disk !== disk) return;
			// from here to the write nothing can change the map
			this.dirty = false;
			const started = performance.now();
			const sheets = ed.snapshot().sheets;
			const data = writeWorkbook(ed.wb, { pluginVersion: this.plugin.manifest.version, activeSheetId: ed.sheet.id, sheetsJson: sheets });
			// write with an explicit time so our own change can be recognised in the "modify" event
			const mtime = Date.now();
			await this.app.vault.modifyBinary(file, data, { mtime });
			disk.mtime = mtime;
			disk.print = fingerprint(data);
			// another time than ours: rounded by the file system, or someone else wrote right after us
			if (Math.abs(file.stat.mtime - mtime) > 2) this.lookAgain = true;
			this.savedSheets = sheets;
			ed.wb.legacy = false;
			if (this.failures) new Notice(fmtT(t().saveWorks, { file: file.name }));
			this.failures = 0;
			this.saveCost = performance.now() - started;
		} catch (e) {
			this.saveFailed(file, e, !!opts.final);
		}
	}

	private saveFailed(file: TFile, e: unknown, final: boolean): void {
		console.error("XMind Studio: save failed", e);
		this.dirty = true;
		if (!this.failures++) new Notice(fmtT(t().saveRetry, { file: file.name }), 8000);
		// 2 s, 4 s, 8 s … up to a minute
		if (!final) this.requestSave(Math.min(60_000, 1000 * 2 ** this.failures));
	}

	/** Before the first save of a converted or repaired file: a copy of what it was. */
	private async keepOriginal(file: TFile, wb: XWorkbook): Promise<void> {
		const { original } = this;
		if (!original) return;
		if (!wb.legacy || this.plugin.settings.backupLegacy) {
			const path = await this.plugin.writeCopy(file, original.data, original.suffix);
			new Notice(`${original.notice} ${path}`);
		}
		this.original = null;
	}

	/**
	 * The preview image is costly for big maps, so it is refreshed at most once a minute while
	 * editing and always when the file is closed.
	 */
	private async updatePreview(ed: MindMapEditor, always: boolean): Promise<void> {
		if (!this.plugin.settings.writeThumbnail) return;
		if (!always && Date.now() - this.lastPreviewAt < 60_000 && ed.wb.files.has(PREVIEW)) {
			this.previewStale = true;
			return;
		}
		const png = await ed.thumbnail();
		if (png) ed.wb.files.set(PREVIEW, png);
		this.lastPreviewAt = Date.now();
		this.previewStale = false;
	}

	override onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		const ed = this.editor;
		if (!ed) return;
		menu.addItem((i) => i.setTitle(t().exportPng).setIcon("image").onClick(() => void ed.exportPng()));
		menu.addItem((i) => i.setTitle(t().exportSvg).setIcon("file-code").onClick(() => void ed.exportSvg()));
		menu.addItem((i) => i.setTitle(t().exportMarkdown).setIcon("file-text").onClick(() => void ed.exportMarkdown()));
	}
}

function sameList(a: readonly string[], b: readonly string[] | null): boolean {
	return !!b && a.length === b.length && a.every((x, i) => x === b[i]);
}

function sleep(ms: number): Promise<void> {
	return new Promise((done) => window.setTimeout(done, ms));
}
