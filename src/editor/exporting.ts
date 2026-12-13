import { Notice } from "obsidian";
import { layoutSheet } from "../render/layout";
import { buildStandaloneSvg } from "../render/renderer";
import { t } from "../i18n";
import { sheetToMarkdown } from "./ops";
import { svgToPng, svgToString } from "./export";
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
	try {
		for (const sheet of sheets) {
			const svg = buildExportSvg(ed, sheet, chosen);
			const data = format === "png" ? await svgToPng(svg, chosen.scale) : svgToString(svg);
			files.push({ name: exportName(ed, format, sheet), data });
		}
	} catch (e) {
		console.error("XMind Studio: export failed", e);
		new Notice(t().exportFailed);
		return;
	}
	const paths = await ed.host.exportFiles(files);
	if (!paths?.length) return;
	new Notice(paths.length === 1 ? `${t().exported} ${paths[0]}` : `${t().exported} ${paths.length} ${t().filesWord}`);
}

export async function exportPng(ed: MindMapEditor): Promise<void> {
	await exportImages(ed, "png");
}

export async function exportSvg(ed: MindMapEditor): Promise<void> {
	await exportImages(ed, "svg");
}

export async function exportMarkdown(ed: MindMapEditor): Promise<void> {
	await ed.host.createNote(exportName(ed, "md"), sheetToMarkdown(ed.sheet));
}

export async function copyOutline(ed: MindMapEditor): Promise<void> {
	await navigator.clipboard.writeText(sheetToMarkdown(ed.sheet));
	new Notice(t().copied);
}

export async function thumbnail(ed: MindMapEditor): Promise<Uint8Array | null> {
	try {
		const svg = buildExportSvg(ed);
		const w = parseFloat(svg.getAttribute("width") ?? "1");
		const h = parseFloat(svg.getAttribute("height") ?? "1");
		return await svgToPng(svg, Math.min(1, 800 / Math.max(w, h)), 1600);
	} catch {
		return null;
	}
}
