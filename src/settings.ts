import { App, debounce, PluginSettingTab, requireApiVersion, Setting, type SettingDefinitionItem } from "obsidian";
import type XMindStudioPlugin from "./main";
import { t, themeName, structureName, LANGS } from "./i18n";
import { DEFAULT_THEME_ID, THEMES } from "./render/themes";
import { STRUCTURES } from "./render/layout";
import { DEFAULT_EXPORT, type ExportSettings } from "./editor/exporting";

export interface XMindStudioSettings {
	defaultTheme: string;
	defaultStructure: string;
	autosaveDelay: number;
	writeThumbnail: boolean;
	showPanel: boolean;
	embedHeight: number;
	newFileFolder: string;
	autoMaxWidth: number;
	panelWidth: number;
	language: string;
	panMode: "right" | "left";
	showGrid: boolean;
	showGuides: boolean;
	zoomStep: number;
	backupLegacy: boolean;
	exportOptions: ExportSettings;
}

export const DEFAULT_SETTINGS: Readonly<XMindStudioSettings> = {
	defaultTheme: DEFAULT_THEME_ID,
	defaultStructure: "org.xmind.ui.map.unbalanced",
	autosaveDelay: 800,
	writeThumbnail: true,
	showPanel: true,
	embedHeight: 420,
	newFileFolder: "",
	autoMaxWidth: 260,
	panelWidth: 280,
	language: "auto",
	panMode: "right",
	showGrid: true,
	showGuides: true,
	zoomStep: 6,
	backupLegacy: true,
	exportOptions: { ...DEFAULT_EXPORT },
};

/** Smallest and largest value and step of the numbers. */
const RANGES = {
	zoomStep: [2, 25, 1],
	autoMaxWidth: [120, 600, 10],
	autosaveDelay: [200, 5000, 100],
	embedHeight: [160, 1200, 20],
	panelWidth: [220, 560, 1],
} as const satisfies Partial<Record<keyof XMindStudioSettings, readonly [number, number, number]>>;

type KeysOf<T> = { [K in keyof XMindStudioSettings]: XMindStudioSettings[K] extends T ? K : never }[keyof XMindStudioSettings];

/**
 * Settings from data.json, which people edit by hand and sync services merge: a value that makes no
 * sense becomes the default. Options this version does not know are kept for the one that does.
 */
export function cleanSettings(data: unknown): XMindStudioSettings {
	const raw = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
	const flag = (key: KeysOf<boolean>): boolean => (typeof raw[key] === "boolean" ? raw[key] : DEFAULT_SETTINGS[key]);
	const number = (key: keyof typeof RANGES): number => {
		const v = raw[key];
		const [min, max] = RANGES[key];
		return typeof v === "number" && isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : DEFAULT_SETTINGS[key];
	};
	const oneOf = <T extends string>(key: keyof XMindStudioSettings, allowed: readonly T[], fallback: T): T => allowed.find((x) => x === raw[key]) ?? fallback;
	const options = (raw.exportOptions && typeof raw.exportOptions === "object" ? raw.exportOptions : {}) as Partial<Record<keyof ExportSettings, unknown>>;
	const option = (key: "transparent" | "allSheets" | "collapsedBadges"): boolean => (typeof options[key] === "boolean" ? options[key] : DEFAULT_EXPORT[key]);
	const known: XMindStudioSettings = {
		defaultTheme: oneOf("defaultTheme", THEMES.map((x) => x.id), DEFAULT_SETTINGS.defaultTheme),
		defaultStructure: oneOf("defaultStructure", STRUCTURES.map((x) => x.cls), DEFAULT_SETTINGS.defaultStructure),
		autosaveDelay: number("autosaveDelay"),
		writeThumbnail: flag("writeThumbnail"),
		showPanel: flag("showPanel"),
		embedHeight: number("embedHeight"),
		newFileFolder: typeof raw.newFileFolder === "string" ? raw.newFileFolder.trim() : DEFAULT_SETTINGS.newFileFolder,
		autoMaxWidth: number("autoMaxWidth"),
		panelWidth: number("panelWidth"),
		language: oneOf("language", ["auto", ...LANGS.map(([code]) => code)], DEFAULT_SETTINGS.language),
		panMode: oneOf("panMode", ["right", "left"], DEFAULT_SETTINGS.panMode),
		showGrid: flag("showGrid"),
		showGuides: flag("showGuides"),
		zoomStep: number("zoomStep"),
		backupLegacy: flag("backupLegacy"),
		exportOptions: { scale: [1, 2, 3].find((x) => x === options.scale) ?? DEFAULT_EXPORT.scale, transparent: option("transparent"), allSheets: option("allSheets"), collapsedBadges: option("collapsedBadges") },
	};
	return { ...raw, ...known };
}

interface Item {
	key: keyof XMindStudioSettings;
	name: string;
	desc: string;
	control: { type: "toggle" } | { type: "slider"; range: readonly [number, number, number] } | { type: "dropdown"; options: Record<string, string> } | { type: "folder" };
}

