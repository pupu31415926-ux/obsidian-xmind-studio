/* Minimal stand-in for the Obsidian API so the editor can run in a plain browser page. */
type Opts = { cls?: string; text?: string; attr?: Record<string, string>; type?: string; value?: string; placeholder?: string; href?: string };

declare global {
	interface Node { empty(): void }
	interface Element {
		addClass(...c: string[]): void; removeClass(...c: string[]): void; toggleClass(c: string, v: boolean): void; hasClass(c: string): boolean;
		setText(t: string): void; getText(): string; setAttr(k: string, v: string): void;
		createEl<K extends keyof HTMLElementTagNameMap>(tag: K, o?: Opts | string): HTMLElementTagNameMap[K];
		createDiv(o?: Opts | string): HTMLDivElement; createSpan(o?: Opts | string): HTMLSpanElement;
		setCssProps(p: Record<string, string>): void;
	}
}
const P = Element.prototype as any;
(Node.prototype as any).empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
P.addClass = function (...c: string[]) { this.classList.add(...c.flatMap((x) => x.split(" ").filter(Boolean))); };
P.removeClass = function (...c: string[]) { this.classList.remove(...c); };
P.toggleClass = function (c: string, v: boolean) { this.classList.toggle(c, v); };
P.hasClass = function (c: string) { return this.classList.contains(c); };
P.setText = function (t: string) { this.textContent = t; };
P.getText = function () { return this.textContent; };
P.setAttr = function (k: string, v: string) { this.setAttribute(k, v); };
P.setCssProps = function (p: Record<string, string>) { for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v); };
P.createEl = function (tag: string, o?: Opts | string) {
	// like Obsidian: elements belong to the document of their parent (pop-out windows have their own)
	const el = (this.ownerDocument ?? document).createElement(tag) as any;
	if (typeof o === "string") o = { cls: o };
	if (o) {
		if (o.cls) el.addClass(o.cls);
		if (o.text !== undefined) el.textContent = o.text;
		if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, v);
		if (o.type) el.type = o.type;
		if (o.value !== undefined) el.value = o.value;
		if (o.placeholder) el.placeholder = o.placeholder;
	}
	this.appendChild(el);
	return el;
};
P.isShown = function () { return this.style.display !== "none"; };
P.toggle = function (on: boolean) { this.style.display = on ? "" : "none"; };
P.createDiv = function (o?: Opts | string) { return this.createEl("div", o); };
P.onWindowMigrated = function (fn: () => void) { this.__migrated = fn; return () => { this.__migrated = null; }; };
P.createSpan = function (o?: Opts | string) { return this.createEl("span", o); };

export class Component {
	private _cleanup: (() => void)[] = [];
	private _children: Component[] = [];
	private _loaded = false;
	load() { if (this._loaded) return; this._loaded = true; this.onload(); this._children.forEach((c) => c.load()); }
	unload() { if (!this._loaded) return; this._loaded = false; while (this._children.length) this._children.pop()!.unload(); while (this._cleanup.length) this._cleanup.pop()!(); this.onunload(); }
	onload() {}
	onunload() {}
	addChild<T extends Component>(c: T): T { this._children.push(c); if (this._loaded) c.load(); return c; }
	removeChild<T extends Component>(c: T): T { this._children = this._children.filter((x) => x !== c); c.unload(); return c; }
	register(fn: () => void) { this._cleanup.push(fn); }
	registerDomEvent(el: any, type: string, fn: any, opts?: any) { el.addEventListener(type, fn, opts); this.register(() => el.removeEventListener(type, fn, opts)); }
	registerEvent() {}
}

