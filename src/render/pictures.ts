import { bytesToDataUrl, mimeFor } from "../editor/export";

/*
 * Smaller copies of pictures. A photo has many times the pixels it is shown with; encoding it in full
 * for a preview of a few hundred pixels would stop the interface for a noticeable moment.
 */

/** Copies made before, by the picture they were made from; they go when the map is closed. */
const copies = new WeakMap<Uint8Array, Map<number, Promise<string>>>();

/** Pictures up to this size are used as they are. */
const SMALL_ENOUGH = 60_000;

/** A picture as a data URL with at most `edge` pixels on its longer side. */
export function shrunkPicture(bytes: Uint8Array, path: string, edge: number): Promise<string> {
	const known = copies.get(bytes) ?? new Map<number, Promise<string>>();
	copies.set(bytes, known);
	// only a few sizes, so nearly the same size is not made again
	const size = Math.min(2048, 2 ** Math.ceil(Math.log2(Math.max(64, edge))));
	let copy = known.get(size);
	if (!copy) known.set(size, (copy = shrink(bytes, mimeFor(path), size)));
	return copy;
}

async function shrink(bytes: Uint8Array, mime: string, edge: number): Promise<string> {
	const original = () => bytesToDataUrl(bytes, mime);
	// drawings stay sharp at any size
	if (bytes.length <= SMALL_ENOUGH || mime === "image/svg+xml") return original();
	let picture: ImageBitmap;
	try {
		picture = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
	} catch {
		return original();
	}
	const canvas = createEl("canvas");
	try {
		const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
		canvas.width = Math.max(1, Math.round(picture.width * scale));
		canvas.height = Math.max(1, Math.round(picture.height * scale));
		const c = canvas.getContext("2d");
		if (!c) return original();
		c.imageSmoothingQuality = "high";
		c.drawImage(picture, 0, 0, canvas.width, canvas.height);
		// only JPEG files are certain to have no transparent parts
		const url = canvas.toDataURL(mime === "image/jpeg" ? mime : "image/png", 0.85);
		return scale < 1 || url.length < bytes.length ? url : original();
	} finally {
		picture.close();
		releaseCanvas(canvas);
	}
}

/** Gives the memory of a canvas back right away (4 bytes per pixel; iOS is slow to do so by itself). */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
	canvas.width = canvas.height = 0;
}
