import type { XNotes, XTopic } from "./types";
import { escapeHtml } from "./tree";

/*
 * Notes are edited as Markdown. XMind stores them as HTML (realHTML) plus a plain-text copy, so we
 * convert both ways. Markdown cannot express everything XMind can (colours, tables, sizes), hence:
 *  - a note that is not changed keeps its original HTML,
 *  - in a changed note, every paragraph that was not touched keeps its original HTML too,
 *  - characters that happen to look like Markdown ("2*3*4", "__init__") are escaped when the note is
 *    opened, so they are still the same characters after it is saved.
 */

/** Markdown for editing a topic's note. */
export function noteMarkdown(t: XTopic): string {
	const n = t.notes;
	if (!n) return "";
	const html = n.realHTML?.content;
	if (html?.trim()) return htmlToMarkdown(html);
	return n.plain?.content ?? "";
}

/** Plain text of notes that only have HTML; a layout asks for it every time a topic is drawn. */
const plainCache = new WeakMap<XNotes, { html: string; text: string }>();

/** Plain text of a note (tooltips, search, exports). */
export function notePlain(t: XTopic): string {
	const n = t.notes;
	if (!n) return "";
	if (n.plain?.content) return n.plain.content;
	const html = n.realHTML?.content;
	if (!html) return "";
	let known = plainCache.get(n);
	if (known?.html !== html) plainCache.set(n, (known = { html, text: markdownToPlain(htmlToMarkdown(html)) }));
	return known.text;
}

/** Stores a note edited as Markdown. Returns false when nothing changed. */
export function setNoteMarkdown(t: XTopic, md: string): boolean {
	if (md === noteMarkdown(t)) return false;
	if (!md.trim()) {
		delete t.notes;
		return true;
	}
	const html = t.notes?.realHTML?.content;
	const notes: XNotes = { plain: { content: markdownToPlain(md) }, realHTML: { content: html?.trim() ? mergeHtml(html, md) : markdownToHtml(md) } };
	// keep unknown extra fields, but drop XMind's rich-text "ops", which would now be stale
	for (const [k, v] of Object.entries(t.notes ?? {})) if (!["plain", "realHTML", "ops"].includes(k)) notes[k] = v;
	t.notes = notes;
	return true;
}

/* ---------------- inline Markdown ---------------- */

/** How the pieces of a line are written: as HTML, as plain text, or as the bare text a reader sees. */
interface InlineFormat {
	text(s: string): string;
	wrap(tag: "b" | "i" | "s" | "u" | "code", inner: string): string;
	link(inner: string, href: string): string;
	image(alt: string, src: string): string;
}

const HTML: InlineFormat = {
	text: escapeHtml,
	wrap: (tag, inner) => `<${tag}>${inner}</${tag}>`,
	link: (inner, href) => `<a href="${escapeHtml(href)}">${inner}</a>`,
	image: (alt, src) => `<img src="${escapeHtml(src)}"${alt ? ` alt="${escapeHtml(alt)}"` : ""}>`,
};
const PLAIN: InlineFormat = {
	text: (s) => s,
	wrap: (_tag, inner) => inner,
	link: (inner, href) => (inner === href ? inner : `${inner} (${href})`),
	image: (alt) => alt,
};
const VISIBLE: InlineFormat = { ...PLAIN, link: (inner) => inner, image: () => "" };

const ESCAPABLE = "\\\\`*_~[\\]()#<>!|";
/** Escaped characters, code, pictures and links: their insides are not formatted any further. */
const ATOM = new RegExp(`\\\\([${ESCAPABLE}])|\`([^\`]+)\`|!\\[([^\\]]*)\\]\\(([^)\\s]+)\\)|\\[((?:\\\\.|[^\\]\\\\])+)\\]\\(([^)\\s]+)\\)`, "g");
const EMPHASIS: [RegExp, "b" | "i" | "s" | "u", string][] = [
	[/<u>([\s\S]+?)<\/u>/g, "u", ""],
	[/\*\*((?:[^*]|\*(?!\*))+)\*\*/g, "b", ""],
	[/__([^_]+)__/g, "b", ""],
	[/(^|[^*])\*([^*\s][^*]*)\*/g, "i", "$1"],
	[/(^|[^\w])_([^_\s][^_]*)_/g, "i", "$1"],
	[/~~([^~]+)~~/g, "s", ""],
];

