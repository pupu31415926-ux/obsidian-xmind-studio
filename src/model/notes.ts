import type { XNotes, XTopic } from "./types";
import { escapeHtml } from "./tree";

/*
 * Notes are edited as Markdown. XMind stores them as HTML (realHTML) plus a plain-text copy,
 * so we convert both ways. A note the user did not change keeps its original HTML untouched,
 * which preserves formatting we cannot express in Markdown.
 */

/** Markdown for editing a topic's note. */
export function noteMarkdown(t: XTopic): string {
	const n = t.notes;
	if (!n) return "";
	const html = n.realHTML?.content;
	if (html && html.trim()) return htmlToMarkdown(html);
	return n.plain?.content ?? "";
}

/** Plain text of a note (tooltips, exports). */
export function notePlain(t: XTopic): string {
	const n = t.notes;
	if (!n) return "";
	if (n.plain?.content) return n.plain.content;
	const html = n.realHTML?.content;
	return html ? markdownToPlain(htmlToMarkdown(html)) : "";
}

/** Stores a note edited as Markdown. Returns false when nothing changed. */
export function setNoteMarkdown(t: XTopic, md: string): boolean {
	const before = noteMarkdown(t);
	if (md === before) return false;
	if (!md.trim()) {
		delete t.notes;
		return true;
	}
	const notes: XNotes = { plain: { content: markdownToPlain(md) }, realHTML: { content: markdownToHtml(md) } };
	// keep unknown extra fields, but drop XMind's rich-text "ops", which would now be stale
	if (t.notes) {
		for (const [k, v] of Object.entries(t.notes)) if (!["plain", "realHTML", "ops"].includes(k)) notes[k] = v;
	}
	t.notes = notes;
	return true;
}

/* ---------------- HTML → Markdown ---------------- */

