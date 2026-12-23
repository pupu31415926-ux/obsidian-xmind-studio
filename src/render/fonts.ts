/*
 * Fonts of this computer. Obsidian's desktop app (Chromium) can list all of them; where that is not
 * possible (phones, tablets, or when access is refused) well-known fonts are looked for one by one.
 */

/** Font families people commonly have, with the name they are known by in their own language. */
const KNOWN: [family: string, native?: string][] = [
	// Chinese
	["Microsoft YaHei", "微软雅黑"], ["Microsoft YaHei UI", "微软雅黑 UI"], ["Microsoft YaHei Light", "微软雅黑 Light"], ["DengXian", "等线"], ["DengXian Light", "等线 Light"],
	["SimSun", "宋体"], ["NSimSun", "新宋体"], ["SimHei", "黑体"], ["KaiTi", "楷体"], ["FangSong", "仿宋"], ["KaiTi_GB2312", "楷体_GB2312"], ["FangSong_GB2312", "仿宋_GB2312"], ["LiSu", "隶书"], ["YouYuan", "幼圆"],
	["STSong", "华文宋体"], ["STZhongsong", "华文中宋"], ["STFangsong", "华文仿宋"], ["STKaiti", "华文楷体"], ["STXihei", "华文细黑"], ["STHeiti", "华文黑体"], ["STXinwei", "华文新魏"], ["STXingkai", "华文行楷"], ["STLiti", "华文隶书"], ["STHupo", "华文琥珀"], ["STCaiyun", "华文彩云"],
	["FZShuTi", "方正舒体"], ["FZYaoti", "方正姚体"], ["PingFang SC", "苹方-简"], ["PingFang TC", "蘋方-繁"], ["PingFang HK", "蘋方-港"], ["Hiragino Sans GB", "冬青黑体简体中文"], ["Heiti SC", "黑体-简"], ["Heiti TC", "黑體-繁"], ["Songti SC", "宋体-简"], ["Songti TC", "宋體-繁"], ["Kaiti SC", "楷体-简"], ["Kaiti TC", "楷體-繁"],
	["Yuanti SC", "圆体-简"], ["Yuanti TC", "圓體-繁"], ["Xingkai SC", "行楷-简"], ["Libian SC", "隶变-简"], ["Baoli SC", "报隶-简"], ["Weibei SC", "魏碑-简"], ["Hannotate SC", "手札体-简"], ["HanziPen SC", "翩翩体-简"], ["Wawati SC", "娃娃体-简"], ["Yuppy SC", "雅痞-简"], ["Lantinghei SC", "兰亭黑-简"],
	["Source Han Sans SC", "思源黑体"], ["Source Han Sans CN", "思源黑体 CN"], ["Source Han Serif SC", "思源宋体"], ["Source Han Serif CN", "思源宋体 CN"], ["Noto Sans SC"], ["Noto Serif SC"], ["Noto Sans CJK SC"], ["Noto Serif CJK SC"], ["Noto Sans TC"], ["Noto Serif TC"],
	["LXGW WenKai", "霞鹜文楷"], ["LXGW WenKai GB", "霞鹜文楷 GB"], ["LXGW WenKai Mono", "霞鹜文楷等宽"], ["HarmonyOS Sans SC", "鸿蒙黑体"], ["MiSans"], ["OPPO Sans"], ["Alibaba PuHuiTi", "阿里巴巴普惠体"], ["Alibaba PuHuiTi 3.0", "阿里巴巴普惠体 3.0"], ["Smiley Sans", "得意黑"], ["WenQuanYi Micro Hei", "文泉驿微米黑"], ["WenQuanYi Zen Hei", "文泉驿正黑"],
	["Microsoft JhengHei", "微軟正黑體"], ["Microsoft JhengHei UI", "微軟正黑體 UI"], ["PMingLiU", "新細明體"], ["MingLiU", "細明體"], ["DFKai-SB", "標楷體"],
	// Japanese, Korean
	["Yu Gothic", "游ゴシック"], ["Yu Gothic UI"], ["Yu Mincho", "游明朝"], ["Meiryo", "メイリオ"], ["Meiryo UI"], ["MS Gothic", "ＭＳ ゴシック"], ["MS PGothic", "ＭＳ Ｐゴシック"], ["MS Mincho", "ＭＳ 明朝"], ["MS PMincho", "ＭＳ Ｐ明朝"], ["Hiragino Sans", "ヒラギノ角ゴシック"], ["Hiragino Kaku Gothic ProN", "ヒラギノ角ゴ ProN"], ["Hiragino Mincho ProN", "ヒラギノ明朝 ProN"], ["Hiragino Maru Gothic ProN", "ヒラギノ丸ゴ ProN"], ["Noto Sans JP"], ["Noto Serif JP"], ["BIZ UDGothic", "BIZ UDゴシック"], ["BIZ UDMincho", "BIZ UD明朝"],
	["Malgun Gothic", "맑은 고딕"], ["Batang", "바탕"], ["Gulim", "굴림"], ["Dotum", "돋움"], ["Gungsuh", "궁서"], ["Apple SD Gothic Neo", "Apple SD 산돌고딕 Neo"], ["AppleMyungjo", "애플명조"], ["Nanum Gothic", "나눔고딕"], ["Nanum Myeongjo", "나눔명조"], ["Noto Sans KR"], ["Noto Serif KR"], ["Pretendard"],
	// Latin
	["Aptos"], ["Arial"], ["Arial Black"], ["Arial Narrow"], ["Avenir"], ["Avenir Next"], ["Bahnschrift"], ["Baskerville"], ["Book Antiqua"], ["Bookman Old Style"], ["Bradley Hand"], ["Calibri"], ["Calibri Light"], ["Cambria"], ["Candara"], ["Cascadia Code"], ["Cascadia Mono"], ["Century Gothic"], ["Century Schoolbook"], ["Chalkboard"], ["Chalkduster"], ["Charter"], ["Comic Sans MS"], ["Consolas"], ["Constantia"], ["Copperplate"], ["Corbel"], ["Courier"], ["Courier New"],
	["DejaVu Sans"], ["DejaVu Sans Mono"], ["DejaVu Serif"], ["Didot"], ["Droid Sans"], ["Fira Code"], ["Fira Sans"], ["Franklin Gothic Medium"], ["Futura"], ["Gabriola"], ["Garamond"], ["Geneva"], ["Georgia"], ["Gill Sans"], ["Gill Sans MT"], ["Helvetica"], ["Helvetica Neue"], ["Hoefler Text"], ["IBM Plex Sans"], ["Impact"], ["Ink Free"], ["Inter"], ["JetBrains Mono"], ["Lato"], ["Liberation Mono"], ["Liberation Sans"], ["Liberation Serif"], ["Lucida Console"], ["Lucida Grande"], ["Lucida Sans Unicode"],
	["Marker Felt"], ["Menlo"], ["Monaco"], ["Montserrat"], ["Noteworthy"], ["Noto Sans"], ["Noto Serif"], ["Open Sans"], ["Optima"], ["Palatino"], ["Palatino Linotype"], ["Papyrus"], ["Poppins"], ["Rockwell"], ["Roboto"], ["Roboto Condensed"], ["Roboto Mono"], ["Roboto Slab"], ["Rubik"], ["Segoe Print"], ["Segoe Script"], ["Segoe UI"], ["Sitka Text"], ["Skia"], ["Source Code Pro"], ["Source Sans Pro"], ["Source Serif Pro"], ["Sylfaen"], ["Tahoma"], ["Times"], ["Times New Roman"], ["Trebuchet MS"], ["Tw Cen MT"], ["Ubuntu"], ["Verdana"], ["Zapfino"],
];