/** Stands for a finished piece: \uFDD0 and its number. Unicode reserves these characters for uses like this; no text has them. */
const PIECE = /(\uFDD0[\uFDE0-\uFDEF]+)/;

function inlineMd(s: string, f: InlineFormat): string {
	// finished pieces are taken out until everything around them is done
	const done: string[] = [];
	const keep = (x: string) => `\uFDD0${Array.from((done.push(x) - 1).toString(16), (d) => String.fromCharCode(0xfde0 + parseInt(d, 16))).join("")}`;
	const finished = (mark: string) => done[parseInt(Array.from(mark.slice(1), (d) => (d.charCodeAt(0) - 0xfde0).toString(16)).join(""), 16)];
	let out = s.replace(/[\uFDD0-\uFDEF]/g, "").replace(ATOM, (_all, esc?: string, code?: string, alt?: string, src?: string, label?: string, href?: string) => {
		if (esc !== undefined) return keep(f.text(esc));
		if (code !== undefined) return keep(f.wrap("code", f.text(code)));
		if (src !== undefined) return keep(f.image(alt ?? "", src));
		return keep(f.link(inlineMd(label ?? "", f), href ?? ""));
	});
	for (const [re, tag, before] of EMPHASIS) {
		out = out.replace(re, (...m: string[]) => {
			const [, first = "", second = ""] = m;
			const [open = "", close = ""] = f.wrap(tag, "\n").split("\n");
			return before ? `${first}${keep(open)}${second}${keep(close)}` : `${keep(open)}${first}${keep(close)}`;
		});
	}
	return out
		.split(PIECE)
		.map((x) => (x.startsWith("\uFDD0") ? finished(x) : f.text(x)))
		.join("");
}

/* ---------------- HTML → Markdown ---------------- */

