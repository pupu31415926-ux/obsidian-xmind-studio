"""1.6.0: bugs found in the 1.5.1 review. Pasting, sides of the map, sheets, odd files, cancelled
drags, input methods, copying between maps, pop-out windows, unused pictures, XMind 8 styles."""
import os, json
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

HELPERS = """
window.names = (l) => (l ?? []).map((x) => x.title);
window.mk = (n) => { const wb = io.createWorkbook('Root', 'S'); const r = wb.sheets[0].rootTopic;
  r.children = { attached: [...Array(n)].map((_, i) => ({ id: 'm' + i, class: 'topic', title: 'M' + i })) }; return wb; };
window.sides = () => { const f = (s) => ed.layout.root.children.filter((c) => c.side === s).sort((a, b) => a.y - b.y).map((c) => c.topic.title).join(' ');
  return f('right') + ' | ' + f('left'); };
window.drop = (ids, target, mode) => { ed.sel = new Set(ids); ed.drag = { kind: 'topic', id: ids[0] }; ed.performDrop({ id: target, mode, x: 700, y: -300 }); ed.drag = { kind: 'none' }; };
window.paste = (text, e = ed) => { const dt = new DataTransfer(); dt.setData('text/plain', text); e.focus();
  e.canvas.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: dt })); };
window.png = async (w = 60) => { const c = document.createElement('canvas'); c.width = c.height = w; const x = c.getContext('2d');
  for (let i = 0; i < 900; i++) { x.fillStyle = 'rgb(' + [0, 0, 0].map(() => (Math.random() * 255) | 0) + ')'; x.fillRect(Math.random() * w, Math.random() * w, 5, 5); }
  return new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer()); };
0"""

