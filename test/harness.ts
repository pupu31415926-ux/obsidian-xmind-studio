import { MindMapEditor } from "../src/editor/editor";
import { readWorkbook, writeWorkbook, createWorkbook } from "../src/model/xmind-io";
import "../styles.css";

const host = document.getElementById("host") as HTMLElement;
const ed = new MindMapEditor(host, {
	app: {},
	onChange: () => { (window as any).__changes = ((window as any).__changes ?? 0) + 1; },
	openHref: (h) => console.log("open", h),
	pickNoteLink: async () => "obsidian://open?vault=V&file=Note.md",
	pickVaultImage: async () => null,
	exportFiles: async (files) => {
		(window as any).__exports = files;
		return files.map((f) => f.name);
	},
	exportSettings: () => ({ scale: 2, transparent: false, allSheets: false, collapsedBadges: true, ...((window as any).__exportOpts ?? {}) }),
	setExportSettings: () => {},
	createNote: async () => {},
	baseName: () => "test",
	vaultDrop: async () => (window as any).__vaultDrop ?? [],
	hoverLink: (_e, _el, href) => {
		(window as any).__hovered = href;
	},
	sourcePath: () => "test.xmind",
	showPanel: true,
	defaultTheme: "classic",
	panMode: () => (window as any).__panMode ?? "right",
	zoomStep: () => 6,
	showGrid: () => (window as any).__grid ?? true,
	setShowGrid: (on) => { (window as any).__grid = on; },
	showGuides: () => (window as any).__guides ?? true,
	setShowGuides: (on) => { (window as any).__guides = on; },
	autoMaxWidth: 260,
	panelWidth: 280,
	onPanelResize: (w) => console.log("panel", w),
});
ed.load();
(window as any).ed = ed;
(window as any).io = { readWorkbook, writeWorkbook, createWorkbook };
(window as any).ready = true;

function T(title: string, extra: any = {}, kids: any[] = []): any {
	const t: any = { id: Math.random().toString(36).slice(2, 12), class: "topic", title, ...extra };
	if (kids.length) t.children = { attached: kids };
	return t;
}
(window as any).sample = (theme = "classic", structure = "org.xmind.ui.map.unbalanced") => {
	const wb = createWorkbook("产品发布计划", "Sheet 1");
	const s = wb.sheets[0];
	const a = T("市场调研", { markers: [{ markerId: "priority-1" }], notes: { plain: { content: "Interview 12 users\nSummarise pain points" } } }, [
		T("用户访谈"), T("竞品分析", { labels: ["核心", "Q3"] }), T("定价策略"),
	]);
	const b = T("产品开发", { markers: [{ markerId: "task-half" }] }, [T("原型设计"), T("后端接口", { href: "https://example.com" }), T("测试验收")]);
	const c = T("推广", {}, [T("社交媒体"), T("线下活动")]);
	const d = T("预算", { markers: [{ markerId: "flag-red" }, { markerId: "star-yellow" }] }, [T("人力成本"), T("Contingency fund with a fairly long title that should wrap onto multiple lines")]);
	const e = T("复盘", { branch: "folded" }, [T("数据整理"), T("经验总结")]);
	const sum = T("核心工作");
	c.boundaries = [{ id: "bd1", range: "(0,1)", title: "渠道" }];
	b.summaries = [{ id: "sm1", range: "(0,2)", topicId: sum.id }];
	b.children.summary = [sum];
	s.rootTopic.children = { attached: [a, b, c, d, e], detached: [T("待确认事项", { position: { x: 380, y: -260 } })] };
	s.rootTopic.structureClass = structure;
	s.relationships = [{ id: "r1", end1Id: a.children.attached[1].id, end2Id: d.id, title: "影响" }];
	(window as any).io.theme?.(s, theme);
	return wb;
};
import { buildXMindTheme } from "../src/render/themes";
(window as any).io.theme = (s: any, id: string) => (s.theme = buildXMindTheme(id));
import { zipSync, strToU8 } from "fflate";
(window as any).io.zip = (f: Record<string, any>) => zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v]))).slice().buffer;
(window as any).io.fromLegacy = (xml: string) => readWorkbook(zipSync({ "content.xml": strToU8(xml) }).buffer as ArrayBuffer);
(window as any).io.fromJson = (j: unknown) => readWorkbook(zipSync({ "content.json": strToU8(JSON.stringify(j)), "metadata.json": strToU8("{}") }).buffer as ArrayBuffer);

