/**
 * A short text that stands for the content of a file, to notice whether it changed. Keeping the
 * content itself for that would hold every picture of an open map in memory twice.
 */
export async function fingerprint(data: ArrayBuffer): Promise<string> {
	const { byteLength } = data;
	try {
		const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
		return `${byteLength}:${Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")}`;
	} catch {
		// not available outside of secure contexts
		let a = 0xdeadbeef;
		let b = 0x41c6ce57;
		for (const byte of new Uint8Array(data)) {
			a = Math.imul(a ^ byte, 2654435761);
			b = Math.imul(b ^ byte, 1597334677);
		}
		return `${byteLength}:${a >>> 0}:${b >>> 0}`;
	}
}