export function htmlToMarkdown(html: string): string {
	const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
	const out: string[] = [];
	let line = "";
	const flush = (force = false) => {
		if (line || force) out.push(line.replace(/\s+$/, ""));
		line = "";
	};
	const BLOCK = new Set(["DIV", "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "UL", "OL", "TABLE", "TR"]);

	const inline = (node: Node): string => {
		if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\u00a0/g, " ").replace(/[\r\n]+/g, " ");
		if (!isElement(node)) return "";
		const tag = node.tagName;
		if (tag === "BR") return "\n";
		let inner = Array.from(node.childNodes).map(inline).join("");
		const style = (node.getAttribute("style") ?? "").toLowerCase();
		const bold = tag === "B" || tag === "STRONG" || /font-weight\s*:\s*(bold|[6-9]00)/.test(style);
		const italic = tag === "I" || tag === "EM" || /font-style\s*:\s*italic/.test(style);
		const strike = tag === "S" || tag === "DEL" || tag === "STRIKE" || /line-through/.test(style);
		const under = tag === "U" || /text-decoration[^;]*underline/.test(style);
		if (!inner.trim()) return inner;
		const wrap = (mark: string) => {
			const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) as RegExpExecArray;
			inner = `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
		};
		if (tag === "CODE") return "`" + inner + "`";
		if (tag === "A") {
			const href = node.getAttribute("href") ?? "";
			return href && href !== inner ? `[${inner}](${href})` : inner;
		}
		if (under) inner = `<u>${inner}</u>`;
		if (strike) wrap("~~");
		if (italic) wrap("*");
		if (bold) wrap("**");
		return inner;
	};

	const block = (node: Node, listPrefix: string[] = []): void => {
		if (!isElement(node)) {
			line += inline(node);
			return;
		}
		const tag = node.tagName;
		if (tag === "UL" || tag === "OL") {
			flush();
			let n = 1;
			for (const li of Array.from(node.children)) {
				if (li.tagName !== "LI") continue;
				const indent = "  ".repeat(listPrefix.length);
				const bullet = tag === "OL" ? `${n++}. ` : "- ";
				line = indent + bullet;
				for (const c of Array.from(li.childNodes)) {
					if (isElement(c) && (c.tagName === "UL" || c.tagName === "OL")) block(c, [...listPrefix, bullet]);
					else if (isElement(c) && BLOCK.has(c.tagName)) line += inline(c);
					else line += inline(c);
				}
				flush();
			}
			return;
		}
		if (/^H[1-6]$/.test(tag)) {
			flush();
			line = "#".repeat(parseInt(tag[1], 10)) + " " + inline(node).trim();
			flush();
			return;
		}
		if (BLOCK.has(tag)) {
			flush();
			const hasBlockChild = Array.from(node.children).some((c) => BLOCK.has(c.tagName));
			if (hasBlockChild) for (const c of Array.from(node.childNodes)) block(c, listPrefix);
			else {
				const text = inline(node);
				if (!text.trim() && node.querySelector("br")) out.push("");
				else for (const part of text.split("\n")) {
					line = part;
					flush(true);
				}
			}
			line = "";
			return;
		}
		line += inline(node);
	};

	for (const c of Array.from(doc.body.childNodes)) block(c);
	flush();
	// collapse more than one empty line
	return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* ---------------- Markdown → HTML / plain ---------------- */

function inlineMd(s: string): string {
	let h = escapeHtml(s);
	h = h.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, "<u>$1</u>");
	h = h.replace(/`([^`]+)`/g, "<code>$1</code>");
	h = h.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
	h = h.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
	h = h.replace(/__([^_]+)__/g, "<b>$1</b>");
	h = h.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
	h = h.replace(/(^|[^\w])_([^_\s][^_]*)_/g, "$1<i>$2</i>");
	h = h.replace(/~~([^~]+)~~/g, "<s>$1</s>");
	return h;
}

export function markdownToHtml(md: string): string {
	const lines = md.replace(/\r\n?/g, "\n").split("\n");
	const out: string[] = [];
	const stack: { type: "ul" | "ol"; indent: number }[] = [];
	const closeTo = (indent: number) => {
		while (stack.length && stack[stack.length - 1].indent >= indent) out.push(`</li></${(stack.pop() as { type: string }).type}>`);
	};
	for (const raw of lines) {
		const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
		if (m) {
			const indent = m[1].replace(/\t/g, "  ").length;
			const type = /\d/.test(m[2]) ? "ol" : "ul";
			const top = stack[stack.length - 1];
			if (!top || indent > top.indent) {
				out.push(`<${type}><li>`);
				stack.push({ type, indent });
			} else {
				closeTo(indent + 1);
				const cur = stack[stack.length - 1];
				if (cur && cur.indent === indent && cur.type === type) out.push("</li><li>");
				else {
					if (cur && cur.indent === indent) out.push(`</li></${(stack.pop() as { type: string }).type}>`);
					out.push(`<${type}><li>`);
					stack.push({ type, indent });
				}
			}
			out.push(inlineMd(m[3]));
			continue;
		}
		closeTo(-1);
		const h = /^(#{1,6})\s+(.*)$/.exec(raw);
		if (h) out.push(`<div><b>${inlineMd(h[2])}</b></div>`);
		else if (!raw.trim()) out.push("<div><br></div>");
		else out.push(`<div>${inlineMd(raw)}</div>`);
	}
	closeTo(-1);
	return out.join("");
}

export function markdownToPlain(md: string): string {
	return md
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((l) =>
			l
				.replace(/^#{1,6}\s+/, "")
				.replace(/<\/?u>/g, "")
				.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)")
				.replace(/\*\*([^*]+)\*\*/g, "$1")
				.replace(/__([^_]+)__/g, "$1")
				.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1$2")
				.replace(/~~([^~]+)~~/g, "$1")
				.replace(/`([^`]+)`/g, "$1"),
		)
		.join("\n");
}

/** Element check that also works for nodes from other windows / parsed documents. */
function isElement(n: Node): n is Element {
	return n.nodeType === 1;
}