import * as notes from "../src/model/notes";
import { XMindEmbed } from "../src/embed";
(window as any).notes = notes;
/** Mounts an interactive embed for a workbook (bytes) with a fake vault. */
(window as any).mountEmbed = async (bytes: ArrayBuffer, subpath = "") => {
	const box = document.createElement("div");
	box.style.cssText = "width:600px;height:360px;position:fixed;left:20px;top:420px;z-index:99";
	document.body.appendChild(box);
	const app = {
		vault: { on: () => ({}), readBinary: async () => bytes },
		workspace: { getLeaf: () => ({ openFile: async () => ((window as any).__opened = true) }) },
	};
	const plugin = { settings: { embedHeight: 360, autoMaxWidth: 260 }, openHref: (h: string) => ((window as any).__openedHref = h) };
	const emb = new XMindEmbed(plugin as any, app as any, box, { path: "m.xmind", name: "m.xmind", basename: "m" } as any, subpath);
	emb.load();
	await emb.loadFile();
	(window as any).emb = emb;
	return box;
};

import { XMindView } from "../src/view";
import { DEFAULT_SETTINGS } from "../src/settings";
/**
 * Mounts a real XMindView on an in-memory vault. The fake file system rounds
 * modification times to whole seconds, like some real ones do.
 */
(window as any).mountView = async (bytes: ArrayBuffer, settings: any = {}) => {
	const fs: any = { data: bytes, writes: 0, copies: [] as string[] };
	const file: any = { path: "m.xmind", name: "m.xmind", basename: "m", extension: "xmind", parent: { path: "" }, stat: { mtime: 1_000_000 } };
	const vault = {
		getAbstractFileByPath: (p: string) => (p === file.path && !fs.deleted ? file : null),
		readBinary: async () => fs.data,
		modifyBinary: async (_f: any, data: ArrayBuffer, opts?: { mtime?: number }) => {
			fs.data = data;
			fs.writes++;
			file.stat.mtime = Math.floor((opts?.mtime ?? Date.now()) / 1000) * 1000;
		},
		getName: () => "V",
	};
	const plugin: any = {
		settings: { ...DEFAULT_SETTINGS, autosaveDelay: 30, ...settings },
		manifest: { version: "test" },
		changeSettings: (c: any) => Object.assign(plugin.settings, c),
		writeCopy: async (_src: any, data: ArrayBuffer, suffix: string) => {
			fs.copies.push(suffix);
			fs["copy:" + suffix] = data;
			return `m (${suffix}).xmind`;
		},
	};
	const workspace = { getActiveViewOfType: () => (fs.background ? null : view) };
	const view = new XMindView({ app: { vault, workspace } } as any, plugin);
	view.load();
	view.file = file;
	await view.onLoadFile(file);
	/** Someone else writes the file. */
	const external = (data: ArrayBuffer) => {
		fs.data = data;
		file.stat.mtime += 5000;
	};
	(window as any).fv = { view, fs, file, plugin, external };
	return true;
};
(window as any).io.fromLegacyBytes = (xml: string) => zipSync({ "content.xml": strToU8(xml) }).slice().buffer;
(window as any).io.fromLegacyParts = (xml: string, styles: string) => readWorkbook(zipSync({ "content.xml": strToU8(xml), "styles.xml": strToU8(styles) }).slice().buffer as ArrayBuffer);

