"""1.5.0 features: notes as Markdown, export options, find, outline, format painter,
vault drops / link hover, interactive embeds, DOM reuse and bitmap zoom."""
import os
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1400, "height": 820})
        logs = []
        pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(120)
        J = lambda expr: pg.evaluate(expr)

        def ok(name, cond):
            import sys; sys.stdout.flush()
            print(("PASS " if cond else "FAIL ") + name)

        def tid(title):
            return J(f"(()=>{{let id=null;const w=(t)=>{{if(t.title==={title!r})id=t.id;for(const k of ['attached','detached','summary'])for(const c of (t.children?.[k]??[]))w(c)}};w(ed.sheet.rootTopic);return id}})()")

        async def center(id):
            await pg.wait_for_timeout(330)
            return await J(f"(()=>{{const r=document.querySelector('.xs-content [data-id=\"{id}\"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")

        # ---------- 1. notes as Markdown ----------
        html = '<div><b>Bold</b> and <i>italic</i> <a href="https://x.org">link</a></div><ul><li>one</li><li>two<ul><li>deep</li></ul></li></ul>'
        md = await J(f"notes.htmlToMarkdown({html!r})")
        ok("HTML → Markdown keeps bold/italic/link/list: " + md.replace("\n", "⏎"),
           "**Bold**" in md and "*italic*" in md and "[link](https://x.org)" in md and "- one" in md and "  - deep" in md)
        back = await J(f"notes.markdownToHtml({md!r})")
        ok("Markdown → HTML round trip", "<b>Bold</b>" in back and "<i>italic</i>" in back and 'href="https://x.org"' in back and "<li>deep</li>" in back)
        keep = await J(f"""(()=>{{const t={{id:'x',notes:{{plain:{{content:'Bold'}},realHTML:{{content:{html!r}}},ops:{{x:1}}}}}};
            const md=notes.noteMarkdown(t); notes.setNoteMarkdown(t, md); return t.notes.realHTML.content===({html!r}) && !!t.notes.ops}})()""")
        ok("unchanged note keeps its original XMind HTML", keep)
        changed = await J("""(()=>{const t={id:'x'}; notes.setNoteMarkdown(t,'**hi** there'); return [t.notes.plain.content, t.notes.realHTML.content]})()""")
        ok("edited note gets plain text + HTML: " + str(changed), changed[0] == "hi there" and "<b>hi</b>" in changed[1])
        empty = await J("""(()=>{const t={id:'x',notes:{plain:{content:'a'}}}; notes.setNoteMarkdown(t,'  '); return t.notes===undefined})()""")
        ok("empty note removes notes", empty)

        # ---------- 4. export options / badges ----------
        svg = await J("new XMLSerializer().serializeToString(ed.buildExportSvg(undefined,{collapsedBadges:true}))")
        ok("export shows +N badge on folded branch", 'class="xs-toggle is-collapsed"' in svg and ">2</text>" in svg)
        svg2 = await J("new XMLSerializer().serializeToString(ed.buildExportSvg(undefined,{collapsedBadges:false}))")
        ok("badge can be turned off", "xs-toggle" not in svg2)
        ok("no expanded-branch buttons in export", "xs-toggle-bg\" fill=\"#FFFFFF\"" not in svg and svg.count("xs-toggle ") <= 1)
        tr = await J("(()=>{const s=ed.buildExportSvg(undefined,{transparent:true});return s.firstElementChild.tagName})()")
        ok("transparent background has no backdrop rect (first child: %s)" % tr, tr != "rect")
        # full flow through the options dialog: 2 sheets, export all, 3x
        await J("void ed.addSheet()")
        await pg.wait_for_timeout(50)
        await J("window.__exports=null; void ed.exportPng()")
        await pg.wait_for_timeout(100)
        has_scope = await J("!!__modal.contentEl.querySelector('select option[value=all]')")
        ok("export dialog offers 'all sheets' when there are several", has_scope)
        await J("""(()=>{const sels=__modal.contentEl.querySelectorAll('select'); sels[0].value='3'; sels[0].dispatchEvent(new Event('change'));
                 sels[1].value='all'; sels[1].dispatchEvent(new Event('change'));
                 [...__modal.contentEl.querySelectorAll('button')].pop().click()})()""")
        await pg.wait_for_function("window.__exports", timeout=8000)
        names = await J("__exports.map(f=>f.name)")
        ok("one PNG per sheet: " + str(names), len(names) == 2 and all(n.endswith(".png") for n in names) and names[0] != names[1])
        dims = await J("""(async()=>{const f=__exports[0];const blob=new Blob([f.data],{type:'image/png'});const bm=await createImageBitmap(blob);
                        const s=ed.buildExportSvg(ed.wb.sheets[0]);return [bm.width, +s.getAttribute('width')]})()""")
        ok("PNG scale 3× (%s)" % dims, abs(dims[0] - round(dims[1] * 3)) <= 1)
        await J("ed.switchSheet(0)")
        await pg.wait_for_timeout(50)

        # ---------- 5. find ----------
        await pg.click(".xs-canvas", position={"x": 60, "y": 700})
        await pg.keyboard.press("Control+f")
        ok("Mod+F opens the find bar", await J("ed.search.active && document.activeElement.classList.contains('xs-search-input')"))
        await pg.keyboard.type("经验")
        await pg.wait_for_timeout(50)
        hidden = await tid("经验总结")
        ok("match inside a folded branch is revealed and selected", await J(f"ed.sel.has('{hidden}') && ed.layout.nodes.has('{hidden}')"))
        ok("folded ancestor was unfolded", await J(f"!ed.index().parent('{hidden}').branch"))
        ok("current match highlighted", await J(f"!!document.querySelector('.xs-topic.is-search-current[data-id=\"{hidden}\"]')"))
        await pg.fill(".xs-search-input", "x")
        await pg.wait_for_timeout(30)
        await pg.fill(".xs-search-input", "")
        await pg.keyboard.type("Q3")  # label
        await pg.wait_for_timeout(30)
        lab = await tid("竞品分析")
        ok("labels are searched", await J(f"ed.sel.has('{lab}')"))
        await pg.fill(".xs-search-input", "pain points")  # note text
        await pg.wait_for_timeout(30)
        cnt = await J("document.querySelector('.xs-search-count').textContent")
        ok("notes are searched (" + cnt + ")", cnt == "1/1")
        await pg.keyboard.press("Escape")
        ok("Esc closes the find bar and clears highlights", await J("!ed.search.active && !document.querySelector('.is-search-match')"))

        # ---------- 6. outline ----------
        await J("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(80)
        await J("ed.outline.toggle(true)")
        await pg.wait_for_timeout(50)
        rows = await J("ed.outline.rowIds().length")
        ok("outline lists visible topics (%d rows)" % rows, rows >= 17)
        a = await tid("市场调研")
        await J(f"ed.outline.focusRow('{a}')")
        await pg.keyboard.type(" X")
        await pg.keyboard.press("Enter")
        ok("typing edits the title", await J(f"ed.index().topic('{a}').title") == "市场调研 X")
        new_id = await J("ed.primary()")
        ref = await J(f"(()=>{{const r=ed.index().get('{new_id}');return [r.parent.id, r.index]}})()")
        ok("Enter adds a sibling below", ref[0] == await J("ed.sheet.rootTopic.id") and ref[1] == 1)
        await pg.keyboard.type("Child")
        await pg.keyboard.press("Tab")
        ok("Tab indents under the previous sibling", await J(f"ed.index().parent('{new_id}').id") == a)
        ok("title committed before indent", await J(f"ed.index().topic('{new_id}').title") == "Child")
        await pg.keyboard.press("Shift+Tab")
        ok("Shift+Tab outdents", await J(f"ed.index().parent('{new_id}').id") == await J("ed.sheet.rootTopic.id"))
        for _ in range(5):
            await pg.keyboard.press("Backspace")
        await pg.keyboard.press("Backspace")
        ok("Backspace on an empty row deletes it", await J(f"!ed.index().get('{new_id}')"))
        before = await J("ed.undoStack.length")
        await pg.keyboard.press("Control+z")
        ok("undo works inside the outline", await J(f"!!ed.index().get('{new_id}')") and await J("ed.undoStack.length") == before - 1)
        await pg.keyboard.press("Escape")
        ok("Esc leaves the outline", await J("!ed.outline.active"))

        # ---------- 9. format painter ----------
        await J("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(80)
        src = await tid("用户访谈")
        dst = await tid("社交媒体")
        dst2 = await tid("线下活动")
        await J(f"ed.select('{src}'); ed.setStyleProp('fill-color','#FF0000'); ed.setStyleProp('fo:font-weight','bold')")
        await J(f"ed.select('{src}')")
        await J("ed.startPainter()")
        ok("painter mode on", await J("ed.canvas.classList.contains('is-painting')"))
        x, y = await center(dst)
        await pg.mouse.click(x, y)
        st = await J(f"ed.index().topic('{dst}').style?.properties")
        ok("click applies the copied style: " + str(st), st and st.get("fill-color") == "#FF0000" and st.get("fo:font-weight") == "bold")
        ok("single-use painter turns off", await J("!ed.painter"))
        # sticky
        await J(f"ed.select('{src}')")
        await J("ed.startPainter(); ed.startPainter()")
        x, y = await center(dst2)
        await pg.mouse.click(x, y)
        ok("double-clicked painter stays on", await J("!!ed.painter") and await J(f"ed.index().topic('{dst2}').style?.properties?.['fill-color']") == "#FF0000")
        await pg.keyboard.press("Escape")
        ok("Esc stops the painter", await J("!ed.painter"))
        # keyboard copy/paste style
        tgt = await tid("定价策略")
        await J(f"ed.select('{src}')")
        await pg.keyboard.press("Control+Alt+c")
        await J(f"ed.select('{tgt}')")
        await pg.keyboard.press("Control+Alt+v")
        ok("Mod+Alt+C / Mod+Alt+V copy and paste style", await J(f"ed.index().topic('{tgt}').style?.properties?.['fill-color']") == "#FF0000")

        # ---------- 8. vault drops & hover ----------
        tgt = await tid("原型设计")
        x, y = await center(tgt)
        await J("window.__vaultDrop=[{title:'Spec',href:'obsidian://open?vault=V&file=Spec.md'}]")
        await J(f"""(()=>{{const el=document.elementFromPoint({x},{y});const dt=new DataTransfer();
            el.dispatchEvent(new DragEvent('dragover',{{bubbles:true,clientX:{x},clientY:{y},dataTransfer:dt}}));
            el.dispatchEvent(new DragEvent('drop',{{bubbles:true,clientX:{x},clientY:{y},dataTransfer:dt}}))}})()""")
        await pg.wait_for_timeout(120)
        ok("note dropped on a topic links it", await J(f"ed.index().topic('{tgt}').href") == "obsidian://open?vault=V&file=Spec.md")
        n_float = await J("ed.sheet.rootTopic.children.detached.length")
        await J("window.__vaultDrop=[{title:'A',href:'obsidian://open?vault=V&file=A.md'},{title:'B',href:'obsidian://open?vault=V&file=B.md'}]")
        await J("""(()=>{const el=document.elementFromPoint(120,700);const dt=new DataTransfer();
            el.dispatchEvent(new DragEvent('drop',{bubbles:true,clientX:120,clientY:700,dataTransfer:dt}))})()""")
        await pg.wait_for_timeout(120)
        fl = await J("ed.sheet.rootTopic.children.detached.slice(-2).map(t=>[t.title,t.href])")
        ok("notes dropped on empty space become linked floating topics", await J("ed.sheet.rootTopic.children.detached.length") == n_float + 2 and fl[0][0] == "A")
        await pg.wait_for_timeout(350)
        await J(f"""(()=>{{const ic=document.querySelector('.xs-content [data-id="{tgt}"] [data-icon=link]');
            ic.dispatchEvent(new MouseEvent('mouseover',{{bubbles:true}}))}})()""")
        ok("hovering a link icon asks for a page preview", await J("window.__hovered") == "obsidian://open?vault=V&file=Spec.md")

        # ---------- 10. DOM reuse ----------
        await J("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(400)
        keep_id = await tid("用户访谈")
        edit_id = await tid("社交媒体")
        await J(f"window.__keep=document.querySelector('.xs-content [data-id=\"{keep_id}\"]'); window.__edit=document.querySelector('.xs-content [data-id=\"{edit_id}\"]')")
        await J(f"ed.mutate(()=>{{ed.index().topic('{edit_id}').title='社交媒体 + 短视频'}})")
        await pg.wait_for_timeout(50)
        ok("unchanged topic DOM is reused", await J(f"window.__keep===document.querySelector('.xs-content [data-id=\"{keep_id}\"]')"))
        ok("changed topic is redrawn", await J(f"window.__edit!==document.querySelector('.xs-content [data-id=\"{edit_id}\"]') && document.querySelector('.xs-content [data-id=\"{edit_id}\"]').textContent.includes('短视频')"))
        ok("reused topic still positioned correctly", await J(f"(()=>{{const n=ed.layout.nodes.get('{keep_id}');const el=document.querySelector('.xs-content [data-id=\"{keep_id}\"]');return Math.abs(+el.getAttribute('data-tx')-n.x)<0.02}})()"))

        # ---------- 10b. bitmap zoom on large maps ----------
        await J("""(()=>{const wb=io.createWorkbook('Big','S');const r=wb.sheets[0].rootTopic;r.children={attached:[]};
            for(let i=0;i<20;i++){const m={id:'m'+i,title:'Main '+i,children:{attached:[]}};for(let j=0;j<20;j++)m.children.attached.push({id:'s'+i+'_'+j,title:'Sub '+i+'.'+j});r.children.attached.push(m)}
            ed.loadWorkbook(wb)})()""")
        await pg.wait_for_timeout(200)
        await J("ed.wheelZoom(1.3, 500, 400, false)")
        await pg.wait_for_timeout(40)
        live = await J("ed.svg.classList.contains('is-live')")
        attr_before = await J("ed.viewport.getAttribute('transform')")
        ok("large map zooms as a bitmap first", live)
        await pg.wait_for_timeout(260)
        ok("…and is redrawn sharp when idle", await J("!ed.svg.classList.contains('is-live')") and await J("ed.viewport.getAttribute('transform')") != attr_before)
        k = await J("ed.view.k")
        ok("committed transform matches the view", await J(f"ed.viewport.getAttribute('transform').includes('scale({k:.6f})')"))
        await J("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(100)
        await J("ed.wheelZoom(1.3, 500, 400, false)")
        await pg.wait_for_timeout(40)
        ok("small maps redraw directly", await J("!ed.svg.classList.contains('is-live')"))

        # ---------- 7. interactive embed ----------
        bytes_ = await J("(()=>{const w=sample('classic');window.__wbBytes=io.writeWorkbook(w);return true})()")
        await J("mountEmbed(__wbBytes)")
        await pg.wait_for_timeout(200)
        ok("embed renders topics", await J("document.querySelectorAll('.xs-embed .xs-topic').length") > 10)
        ok("embed shows fold buttons", await J("document.querySelectorAll('.xs-embed [data-toggle]').length") > 3)
        folded_child = await J("(()=>{let id=null;const w=(t)=>{if(t.title==='经验总结')id=t.id;for(const c of t.children?.attached??[])w(c)};w(emb.wb.sheets[0].rootTopic);return id})()")
        ok("folded branch hidden in embed", await J(f"!document.querySelector('.xs-embed [data-id=\"{folded_child}\"]')"))
        await J("""(()=>{const tg=document.querySelector('.xs-embed .xs-toggle.is-collapsed');const r=tg.getBoundingClientRect();
            const o={bubbles:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2,pointerId:7,button:0,pointerType:'mouse'};
            tg.dispatchEvent(new PointerEvent('pointerdown',o));tg.dispatchEvent(new PointerEvent('pointerup',o))})()""")
        await pg.wait_for_timeout(80)
        ok("clicking a fold button expands the branch in the embed", await J(f"!!document.querySelector('.xs-embed [data-id=\"{folded_child}\"]')"))
        t0 = await J("document.querySelector('.xs-embed-svg g').getAttribute('transform')")
        await pg.mouse.move(200, 600)
        await pg.mouse.down()
        await pg.mouse.move(260, 640, steps=5)
        await pg.mouse.up()
        t1 = await J("document.querySelector('.xs-embed-svg g').getAttribute('transform')")
        ok("dragging pans the embed", t0 != t1)
        await pg.mouse.move(300, 600)
        await pg.keyboard.down("Control")
        await pg.mouse.wheel(0, -200)
        await pg.keyboard.up("Control")
        await pg.wait_for_timeout(50)
        t2 = await J("document.querySelector('.xs-embed-svg g').getAttribute('transform')")
        ok("Ctrl+wheel zooms the embed", t2 != t1)
        ok("embed has an Open button", await J("document.querySelectorAll('.xs-embed-btn').length") == 4)
        await J("document.querySelectorAll('.xs-embed-btn')[3].click()")
        ok("Open button opens the file", await J("!!window.__opened"))
        await pg.screenshot(path=f"{OUT}/v6.png")

        for l in logs:
            if "PAGEERROR" in l or l.startswith("error"):
                print(l)
        await b.close()

asyncio.run(main())
