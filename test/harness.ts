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
	exportFile: async (n) => n,
	createNote: async () => {},
	baseName: () => "test",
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
	const wb = createWorkbook("Stewart 平台论文", "Sheet 1");
	const s = wb.sheets[0];
	const a = T("动力学建模", { markers: [{ markerId: "priority-1" }], notes: { plain: { content: "Newton-Euler 方法\n考虑支链质量" } } }, [
		T("运动学逆解"), T("雅可比矩阵", { labels: ["核心", "公式"] }), T("支链惯性"),
	]);
	const b = T("复合控制", { markers: [{ markerId: "task-half" }] }, [T("PID + 前馈"), T("自适应鲁棒控制", { href: "https://example.com" }), T("扰动观测器")]);
	const c = T("微振动", {}, [T("隔振频带"), T("传递率")]);
	const d = T("热变形", { markers: [{ markerId: "flag-red" }, { markerId: "star-yellow" }] }, [T("温度场"), T("补偿模型 with a fairly long title that should wrap onto multiple lines")]);
	const e = T("实验验证", { branch: "folded" }, [T("平台搭建"), T("对比实验")]);
	const sum = T("建模部分");
	c.boundaries = [{ id: "bd1", range: "(0,1)", title: "环境扰动" }];
	b.summaries = [{ id: "sm1", range: "(0,2)", topicId: sum.id }];
	b.children.summary = [sum];
	s.rootTopic.children = { attached: [a, b, c, d, e], detached: [T("待讨论问题", { position: { x: 380, y: -260 } })] };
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
