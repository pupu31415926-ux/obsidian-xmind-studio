import { MarkdownRenderChild, MarkdownView, Notice, normalizePath, Plugin, TFile, TFolder, type TAbstractFile } from "obsidian";
import { XMindView, VIEW_TYPE } from "./view";
import { DEFAULT_SETTINGS, XMindStudioSettingTab, type XMindStudioSettings } from "./settings";
import { createWorkbook, writeWorkbook } from "./model/xmind-io";
import { newTopic, peekChildren, walk } from "./model/tree";
import { buildXMindTheme } from "./render/themes";
import { outlineToTopics } from "./editor/ops";
import { askOverwrite, pickFile } from "./editor/modals";
import { XMindEmbed } from "./embed";
import { t, fmtT, setLanguage } from "./i18n";
import type { VaultDropItem } from "./editor/editor";
import type { XNotes } from "./model/types";

interface EmbedContext {
	containerEl: HTMLElement;
}
interface EmbedRegistry {
	registerExtension(ext: string, creator: (ctx: EmbedContext, file: TFile, subpath: string) => XMindEmbed): void;
	unregisterExtension(ext: string): void;
}

/** Links a map file must not be able to run: they could execute code inside Obsidian. */
const BLOCKED_SCHEME = /^(javascript|vbscript|data|blob):/i;

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

export default class XMindStudioPlugin extends Plugin {
	settings: XMindStudioSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		setLanguage(this.settings.language);
		this.registerView(VIEW_TYPE, (leaf) => new XMindView(leaf, this));
		try {
			this.registerExtensions(["xmind"], VIEW_TYPE);
		} catch (e) {
			// throws when another plugin has claimed the extension; everything else still works
			console.error("XMind Studio: .xmind files are opened by another plugin", e);
			new Notice(t().extensionTaken, 10000);
		}
		// lets the Page preview core plugin show notes linked from topics
		this.registerHoverLinkSource(VIEW_TYPE, { display: "XMind Studio", defaultMod: false });
		this.addSettingTab(new XMindStudioSettingTab(this.app, this));

		this.addRibbonIcon("network", t().newMindMap, () => void this.createMindMap());

		this.addCommand({
			id: "create-mind-map",
			name: t().newMindMapCommand,
			callback: () => void this.createMindMap(),
		});

