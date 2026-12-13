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
		saveSettings: async () => {},
		writeCopy: async (_src: any, data: ArrayBuffer, suffix: string) => {
			fs.copies.push(suffix);
			fs["copy:" + suffix] = data;
			return `m (${suffix}).xmind`;
		},
	};
	const view = new XMindView({ app: { vault } } as any, plugin);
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
