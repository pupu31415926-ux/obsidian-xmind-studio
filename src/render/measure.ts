/*
 * Measuring and wrapping text. This is by far the slowest part of laying out a map, so everything
 * here is built to ask the browser as rarely as possible.
 */

export const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", Helvetica, Arial, sans-serif';

let context: CanvasRenderingContext2D | null = null;
let contextFont = "";

/** Width of a line of text in pixels. */
export function measure(text: string, font: string): number {
	if (!context) {
		context = createEl("canvas").getContext("2d");
		if (!context) throw new Error("Canvas 2D is not available");
	}
	if (font !== contextFont) {
		context.font = font;
		contextFont = font;
	}
	return context.measureText(text).width;
}

const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;

/** Punctuation that must not start a line (closing) or end one (opening) in CJK text. */
const NO_LINE_START = /^[、。，．：；！？）］｝〉》」』】〕〗’”…—～·,.:;!?)\]}%‰°]$/;
const NO_LINE_END = /[（［｛〈《「『【〔〖‘“([{]$/;

/** Splits text where a line may break: into words (with the space behind them) and single CJK characters. */
function breakable(para: string): string[] {
	const tokens: string[] = [];
	let buf = "";
	for (const ch of para) {
		const cjk = CJK.test(ch);
		if (cjk && buf) {
			tokens.push(buf);
			buf = "";
		}
		// keep punctuation with the character or word it belongs to
		const prev = buf ? "" : tokens[tokens.length - 1] ?? "";
		const glue = !!prev && prev.length < 40 && !prev.endsWith(" ");
		if (glue && ch !== " " && NO_LINE_END.test(prev)) {
			tokens.pop();
			if (cjk) tokens.push(prev + ch);
			else buf = prev + ch;
		} else if (glue && NO_LINE_START.test(ch)) {
			tokens[tokens.length - 1] = prev + ch;
		} else if (cjk) {
			tokens.push(ch);
		} else if (ch === " ") {
			tokens.push(buf + ch);
			buf = "";
		} else buf += ch;
	}
	if (buf) tokens.push(buf);
	return tokens;
}

/**
 * The largest n in [0, max] for which fits(n) holds, given that fits(0) does and that nothing fits
 * any more after the first n that does not. Starts looking at `guess`.
 */
function largest(max: number, guess: number, fits: (n: number) => boolean): number {
	let lo = 0;
	let hi = max + 1;
	let probe = Math.max(1, Math.min(max, guess));
	for (let step = 1; hi - lo > 1; step *= 2) {
		if (fits(probe)) lo = probe;
		else hi = probe;
		// widen the search around the guess first, then halve what is left
		const next = lo === probe ? probe + step : probe - step;
		probe = next > lo && next < hi ? next : (lo + hi) >> 1;
	}
	return lo;
}

export function wrapText(text: string, font: string, maxW: number): string[] {
	const out: string[] = [];
	const fits = (line: string) => measure(line.trimEnd(), font) <= maxW;
	for (const para of (text || "").split(/\r?\n/)) {
		const width = measure(para, font);
		if (width <= maxW) {
			out.push(para);
			continue;
		}
		const tokens = breakable(para);
		const perChar = width / para.length;
		// tokens that probably fit into the given width
		const guess = (from: number, room: number) => {
			let n = 0;
			for (let w = 0; from + n < tokens.length && w < room; n++) w += (tokens[from + n]?.length ?? 0) * perChar;
			return n;
		};
		let line = "";
		for (let i = 0; i < tokens.length; ) {
			const rest = tokens.length - i;
			const n = largest(rest, guess(i, maxW - line.length * perChar), (k) => fits(line + tokens.slice(i, i + k).join("")));
			line += tokens.slice(i, i + n).join("");
			i += n;
			if (i >= tokens.length) break;
			if (line) out.push(line.trimEnd());
			line = tokens[i++]?.trimStart() ?? "";
			// a single word wider than the topic (a long URL): break inside it
			while (line.length > 1 && !fits(line)) {
				const cut = cutAt(line, 1 + largest(line.length - 1, Math.floor(maxW / perChar) - 1, (k) => measure(line.slice(0, k + 1), font) <= maxW));
				if (cut >= line.length) break;
				out.push(line.slice(0, cut));
				line = line.slice(cut);
			}
		}
		out.push(line.trimEnd());
	}
	return out;
}

/** Moves a cut so that it does not split an emoji. */
function cutAt(word: string, at: number): number {
	const c = word.charCodeAt(at - 1);
	return c >= 0xd800 && c <= 0xdbff ? (at > 1 ? at - 1 : 2) : at;
}

/** A wrapped text with the width of each line. */
export interface TextBlock {
	readonly lines: readonly string[];
	readonly widths: readonly number[];
	/** Width of the widest line. */
	readonly width: number;
}

/**
 * Texts laid out before, by font, limit and text: between two layouts almost no title changes.
 * Two generations: when the young one is full, the old one goes, so a map of any size keeps the
 * texts it uses and the cache never grows without bound.
 */
const GENERATION = 12_000;
let young = new Map<string, TextBlock>();
let old = new Map<string, TextBlock>();

export function textBlock(text: string, font: string, maxW: number): TextBlock {
	const key = `${maxW}\u0000${font}\u0000${text}`;
	let b = young.get(key);
	if (b) return b;
	b = old.get(key);
	if (!b) {
		const lines = wrapText(text, font, maxW);
		const widths = lines.map((l) => measure(l, font));
		b = { lines, widths, width: widths.reduce((a, w) => Math.max(a, w), 0) };
	}
	if (young.size >= GENERATION) {
		old = young;
		young = new Map();
	}
	young.set(key, b);
	return b;
}