class MenuItem {
	title = ""; icon = ""; checked = false; cb: () => void = () => {};
	setTitle(t: string) { this.title = t; return this; }
	setIcon(i: string) { this.icon = i; return this; }
	setChecked(c: boolean) { this.checked = c; return this; }
	onClick(cb: () => void) { this.cb = cb; return this; }
}
export class Menu {
	items: (MenuItem | "sep")[] = [];
	addItem(fn: (i: MenuItem) => void) { const i = new MenuItem(); fn(i); this.items.push(i); return this; }
	addSeparator() { this.items.push("sep"); return this; }
	showAtMouseEvent() { (window as any).__lastMenu = this; }
	showAtPosition() { (window as any).__lastMenu = this; }
}
export class Notice { constructor(msg: string) { console.log("[Notice]", msg); (window as any).__notices = [...((window as any).__notices ?? []), msg]; } }
export const Platform = { isPhone: false, isMobile: false };
// real Lucide icons (the set Obsidian uses), so screenshots look like the app
import ICONS from "lucide-static/icon-nodes.json";
export function setIcon(el: HTMLElement, name: string) {
	const NS = "http://www.w3.org/2000/svg";
	const s = document.createElementNS(NS, "svg");
	s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", "17"); s.setAttribute("height", "17");
	s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "2");
	s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.setAttribute("class", "svg-icon");
	// names from the older Lucide that Obsidian ships
	const OLD: Record<string, any> = { bold: [["path", { d: "M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8" }]] };
	const nodes = OLD[name] ?? (ICONS as any)[name];
	if (!nodes) return; // unknown icon: nothing, like Obsidian
	for (const [tag, attrs] of nodes) {
		const c = document.createElementNS(NS, tag);
		for (const k in attrs) c.setAttribute(k, attrs[k]);
		s.appendChild(c);
	}
	s.setAttribute("data-icon", name); el.appendChild(s);
}
export function getLanguage() { return (window as any).__lang ?? "zh"; }
export class Modal {
	contentEl = document.createElement("div"); titleEl = document.createElement("div"); modalEl = document.createElement("div");
	constructor(public app: any) { this.modalEl.append(this.titleEl, this.contentEl); }
	open() { document.body.appendChild(this.modalEl); (window as any).__modal = this; (this as any).onOpen?.(); }
	close() { this.modalEl.remove(); (this as any).onClose?.(); }
}
export class FuzzySuggestModal<T> extends Modal { setPlaceholder() {} getItems(): T[] { return []; } onClose() {} }
export class Setting {
	constructor(public el: HTMLElement) {}
	setName(n: string) { this.el.createDiv({ cls: "stub-name", text: n }); return this; } setDesc() { return this; } setHeading() { return this; }
	addButton(fn: (b: any) => void) { const btn = this.el.createEl("button"); const api: any = { buttonEl: btn, setButtonText: (t: string) => { btn.textContent = t; return api; }, setCta: () => api, setWarning: () => api, onClick: (cb: any) => { btn.addEventListener("click", cb); return api; } }; fn(api); return this; }
	setClass() { return this; }
	addText(fn: (t: any) => void) { const i = this.el.createEl("input", { type: "text" }); const api: any = { setValue: (v: string) => { i.value = v; return api; }, setPlaceholder: () => api, onChange: (f: any) => { i.addEventListener("input", () => f(i.value)); return api; } }; fn(api); return this; }
	addSlider(fn: (s: any) => void) { const i = this.el.createEl("input", { type: "range" }); const api: any = { sliderEl: i, setLimits: (a: number, b: number, c: number) => { i.min = String(a); i.max = String(b); i.step = String(c); return api; }, setValue: (v: number) => { i.value = String(v); return api; }, setDynamicTooltip: () => { i.dataset.tip = "1"; return api; }, onChange: (f: any) => { i.addEventListener("input", () => f(Number(i.value))); return api; } }; fn(api); return this; }
	addToggle(fn: (t: any) => void) { const cb = this.el.createEl("input", { type: "checkbox", cls: "xs-stub-toggle" }); const api: any = { setValue: (v: boolean) => { cb.checked = v; return api; }, onChange: (f: any) => { cb.addEventListener("change", () => f(cb.checked)); return api; } }; fn(api); return this; }
	addDropdown(fn: (d: any) => void) { const sel = this.el.createEl("select"); const api: any = { addOptions: (o: Record<string, string>) => { for (const [k, v] of Object.entries(o)) api.addOption(k, v); return api; }, addOption: (v: string, t: string) => { const o = sel.createEl("option", { text: t }); o.value = v; return api; }, setValue: (v: string) => { sel.value = v; return api; }, onChange: (f: any) => { sel.addEventListener("change", () => f(sel.value)); return api; } }; fn(api); return this; }
}
export type App = any;
export class TAbstractFile { [k: string]: any; constructor(p: any = {}) { Object.assign(this, p); } }
export class TFile extends TAbstractFile {}
export class TFolder extends TAbstractFile {}
export class MarkdownView {}
export class MarkdownRenderChild extends Component {}
export const normalizePath = (p: string) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export class Plugin extends Component {
	constructor(public app: any, public manifest: any) { super(); }
	registerExtensions(ext: string[]) { this.app.__registerExtensions?.(ext); }
	registerView() {} registerHoverLinkSource() {} addSettingTab() {} addRibbonIcon() {} addCommand() {} registerMarkdownPostProcessor() {}
	async loadData() { return JSON.parse(JSON.stringify(this.app.__data ?? null)); }
	async saveData(data: any) { this.app.__data = JSON.parse(JSON.stringify(data)); this.app.__saves = (this.app.__saves ?? 0) + 1; }
}
/** Like Obsidian: runs once, `ms` after the last call; run() does it right away. */
export function debounce(cb: (...a: any[]) => any, ms = 0, reset = false) {
	let timer = 0, args: any[] = [];
	const go = () => { const a = args; timer = 0; return cb(...a); };
	const f: any = (...a: any[]) => { args = a; if (timer && !reset) return f; clearTimeout(timer); timer = window.setTimeout(go, ms); return f; };
	f.cancel = () => { clearTimeout(timer); timer = 0; return f; };
	f.run = () => { if (!timer) return undefined; clearTimeout(timer); return go(); };
	return f;
}
export const requireApiVersion = (v: string) => { const a = v.split(".").map(Number), b = String((window as any).__api ?? "1.14.4").split(".").map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return true; };