import * as ops from "../src/editor/ops";
import * as layout from "../src/render/layout";
import * as measureMod from "../src/render/measure";
import * as exportMod from "../src/editor/export";
import * as rendererMod from "../src/render/renderer";
import * as guidesMod from "../src/editor/guides";
import * as fontsMod from "../src/render/fonts";
import * as themesMod from "../src/render/themes";
import * as settingsMod from "../src/settings";
const layoutMod = { ...layout, ...measureMod };
Object.assign(window as any, { ops, layoutMod, exportMod, rendererMod, guidesMod, fontsMod, themesMod, settingsMod });

/** A second editor with its own host element, e.g. for copying between maps or inside another document. */
(window as any).mountEditor = (doc: Document = document, overrides: any = {}) => {
	const box = doc.createElement("div");
	box.style.cssText = "width:1000px;height:700px;position:fixed;left:0;top:0;background:#fff;z-index:50";
	doc.body.appendChild(box);
	const e2 = new MindMapEditor(box, { ...ed.host, ...overrides });
	e2.load();
	e2.loadWorkbook((window as any).sample("classic"));
	return e2;
};

import XMindStudioPlugin from "../src/main";
import { TFile, TFolder } from "obsidian";
/** The real plugin class on an in-memory vault: { "path": text or bytes }. */
(window as any).mountPlugin = async (content: Record<string, any> = {}, app: any = {}) => {
	const files = new Map<string, any>();
	const root = new (TFolder as any)({ path: "/", name: "", children: [] });
	const add = (path: string, data: any) => {
		const name = path.split("/").pop() as string;
		const dot = name.lastIndexOf(".");
		const f = new (TFile as any)({ path, name, basename: name.slice(0, dot), extension: name.slice(dot + 1), parent: root, stat: { mtime: 1 }, data });
		files.set(path, f);
		root.children.push(f);
		return f;
	};
	for (const [p, d] of Object.entries(content)) add(p, d);
	const find = (link: string) => files.get(link) ?? files.get(link + ".md") ?? [...files.values()].find((f) => f.basename === link || f.name === link) ?? null;
	const log: any = { opened: [], links: [], windows: [] };
	const plugin: any = new XMindStudioPlugin(
		{
			vault: {
				on: () => ({}), getName: () => "V", getFiles: () => [...files.values()],
				getAbstractFileByPath: (p: string) => files.get(p) ?? null, getFileByPath: (p: string) => files.get(p) ?? null,
				getRoot: () => root, getFolderByPath: () => null, readBinary: async (f: any) => f.data, process: async (f: any, fn: any) => (f.data = fn(f.data)),
				create: async (p: string, d: any) => { if (files.has(p)) throw new Error("File already exists."); return add(p, d); },
				createBinary: async (p: string, d: any) => { if (files.has(p)) throw new Error("File already exists."); return add(p, d); },
				modify: async (f: any, d: any) => { f.data = d; }, modifyBinary: async (f: any, d: any) => { f.data = d; },
			},
			metadataCache: { getFirstLinkpathDest: (l: string) => find(l) },
			fileManager: {
				getNewFileParent: () => root,
				generateMarkdownLink: (f: any, _s: string, sub = "", alias = "") => `${f.extension === "md" ? "" : "!"}[[${f.extension === "md" ? f.basename : f.name}${sub}${alias ? "|" + alias : ""}]]`,
			},
			workspace: {
				containerEl: document.body, on: (name: string, fn: any) => { log[name] = fn; return {}; }, getLeavesOfType: () => app.leaves ?? [], getActiveFile: () => null,
				getLeaf: () => ({ openFile: async (f: any) => log.opened.push(f.path) }), openLinkText: (l: string) => log.links.push(l),
			},
			...app,
		} as any,
		{ version: "test" } as any,
	);
	(window as any).pl = { plugin, files, log };
	plugin._loaded = true;
	await plugin.onload();
	return true;
};