const NATIVE = new Map(KNOWN.filter((k): k is [string, string] => !!k[1]));
const FROM_NATIVE = new Map([...NATIVE].map(([family, native]) => [native, family]));

/** The name a font has in its own language ("微软雅黑" for Microsoft YaHei), if it has another one. */
export function nativeName(family: string): string | null {
	return NATIVE.get(family) ?? null;
}

/** Fonts made of symbols: their own name would be unreadable in them. */
export function isSymbolFont(family: string): boolean {
	return /wingdings|webdings|symbol|dingbats|emoji|icons?\b|mdl2|marlett|bookshelf|ornaments|ms outlook|mt extra/i.test(family);
}

const GENERIC = new Set(["serif", "monospace", "cursive", "fantasy"]);

/**
 * Family names in a font value. XMind stores a single name or a CSS list such as
 * 'NeverMind','Microsoft YaHei',sans-serif.
 */
export function familyList(value: string): string[] {
	return (value.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [])
		.map((x) => x.trim().replace(/^["']+|["']+$/g, "").replace(/["\\]/g, "").trim())
		.filter((x) => x && x !== "sans-serif" && x !== "system-ui");
}

/** A font value as CSS, followed by the fonts to fall back to for missing characters. */
export function familyCss(value: string, fallback: string): string {
	return [...familyList(value).map((f) => (GENERIC.has(f) ? f : `"${f}"`)), fallback].join(", ");
}

let probe: CanvasRenderingContext2D | null = null;
const installed = new Map<string, boolean>();

/** Whether text can be drawn in this font: a missing font measures exactly like its fallback. */
export function isInstalled(family: string): boolean {
	const known = installed.get(family);
	if (known !== undefined) return known;
	probe ??= createEl("canvas").getContext("2d");
	const c = probe;
	if (!c) return true;
	const name = family.replace(/["\\]/g, "");
	const text = "mmmwwwiiillI1O0&@字体あ가";
	const found = ["monospace", "serif", "sans-serif"].some((base) => {
		c.font = `72px ${base}`;
		const plain = c.measureText(text).width;
		c.font = `72px "${name}", ${base}`;
		return Math.abs(c.measureText(text).width - plain) > 0.01;
	});
	installed.set(family, found);
	return found;
}

export interface FontList {
	families: string[];
	/** False when the system did not give out its list and only well-known fonts were looked for. */
	complete: boolean;
}

type FontWindow = Window & { queryLocalFonts?: () => Promise<{ family: string }[]> };

/** The list read last; shown at once while it is read again (fonts may have been installed since). */
export let knownFonts: FontList | null = null;

/** Reads all installed fonts; an empty list when the system does not give them out. */
async function queryFonts(win: Window): Promise<string[]> {
	try {
		return ((await (win as FontWindow).queryLocalFonts?.()) ?? []).map((f) => f.family);
	} catch (e) {
		console.warn("XMind Studio: the list of installed fonts is not available", e);
		return [];
	}
}

function keep(families: string[], complete: boolean): FontList {
	const names = families
		// hidden system fonts (macOS) and vertical variants (Windows)
		.filter((f) => f && !f.startsWith(".") && !f.startsWith("@"))
		// prefer the name that other computers understand as well
		.map((f) => {
			const en = FROM_NATIVE.get(f);
			return en && isInstalled(en) ? en : f;
		});
	knownFonts = { families: [...new Set(names)], complete };
	return knownFonts;
}

/** How long to wait for the system before showing the fonts we can find ourselves. */
const PATIENCE = 1200;

/**
 * Reads the installed fonts and hands them to `show`. Call it from a click: the system may ask for
 * permission the first time. While it does not answer, well-known fonts are shown, and the full
 * list replaces them if it still arrives.
 */
export async function readFonts(win: Window, show: (fonts: FontList) => void): Promise<void> {
	installed.clear();
	const query = queryFonts(win);
	const wait = new Promise<null>((done) => window.setTimeout(() => done(null), PATIENCE));
	const first = await Promise.race([query, wait]);
	if (!first?.length && !knownFonts?.complete) show(keep(KNOWN.map((k) => k[0]).filter(isInstalled), false));
	const all = first ?? (await query);
	if (all.length) show(keep(all, true));
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

export interface FontEntry {
	family: string;
	/** Name to show. */
	label: string;
	/** The other name of the font, when it has one. */
	alias: string | null;
}

/** Entries as listed: with `native`, fonts are shown under their own-language name and those come first. */
export function fontEntries(families: string[], native: boolean): FontEntry[] {
	const entries = families.map((family) => {
		const own = nativeName(family);
		return native && own ? { family, label: own, alias: family } : { family, label: family, alias: own };
	});
	const order = new Intl.Collator(native ? undefined : "en", { numeric: true, sensitivity: "base" });
	const group = (e: FontEntry) => (native && CJK.test(e.label) ? 0 : 1);
	return entries.sort((a, b) => group(a) - group(b) || order.compare(a.label, b.label));
}

const squash = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

/** Finds fonts by either name, ignoring case, spaces and hyphens; names starting with the query come first. */
export function searchFonts(entries: FontEntry[], query: string): FontEntry[] {
	const q = squash(query);
	if (!q) return entries;
	const rank = (e: FontEntry) => {
		const names = [squash(e.label), squash(e.alias ?? "")];
		return names.some((n) => n.startsWith(q)) ? 0 : names.some((n) => n.includes(q)) ? 1 : 2;
	};
	return entries
		.map((e) => ({ e, r: rank(e) }))
		.filter((x) => x.r < 2)
		.sort((a, b) => a.r - b.r)
		.map((x) => x.e);
}
