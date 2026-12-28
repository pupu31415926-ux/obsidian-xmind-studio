import { Platform } from "obsidian";

export function svgToString(svg: SVGSVGElement): string {
	return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
}

/**
 * Largest scale up to `wanted` at which a w × h picture still fits into a canvas. Chromium allows
 * 16384 px per edge; the pixel count is limited too because every pixel takes 4 bytes of memory
 * (phones and tablets, iOS above all, refuse much smaller canvases).
 */
export function safeScale(w: number, h: number, wanted: number): number {
	const edge = Platform.isMobile ? 8192 : 16384;
	const area = Platform.isMobile ? 16_000_000 : 64_000_000;
	return Math.min(wanted, edge / Math.max(w, h, 1), Math.sqrt(area / Math.max(w * h, 1)));
}

/** Rasterises an SVG element to PNG bytes. */
export async function svgToPng(svg: SVGSVGElement, scale = 2): Promise<Uint8Array> {
	const w = parseFloat(svg.getAttribute("width") ?? "800");
	const h = parseFloat(svg.getAttribute("height") ?? "600");
	const s = safeScale(w, h, scale);
	const text = svgToString(svg);
	const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
	const img = new Image();
	img.decoding = "async";
	await new Promise<void>((resolve, reject) => {
		img.onload = () => resolve();
		img.onerror = () => reject(new Error("Could not rasterise SVG"));
		img.src = url;
	});
	const canvas = createEl("canvas");
	try {
		canvas.width = Math.max(1, Math.round(w * s));
		canvas.height = Math.max(1, Math.round(h * s));
		const c = canvas.getContext("2d");
		if (!c) throw new Error("Canvas 2D is not available");
		c.drawImage(img, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		if (!blob) throw new Error("PNG encoding failed");
		return new Uint8Array(await blob.arrayBuffer());
	} finally {
		// a large export holds a quarter of a gigabyte
		canvas.width = canvas.height = 0;
	}
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
	let bin = "";
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return `data:${mime};base64,${btoa(bin)}`;
}

export function mimeFor(path: string): string {
	const ext = path.split(".").pop()?.toLowerCase() ?? "";
	return (
		{
			png: "image/png",
			jpg: "image/jpeg",
			jpeg: "image/jpeg",
			gif: "image/gif",
			webp: "image/webp",
			svg: "image/svg+xml",
			bmp: "image/bmp",
		} as Record<string, string>
	)[ext] ?? "application/octet-stream";
}