LEGACY = """<?xml version="1.0" encoding="UTF-8"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:svg="http://www.w3.org/2000/svg" version="2.0">
<sheet id="s1" style-id="map1"><topic id="r1"><title>Old map</title><children><topics type="attached">
<topic id="a1" style-id="st1"><title>Styled</title></topic><topic id="a2"><title>Plain</title></topic></topics></children>
<boundaries><boundary id="b1" range="(0,1)" style-id="bd1"/></boundaries></topic>
<relationships><relationship id="rel" end1="a1" end2="a2" style-id="rs1"/></relationships><title>Sheet 1</title></sheet></xmap-content>"""
STYLES = """<?xml version="1.0" encoding="UTF-8"?><xmap-styles xmlns="urn:xmind:xmap:xmlns:style:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg" version="2.0">
<styles><style id="st1" type="topic"><topic-properties svg:fill="#FF0000" fo:color="#FFFFFF" fo:font-size="20pt" fo:font-family="$system$" fo:font-style="false" shape-class="org.xmind.topicShape.ellipse"/></style>
<style id="rs1" type="relationship"><relationship-properties line-color="#00AA00"/></style>
<style id="bd1" type="boundary"><boundary-properties svg:fill="#0000FF" svg:opacity=".2" line-color="#0000FF"/></style>
<style id="map1" type="map"><map-properties svg:fill="#FFFBE6" svg:opacity=".6"/></style></styles></xmap-styles>"""


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1400, "height": 820})
        logs = []
        pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        J = pg.evaluate
        await J(HELPERS)

        def ok(name, cond):
            print(("PASS " if cond else "FAIL ") + name, flush=True)

        async def eq(name, expr, want):
            try:
                got = await J(expr)
            except Exception as e:  # a check must not stop the others
                got = "threw " + str(e).splitlines()[0]
            ok(name if got == want else f"{name}: {got!r} instead of {want!r}", got == want)

        load = lambda expr: J(f"ed.loadWorkbook({expr})")

        # ---------- pasting text ----------
        for text, want in [("2024.12 计划", "2024.12 计划"), ("3.14 is pi", "3.14 is pi"), ("-5 degrees", "-5 degrees"), ("- **重点**：内容", "重点：内容"), ("2 * 3 * 4", "2 * 3 * 4"), ("snake_case_name", "snake_case_name")]:
            await load("mk(2)")
            await J("ed.clipboard=null; ed.select('m0')")
            await J(f"paste({json.dumps(text)})")
            await eq(f"pasting “{text}”", "names(ed.index().topic('m0').children?.attached)", [want])
        await eq("numbered and bulleted lists still nest", "(()=>{const t=ops.outlineToTopics('1. A\\n   - A1\\n   - A2\\n2) B');return [names(t),names(t[0].children.attached)]})()", [["A", "B"], ["A1", "A2"]])
        await eq("a link becomes the topic's link", "(()=>{const t=ops.outlineToTopics('- [Docs](https://x.org/a)\\n- [[Folder/Note|My note]]\\n- https://y.org');return t.map(x=>[x.title,x.href])})()",
                 [["Docs", "https://x.org/a"], ["My note", "[[Folder/Note]]"], ["https://y.org", "https://y.org"]])
        await eq("quotes, code and tables become notes", "(()=>{const t=ops.outlineToTopics('- A\\n  > quoted\\n- B\\n  ```js\\n  let a = 1\\n\\n  - no topic\\n  ```\\n- C\\n\\n| x | y |\\n|---|---|\\n\\n---\\n- D');return [names(t), t.map(x=>notes.noteMarkdown(x))]})()",
                 [["A", "B", "C", "D"], ["quoted", "```js\nlet a = 1\n\n- no topic\n```", "| x | y |\n|---|---|", ""]])
        await eq("Markdown outline survives a round trip", """(()=>{const T=(title,x={},k=[])=>({id:title,title,...x,...(k.length?{children:{attached:k}}:{})});
            const src=[T('A [draft]',{href:'https://x.org/a(1)'},[T('A1',{notes:{plain:{content:'n1'}}})]),T('B',{href:'xmind:#A'})];
            const back=ops.outlineToTopics(ops.topicsToOutline(src));return [back[0].title,back[0].href,back[0].children.attached[0].title,notes.noteMarkdown(back[0].children.attached[0]),back[1].title,back[1].href??null]})()""",
                 ["A [draft]", "https://x.org/a(1)", "A1", "n1", "B", None])

        # ---------- main topics stay on their side; drops land where the line is drawn ----------
        await load("mk(6)")
        await eq("start: three on each side, left side from the bottom up", "sides()", "M0 M1 M2 | M5 M4 M3")
        await J("ed.select('m4'); ed.moveSibling(-1)")
        await eq("Alt+↑ moves a left topic up", "sides()", "M0 M1 M2 | M4 M5 M3")
        await load("mk(6)")
        await J("drop(['m0'],'m4','before')")
        await eq("dropped on the top edge of a left topic: above it, nobody else changes sides", "sides()", "M1 M2 | M5 M0 M4 M3")
        await load("mk(6)")
        await J("drop(['m4'],'m2','after')")
        await eq("dropped below the last right topic", "sides()", "M0 M1 M2 M4 | M5 M3")
        await load("mk(6)")
        await J("drop(['m0'],null,'float')")
        await eq("dragged out of the map", "sides()", "M1 M2 | M5 M4 M3")
        await load("mk(6)")
        await J("ed.select('m0'); ed.duplicateSelection()")
        await eq("duplicated", "sides()", "M0 M0 M1 M2 | M5 M4 M3")
        await load("mk(6)")
        await J("ed.sel=new Set(['m0','m1']); ed.deleteSelection()")
        await eq("deleted", "sides()", "M2 | M5 M4 M3")
        await J("ed.undo()")
        await eq("undo brings them back", "sides()", "M0 M1 M2 | M5 M4 M3")
        await J("(()=>{const w=mk(3);w.sheets[0].rootTopic.structureClass='org.xmind.ui.timeline.horizontal';ed.loadWorkbook(w)})()")
        await eq("timeline: left and right edges of a topic decide", "(()=>{const n=ed.layout.nodes.get('m1');const r=ed.canvas.getBoundingClientRect();const at=(x,y)=>({clientX:r.left+x*ed.view.k+ed.view.x,clientY:r.top+y*ed.view.k+ed.view.y});ed.drag={kind:'topic',id:'m0'};ed.sel=new Set(['m0']);const a=ed.computeDrop(at(n.x+2,n.y+n.h/2)).mode,b=ed.computeDrop(at(n.x+n.w-2,n.y+n.h/2)).mode;ed.drag={kind:'none'};return [a,b]})()", ["before", "after"])

        # ---------- sheets ----------
        three = "(()=>{const wb=mk(2);wb.sheets=[0,1,2].map(i=>{const s=JSON.parse(JSON.stringify(mk(2).sheets[0]));s.id='s'+i;s.title='S'+i;return s});return wb})()"
        await load(three)
        await J("ed.switchSheet(1); void ed.deleteSheet(0)")
        await pg.wait_for_timeout(40)
        await J("[...__modal.contentEl.querySelectorAll('button')].pop().click()")
        await pg.wait_for_timeout(40)
        await eq("deleting another sheet keeps the current one open", "ed.sheet.title", "S1")
        await load(three)
        await J("ed.moveSheet(2,-1)")
        await eq("moving another sheet keeps the current one open", "[ed.sheet.title, ed.wb.sheets.map(s=>s.title)]", ["S0", ["S0", "S2", "S1"]])
        await J("ed.select('m0'); ed.startRelationship(); ed.switchSheet(1)")
        await eq("a relationship cannot be started on one sheet and ended on another", "ed.relFrom", None)
        await J("(()=>{const w=" + three + ";w.metadata.activeSheetId='s2';ed.loadWorkbook(w)})()")
        await eq("opens at the sheet XMind showed last", "ed.sheet.title", "S2")
        await eq("and records it", "(()=>{ed.wb.sheets.pop();return io.readWorkbook(io.writeWorkbook(ed.wb,{activeSheetId:'s1'})).metadata.activeSheetId})()", "s1")
        await load("mk(2)")
        await J("""(()=>{ed.wb.sheets.push(JSON.parse(JSON.stringify(ed.wb.sheets[0])));ed.wb.sheets[1].id='z';window.__exportOpts={allSheets:true};window.__exports=null;void ed.exportSvg()})()""")
        await pg.wait_for_timeout(60)
        await J("[...__modal.contentEl.querySelectorAll('button')].pop().click()")
        await pg.wait_for_function("window.__exports")
        await eq("sheets with the same title export to different files", "(()=>{window.__exportOpts={};return __exports.map(f=>f.name)})()", ["test - S.svg", "test - S (2).svg"])

        # ---------- history ----------
        await load("mk(3)")
        await J("ed.select('m0'); window.__changes=0; ed.toggleFold(); ed.setStyleProp('svg:fill',null); ed.clearMarkers()")
        await eq("actions that change nothing add no undo step and save nothing", "[ed.undoStack.length, window.__changes]", [0, 0])
        await load(three)
        await J("ed.setStyleProp('svg:fill','#FF0000',['m0']); ed.setStyleProp('svg:fill','#00FF00',['m0'])")
        await eq("undo steps share the sheets that did not change", "ed.undoStack.map(s=>s.sheets.length).join() + (ed.undoStack[1].size < ed.undoStack[0].size / 2)", "3,3true")
        await J("ed.undo(); ed.undo()")
        await eq("undo works across the shared history", "ed.index().topic('m0').style ?? null", None)

        # ---------- text wrapping ----------
        await eq("a long URL is wrapped", "(()=>{const l=layoutMod.wrapText('https://example.com/'+'a'.repeat(200),'14px sans-serif',260);return l.length>3 && l.join('').length===220})()", True)
        await eq("no line starts with closing punctuation", "(()=>{const bad=[];for(let w=60;w<260;w+=7){const l=layoutMod.wrapText('这是一段（用来测试）的中文，标点；不会跑到行首。“引号”也一样！真的？是的、没错','14px sans-serif',w);l.forEach((x,i)=>{if(i&&/^[，。；！？、）”]/.test(x))bad.push(x);if(i<l.length-1&&/[（“]$/.test(x))bad.push(x)})}return bad})()", [])
        await eq("wrapping keeps every character", "(()=>{const s='Obsidian（XMind）插件，version 1.6：支持 emoji 😀😀😀😀😀😀😀😀😀😀 和 CJK。';return [40,60,90,200].every(w=>layoutMod.wrapText(s,'14px sans-serif',w).join('').replace(/ /g,'')===s.replace(/ /g,''))})()", True)
        await eq("emoji are never cut in half", "layoutMod.wrapText('😀'.repeat(40),'14px sans-serif',100).every(l=>!/^[\\udc00-\\udfff]|[\\ud800-\\udbff]$/.test(l))", True)

        # ---------- files that are a little off ----------
        await eq("numbers, nulls and strings where XMind writes something else", """(()=>{ed.loadWorkbook(io.fromJson([null,{id:'s',title:'x',rootTopic:{id:1,title:2024,notes:null,children:{attached:[{id:'a',title:5,labels:'one',markers:null},null,{title:null,notes:'hi',markers:[{markerId:'star-red'},null]}],detached:null}}}]));
            const r=ed.sheet.rootTopic;return [r.id,r.title,names(r.children.attached),r.children.attached[0].labels,r.children.attached[1].markers.length,ed.layout.all.length]})()""",
                 ["1", "2024", ["5", ""], ["one"], 1, 3])
        await eq("repeated ids are made unique", "(()=>{ed.loadWorkbook(io.fromJson([{id:'s',title:'x',rootTopic:{id:'r',title:'r',children:{attached:[{id:'a',title:'one'},{id:'a',title:'two'}]}}}]));return ed.layout.nodes.size})()", 3)

        # ---------- links to folded topics ----------
        await J("(()=>{const w=mk(2);const m=w.sheets[0].rootTopic.children.attached[0];m.children={attached:[{id:'deep',title:'deep'}]};m.branch='folded';ed.loadWorkbook(w);ed.followLink('xmind:#deep')})()")
        await eq("following a link unfolds the branch it points into", "[ed.layout.nodes.has('deep'), ed.primary()]", [True, "deep"])

        # ---------- cancelled drags ----------
        pos = "(()=>{const r=document.querySelector('.xs-content [data-id=m0]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"
        for how in ("Escape", "pointercancel"):
            await load("mk(4)")
            await pg.wait_for_timeout(350)
            x, y = await J(pos)
            await pg.mouse.move(x, y)
            await pg.mouse.down()
            await pg.mouse.move(x + 60, y + 170, steps=6)
            dragging = await J("ed.canvas.classList.contains('is-dragging')")
            if how == "Escape":
                await pg.keyboard.press("Escape")
            else:
                await J("ed.canvas.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1}))")
            await pg.mouse.up()
            await eq(f"{how} cancels a drag", f"[{str(dragging).lower()}, ed.canvas.classList.contains('is-dragging'), ed.sheet.rootTopic.children.detached ?? null, sides(), ed.undoStack.length]", [True, False, None, "M0 M1 | M3 M2", 0])
        await J("ed.select('m0')")
        await pg.wait_for_timeout(50)
        x, y = await J("(()=>{const r=document.querySelector('.xs-resize').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
        await pg.mouse.move(x, y)
        await pg.mouse.down()
        await pg.mouse.move(x + 90, y, steps=5)
        wide = await J("ed.index().topic('m0').width ?? 0")
        await pg.keyboard.press("Escape")
        await pg.mouse.up()
        ok("Escape restores the width while resizing", wide > 60 and await J("ed.index().topic('m0').width === undefined"))

        # ---------- touch: long press ----------
        await load("mk(4)")
        await pg.wait_for_timeout(350)
        x, y = await J(pos)
        touch = "(type,x,y)=>document.elementFromPoint(%f,%f).dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:9,pointerType:'touch',button:0,clientX:x,clientY:y}))" % (x, y)
        await J("window.__lastMenu=null; const c=ed.canvas.setPointerCapture; ed.canvas.setPointerCapture=()=>{}; 0")
        await J(f"({touch})('pointerdown',{x},{y})")
        await pg.wait_for_timeout(650)
        ok("holding a finger still opens the menu", await J("!!window.__lastMenu && ed.sel.has('m0')"))
        await J(f"({touch})('pointerup',{x},{y})")
        await J("window.__lastMenu=null")
        await J(f"({touch})('pointerdown',{x},{y})")
        await J(f"({touch})('pointermove',{x}+40,{y}+40)")
        await pg.wait_for_timeout(650)
        ok("moving the finger drags instead", await J("!window.__lastMenu"))
        await J("ed.cancelDrag(); ed.pointers.clear(); delete ed.canvas.setPointerCapture; 0")

        # ---------- input methods ----------
        await load("mk(3)")
        await pg.wait_for_timeout(350)
        x, y = await J(pos)
        await pg.mouse.click(x, y)
        ok("a selected topic leaves a text field focused", await J("document.activeElement === ed.ime"))
        cdp = await pg.context.new_cdp_session(pg)
        for s in ("n", "ni", "nihao"):
            await cdp.send("Input.imeSetComposition", {"text": s, "selectionStart": len(s), "selectionEnd": len(s)})
        ok("composition starts the editor at once", await J("ed.isEditing() && ed.editing.ta.value === 'nihao'"))
        await cdp.send("Input.insertText", {"text": "你好"})
        await pg.keyboard.press("Enter")
        await eq("typing Chinese over a selected topic keeps every key", "[ed.index().topic('m0').title, ed.isEditing(), document.activeElement === ed.ime]", ["你好", False, True])
        await pg.keyboard.type("Abc")
        await eq("plain typing starts editing", "[ed.isEditing(), ed.index().topic('m0').title]", [True, "Abc"])
        for _ in range(3):
            await pg.keyboard.press("Backspace")
        x2, y2 = await J("(()=>{const r=ed.canvas.getBoundingClientRect();return [r.x+30,r.bottom-60]})()")
        await pg.mouse.click(x2, y2)
        await eq("typed by accident and removed again: the title comes back", "[ed.isEditing(), ed.index().topic('m0').title]", [False, "你好"])
        await pg.keyboard.type("zz")
        await eq("typing without a selection does nothing", "[ed.isEditing(), ed.ime.value]", [False, ""])
        await J("window.__lastMenu=null; ed.select('m1'); ed.ime.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})); 0")
        await eq("the menu key opens the menu of the selected topic", "(window.__lastMenu?.items.length ?? 0) > 15", True)
        await pg.keyboard.press("Control+a")
        await eq("Mod+A selects every topic", "ed.sel.size", 4)
        await J("ed.select('m1')")
        await pg.keyboard.press("Tab")
        await eq("shortcuts still work from the text field", "names(ed.index().topic('m1').children?.attached).length", 1)
        await pg.keyboard.press("Escape")

        # ---------- copying between maps, unused pictures ----------
        await load("mk(2)")
        await J("(async()=>{await ed.insertImageBytes('m0', await png(), 'a.png'); ed.index().topic('m0').notes={plain:{content:'note'}}; ed.select('m0'); ed.copyFromMenu(false); window.e2=mountEditor(); })()")
        await J("(()=>{const e=window.e2;e.select(e.sheet.rootTopic.children.attached[0].id);e.pasteFromMenu();const t=e.selectedTopics()[0];window.pasted=[t.title,t.notes?.plain?.content,!!e.wb.files.get(t.image?.src.slice(4))]})()")
        await eq("topics copied to another map keep notes and pictures", "pasted", ["M0", "note", True])
        await J("e2.select(e2.sheet.rootTopic.id); paste(ed.clipboard.text.replace(/\\n/g,'\\r\\n')+'\\r\\n', e2)")
        await eq("Windows line breaks on the clipboard do not turn them into plain text", "e2.selectedTopics()[0]?.notes?.plain?.content ?? null", "note")
        await J("e2.unload()")
        await eq("a removed picture leaves the file, undo brings it back", """(()=>{const has=()=>[...io.readWorkbook(io.writeWorkbook(ed.wb)).files.keys()].some(k=>k.startsWith('resources/'));
            ed.select('m0');const a=has();ed.removeImage();const b=has();ed.undo();return [a,b,has(),!!ed.resolveImage(ed.index().topic('m0').image.src)]})()""", [True, False, True, True])
        await eq("pictures mentioned elsewhere in the archive are kept", "(()=>{const w=mk(1);w.files.set('resources/x1.png',new Uint8Array([1]));w.files.set('resources/x2.png',new Uint8Array([2]));w.files.set('resources/附件 1.png',new Uint8Array([3]));w.files.set('comments.json',new TextEncoder().encode('{\"i\":\"x2.png\"}'));return [...io.readWorkbook(io.writeWorkbook(w)).files.keys()].filter(k=>k.startsWith('resources')).sort()})()",
                 ["resources/x2.png", "resources/附件 1.png"])

        # ---------- pop-out window (another document with its own classes) ----------
        await J("""(()=>{const f=document.createElement('iframe');f.style.cssText='position:fixed;left:0;top:0;width:1100px;height:760px;z-index:60;background:#fff';document.body.appendChild(f);
            const w=f.contentWindow,d=f.contentDocument;d.body.style.margin='0';d.head.appendChild(d.importNode(document.querySelector('link[rel=stylesheet]'),true));
            for(const k of Object.keys(Element.prototype))if(!(k in w.Element.prototype))w.Element.prototype[k]=Element.prototype[k];w.Node.prototype.empty=Node.prototype.empty;
            window.activeDocument=d;window.pop=mountEditor(d);window.popFrame=f})()""")
        await pg.wait_for_timeout(450)
        x, y = await J("(()=>{const id=pop.sheet.rootTopic.children.attached[0].id;window.pid=id;const r=pop.content.querySelector('[data-id=\"'+id+'\"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
        await pg.mouse.click(x, y)
        await eq("pop-out window: clicking selects", "pop.sel.has(pid)", True)

        async def aim():
            """Selecting a topic near the edge scrolls it into view: wait until it stands still."""
            where = "(()=>{const r=pop.content.querySelector('[data-id=\"'+pid+'\"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"
            at = await J(where)
            for _ in range(40):
                await pg.wait_for_timeout(100)
                now = await J(where)
                if now == at:
                    break
                at = now
            return at

        x, y = await aim()
        await pg.mouse.dblclick(x, y)
        await eq("pop-out window: double click edits", "pop.isEditing()", True)
        await pg.keyboard.press("Escape")
        await J("window.__lastMenu=null")
        x, y = await aim()
        await pg.mouse.click(x, y, button="right")
        await eq("pop-out window: right click opens the topic menu", "(window.__lastMenu?.items.length ?? 0) > 15", True)
        await J("pop.unload(); popFrame.remove(); window.activeDocument=document; 0")
        await eq("moved to another window: listeners follow", "(()=>{const e=mountEditor();let n=0;const f=document.createElement('iframe');document.body.appendChild(f);f.contentDocument.body.appendChild(e.el);e.canvas.__migrated?.(f.contentWindow);e.onCopy=()=>{n++};Object.defineProperty(f.contentDocument,'activeElement',{value:e.canvas});f.contentDocument.dispatchEvent(new f.contentWindow.ClipboardEvent('copy'));e.unload();f.contentDocument.dispatchEvent(new f.contentWindow.ClipboardEvent('copy'));f.remove();return n})()", 1)

        # ---------- random edits: kept DOM = fresh drawing, undo = exact previous state ----------
        await J("ed.loadWorkbook(sample('classic'))")
        await eq("300 random edits: the updated drawing equals one drawn from scratch, undo restores every state", """(()=>{
            let seed=42;const R=(n)=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed%n};
            const motion=ed.reducedMotion;ed.reducedMotion=true;
            const structs=['org.xmind.ui.map.unbalanced','org.xmind.ui.map.clockwise','org.xmind.ui.logic.right','org.xmind.ui.org-chart.down','org.xmind.ui.tree.right','org.xmind.ui.brace.right','org.xmind.ui.timeline.horizontal'];
            const strip=(g)=>{const c=g.cloneNode(true);c.querySelectorAll('.is-selected').forEach(e=>e.classList.remove('is-selected'));return c.innerHTML};
            const fresh=()=>{const g=document.createElementNS('http://www.w3.org/2000/svg','g');rendererMod.renderLayout(ed.layout,ed.sheet,g,{interactive:true,reuse:true,selectedRel:null,selectedBoundary:null,selectedSummary:null,editingId:null});return g.innerHTML};
            const states=[JSON.stringify(ed.wb.sheets)];
            for(let i=0;i<300;i++){
              const all=ed.layout.all;const n=all[R(all.length)];ed.sel=new Set([n.id]);ed.selRel=ed.selBoundary=ed.selSummary=null;
              const op=R(13);const before=ed.undoStack.length;
              if(op===0)ed.mutate(()=>{n.topic.title='T'+i+' '+'字'.repeat(R(30))});
              else if(op===1){ed.addChildTopic();ed.cancelEdit()}
              else if(op===2){ed.addSibling();ed.cancelEdit()}
              else if(op===3&&all.length>12)ed.deleteSelection();
              else if(op===4)ed.toggleFold();
              else if(op===5)ed.moveSibling(R(2)?1:-1);
              else if(op===6)ed.duplicateSelection();
              else if(op===7){const t=all[R(all.length)];drop([n.id],t.id,['child','before','after'][R(3)])}
              else if(op===8)drop([n.id],null,'float');
              else if(op===9)ed.setStyleProp('svg:fill','#'+(0x100000+R(0xefffff)).toString(16));
              else if(op===10){ed.select(ed.sheet.rootTopic.id);ed.setStructure(structs[R(structs.length)])}
              else if(op===11&&n.kind==='attached')ed.addBoundaryToSelection();
              else if(op===12&&n.kind==='attached'){ed.addSummaryToSelection();ed.cancelEdit()}
              const steps=ed.undoStack.length-before;
              if(steps>1)return 'step '+i+' op '+op+' added '+steps+' undo steps';
              if(steps===1||ed.undoStack.length===200&&JSON.stringify(ed.wb.sheets)!==states[states.length-1])states.push(JSON.stringify(ed.wb.sheets));
              else if(JSON.stringify(ed.wb.sheets)!==states[states.length-1])return 'step '+i+' op '+op+' changed the map without an undo step';
              ed.selRel=ed.selBoundary=ed.selSummary=null;ed.paint();
              if(strip(ed.content)!==fresh())return 'step '+i+' op '+op+': drawing differs';
            }
            while(ed.undoStack.length){states.pop();ed.undo();if(JSON.stringify(ed.wb.sheets)!==states[states.length-1])return 'undo to '+states.length+' differs'}
            ed.reducedMotion=motion;return 'ok'})()""", "ok")

        # ---------- format panel ----------
        await eq("width lists show the current value, whatever the theme uses", """(()=>{const out=[];for(const th of ['classic','minimal','blueprint','business']){ed.loadWorkbook(sample(th));
            for(const n of ed.layout.all){ed.select(n.id);ed.panel.tab='style';ed.panel.refresh();for(const s of ed.el.querySelectorAll('.xs-panel select'))if(s.selectedIndex<0)out.push(th+' '+n.role)}
            ed.sel.clear();ed.selRel=ed.sheet.relationships[0].id;ed.panel.refresh();for(const s of ed.el.querySelectorAll('.xs-panel select'))if(s.selectedIndex<0)out.push(th+' relationship')}return [...new Set(out)]})()""", [])

        # ---------- XMind 8 styles ----------
        await J(f"window.old8=io.fromLegacyParts({json.dumps(LEGACY)},{json.dumps(STYLES)}); ed.loadWorkbook(old8)")
        await eq("XMind 8: colours, sizes and shapes are kept", "(()=>{const n=ed.layout.nodes.get('a1');return [n.fill,n.text,n.style.fontSize,n.style.shape,n.style.fontFamily,n.style.fontStyle,ed.layout.nodes.get('a2').topic.style??null]})()", ["#FF0000", "#FFFFFF", 20, "ellipse", "", "normal", None])
        await eq("XMind 8: relationship, boundary and background too", "[ed.sheet.relationships[0].style.properties['line-color'], ed.sheet.rootTopic.boundaries[0].style.properties['svg:fill'], ed.layout.theme.background]", ["#00AA00", "rgba(0,0,255,0.2)", "#FFFBE6"])

        # ---------- links to places in a map, embeds ----------
        await J("window.bytes3=(()=>{const w=" + three + ";w.sheets[1].title='50% done';w.sheets[2].rootTopic.children.attached[1]={id:'deep2',title:'Parent',branch:'folded',children:{attached:[{id:'leaf',title:'Leaf'}]}};return io.writeWorkbook(w)})()")
        emb = lambda sub: f"(async()=>{{const box=await mountEmbed(bytes3,{json.dumps(sub)});await new Promise(r=>setTimeout(r,50));const r=[emb.sheetIdx,box.textContent.includes('Leaf'),!!box.querySelector('.xs-embed-error')];box.remove();return r}})()"
        await eq("embed of a sheet with % in its name", emb("#50% done"), [1, False, False])
        await eq("embed of a sheet, encoded", emb("#50%25%20done"), [1, False, False])
        await eq("embed of a topic unfolds its branch", emb("#^leaf"), [2, True, False])
        await eq("PNG scale: very large maps use the whole canvas limit", "[exportMod.safeScale(1000,500,3), +(exportMod.safeScale(3000,40000,2)*40000).toFixed(0)]", [3, 16384])

        for l in logs:
            if "PAGEERROR" in l or l.startswith("error"):
                print(l)
        await b.close()

asyncio.run(main())
