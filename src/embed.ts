import { App, Component, TFile } from "obsidian";
import type XMindStudioPlugin from "./main";
import { readWorkbook } from "./model/xmind-io";
import { layoutSheet } from "./render/layout";
import { buildStandaloneSvg } from "./render/renderer";
import { bytesToDataUrl, mimeFor } from "./editor/export";

/** Read-only preview of a .xmind file inside a note: ![[map.xmind]] or ![[map.xmind#Sheet 2]]. */
export class XMindEmbed extends Component {
	private el: HTMLElement;

	constructor(private plugin: XMindStudioPlugin, private app: App, container: HTMLElement, private file: TFile, private subpath: string) {
		super();
		this.el = container.createDiv({ cls: "xs-embed" });
	}

	onload(): void {
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (f.path === this.file.path) void this.loadFile();
			}),
		);
		this.registerDomEvent(this.el, "click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			void this.app.workspace.getLeaf(e.ctrlKey || e.metaKey ? "tab" : false).openFile(this.file);
		});
	}

	async loadFile(): Promise<void> {
		const el = this.el;
		try {
			const wb = readWorkbook(await this.app.vault.readBinary(this.file));
			const want = decodeURIComponent(this.subpath.replace(/^#/, "")).trim();
			const sheet = (want && wb.sheets.find((s) => s.title === want)) || wb.sheets[0];
			const layout = layoutSheet(sheet, {
				autoMaxWidth: this.plugin.settings.autoMaxWidth,
				resolveImage: (src) => {
					if (!src.startsWith("xap:")) return /^data:/.test(src) ? src : null;
					const bytes = wb.files.get(src.slice(4));
					return bytes ? bytesToDataUrl(bytes, mimeFor(src)) : null;
				},
			});
			const svg = buildStandaloneSvg(layout, sheet, 30);
			svg.removeAttribute("width");
			svg.removeAttribute("height");
			svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
			svg.addClass("xs-embed-svg");
			el.empty();
			el.setCssProps({ "--xs-embed-height": `${this.plugin.settings.embedHeight}px`, "--xs-map-bg": layout.theme.background });
			el.appendChild(svg);
			const bar = el.createDiv({ cls: "xs-embed-bar" });
			bar.createSpan({ text: wb.sheets.length > 1 ? `${this.file.basename} · ${sheet.title}` : this.file.basename });
		} catch (e) {
			el.empty();
			el.createDiv({ cls: "xs-embed-error", text: `${this.file.name}: ${(e as Error).message}` });
		}
	}
}
