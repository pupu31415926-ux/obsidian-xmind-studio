import { Menu, setIcon } from "obsidian";

export const EASE = "cubic-bezier(0.22, 0.8, 0.24, 1)";
export const SUPPORTS_D = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("d", 'path("M0 0")');
export const DOUBLE_MS = 420;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;


export function isInput(target: EventTarget | null): boolean {
	const el = asElement(target) as HTMLElement | null;
	return !!el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable);
}

export function isDarkColor(c: string): boolean {
	const m = /^#([0-9a-f]{6})$/i.exec(c);
	if (!m) return false;
	const v = parseInt(m[1], 16);
	const r = (v >> 16) & 255;
	const g = (v >> 8) & 255;
	const b = v & 255;
	return r * 0.299 + g * 0.587 + b * 0.114 < 110;
}

export function setIconFallback(el: HTMLElement, icons: string[], label: string): void {
	for (const name of icons) {
		el.empty();
		setIcon(el, name);
		if (el.querySelector("svg")) return;
	}
	el.setText(label.slice(0, 1));
}

export async function imageSize(bytes: Uint8Array, mime: string): Promise<{ w: number; h: number }> {
	const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
	try {
		const img = new Image();
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new Error("bad image"));
			img.src = url;
		});
		return { w: img.naturalWidth || 160, h: img.naturalHeight || 120 };
	} catch {
		return { w: 160, h: 120 };
	} finally {
		URL.revokeObjectURL(url);
	}
}


export function commands(d: string): string {
	return d.replace(/[^A-Za-z]/g, "");
}

export function cssEscape(s: string): string {
	return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&");
}

export function showMenu(m: Menu, at: MouseEvent | { x: number; y: number }, doc?: Document): void {
	// not instanceof: events of a pop-out window come from another MouseEvent class
	if ("preventDefault" in at) m.showAtMouseEvent(at);
	else m.showAtPosition(at, doc);
}

export function collapsePath(d: string): string {
	const re = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
	const nums = d.match(re);
	if (!nums || nums.length < 2) return d;
	let i = 0;
	return d.replace(re, () => (i++ % 2 === 0 ? nums[0] : nums[1]));
}

export function mod(a: number, n: number): number {
	return ((a % n) + n) % n;
}

/** Grid spacing on screen: keeps dots between ~14 and ~44 px apart at any zoom. */
export function gridSize(k: number): number {
	if (!isFinite(k) || k <= 0) return 24;
	let s = 24 * k;
	while (s < 14) s *= 2;
	while (s > 44) s /= 2;
	return s;
}

export function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

/** The event target as an Element (cross-window safe), or null. */
export function asElement(t: EventTarget | null): Element | null {
	return t && (t as Node).nodeType === 1 ? (t as Element) : null;
}