const BLOCK = new Set(["DIV", "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "UL", "OL", "TABLE", "THEAD", "TBODY", "TFOOT", "TR"]);

/** A top-level piece of a note: its HTML and the Markdown lines shown for it. */
interface Chunk {
	html: string;
	lines: string[];
}

/** Lines of a fenced block are code: nothing in them is formatting. */
const isFence = (line: string) => /^\s*```/.test(line);

function escapeAll(s: string): string {
	return s.replace(new RegExp(`[${ESCAPABLE}]`, "g"), "\\$&");
}

class HtmlReader {
	private fenced = false;

	/** Markdown of a piece of text. `open` are the marks around it already; null leaves out all marks. */
	private inline(node: Node, esc: (s: string) => string, open: string | null = ""): string {
		if (node.nodeType === Node.TEXT_NODE) return esc((node.textContent ?? "").replace(/\u00a0/g, " ").replace(/[\r\n]+/g, " "));
		if (!isElement(node)) return "";
		const tag = node.tagName;
		if (tag === "BR") return "\n";
		if (tag === "IMG") {
			const src = node.getAttribute("src") ?? "";
			// embedded data would fill the editor; such a picture stays as long as its paragraph is not edited
			return src && !src.startsWith("data:") ? `![${(node.getAttribute("alt") ?? "").replace(/[[\]]/g, "")}](${src.replace(/[\s()]/g, encodeURIComponent)})` : "";
		}
		if (tag === "CODE") return `\`${node.textContent ?? ""}\``;
		const style = (node.getAttribute("style") ?? "").toLowerCase();
		const marks = ([
			["<u>", tag === "U" || /text-decoration[^;]*underline/.test(style)],
			["~~", ["S", "DEL", "STRIKE"].includes(tag) || /line-through/.test(style)],
			["*", tag === "I" || tag === "EM" || /font-style\s*:\s*italic/.test(style)],
			["**", tag === "B" || tag === "STRONG" || /font-weight\s*:\s*(bold|[6-9]00)/.test(style)],
		] as const).flatMap(([mark, on]) => (on && open !== null && !open.includes(`|${mark}|`) ? [mark] : []));
		let inner = Array.from(node.childNodes, (c) => this.inline(c, esc, open === null ? null : open + marks.map((m) => `|${m}|`).join(""))).join("");
		if (!inner.trim()) return inner;
		if (tag === "A") {
			const href = node.getAttribute("href") ?? "";
			return href && href !== node.textContent ? `[${inner}](${href.replace(/[\s()]/g, encodeURIComponent)})` : inner;
		}
		for (const mark of marks) {
			// Markdown wants the marks next to the text, not next to a space
			const start = inner.length - inner.trimStart().length;
			const end = inner.trimEnd().length;
			inner = inner.slice(0, start) + mark + inner.slice(start, end) + mark.replace("<", "</") + inner.slice(end);
		}
		return inner;
	}

	/** One line of text. Only what would otherwise be read as formatting is escaped. */
	private text(nodes: Node[]): string {
		const write = (esc: (s: string) => string, open?: null) => nodes.map((n) => this.inline(n, esc, open)).join("");
		const raw = write((s) => s);
		if (this.fenced || isFence(raw)) return raw;
		const seen = nodes.map((n) => visibleText(n)).join("");
		const reads = (md: string) => md.split("\n").map((l) => inlineMd(l, VISIBLE)).join("") === seen;
		// marks that touch each other cannot always be told apart: then the words matter more than their look
		const md = [raw, write((s) => (inlineMd(s, HTML) === escapeHtml(s) ? s : escapeAll(s))), write(escapeAll)].find(reads) ?? write(escapeAll, null);
		return md.replace(/^(\s*)(#{1,6}\s)/, "$1\\$2");
	}

	private push(out: string[], text: string): void {
		for (const part of text.split("\n")) {
			out.push(part.trimEnd());
			if (isFence(part)) this.fenced = !this.fenced;
		}
	}

	private listLines(list: Element, depth: number, out: string[]): void {
		let n = parseInt(list.getAttribute("start") ?? "", 10) || 1;
		for (const li of Array.from(list.children)) {
			if (li.tagName !== "LI") continue;
			const nested = Array.from(li.children).filter((c) => c.tagName === "UL" || c.tagName === "OL");
			const own = Array.from(li.childNodes).filter((c) => !nested.includes(c as Element));
			const bullet = list.tagName === "OL" ? `${n++}. ` : "- ";
			out.push(("  ".repeat(depth) + bullet + this.text(own).replace(/\n+/g, " ").trim()).trimEnd());
			for (const sub of nested) this.listLines(sub, depth + 1, out);
		}
	}

	/** Lines of a block element. */
	private block(el: Element, out: string[]): void {
		const tag = el.tagName;
		if (tag === "UL" || tag === "OL") this.listLines(el, 0, out);
		else if (/^H[1-6]$/.test(tag)) {
			// a heading is bold anyway
			const only = el.childNodes.length === 1 ? el.childNodes[0] : null;
			const inside = only && isElement(only) && ["B", "STRONG"].includes(only.tagName) ? only : el;
			const text = this.text(Array.from(inside.childNodes)).replace(/\s*\n\s*/g, " ").trim();
			out.push(`${"#".repeat(Number(tag[1]))} ${text}`);
		} else if (tag === "TR") {
			const cells = Array.from(el.children, (c) => this.text([c]).replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim());
			out.push(`| ${cells.join(" | ")} |`);
			if (el === el.closest("table")?.querySelector("tr")) out.push(`|${" --- |".repeat(cells.length)}`);
		} else if (Array.from(el.children).some((c) => BLOCK.has(c.tagName))) for (const c of this.chunks(el)) out.push(...c.lines);
		else {
			const text = this.text([el]);
			// a break at the very end (also the only one of an empty line) does not start a new line
			this.push(out, text.replace(/\n$/, ""));
		}
	}

	/** The pieces directly inside an element; text between two blocks is one piece. */
	chunks(parent: Element): Chunk[] {
		const out: Chunk[] = [];
		let run: Node[] = [];
		const flush = () => {
			const nodes = run;
			run = [];
			const lines: string[] = [];
			const text = nodes.length ? this.text(nodes) : "";
			if (!text.trim() && !text.includes("\n") && !nodes.some((n) => isElement(n))) return;
			this.push(lines, text.replace(/\n$/, ""));
			out.push({ html: nodes.map(serialize).join(""), lines });
		};
		for (const node of Array.from(parent.childNodes)) {
			if (!isElement(node) || !BLOCK.has(node.tagName)) {
				run.push(node);
				continue;
			}
			flush();
			const lines: string[] = [];
			this.block(node, lines);
			out.push({ html: node.outerHTML, lines });
		}
		flush();
		return out;
	}
}

/** Text of a node as `inline` sees it, without any formatting. */
function visibleText(node: Node): string {
	return (node.textContent ?? "").replace(/\u00a0/g, " ").replace(/[\r\n]+/g, " ");
}

function serialize(n: Node): string {
	return isElement(n) ? n.outerHTML : escapeHtml(n.textContent ?? "");
}

function readHtml(html: string): Chunk[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const chunks = new HtmlReader().chunks(doc.body);
	// empty lines around the note are not shown
	const blank = (c: Chunk | undefined) => !!c && !c.html.includes("<img") && c.lines.every((l) => !l.trim());
	while (blank(chunks[0])) chunks.shift();
	while (blank(chunks[chunks.length - 1])) chunks.pop();
	return chunks;
}

export function htmlToMarkdown(html: string): string {
	return readHtml(html).flatMap((c) => c.lines).join("\n");
}

/** The HTML of an edited note: pieces whose lines are all still there keep their HTML, the rest is written anew. */
function mergeHtml(html: string, md: string): string {
	const lines = md.replace(/\r\n?/g, "\n").split("\n");
	const fenced = fenceMap(lines);
	const out: string[] = [];
	let from = 0;
	const write = (to: number) => {
		if (to > from) out.push(linesToHtml(lines.slice(from, to), fenced.slice(from, to)));
	};
	for (const { chunk, at } of keptChunks(readHtml(html), lines)) {
		write(at);
		out.push(chunk.html);
		from = at + chunk.lines.length;
	}
	write(lines.length);
	return out.join("");
}

/** A piece of the old note and the line of the new one where it is found again. */
interface Kept {
	chunk: Chunk;
	at: number;
}

const foundAt = (chunk: Chunk, lines: string[], at: number) => at >= 0 && at + chunk.lines.length <= lines.length && chunk.lines.every((l, k) => l === lines[at + k]);

/** The pieces that are found unchanged and in order in the new lines: as many lines as possible. */
function keptChunks(chunks: Chunk[], lines: string[]): Kept[] {
	// an edit usually touches one place: what is the same before and after it needs no search
	const head: Kept[] = [];
	const tail: Kept[] = [];
	const middle = [...chunks];
	let top = 0;
	for (let c = middle[0]; c && foundAt(c, lines, top); c = middle[0]) {
		head.push({ chunk: c, at: top });
		top += c.lines.length;
		middle.shift();
	}
	let end = lines.length;
	for (let c = middle[middle.length - 1]; c && end - c.lines.length >= top && foundAt(c, lines, end - c.lines.length); c = middle[middle.length - 1]) {
		end -= c.lines.length;
		tail.unshift({ chunk: c, at: end });
		middle.pop();
	}
	const between = middle.length * (end - top) < 4_000_000 ? longestMatch(middle, lines.slice(top, end)).map((k) => ({ ...k, at: k.at + top })) : [];
	return [...head, ...between, ...tail];
}

function longestMatch(chunks: Chunk[], lines: string[]): Kept[] {
	const width = lines.length + 1;
	// most lines that can be kept from piece i and line j on
	const best = new Uint32Array((chunks.length + 1) * width);
	const from = (i: number, j: number) => best[i * width + j] ?? 0;
	const keeping = (c: Chunk, i: number, j: number) => (c.lines.length && foundAt(c, lines, j) ? c.lines.length + from(i + 1, j + c.lines.length) : 0);
	for (const [i, c] of [...chunks.entries()].reverse()) {
		for (let j = lines.length; j >= 0; j--) best[i * width + j] = Math.max(from(i + 1, j), j < lines.length ? from(i, j + 1) : 0, keeping(c, i, j));
	}
	const out: Kept[] = [];
	let j = 0;
	for (const [i, chunk] of chunks.entries()) {
		if (from(i, j) === from(i + 1, j)) continue; // nothing is lost without this piece
		while (from(i, j) === from(i, j + 1)) j++;
		if (from(i, j) !== keeping(chunk, i, j)) continue;
		out.push({ chunk, at: j });
		j += chunk.lines.length;
	}
	return out;
}

/* ---------------- Markdown → HTML / plain ---------------- */

/** For every line whether it belongs to a fenced block (the fences included). */
function fenceMap(lines: string[]): boolean[] {
	let open = false;
	return lines.map((l) => {
		if (!isFence(l)) return open;
		open = !open;
		return true;
	});
}

export function markdownToHtml(md: string): string {
	const lines = md.replace(/\r\n?/g, "\n").split("\n");
	return linesToHtml(lines, fenceMap(lines));
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;

function linesToHtml(lines: string[], fenced: boolean[]): string {
	const out: string[] = [];
	const stack: { type: "ul" | "ol"; indent: number }[] = [];
	const closeTo = (indent: number) => {
		for (let top = stack[stack.length - 1]; top && top.indent >= indent; top = stack[stack.length - 1]) {
			out.push(`</li></${top.type}>`);
			stack.pop();
		}
	};
	const openList = (type: "ul" | "ol", indent: number, marker: string) => {
		const start = parseInt(marker, 10);
		out.push(type === "ol" && start !== 1 ? `<ol start="${start}"><li>` : `<${type}><li>`);
		stack.push({ type, indent });
	};
	lines.forEach((raw, i) => {
		if (fenced[i]) {
			closeTo(-1);
			const pad = raw.length - raw.trimStart().length;
			out.push(raw ? `<div>${"&nbsp;".repeat(pad)}${escapeHtml(raw.trimStart())}</div>` : "<div><br></div>");
			return;
		}
		const m = LIST_ITEM.exec(raw);
		if (m) {
			const [, space = "", marker = "", text = ""] = m;
			const indent = space.replace(/\t/g, "  ").length;
			const type = /\d/.test(marker) ? "ol" : "ul";
			closeTo(indent + 1);
			const cur = stack[stack.length - 1];
			if (!cur || indent > cur.indent) openList(type, indent, marker);
			else if (cur.type === type) out.push("</li><li>");
			else {
				closeTo(indent);
				openList(type, indent, marker);
			}
			out.push(inlineMd(text, HTML));
			return;
		}
		closeTo(-1);
		const [, marks = "", heading = ""] = HEADING.exec(raw) ?? [];
		if (marks) out.push(`<h${marks.length}><b>${inlineMd(heading, HTML)}</b></h${marks.length}>`);
		else if (!raw.trim()) out.push("<div><br></div>");
		else out.push(`<div>${inlineMd(raw, HTML)}</div>`);
	});
	closeTo(-1);
	return out.join("");
}

export function markdownToPlain(md: string): string {
	const lines = md.replace(/\r\n?/g, "\n").split("\n");
	const fenced = fenceMap(lines);
	return lines.map((l, i) => (fenced[i] ? l : inlineMd(l.replace(/^#{1,6}\s+/, ""), PLAIN))).join("\n");
}

/** Element check that also works for nodes from other windows / parsed documents. */
function isElement(n: Node): n is Element {
	return n.nodeType === 1;
}
