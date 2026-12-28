import { Notice } from "obsidian";
import type { XTopic } from "../model/types";
import { childList, newTopic, peekChildren } from "../model/tree";
import { insertAttached } from "./ops";
import { t } from "../i18n";
import { asElement } from "./util";
import type { MindMapEditor, VaultDropItem } from "./editor";

/**
 * Drag & drop from Obsidian onto the map:
 *  - a note dropped on a topic links the topic to it (several notes become linked subtopics)
 *  - an image dropped on a topic is inserted into it
 *  - anything dropped on empty space becomes a floating topic linked to the file
 * Image files from the computer keep working as before.
 */

/** The topic under the files being dragged, for each open map. */
const dropTargets = new WeakMap<MindMapEditor, Element>();

function markTarget(ed: MindMapEditor, el: Element | null): void {
	const old = dropTargets.get(ed);
	if (old === el) return;
	old?.removeClass("is-drop-target");
	if (el) dropTargets.set(ed, el);
	else dropTargets.delete(ed);
	el?.addClass("is-drop-target");
}

export function onDragOver(ed: MindMapEditor, e: DragEvent): void {
	e.preventDefault();
	markTarget(ed, asElement(e.target)?.closest(".xs-topic") ?? null);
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
	const [first, ...more] = osFiles;
	if (first) {
		e.preventDefault();
		const id = topicId ?? ed.primary();
		if (id && !more.length) await ed.insertImageBytes(id, new Uint8Array(await first.arrayBuffer()), first.name);
		else await dropPictures(ed, topicId, p, osFiles);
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

/** Several pictures at once, or one on empty space: a topic for each. */
async function dropPictures(ed: MindMapEditor, topicId: string | null, p: { x: number; y: number }, files: File[]): Promise<void> {
	const topics: XTopic[] = [];
	for (const f of files) topics.push(newTopic(f.name.replace(/\.[^.]*$/, ""), { image: await ed.addPicture(new Uint8Array(await f.arrayBuffer()), f.name) }));
	ed.mutate(() => {
		const parent = topicId ? ed.index().topic(topicId) : undefined;
		let { y } = p;
		for (const topic of topics) {
			if (parent) {
				insertAttached(parent, peekChildren(parent, "attached").length, topic);
				continue;
			}
			topic.position = { x: Math.round(p.x), y: Math.round(y) };
			childList(ed.sheet.rootTopic, "detached").push(topic);
			y += (topic.image?.height ?? 0) + 60;
		}
	});
	ed.sel = new Set(topics.map((x) => x.id));
	ed.paintSelection();
	ed.panel.refresh();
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
