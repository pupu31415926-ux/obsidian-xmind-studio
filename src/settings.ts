import { App, PluginSettingTab, Setting } from "obsidian";
import type XMindStudioPlugin from "./main";
import { t, themeName, structureName, LANGS } from "./i18n";
import { THEMES } from "./render/themes";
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

export const DEFAULT_SETTINGS: XMindStudioSettings = {
	defaultTheme: "classic",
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

export class XMindStudioSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: XMindStudioPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const s = t().settings;
		const save = () => void this.plugin.saveSettings();

		new Setting(containerEl)
			.setName(s.language)
			.setDesc(s.languageDesc)
			.addDropdown((d) => {
				d.addOption("auto", s.languageAuto);
				for (const [code, name] of LANGS) d.addOption(code, name);
				d.setValue(this.plugin.settings.language || "auto").onChange(async (v) => {
					await this.plugin.setLanguage(v);
					this.display();
				});
			});

		new Setting(containerEl)
			.setName(s.panMode)
			.setDesc(s.panModeDesc)
			.addDropdown((d) => {
				d.addOption("right", s.panRight);
				d.addOption("left", s.panLeft);
				d.setValue(this.plugin.settings.panMode).onChange((v) => {
					this.plugin.settings.panMode = v === "left" ? "left" : "right";
					save();
					this.plugin.refreshPanels();
				});
			});

		new Setting(containerEl)
			.setName(s.zoomStep)
			.setDesc(s.zoomStepDesc)
			.addSlider((sl) =>
				sl
					.setLimits(2, 25, 1)
					.setValue(this.plugin.settings.zoomStep)
					.setDynamicTooltip()
					.onChange((v) => {
						this.plugin.settings.zoomStep = v;
						save();
					}),
			);

		new Setting(containerEl)
			.setName(s.grid)
			.setDesc(s.gridDesc)
			.addToggle((tg) =>
				tg.setValue(this.plugin.settings.showGrid).onChange((v) => {
					this.plugin.settings.showGrid = v;
					save();
					this.plugin.refreshGrid();
				}),
			);

		new Setting(containerEl)
			.setName(s.guides)
			.setDesc(s.guidesDesc)
			.addToggle((tg) =>
				tg.setValue(this.plugin.settings.showGuides).onChange((v) => {
					this.plugin.settings.showGuides = v;
					save();
					this.plugin.refreshPanels();
				}),
			);

		new Setting(containerEl)
			.setName(s.defaultTheme)
			.setDesc(s.defaultThemeDesc)
			.addDropdown((d) => {
				for (const th of THEMES) d.addOption(th.id, themeName(th.id, th.name.en));
				d.setValue(this.plugin.settings.defaultTheme).onChange((v) => {
					this.plugin.settings.defaultTheme = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName(s.defaultStructure)
			.setDesc(s.defaultStructureDesc)
			.addDropdown((d) => {
				for (const st of STRUCTURES) d.addOption(st.cls, structureName(st.key, st.en));
				d.setValue(this.plugin.settings.defaultStructure).onChange((v) => {
					this.plugin.settings.defaultStructure = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName(s.folder)
			.setDesc(s.folderDesc)
			.addText((tx) =>
				tx.setValue(this.plugin.settings.newFileFolder).onChange((v) => {
					this.plugin.settings.newFileFolder = v.trim();
					save();
				}),
			);

		new Setting(containerEl)
			.setName(s.panel)
			.setDesc(s.panelDesc)
			.addToggle((tg) =>
				tg.setValue(this.plugin.settings.showPanel).onChange((v) => {
					this.plugin.settings.showPanel = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName(s.autoWidth)
			.setDesc(s.autoWidthDesc)
			.addSlider((sl) =>
				sl
					.setLimits(120, 600, 10)
					.setValue(this.plugin.settings.autoMaxWidth)
					.setDynamicTooltip()
					.onChange((v) => {
						this.plugin.settings.autoMaxWidth = v;
						save();
						this.plugin.refreshLayouts();
					}),
			);

		new Setting(containerEl)
			.setName(s.thumbnail)
			.setDesc(s.thumbnailDesc)
			.addToggle((tg) =>
				tg.setValue(this.plugin.settings.writeThumbnail).onChange((v) => {
					this.plugin.settings.writeThumbnail = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName(s.backupLegacy)
			.setDesc(s.backupLegacyDesc)
			.addToggle((tg) =>
				tg.setValue(this.plugin.settings.backupLegacy).onChange((v) => {
					this.plugin.settings.backupLegacy = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName(s.autosave)
			.setDesc(s.autosaveDesc)
			.addSlider((sl) =>
				sl
					.setLimits(200, 5000, 100)
					.setValue(this.plugin.settings.autosaveDelay)
					.setDynamicTooltip()
					.onChange((v) => {
						this.plugin.settings.autosaveDelay = v;
						save();
					}),
			);

		new Setting(containerEl)
			.setName(s.embedHeight)
			.setDesc(s.embedHeightDesc)
			.addSlider((sl) =>
				sl
					.setLimits(160, 1200, 20)
					.setValue(this.plugin.settings.embedHeight)
					.setDynamicTooltip()
					.onChange((v) => {
						this.plugin.settings.embedHeight = v;
						save();
					}),
			);
	}
}