		this.addCommand({
			id: "convert-note-to-mind-map",
			name: t().convertNoteCommand,
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) return false;
				if (!checking) void this.convertNote(view.file, view.getViewData());
				return true;
			},
		});

		const viewCommand = (id: string, name: string, fn: (v: XMindView) => void) =>
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const v = this.app.workspace.getActiveViewOfType(XMindView);
					if (!v?.editor) return false;
					if (!checking) fn(v);
					return true;
				},
			});
		viewCommand("export-png", t().exportPng, (v) => void v.editor?.exportPng());
		viewCommand("export-svg", t().exportSvg, (v) => void v.editor?.exportSvg());
		viewCommand("export-markdown", t().exportMarkdown, (v) => void v.editor?.exportMarkdown());
		viewCommand("copy-outline", t().copyOutline, (v) => void v.editor?.copyOutline());
		viewCommand("fit", t().fit, (v) => v.editor?.fit());
		viewCommand("find", t().find, (v) => v.editor?.search.open());
		viewCommand("toggle-outline", t().outlineView, (v) => v.editor?.outline.toggle());
		viewCommand("format-painter", t().formatPainterCommand, (v) => v.editor?.startPainter());
		viewCommand("toggle-panel", t().togglePanel, (v) => {
			const p = v.editor?.panel;
			if (p) p.setVisible(!p.visible);
		});
		viewCommand("add-floating", t().addFloating, (v) => v.editor?.addFloating());
		viewCommand("fold-all", t().foldAll, (v) => v.editor?.foldAll(true));
		viewCommand("unfold-all", t().unfoldAll, (v) => v.editor?.foldAll(false));

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
				const folder = file instanceof TFolder ? file : file.parent;
				menu.addItem((i) =>
					i
						.setTitle(t().newMindMap)
						.setIcon("network")
						.onClick(() => void this.createMindMap(folder ?? undefined)),
				);
			}),
		);

		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (!(f instanceof TFile) || f.extension !== "xmind") return;
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
					const v = leaf.view;
					if (v instanceof XMindView && v.file?.path === f.path) void v.reloadFromDisk();
				}
			}),
		);

		// the autosave delay may not have passed yet
		this.registerEvent(
			this.app.workspace.on("quit", (tasks) => {
				for (const v of this.xmindViews()) tasks.add(() => v.saveNow());
			}),
		);
		this.registerDomEvent(activeDocument, "visibilitychange", (e) => {
			// phones may end an app in the background without telling it
			if ((e.target as Document).visibilityState === "hidden") for (const v of this.xmindViews()) void v.saveNow();
		});

		this.registerEmbeds();
	}

	onunload(): void {
		const reg = (this.app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry;
		reg?.unregisterExtension?.("xmind");
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<XMindStudioSettings> | null);
		this.settings.exportOptions = Object.assign({}, DEFAULT_SETTINGS.exportOptions, this.settings.exportOptions);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private xmindViews(): XMindView[] {
		return this.app.workspace
			.getLeavesOfType(VIEW_TYPE)
			.map((l) => l.view)
			.filter((v): v is XMindView => v instanceof XMindView);
	}

	async setLanguage(lang: string): Promise<void> {
		this.settings.language = lang;
		setLanguage(lang);
		await this.saveSettings();
		for (const v of this.xmindViews()) await v.rebuildEditor();
	}

	refreshGrid(): void {
		for (const v of this.xmindViews()) {
			v.editor?.applyGrid();
			v.editor?.panel.refresh();
		}
	}

	/** Lays open maps out again (after a setting that affects topic sizes changed). */
	refreshLayouts(): void {
		for (const v of this.xmindViews()) if (v.editor?.wb) v.editor.relayout(false);
	}

	/** Re-renders format panels (e.g. after the mouse mode changed, the shortcut list differs). */
	refreshPanels(): void {
		for (const v of this.xmindViews()) v.editor?.panel.refresh();
	}

	/* ---------------- embeds ---------------- */

	private registerEmbeds(): void {
		const reg = (this.app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry;
		if (reg?.registerExtension) {
			try {
				reg.registerExtension("xmind", (ctx, file, subpath) => new XMindEmbed(this, this.app, ctx.containerEl, file, subpath ?? ""));
				return;
			} catch (e) {
				console.warn("XMind Studio: embed registry unavailable", e);
			}
		}
		// Fallback for reading view.
		this.registerMarkdownPostProcessor((el, ctx) => {
			el.querySelectorAll<HTMLElement>(".internal-embed").forEach((embedEl) => {
				const src = embedEl.getAttribute("src") ?? "";
				const [link, sub] = src.split("#");
				if (!/\.xmind$/i.test(link)) return;
				const file = this.app.metadataCache.getFirstLinkpathDest(link, ctx.sourcePath);
				if (!file) return;
				embedEl.empty();
				const embed = new XMindEmbed(this, this.app, embedEl, file, sub ? `#${sub}` : "");
				const child = new MarkdownRenderChild(embedEl);
				child.addChild(embed);
				ctx.addChild(child);
				void embed.loadFile();
			});
		});
	}

	/* ---------------- file helpers ---------------- */

	private targetFolder(preferred?: TFolder): string {
		if (preferred) return preferred.path;
		const setting = this.settings.newFileFolder;
		if (setting) return normalizePath(setting);
		const active = this.app.workspace.getActiveFile();
		return this.app.fileManager.getNewFileParent(active?.path ?? "").path;
	}

	private uniquePath(folder: string, base: string, ext: string): string {
		const dir = folder === "/" || folder === "" ? "" : `${folder}/`;
		let path = normalizePath(`${dir}${base}.${ext}`);
		let i = 1;
		while (this.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${dir}${base} ${i++}.${ext}`);
		return path;
	}

	private async ensureFolder(folder: string): Promise<void> {
		if (!folder || folder === "/") return;
		if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
	}

	async createMindMap(folder?: TFolder, rootTitle?: string, children?: ReturnType<typeof outlineToTopics>, baseName?: string, rootNotes?: XNotes): Promise<TFile> {
		const dir = this.targetFolder(folder);
		await this.ensureFolder(dir);
		const wb = createWorkbook(rootTitle ?? t().centralTopic, `${t().sheet} 1`);
		const sheet = wb.sheets[0];
		sheet.theme = buildXMindTheme(this.settings.defaultTheme);
		sheet.rootTopic.structureClass = this.settings.defaultStructure;
		if (rootNotes) sheet.rootTopic.notes = rootNotes;
		if (children) sheet.rootTopic.children = children.length ? { attached: children } : undefined;
		else peekChildren(sheet.rootTopic, "attached").forEach((c, i) => (c.title = `${t().mainTopic} ${i + 1}`));
		const path = this.uniquePath(dir, baseName ?? t().newMindMap, "xmind");
		const file = await this.app.vault.createBinary(path, writeWorkbook(wb, { pluginVersion: this.manifest.version }));
		await this.app.workspace.getLeaf(false).openFile(file);
		return file;
	}

	async convertNote(file: TFile, text: string): Promise<void> {
		const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");
		let topics = outlineToTopics(body);
		// [[wikilinks]] become links that XMind can open as well
		for (const top of topics) {
			walk(top, (x) => {
				const path = x.href?.startsWith("[[") && !x.href.includes("#") ? this.vaultPathOf(x.href, file.path) : null;
				const target = path ? this.app.vault.getFileByPath(path) : null;
				if (target) x.href = this.linkFor(target);
			});
		}
		let rootTitle = file.basename;
		let rootNotes: XNotes | undefined;
		if (topics.length === 1) {
			rootTitle = topics[0].title ?? rootTitle;
			rootNotes = topics[0].notes;
			topics = peekChildren(topics[0], "attached");
		}
		if (!topics.length) topics = [newTopic(t().mainTopic)];
		await this.createMindMap(file.parent ?? undefined, rootTitle, topics, file.basename, rootNotes);
	}

	/**
	 * Writes exported files next to the source map. If some already exist, asks once
	 * whether to replace them or keep both. Returns the written paths, or null if cancelled.
	 */
	async exportFiles(source: TFile | null, files: { name: string; data: string | Uint8Array }[]): Promise<string[] | null> {
		const folder = source?.parent?.path ?? "";
		const dir = folder === "/" || folder === "" ? "" : `${folder}/`;
		const targets = files.map((f) => ({ ...f, path: normalizePath(dir + f.name) }));
		const clashes = targets.filter((f) => this.app.vault.getAbstractFileByPath(f.path) instanceof TFile).map((f) => f.path);
		let policy: "replace" | "keep" = "replace";
		if (clashes.length) {
			const answer = await askOverwrite(this.app, clashes);
			if (!answer) return null;
			policy = answer;
		}
		const written: string[] = [];
		for (const f of targets) {
			let path = f.path;
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile && policy === "replace") {
				if (typeof f.data === "string") await this.app.vault.modify(existing, f.data);
				else await this.app.vault.modifyBinary(existing, toArrayBuffer(f.data));
			} else {
				if (existing) {
					const dot = f.name.lastIndexOf(".");
					path = this.uniquePath(folder, f.name.slice(0, dot), f.name.slice(dot + 1));
				}
				if (typeof f.data === "string") await this.app.vault.create(path, f.data);
				else await this.app.vault.createBinary(path, toArrayBuffer(f.data));
			}
			written.push(path);
		}
		return written;
	}

	/** Writes bytes next to a file as "<name> (<suffix>).xmind" and returns the new path. */
	async writeCopy(source: TFile, data: ArrayBuffer, suffix: string): Promise<string> {
		const folder = source.parent?.path ?? "";
		const path = this.uniquePath(folder, `${source.basename} (${suffix})`, source.extension);
		await this.app.vault.createBinary(path, data);
		return path;
	}

	async createNote(source: TFile | null, name: string, content: string): Promise<void> {
		const folder = source?.parent?.path ?? "";
		const base = name.replace(/\.md$/, "");
		const path = this.uniquePath(folder, base, "md");
		const file = await this.app.vault.create(path, content);
		await this.app.workspace.getLeaf("tab").openFile(file);
		new Notice(`${t().exported} ${path}`);
	}

	async pickNoteLink(): Promise<string | null> {
		const files = this.app.vault.getFiles();
		const f = await pickFile(this.app, files, t().linkNote);
		return f ? this.linkFor(f) : null;
	}

	async pickVaultImage(): Promise<{ bytes: Uint8Array; name: string } | null> {
		const files = this.app.vault.getFiles().filter((f) => IMAGE_EXT.includes(f.extension.toLowerCase()));
		const f = await pickFile(this.app, files, t().pickImage);
		if (!f) return null;
		return { bytes: new Uint8Array(await this.app.vault.readBinary(f)), name: f.name };
	}

	/** Link stored in a topic for a vault file (obsidian:// URL, which XMind can open too). */
	linkFor(file: TFile): string {
		return `obsidian://open?vault=${encodeURIComponent(this.app.vault.getName())}&file=${encodeURIComponent(file.path)}`;
	}

	/** A topic's link in the form this vault uses in notes, when it points to one of its files. */
	vaultLink(href: string, title: string, sourcePath: string): string | null {
		// a link to a heading keeps it (see titleMarkdown)
		if (href.startsWith("[[") && href.includes("#")) return null;
		const path = this.vaultPathOf(href, sourcePath);
		const file = path ? this.app.vault.getFileByPath(path) : null;
		return file ? this.app.fileManager.generateMarkdownLink(file, sourcePath, "", title || undefined).replace(/^!/, "") : null;
	}

	/** Copies [[map.xmind#^id|Title]]: clicking it in a note opens the map at that topic. */
	copyTopicLink(file: TFile | null, topicId: string, title: string): void {
		if (!file) return;
		const alias = title.replace(/[\s|[\]]+/g, " ").trim() || file.basename;
		// for files other than notes Obsidian returns an embed ("!…")
		const link = this.app.fileManager.generateMarkdownLink(file, "", `#^${topicId}`, alias).replace(/^!/, "");
		void navigator.clipboard.writeText(link).then(() => new Notice(t().copied));
	}

	/** Resolves a topic link to a vault file path when it points into this vault. */
	vaultPathOf(href: string, sourcePath: string): string | null {
		const h = href.trim();
		const wiki = /^\[\[([^\]|#]+)(#[^\]|]*)?(\|[^\]]*)?\]\]$/.exec(h);
		let target: string | null = null;
		if (wiki) target = wiki[1];
		else if (h.startsWith("obsidian://open")) {
			try {
				const url = new URL(h);
				const vault = url.searchParams.get("vault");
				if (!vault || vault === this.app.vault.getName()) target = url.searchParams.get("file") ?? url.searchParams.get("path");
			} catch {
				target = null;
			}
		} else if (!/^[a-z][a-z0-9+.-]*:/i.test(h)) target = h;
		if (!target) return null;
		const file = this.app.metadataCache.getFirstLinkpathDest(target, sourcePath) ?? this.app.vault.getAbstractFileByPath(target);
		return file instanceof TFile ? file.path : null;
	}

	/**
	 * Files dragged from Obsidian (file explorer, search, tabs, links) onto a mind map.
	 * Uses Obsidian's drag manager when available and falls back to the dropped text.
	 */
	async vaultDrop(e: DragEvent, sourcePath: string): Promise<VaultDropItem[]> {
		const files: TFile[] = [];
		const dm = (this.app as unknown as { dragManager?: { draggable?: { type?: string; file?: TAbstractFile; files?: TAbstractFile[]; linktext?: string } | null } }).dragManager;
		const d = dm?.draggable;
		const add = (f: TAbstractFile | null | undefined) => {
			if (f instanceof TFile && !files.includes(f)) files.push(f);
		};
		if (d) {
			if (d.file) add(d.file);
			for (const f of d.files ?? []) add(f);
			if (d.linktext) add(this.app.metadataCache.getFirstLinkpathDest(d.linktext, sourcePath));
		}
		if (!files.length) {
			const text = e.dataTransfer?.getData("text/plain") ?? "";
			for (const line of text.split(/\r?\n/)) {
				const path = line.trim() ? this.vaultPathOf(line.trim(), sourcePath) : null;
				if (path) add(this.app.vault.getAbstractFileByPath(path));
			}
		}
		const out: VaultDropItem[] = [];
		for (const f of files) {
			const isImage = IMAGE_EXT.includes(f.extension.toLowerCase());
			out.push({
				title: f.basename,
				href: this.linkFor(f),
				image: isImage ? { bytes: new Uint8Array(await this.app.vault.readBinary(f)), name: f.name } : undefined,
			});
		}
		return out;
	}

	/** Shows Obsidian's page preview for a topic link that points to a note in this vault. */
	hoverLink(e: MouseEvent, targetEl: HTMLElement, href: string, view: XMindView): void {
		const sourcePath = view.file?.path ?? "";
		const path = this.vaultPathOf(href, sourcePath);
		if (!path) return;
		this.app.workspace.trigger("hover-link", { event: e, source: VIEW_TYPE, hoverParent: view, targetEl, linktext: path, sourcePath });
	}

	openHref(href: string, sourcePath: string): void {
		const h = href.trim();
		// control characters are ignored by URL parsers and could hide the scheme
		const scheme = BLOCKED_SCHEME.exec(h.replace(/[\s\p{Cc}]/gu, ""));
		if (scheme) {
			new Notice(fmtT(t().linkBlocked, { scheme: scheme[0] }));
			return;
		}
		const wiki = /^\[\[([^\]|#]+)(#[^\]|]*)?(\|[^\]]*)?\]\]$/.exec(h);
		if (wiki) {
			void this.app.workspace.openLinkText(wiki[1] + (wiki[2] ?? ""), sourcePath, false);
			return;
		}
		if (h.startsWith("obsidian://open")) {
			try {
				const url = new URL(h);
				const vault = url.searchParams.get("vault");
				const file = url.searchParams.get("file") ?? url.searchParams.get("path");
				if (file && (!vault || vault === this.app.vault.getName())) {
					void this.app.workspace.openLinkText(file, sourcePath, false);
					return;
				}
			} catch {
				// fall through
			}
		}
		if (/^[a-z][a-z0-9+.-]*:/i.test(h)) {
			window.open(h);
			return;
		}
		void this.app.workspace.openLinkText(h, sourcePath, false);
	}
}

function toArrayBuffer(u: Uint8Array): ArrayBuffer {
	return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}
