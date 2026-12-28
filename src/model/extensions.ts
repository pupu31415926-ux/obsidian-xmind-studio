import type { XExtension } from "./types";

/*
 * XMind keeps extra options of a sheet or topic in "extensions": a provider with a list of
 * { name, content } pairs. The content of other providers can be anything and is never touched.
 */

interface Entry {
	name: string;
	content: string;
}

function entries(ext: XExtension | undefined): Entry[] {
	if (!Array.isArray(ext?.content)) return [];
	return (ext.content as unknown[]).filter((c): c is Entry => !!c && typeof c === "object" && typeof (c as Partial<Entry>).name === "string");
}

export function extensionValue(owner: { extensions?: XExtension[] }, provider: string, name: string): string | undefined {
	const content: unknown = entries(owner.extensions?.find((e) => e.provider === provider)).find((c) => c.name === name)?.content;
	return typeof content === "string" ? content : typeof content === "number" ? String(content) : undefined;
}

/** Sets an option; null removes it, and the provider with it when nothing else is left. */
export function setExtensionValue(owner: { extensions?: XExtension[] }, provider: string, name: string, value: string | null): void {
	const list = owner.extensions ?? [];
	const ext = list.find((e) => e.provider === provider) ?? { provider };
	const content = entries(ext).filter((c) => c.name !== name);
	if (value !== null) content.push({ name, content: value });
	ext.content = content;
	const rest = list.filter((e) => e !== ext);
	const now = content.length ? (list.includes(ext) ? list : [...list, ext]) : rest;
	if (now.length) owner.extensions = now;
	else delete owner.extensions;
}