export class ToggleComponent {
	private input: HTMLInputElement;
	private cb: (v: boolean) => void = () => {};
	private box: HTMLElement;
	constructor(parent: HTMLElement) {
		this.box = parent.createDiv({ cls: "checkbox-container" });
		this.input = this.box.createEl("input", { type: "checkbox", cls: "xs-stub-toggle" });
		this.input.style.display = "none";
		this.input.addEventListener("change", () => { this.box.toggleClass("is-enabled", this.input.checked); this.cb(this.input.checked); });
		this.box.addEventListener("click", () => { this.input.checked = !this.input.checked; this.input.dispatchEvent(new Event("change")); });
	}
	setValue(v: boolean) { this.input.checked = v; this.box.toggleClass("is-enabled", v); return this; }
	onChange(cb: (v: boolean) => void) { this.cb = cb; return this; }
}

(window as any).createEl = (tag: string, o?: any) => { const d = document.createElement("div"); const el = (d as any).createEl(tag, o); el.remove(); return el; };

(window as any).createDiv = (o?: any) => (window as any).createEl("div", o);
(window as any).createSpan = (o?: any) => (window as any).createEl("span", o);
(window as any).activeDocument = document;

export const MarkdownRenderer = { render: async (_app: any, md: string, el: HTMLElement) => { el.setText(md); } };

export type WorkspaceLeaf = any;
export type HoverParent = any;
export type HoverPopover = any;
export class FileView extends Component {
	file: any = null;
	app: any;
	contentEl = document.createElement("div");
	allowNoFile = false;
	navigation = false;
	constructor(public leaf: any) {
		super();
		this.app = leaf.app;
		document.body.appendChild(this.contentEl);
	}
	onPaneMenu() {}
	setEphemeralState() {}
}
export class PluginSettingTab {
	containerEl = document.createElement("div");
	constructor(public app: any, _plugin: any) {}
	/** From 1.13 on Obsidian draws the tab itself; the stub only counts that it was asked to. */
	update() { (window as any).__updates = ((window as any).__updates ?? 0) + 1; }
}
