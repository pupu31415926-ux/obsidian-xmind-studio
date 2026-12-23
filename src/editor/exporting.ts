import { Notice } from "obsidian";
import { layoutSheet } from "../render/layout";
import { buildStandaloneSvg } from "../render/renderer";
import { fmtT, t } from "../i18n";
import { sheetToMarkdown } from "./ops";
import { safeScale, svgToPng, svgToString } from "./export";
import { exportOptionsModal } from "./modals";
import type { XSheet } from "../model/types";
import type { MindMapEditor } from "./editor";

export interface ExportSettings {
	/** PNG pixel ratio (1–3). */
	scale: number;
	transparent: boolean;
	allSheets: boolean;
	collapsedBadges: boolean;
}

export const DEFAULT_EXPORT: ExportSettings = { scale: 2, transparent: false, allSheets: false, collapsedBadges: true };

export function buildExportSvg(ed: MindMapEditor, sheet: XSheet = ed.sheet, o: Partial<ExportSettings> = {}): SVGSVGElement {
	const layout = layoutSheet(sheet, { resolveImage: ed.resolveImageData, autoMaxWidth: ed.host.autoMaxWidth });
	return buildStandaloneSvg(layout, sheet, { transparent: o.transparent, collapsedBadges: o.collapsedBadges ?? true });
}

export function exportName(ed: MindMapEditor, ext: string, sheet: XSheet = ed.sheet): string {
	const base = ed.host.baseName();
	const suffix = ed.wb.sheets.length > 1 ? ` - ${sheet.title}` : "";
	return `${base}${suffix}.${ext}`.replace(/[\\/:*?"<>|]/g, "_");
}

/** Asks for export options (remembered between exports), then writes one file per sheet. */
async function exportImages(ed: MindMapEditor, format: "png" | "svg"): Promise<void> {
	const chosen = await exportOptionsModal(ed.host.app, format, ed.host.exportSettings(), ed.wb.sheets.length);
	if (!chosen) return;
	ed.host.setExportSettings(chosen);
	ed.commitEdit();
	const sheets = chosen.allSheets ? ed.wb.sheets : [ed.sheet];
	const files: { name: string; data: string | Uint8Array }[] = [];
	let smallest = 1;
	try {
		for (const sheet of sheets) {
			const svg = buildExportSvg(ed, sheet, chosen);
			const data = format === "png" ? await svgToPng(svg, chosen.scale) : svgToString(svg);
			if (format === "png") smallest = Math.min(smallest, safeScale(parseFloat(svg.getAttribute("width") ?? "1"), parseFloat(svg.getAttribute("height") ?? "1"), chosen.scale) / chosen.scale);
			files.push({ name: uniqueName(exportName(ed, format, sheet), files.map((f) => f.name)), data });
		}
	} catch (e) {
		console.error("XMind Studio: export failed", e);
		new Notice(t().exportFailed);
		return;
	}
	const paths = await ed.host.exportFiles(files);
	if (!paths?.length) return;
	new Notice(paths.length === 1 ? `${t().exported} ${paths[0]}` : `${t().exported} ${paths.length} ${t().filesWord}`);
	if (smallest < 0.995) new Notice(fmtT(t().exportReduced, { n: Math.round(smallest * 100) }), 10000);
}

/** "map - Plan.png", "map - Plan (2).png": sheets may share a title, their files must not. */
function uniqueName(name: string, taken: string[]): string {
	const used = new Set(taken.map((n) => n.toLowerCase()));
	const dot = name.lastIndexOf(".");
	let out = name;
	for (let i = 2; used.has(out.toLowerCase()); i++) out = `${name.slice(0, dot)} (${i})${name.slice(dot)}`;
	return out;
}

export async function exportPng(ed: MindMapEditor): Promise<void> {
	await exportImages(ed, "png");
}

export async function exportSvg(ed: MindMapEditor): Promise<void> {
	await exportImages(ed, "svg");
}

export async function exportMarkdown(ed: MindMapEditor): Promise<void> {
	await ed.host.createNote(
		exportName(ed, "md"),
		sheetToMarkdown(ed.sheet, (href, title) => ed.host.vaultLink?.(href, title) ?? null),
	);
}

export async function copyOutline(ed: MindMapEditor): Promise<void> {
	await navigator.clipboard.writeText(sheetToMarkdown(ed.sheet));
	new Notice(t().copied);
}

export async function thumbnail(ed: MindMapEditor): Promise<Uint8Array | null> {
	try {
		const layout = layoutSheet(ed.sheet, { resolveImage: ed.resolveImageData, autoMaxWidth: ed.host.autoMaxWidth });
		const b = layout.bounds;
		const estimate = Math.min(1, 800 / Math.max(b.x1 - b.x0, b.y1 - b.y0, 1));
		const svg = buildStandaloneSvg(layout, ed.sheet, { collapsedBadges: true, scale: estimate });
		const w = parseFloat(svg.getAttribute("width") ?? "1");
		const h = parseFloat(svg.getAttribute("height") ?? "1");
		return await svgToPng(svg, Math.min(1, 800 / Math.max(w, h)));
	} catch {
		return null;
	}
}
