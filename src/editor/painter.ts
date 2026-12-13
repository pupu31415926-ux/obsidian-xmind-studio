import { Notice } from "obsidian";
import { newId } from "../model/tree";
import { t } from "../i18n";
import type { MindMapEditor } from "./editor";

/**
 * Format painter: copies the look of one topic (shape, colours, fonts, borders,
 * branch line) and applies it to others. A single click on the toolbar button paints
 * once; a double click keeps the painter on until Esc or a click on empty space.
 */

/** Copies the primary selected topic's style. Returns false when nothing is selected. */
export function copyStyle(ed: MindMapEditor, quiet = false): boolean {
	const id = ed.primary();
	const topic = id ? ed.index().topic(id) : undefined;
	if (!topic) return false;
	ed.styleClip = { ...(topic.style?.properties ?? {}) };
	if (!quiet) new Notice(t().styleCopied);
	return true;
}

/** Applies the copied style to the given topics (default: the selection). */
export function pasteStyle(ed: MindMapEditor, ids?: string[]): void {
	const clip = ed.styleClip;
	const targets = ids ?? [...ed.sel];
	if (!clip || !targets.length) return;
	ed.mutate(() => {
		const idx = ed.index();
		for (const id of targets) {
			const topic = idx.topic(id);
			if (!topic) continue;
			if (!Object.keys(clip).length) delete topic.style;
			else topic.style = { id: topic.style?.id ?? newId(), ...topic.style, properties: { ...clip } };
		}
	});
}

export function startPainter(ed: MindMapEditor): void {
	const now = performance.now();
	// second click shortly after the first: keep painting until cancelled
	if (ed.painter && now - ed.painter.started < 450) {
		ed.painter.sticky = true;
		ed.showHint(t().painterStickyHint);
		return;
	}
	if (ed.painter) {
		stopPainter(ed);
		return;
	}
	if (!copyStyle(ed, true)) {
		new Notice(t().painterSelectFirst);
		return;
	}
	ed.painter = { sticky: false, started: now };
	ed.canvas.addClass("is-painting");
	ed.toolButtons.painter?.addClass("is-active");
	ed.showHint(t().painterHint);
}

export function stopPainter(ed: MindMapEditor): void {
	if (!ed.painter) return;
	ed.painter = null;
	ed.canvas.removeClass("is-painting");
	ed.toolButtons.painter?.removeClass("is-active");
	ed.showHint(null);
}

/** Called on a left click while the painter is active. Returns true when the click was used. */
export function paintClick(ed: MindMapEditor, topicId: string | null): boolean {
	if (!ed.painter) return false;
	if (!topicId) {
		stopPainter(ed);
		return true;
	}
	pasteStyle(ed, [topicId]);
	ed.select(topicId);
	if (!ed.painter?.sticky) stopPainter(ed);
	return true;
}
