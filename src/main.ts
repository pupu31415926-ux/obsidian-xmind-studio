import { MarkdownRenderChild, MarkdownView, Notice, normalizePath, Plugin, TFile, TFolder, type TAbstractFile } from "obsidian";
import { XMindView, VIEW_TYPE } from "./view";
import { DEFAULT_SETTINGS, XMindStudioSettingTab, type XMindStudioSettings } from "./settings";
import { createWorkbook, writeWorkbook } from "./model/xmind-io";
import { newTopic, peekChildren } from "./model/tree";
import { buildXMindTheme } from "./render/themes";
import { outlineToTopics } from "./editor/ops";
import { pickFile } from "./editor/modals";
import { XMindEmbed } from "./embed";
import { t, setLanguage } from "./i18n";

interface EmbedContext {
	containerEl: HTMLElement;
}
interface EmbedRegistry {
	registerExtension(ext: string, creator: (ctx: EmbedContext, file: TFile, subpath: string) => XMindEmbed): void;
	unregisterExtension(ext: string): void;
}

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

export default class XMindStudioPlugin extends Plugin {
	settings: XMindStudioSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		setLanguage(this.settings.language);
		this.registerView(VIEW_TYPE, (leaf) => new XMindView(leaf, this));
		this.registerExtensions(["xmind"], VIEW_TYPE);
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

		this.registerEmbeds();
	}

	onunload(): void {
		const reg = (this.app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry;
		reg?.unregisterExtension?.("xmind");
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<XMindStudioSettings> | null);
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

	async createMindMap(folder?: TFolder, rootTitle?: string, children?: ReturnType<typeof outlineToTopics>, baseName?: string): Promise<TFile> {
		const dir = this.targetFolder(folder);
		await this.ensureFolder(dir);
		const wb = createWorkbook(rootTitle ?? t().centralTopic, `${t().sheet} 1`);
		const sheet = wb.sheets[0];
		sheet.theme = buildXMindTheme(this.settings.defaultTheme);
		sheet.rootTopic.structureClass = this.settings.defaultStructure;
		if (children) sheet.rootTopic.children = children.length ? { attached: children } : undefined;
		else peekChildren(sheet.rootTopic, "attached").forEach((c, i) => (c.title = `${t().mainTopic} ${i + 1}`));
		const path = this.uniquePath(dir, baseName ?? t().newMindMap, "xmind");
		const file = await this.app.vault.createBinary(path, writeWorkbook(wb, { pluginVersion: this.manifest.version }));
		await this.app.workspace.getLeaf(false).openFile(file);
		return file;
	}

	async convertNote(file: TFile, text: string): Promise<void> {
		const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
		let topics = outlineToTopics(body);
		let rootTitle = file.basename;
		if (topics.length === 1) {
			rootTitle = topics[0].title ?? rootTitle;
			topics = peekChildren(topics[0], "attached");
		}
		if (!topics.length) topics = [newTopic(t().mainTopic)];
		await this.createMindMap(file.parent ?? undefined, rootTitle, topics, file.basename);
	}

	async exportFile(source: TFile | null, name: string, data: string | Uint8Array): Promise<string> {
		const folder = source?.parent?.path ?? "";
		const dir = folder === "/" || folder === "" ? "" : `${folder}/`;
		const path = normalizePath(dir + name);
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			if (typeof data === "string") await this.app.vault.modify(existing, data);
			else await this.app.vault.modifyBinary(existing, toArrayBuffer(data));
		} else if (typeof data === "string") await this.app.vault.create(path, data);
		else await this.app.vault.createBinary(path, toArrayBuffer(data));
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
		if (!f) return null;
		const vault = this.app.vault.getName();
		return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(f.path)}`;
	}

	async pickVaultImage(): Promise<{ bytes: Uint8Array; name: string } | null> {
		const files = this.app.vault.getFiles().filter((f) => IMAGE_EXT.includes(f.extension.toLowerCase()));
		const f = await pickFile(this.app, files, t().pickImage);
		if (!f) return null;
		return { bytes: new Uint8Array(await this.app.vault.readBinary(f)), name: f.name };
	}

	openHref(href: string, sourcePath: string): void {
		const h = href.trim();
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
