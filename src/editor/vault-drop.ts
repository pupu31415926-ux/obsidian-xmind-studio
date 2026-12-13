import { Notice } from "obsidian";
import { childList, newTopic } from "../model/tree";
import { t } from "../i18n";
import { asElement, cssEscape } from "./util";
import type { MindMapEditor, VaultDropItem } from "./editor";

/**
 * Drag & drop from Obsidian onto the map:
 *  - a note dropped on a topic links the topic to it (several notes become linked subtopics)
 *  - an image dropped on a topic is inserted into it
 *  - anything dropped on empty space becomes a floating topic linked to the file
 * Image files from the computer keep working as before.
 */

let dropTarget: string | null = null;

function markTarget(ed: MindMapEditor, id: string | null): void {
	if (dropTarget === id) return;
	if (dropTarget) ed.content.querySelector(`.xs-topic[data-id="${cssEscape(dropTarget)}"]`)?.removeClass("is-drop-target");
	dropTarget = id;
	if (id) ed.content.querySelector(`.xs-topic[data-id="${cssEscape(id)}"]`)?.addClass("is-drop-target");
}

export function onDragOver(ed: MindMapEditor, e: DragEvent): void {
	e.preventDefault();
	const topicEl = asElement(e.target)?.closest(".xs-topic") ?? null;
	markTarget(ed, topicEl?.getAttribute("data-id") ?? null);
	if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.files.length ? "copy" : "link";
}

export function onDragLeave(ed: MindMapEditor, e: DragEvent): void {
	if (e.relatedTarget && ed.canvas.contains(e.relatedTarget as Node)) return;
	markTarget(ed, null);
}

export async function onDrop(ed: MindMapEditor, e: DragEvent): Promise<void> {
	markTarget(ed, null);
	if (!ed.wb) return;
	const topicId = ed.hit(e.target).topic ?? null;
	const p = ed.toMap(e.clientX, e.clientY);
	// files from the computer
	const osFiles = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
	if (osFiles.length) {
		e.preventDefault();
		const id = topicId ?? ed.primary();
		if (!id) return;
		await ed.insertImageBytes(id, new Uint8Array(await osFiles[0].arrayBuffer()), osFiles[0].name);
		return;
	}
	e.preventDefault();
	let items: VaultDropItem[] = [];
	try {
		items = await ed.host.vaultDrop(e);
	} catch (err) {
		console.error("XMind Studio: drop failed", err);
	}
	if (!items.length) return;
	ed.focus();
	if (topicId) dropOnTopic(ed, topicId, items);
	else dropOnBlank(ed, p, items);
}

function dropOnTopic(ed: MindMapEditor, topicId: string, items: VaultDropItem[]): void {
	const single = items.length === 1 ? items[0] : null;
	if (single?.image) {
		void ed.insertImageBytes(topicId, single.image.bytes, single.image.name);
		return;
	}
	if (single) {
		ed.setLink(topicId, single.href);
		ed.select(topicId);
		new Notice(`${t().linkedTo} ${single.title}`);
		return;
	}
	// several files: one linked subtopic per file
	const created: string[] = [];
	ed.mutate(() => {
		const parent = ed.index().topic(topicId);
		if (!parent) return;
		const list = childList(parent, "attached");
		for (const it of items) {
			const child = newTopic(it.title);
			child.href = it.href;
			list.push(child);
			created.push(child.id);
		}
		if (parent.branch === "folded") delete parent.branch;
	});
	ed.sel = new Set(created);
	ed.paintSelection();
	ed.panel.refresh();
}

function dropOnBlank(ed: MindMapEditor, p: { x: number; y: number }, items: VaultDropItem[]): void {
	const created: string[] = [];
	ed.mutate(() => {
		const list = childList(ed.sheet.rootTopic, "detached");
		items.forEach((it, i) => {
			const topic = newTopic(it.title, { position: { x: Math.round(p.x), y: Math.round(p.y + i * 48) } });
			topic.href = it.href;
			list.push(topic);
			created.push(topic.id);
		});
	});
	ed.sel = new Set(created);
	ed.paintSelection();
	ed.panel.refresh();
}

/** Page preview when hovering the link icon of a topic. */
export function onHover(ed: MindMapEditor, e: MouseEvent): void {
	const icon = asElement(e.target)?.closest('[data-icon="link"]') ?? null;
	if (!icon) return;
	const id = icon.closest(".xs-topic")?.getAttribute("data-id");
	const href = id ? ed.index().topic(id)?.href : undefined;
	if (href) ed.host.hoverLink(e, icon as unknown as HTMLElement, href);
}
