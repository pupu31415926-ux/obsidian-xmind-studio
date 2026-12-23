# XMind Studio

Open, edit and embed `.xmind` mind maps right inside Obsidian. Files stay real XMind files: you can keep editing them in XMind and Obsidian back and forth.

在 Obsidian 里直接打开、编辑和嵌入 `.xmind` 思维导图。文件始终是标准的 XMind 文件，可以在 XMind 与 Obsidian 之间来回编辑。

[中文说明](#中文说明)

![Mind map](images/map-classic.png)

## Features

### Editing like XMind
- **Topics**: `Tab` adds a subtopic, `Enter` a sibling, `Shift+Enter` a sibling before, `Mod+Enter` a parent topic. Double-click a topic, press `F2` / `Space`, or simply start typing to edit its text (`Shift+Enter` for a new line). Chinese, Japanese and Korean input methods work right away, without opening the topic first.
- **Floating topics**: double-click the blank canvas. Double-clicking a topic (or just next to it) always edits its text instead.
- **Topic width**: drag the small handle at the edge of a selected topic to set its width; the text wraps inside it. Double-click the handle (or use **Fit width to text**) to let the topic grow with its text again, up to a limit you can change in settings.
- **Drag and drop**: drag a topic onto another to make it a subtopic, onto its top/bottom edge to reorder, or onto blank space to make it floating; the other main topics stay on their side of the map. `Esc` cancels a drag. `Alt+↑/↓` reorders siblings.
- **Notes** with basic formatting written as Markdown (`**bold**`, `*italic*`, `~~strike~~`, lists, links; `Mod+B` / `Mod+I`), with a preview tab. Notes you don't touch keep XMind's original formatting. **Hyperlinks** to websites, other topics or notes in your vault, **labels**, **markers** (priority, progress, flags, stars, people, smileys, symbols, arrows) and **images** (from the vault, from your computer, pasted or dropped). Select the topic and drag the image's corner handle to resize it (aspect ratio kept); double-click the handle to reset.
- **Relationships** (`Mod+L`, then click the target): curved arrows with titles and draggable control points.
- **Summaries** (`Mod+]`) and **boundaries** (`Mod+B`) with titles.
- **Collapse / expand** branches (`Mod+/` or the small button at the end of a topic).
- **Multiple sheets** with tabs at the bottom: add, rename, duplicate, delete, and drag a tab left or right to reorder.
- **Smooth motion**: topics glide to their new places when you add, move or delete them, and subtopics grow out of their parent when expanded and shrink back into it when collapsed, one level after another; zooming and fitting animate too (respects your system's reduced-motion setting).
- **Find** (`Mod+F`): searches titles, labels, notes and links, highlights every match and steps through them with `Enter` / `Shift+Enter`, unfolding collapsed branches on the way.
- **Outline view** (`Mod+Shift+O` or the list button): the sheet as an editable indented list. `Enter` new topic, `Tab` / `Shift+Tab` indent / outdent, `Alt+↑/↓` reorder, `Backspace` on an empty line deletes it, `Mod+.` folds.
- **Format painter**: select a topic, click the brush, then click another topic to give it the same look (double-click the brush to paint several; `Esc` stops). Also **Copy style / Paste style** in the menu and `Mod+Alt+C` / `Mod+Alt+V`.
- **Undo / redo**, copy / cut / paste, also from one map to another with notes, pictures and styles (paste a Markdown list to create a whole branch: links become topic links, quotes and code become notes), duplicate (`Mod+D`), multi-select with `Shift`/`Mod`-click, `Shift`-drag or `Mod+A`.

### Structures and themes
- Structures: Mind map, Balanced map, Logic chart (left / right), Brace map, Org chart (up / down), Tree chart (left / right), Timeline. Any topic can use its own structure.
- Nine themes: Classic, Rainbow, Business, Fresh, Ocean, Sunset, Minimal, Night, Blueprint. Themes are written to the file so XMind shows a similar look; themes made in XMind are read back too.
- Map options: background color, dot grid that moves with the canvas, **compact layout** (branches tuck into free space next to their neighbours) and **equal sibling widths**; a topic's siblings can also be given the same width once from its menu.
- Format panel per topic (drag its left edge to make it wider): text alignment (left / center / right), shape, fill, border, font size, bold / italic / strikethrough, text color, branch line style, color and width.

![Org chart](images/org-dark.png)

### Inside your vault
- Embed a map in any note with `![[map.xmind]]` (or `![[map.xmind#Sheet 2]]`). The embed is interactive: drag to pan, `Mod`+scroll or pinch to zoom, click the fold buttons to expand or collapse branches (only in the preview, the file is not changed) and switch sheets; double-click or the open button opens the editor. It updates when the map changes.
- **Link to a place in a map**: `[[map.xmind#Sheet 2]]` opens that sheet. **Copy link to this topic** in a topic's menu gives you a link that opens the map at exactly that topic (it works for embeds too).
- **Drag notes from the file explorer onto a topic** to link it to the note (several notes become linked subtopics; images are inserted; on blank space they become floating topics). Hovering a topic's link icon shows Obsidian's page preview.
- Export to PNG or SVG with options (1×–3× scale, transparent background, "+N" badges on collapsed branches, current or all sheets); you are asked before an existing file is replaced. Markdown outline export (links to notes are written as links of your vault, so they show up in backlinks and the graph) and copy to clipboard.
- Turn the current note's headings and lists into a mind map with the command **New mind map (Markdown → XMind)**.
- XMind 8 files are opened with their colors, fonts and shapes and saved in the current XMind format; a copy of the original is kept next to it before the first save (can be turned off).
- **Safe with sync**: if the file changes on disk while you have unsaved edits (sync, another device, XMind), you choose to keep yours, load the other version, or keep both (yours is saved as a copy). Text you are still typing counts as an edit, and it is saved when you close the tab or quit Obsidian.
- A thumbnail is stored inside the file like XMind does (refreshed at most once a minute while editing and when the file is closed; can be turned off).
- Large maps stay responsive: only topics that changed are measured and redrawn, and zooming scales a cached picture that is redrawn sharp as soon as you pause.
- Interface in English, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Français, Español, Português (Brasil) and Русский (follows Obsidian or pick one in settings).
- Works on desktop (also in pop-out windows) and mobile (pinch to zoom, drag to pan, hold for the menu).

### Mouse controls
By default, **right-drag moves the canvas** and **left-drag on blank space box-selects** topics; a right click without moving opens the context menu. The middle button and the scroll wheel always move the canvas, `Mod`+scroll zooms. Prefer the other way round? In settings, switch **Mouse controls** to "Left-drag moves the canvas, Shift+left-drag box-selects".

![Logic chart](images/logic-business.png)

## Shortcuts

| Key | Action |
| --- | --- |
| `Tab` / `Enter` / `Shift+Enter` | Subtopic / sibling / sibling before |
| `Mod+Enter` | Parent topic |
| `F2`, `Space`, double-click, typing | Edit text |
| `Delete` / `Backspace` | Delete |
| `Esc` | Cancel a drag / clear the selection |
| Arrow keys | Move selection |
| `Alt+↑/↓` | Reorder topic |
| `Mod+L` / `Mod+]` / `Mod+B` | Relationship / summary / boundary |
| `Mod+K` | Hyperlink |
| `Mod+/` | Collapse / expand |
| `Mod+D` | Duplicate |
| `Mod+A` | Select all topics |
| `Mod+F` | Find |
| `Mod+Shift+O` | Outline view |
| `Mod+Alt+C` / `Mod+Alt+V` | Copy / paste style |
| `Mod+Z` / `Mod+Shift+Z` | Undo / redo |
| Right-drag / left-drag on blank | Move canvas / box select (swappable in settings) |
| Scroll / `Mod`+scroll | Pan / zoom (one wheel notch = 6 %, adjustable; click the zoom level to type a value) |

`Mod` is `Ctrl` on Windows and Linux, `⌘` on macOS.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "XMind Studio".

Manually: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/xmind-studio/` and enable the plugin.

## Development

```
npm install
npm run dev     # watch build
npm run build   # type-check and production build
npm run lint    # the same ESLint rules as the Obsidian plugin review
npm test        # browser tests (needs Python Playwright and Chrome; set CHROME=/path/to/chrome)
```

GitHub Actions runs lint, build and tests on every push (`.github/workflows/ci.yml`). Publishing a GitHub release builds `main.js` and attaches it with `manifest.json` and `styles.css` (`.github/workflows/release.yml`).

---

## 中文说明

### 像 XMind 一样编辑
- **主题**：`Tab` 添加子主题，`Enter` 添加同级主题，`Shift+Enter` 在前面插入，`Mod+Enter` 添加父主题。双击主题、按 `F2` / 空格，或直接开始输入即可编辑文字（`Shift+Enter` 换行）。选中主题后可以直接用中文、日文、韩文输入法打字，不必先进入编辑状态。
- **自由主题**：双击画布空白处。双击主题（或主题边缘附近）总是编辑文字，不会误建自由主题。
- **主题宽度**：选中主题后拖动边缘的小手柄即可调整宽度，文字在其中自动换行；双击手柄（或点「自适应宽度」）恢复为随文字自动变宽，上限可在设置中修改。
- **拖放**：拖到其他主题上成为子主题，拖到主题上下边缘调整顺序，拖到空白处成为自由主题，其他主要主题保持在原来的一侧；`Esc` 取消拖动，`Alt+↑/↓` 调整同级顺序。
- **笔记**支持用 Markdown 写基本格式（`**粗体**`、`*斜体*`、`~~删除线~~`、列表、链接；`Mod+B` / `Mod+I`），带预览页；未修改的笔记保留 XMind 原有格式。**超链接**（网址、其他主题或库中笔记）、**标签**、**图标**（优先级、进度、旗帜、星星、人物、表情、符号、箭头）和**图片**（从库中、从电脑、粘贴或拖入）。选中主题后拖动图片右下角的手柄可等比例调整大小，双击手柄还原。
- **联系**（`Mod+L` 后点击目标主题）：带标题的曲线箭头，控制点可拖动。
- **概要**（`Mod+]`）和**外框**（`Mod+B`），均可加标题。
- **折叠 / 展开**分支（`Mod+/` 或主题末端的小按钮）。
- **多画布**：底部标签页，可新建、重命名、复制、删除，按住标签左右拖动即可调整顺序。
- **流畅动效**：增删、移动主题时平滑过渡，展开时子主题逐层从父主题处放大淡入，收起时由最末端开始逐层缩小淡出回到父主题，缩放和适应窗口同样带动画（遵循系统的“减少动态效果”设置）。
- **查找**（`Mod+F`）：搜索标题、标签、笔记和链接，高亮全部结果，`Enter` / `Shift+Enter` 逐个定位，自动展开折叠的分支。
- **大纲视图**（`Mod+Shift+O` 或工具栏列表按钮）：以可编辑的缩进列表显示当前画布。`Enter` 新建主题，`Tab` / `Shift+Tab` 降级 / 升级，`Alt+↑/↓` 调整顺序，空行按 `Backspace` 删除，`Mod+.` 折叠。
- **格式刷**：选中主题后点击刷子，再点击其他主题即可套用相同样式（双击刷子可连续使用，`Esc` 结束）；右键菜单也有「复制样式 / 粘贴样式」，快捷键 `Mod+Alt+C` / `Mod+Alt+V`。
- **撤销 / 重做**、复制 / 剪切 / 粘贴（可跨导图，保留笔记、图片和样式；粘贴 Markdown 列表直接生成整个分支，其中的链接成为主题链接，引用和代码成为笔记）、创建副本（`Mod+D`），`Shift` / `Mod` 点击、`Shift` 拖动框选或 `Mod+A` 全选。

### 结构与主题风格
- 结构：思维导图、平衡导图、逻辑图（左 / 右）、括号图、组织结构图（上 / 下）、树形图（左 / 右）、时间轴；每个主题都可单独设置结构。
- 9 种主题风格：经典、彩虹、商务、清新、海洋、晚霞、极简、暗夜、蓝图。主题会写入文件，在 XMind 中打开外观相近；XMind 制作的主题也能读取。
- 画布选项：背景颜色、随画布移动缩放的点阵网格、**紧凑布局**（分支可嵌进相邻分支的空隙）、**同级主题等宽**；也可在主题右键菜单中一次性统一同级主题宽度。
- 右侧格式面板（可拖动左边缘调整宽度）：文字左 / 中 / 右对齐，形状、填充、边框、字号、粗体 / 斜体 / 删除线、文字颜色、分支线样式 / 颜色 / 粗细。

### 与笔记库配合
- 用 `![[导图.xmind]]`（或 `![[导图.xmind#画布 2]]`）在笔记中嵌入导图。嵌入可交互：拖动平移，`Mod`+滚轮或双指缩放，点击折叠按钮展开 / 收起分支（只影响预览，不修改文件），可切换画布；双击或点「打开」按钮进入编辑。导图修改后自动更新。
- **链接到导图中的位置**：`[[导图.xmind#画布 2]]` 直接打开对应画布；主题右键菜单中的「复制指向此主题的链接」可得到直达该主题的链接（嵌入时同样有效）。
- **从文件列表把笔记拖到主题上**即可链接该笔记（拖入多个笔记会生成带链接的子主题，图片会插入主题，拖到空白处则成为自由主题）。鼠标悬停在主题的链接图标上会显示 Obsidian 页面预览。
- 导出 PNG / SVG 时可选择倍率（1×–3×）、透明背景、折叠分支显示「+N」、当前画布或全部画布；同名文件存在时会先询问是否替换。也可导出 Markdown 大纲（指向笔记的链接会写成库内链接，出现在反向链接和关系图谱中）或复制到剪贴板。
- 命令 **新建思维导图 (Markdown → XMind)** 可把当前笔记的标题和列表转换为思维导图。
- 可打开 XMind 8 文件并保留颜色、字体和形状，保存时转换为新版 XMind 格式；首次保存前会在旁边保留一份原文件备份（可关闭）。
- **同步更安全**：有未保存修改时文件在磁盘上被改动（同步、其他设备、XMind），会让你选择保留自己的修改、加载另一版本，或两者都保留（你的版本另存为副本）。正在输入的文字也算作修改，关闭标签页或退出 Obsidian 时会一并保存。
- 像 XMind 一样在文件中保存缩略图（编辑时最多每分钟更新一次，关闭文件时更新；可在设置中关闭）。
- 大型导图更流畅：只重新测量和绘制有变化的主题，缩放时先缩放已渲染的画面，停下后再清晰重绘。
- 界面支持 English、简体中文、繁體中文、日本語、한국어、Deutsch、Français、Español、Português (Brasil)、Русский，默认跟随 Obsidian，也可在设置中指定。
- 桌面端（包括弹出窗口）和移动端均可使用（双指缩放、拖动平移、长按打开菜单）。

### 鼠标操作
默认**右键按住拖动移动画布**，**左键在空白处拖动框选**主题；右键单击（不拖动）打开右键菜单。中键拖动和滚轮始终可以移动画布，`Mod`+滚轮缩放（每格 6%，可在设置中调整；点击右下角的百分比可直接输入缩放比例）。习惯另一种方式的话，可在设置的「鼠标操作」中改为「左键拖动移动画布，Shift+左键拖动框选」。

### 安装
在 Obsidian 中：**设置 → 第三方插件 → 浏览**，搜索 “XMind Studio”。

手动安装：从最新 Release 下载 `main.js`、`manifest.json`、`styles.css`，放入 `<库>/.obsidian/plugins/xmind-studio/` 后启用。

## ☕ Support Development
If you find this plugin useful and would like to support its development, you can sponsor me via ko-fi, WeChat or Alipay. Any amount is welcome, thank you!

Please also help spread the word by sharing about the plugin on Twitter, Reddit, or any other social media platform you regularly use.

<p align="center">
  <a href="https://ko-fi.com/pupu31415926" target="_blank">
    <img src="images/31415926.png" width="200" />
  </a>
</p>

<div align="center">
  <table>
    <tr>
      <td align="center">
        <img src="images/wechat-pay.png" alt="Wechat 微信" width="140"><br>
        <b>微信 WeChat</b>
      </td>
      <td align="center">
        <img src="images/alipay.png" alt="Alipay 支付宝" width="140"><br>
        <b>支付宝 Alipay</b>
      </td>
    </tr>
  </table>
</div>


## License

MIT
