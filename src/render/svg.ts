export const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl<K extends keyof SVGElementTagNameMap>(
	tag: K,
	attrs: Record<string, string | number | undefined> = {},
	parent?: Element,
): SVGElementTagNameMap[K] {
	const el = activeDocument.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === undefined) continue;
		el.setAttribute(k, String(v));
	}
	if (parent) parent.appendChild(el);
	return el;
}

export function fmt(n: number): string {
	return (Math.round(n * 100) / 100).toString();
}