/**
 * The settings are described once, in items(). Obsidian 1.13 and later draws them from
 * getSettingDefinitions() and finds them in its settings search; earlier versions call display().
 */
export class XMindStudioSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: XMindStudioPlugin) {
		super(app, plugin);
	}

	private items(): Item[] {
		const s = t().settings;
		const slider = (key: keyof typeof RANGES) => ({ type: "slider", range: RANGES[key] }) as const;
		const toggle = { type: "toggle" } as const;
		return [
			{ key: "language", name: s.language, desc: s.languageDesc, control: { type: "dropdown", options: { auto: s.languageAuto, ...Object.fromEntries(LANGS) } } },
			{ key: "panMode", name: s.panMode, desc: s.panModeDesc, control: { type: "dropdown", options: { right: s.panRight, left: s.panLeft } } },
			{ key: "zoomStep", name: s.zoomStep, desc: s.zoomStepDesc, control: slider("zoomStep") },
			{ key: "showGrid", name: s.grid, desc: s.gridDesc, control: toggle },
			{ key: "showGuides", name: s.guides, desc: s.guidesDesc, control: toggle },
			{ key: "defaultTheme", name: s.defaultTheme, desc: s.defaultThemeDesc, control: { type: "dropdown", options: Object.fromEntries(THEMES.map((x) => [x.id, themeName(x.id, x.name.en)])) } },
			{ key: "defaultStructure", name: s.defaultStructure, desc: s.defaultStructureDesc, control: { type: "dropdown", options: Object.fromEntries(STRUCTURES.map((x) => [x.cls, structureName(x.key, x.en)])) } },
			{ key: "newFileFolder", name: s.folder, desc: s.folderDesc, control: { type: "folder" } },
			{ key: "showPanel", name: s.panel, desc: s.panelDesc, control: toggle },
			{ key: "autoMaxWidth", name: s.autoWidth, desc: s.autoWidthDesc, control: slider("autoMaxWidth") },
			{ key: "writeThumbnail", name: s.thumbnail, desc: s.thumbnailDesc, control: toggle },
			{ key: "backupLegacy", name: s.backupLegacy, desc: s.backupLegacyDesc, control: toggle },
			{ key: "autosaveDelay", name: s.autosave, desc: s.autosaveDesc, control: slider("autosaveDelay") },
			{ key: "embedHeight", name: s.embedHeight, desc: s.embedHeightDesc, control: slider("embedHeight") },
		];
	}

	/** Obsidian 1.13 and later. */
	override getSettingDefinitions(): SettingDefinitionItem[] {
		return this.items().map(({ key, name, desc, control }): SettingDefinitionItem => {
			switch (control.type) {
				case "slider": {
					const [min, max, step] = control.range;
					return { name, desc, control: { type: "slider", key, min, max, step } };
				}
				case "dropdown":
					return { name, desc, control: { type: "dropdown", key, options: control.options } };
				default:
					return { name, desc, control: { type: control.type, key } };
			}
		});
	}

	override getControlValue(key: string): unknown {
		return this.plugin.settings[key as keyof XMindStudioSettings];
	}

	override setControlValue(key: string, value: unknown): void {
		this.change(key as keyof XMindStudioSettings, value);
	}

	private change(key: keyof XMindStudioSettings, value: unknown): void {
		this.plugin.changeSettings({ [key]: value });
		// every name on this page is in the chosen language
		if (key === "language") this.redraw();
	}

	private redraw(): void {
		if (requireApiVersion("1.13.0")) this.update();
		else this.draw();
	}

	/** Before Obsidian 1.13. */
	override display(): void {
		this.draw();
	}

	private draw(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const { key, name, desc, control } of this.items()) {
			const row = new Setting(containerEl).setName(name).setDesc(desc);
			const value = this.plugin.settings[key];
			const change = (v: unknown) => this.change(key, v);
			if (control.type === "toggle") row.addToggle((c) => c.setValue(value === true).onChange(change));
			else if (control.type === "dropdown") row.addDropdown((c) => c.addOptions(control.options).setValue(typeof value === "string" ? value : "").onChange(change));
			else if (control.type === "folder") row.addText((c) => c.setValue(typeof value === "string" ? value : "").onChange(change));
			else row.addSlider((c) => showValue(c.setLimits(...control.range).setValue(Number(value)).onChange(change)));
		}
	}
}

/** Before Obsidian 1.13 a slider only shows its value in a tooltip, and only when asked to. */
function showValue(slider: { setDynamicTooltip?: () => unknown }): void {
	slider.setDynamicTooltip?.();
}

/** Writes settings a moment after the last change: dragging a slider changes them dozens of times. */
export function saveLater(save: () => Promise<void>): { (): void; flush(): Promise<void> } {
	const write = async () => {
		try {
			await save();
		} catch (e) {
			console.error("XMind Studio: the settings could not be saved", e);
		}
	};
	const run = debounce(write, 400, true);
	return Object.assign(() => void run(), { flush: async () => void (await run.run()) });
}
