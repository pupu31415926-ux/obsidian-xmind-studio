export function svgToString(svg: SVGSVGElement): string {
	return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
}

/** Rasterises an SVG element to PNG bytes. maxDim limits the longest edge in pixels. */
export async function svgToPng(svg: SVGSVGElement, scale = 2, maxDim = 8000): Promise<Uint8Array> {
	const w = parseFloat(svg.getAttribute("width") ?? "800");
	const h = parseFloat(svg.getAttribute("height") ?? "600");
	let s = scale;
	if (Math.max(w, h) * s > maxDim) s = maxDim / Math.max(w, h);
	const text = svgToString(svg);
	const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
	const img = new Image();
	img.decoding = "async";
	await new Promise<void>((resolve, reject) => {
		img.onload = () => resolve();
		img.onerror = () => reject(new Error("Could not rasterise SVG"));
		img.src = url;
	});
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(w * s));
	canvas.height = Math.max(1, Math.round(h * s));
	const c = canvas.getContext("2d") as CanvasRenderingContext2D;
	c.drawImage(img, 0, 0, canvas.width, canvas.height);
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
	if (!blob) throw new Error("PNG encoding failed");
	return new Uint8Array(await blob.arrayBuffer());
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
