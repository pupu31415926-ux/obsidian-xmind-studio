"""1.7.0: alignment guides while floating topics are dragged, and fonts of this computer."""
import os, json
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

HELPERS = """
window.names = (l) => (l ?? []).map((x) => x.title);
window.floats = (list) => { const w = io.createWorkbook('A central topic of some length', 'S'); const r = w.sheets[0].rootTopic;
  r.children = { attached: [...Array(4)].map((_, i) => ({ id: 'm' + i, class: 'topic', title: 'Main ' + i, children: { attached: [{ id: 'k' + i, class: 'topic', title: 'Child ' + i }] } })),
    detached: list.map(([id, title, x, y, kids]) => ({ id, class: 'topic', title, position: { x, y }, ...(kids ? { children: { attached: kids.map((k) => ({ id: k, class: 'topic', title: k })) } } : {}) })) };
  ed.loadWorkbook(w); ed.fit(1, false); ed.zoomBy(0.8, ed.canvas.clientWidth / 2, ed.canvas.clientHeight / 2); ed.applyView(); };
window.box = (id) => { const n = ed.layout.nodes.get(id); return { l: n.x, r: n.x + n.w, cx: n.x + n.w / 2, t: n.y, b: n.y + n.h, cy: n.y + n.h / 2, w: n.w, h: n.h }; };
window.near = (a, b) => Math.abs(a - b) < 0.02;
window.guides = () => [...document.querySelectorAll('.xs-guide')].map((g) => g.dataset.axis);
0"""


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1400, "height": 820})
        await ctx.grant_permissions(["local-fonts"])
        pg = await ctx.new_page()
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
            except Exception as e:
                got = "threw " + str(e).splitlines()[0]
            ok(name if got == want else f"{name}: {got!r} instead of {want!r}", got == want)

        # ================= which edges line up =================
        a = lambda box, others, reach=6: f"(()=>{{const a=guidesMod.alignBox({box},{others},{reach});return [a.dx,a.dy,a.guides.map(g=>g.axis+g.at)]}})()"
        o = "[{x:100,y:100,w:80,h:40}]"
        await eq("left edges", a("{x:103,y:300,w:50,h:30}", o), [-3, 0, ["x100"]])
        await eq("right edges", a("{x:126,y:300,w:50,h:30}", o), [4, 0, ["x180"]])
        await eq("centre lines, vertical", a("{x:118,y:300,w:40,h:30}", o), [2, 0, ["x140"]])
        await eq("top edges", a("{x:400,y:97,w:50,h:30}", o), [0, 3, ["y100"]])
        await eq("bottom edges", a("{x:400,y:112,w:50,h:30}", o), [0, -2, ["y140"]])
        await eq("centre lines, horizontal", a("{x:400,y:108,w:50,h:20}", o), [0, 2, ["y120"]])
        await eq("both directions at once", a("{x:102,y:203,w:50,h:30}", "[{x:100,y:100,w:80,h:40},{x:400,y:200,w:80,h:60}]"), [-2, -3, ["x100", "y200"]])
        await eq("the same size: lines at both edges, none through the text", a("{x:101,y:300,w:80,h:30}", o), [-1, 0, ["x100", "x180"]])
        await eq("the same size as one, centred on another", a("{x:101,y:300,w:80,h:30}", "[{x:100,y:100,w:80,h:40},{x:120,y:500,w:40,h:40}]"), [-1, 0, ["x100", "x140", "x180"]])
        await eq("out of reach: left alone", a("{x:110,y:300,w:45,h:30}", o), [0, 0, []])
        await eq("the line reaches both topics", "(()=>{const g=guidesMod.alignBox({x:100,y:300,w:50,h:30},[{x:100,y:100,w:80,h:40}],6).guides[0];return [g.from,g.to]})()", [100, 330])

        # ================= dragging with the mouse =================
        async def grab(id, dx=0, dy=0):
            x, y = await J("(id)=>{const r=document.querySelector(`.xs-content [data-id=${id}] .xs-topic-shape`)?.getBoundingClientRect()??document.querySelector(`.xs-content [data-id=${id}]`).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}", id)
            await pg.mouse.move(x + dx, y + dy)
            await pg.mouse.down()
            return x + dx, y + dy

        async def drag_by(id, mx, my, grip=(0, 0), release=True):
            """Moves a topic by a distance in map units."""
            k = await J("ed.view.k")
            x, y = await grab(id, *grip)
            await pg.mouse.move(x + mx * k / 2, y + my * k / 2, steps=4)
            await pg.mouse.move(x + mx * k, y + my * k, steps=4)
            if release:
                await pg.mouse.up()

        F = "floats([['f1','A short one',-250,-300],['f2','A noticeably longer title',300,-300],['f3','Third',0,330,['x','y']]])"
        await J(F)
        await pg.wait_for_timeout(500)
        d = await J("box('f2').l - box('f1').l")
        await drag_by("f1", d + 1.5, 90, grip=(-12, 4), release=False)
        ok("a guide shows up while dragging", await J("guides()") == ["x"])
        ok("and a hint how to place freely", await J("document.querySelector('.xs-hint')?.textContent.includes('Alt')"))
        await pg.mouse.up()
        await eq("dropped with left edges exactly aligned", "near(box('f1').l, box('f2').l)", True)
        await eq("guide and hint are gone, no undo step too many", "[guides().length, document.querySelector('.xs-hint.is-visible')===null, ed.undoStack.length]", [0, True, 1])
        await eq("the position survives saving", "(()=>{const l=box('f1').l;ed.loadWorkbook(io.readWorkbook(io.writeWorkbook(ed.wb)));return near(box('f1').l,l)&&near(l,box('f2').l)})()", True)

        await J(F)
        await pg.wait_for_timeout(300)
        d = await J("[box('f2').r - box('f1').r, box('f2').cy - box('f1').cy]")
        await drag_by("f1", d[0] - 3, d[1] + 120)
        await eq("right edges", "near(box('f1').r, box('f2').r)", True)
        await J(F)
        await pg.wait_for_timeout(300)
        await drag_by("f1", 60, 4)
        await eq("same row: top and bottom stay in line with the other topic", "near(box('f1').t, box('f2').t) && near(box('f1').b, box('f2').b)", True)
        await J(F)
        await pg.wait_for_timeout(300)
        d = await J("box('f1').cx")
        await drag_by("f1", -d + 4, 60)
        await eq("centred on the central topic", "near(box('f1').cx, 0)", True)

        # a topic near the edge is scrolled into view when it is selected: that stops once it is dragged
        await J(F + "; ed.view.y -= 70; ed.applyView()")
        await pg.wait_for_timeout(100)
        await grab("f1")
        await pg.mouse.move(420, 300)
        v = await J("ed.view.y")
        await pg.wait_for_timeout(350)
        ok("the map does not slide while a topic is dragged", await J("ed.view.y") == v)
        await pg.keyboard.press("Escape")
        await pg.mouse.up()

        # free placement
        await J(F)
        await pg.wait_for_timeout(300)
        before = await J("box('f1')")
        await pg.keyboard.down("Alt")
        d = await J("box('f2').l - box('f1').l")
        await drag_by("f1", d + 4, 90, grip=(15, -3), release=False)
        ok("Alt: no guides", await J("guides()") == [])
        await pg.mouse.up()
        await pg.keyboard.up("Alt")
        after = await J("box('f1')")
        ok("Alt: moved exactly as far as the pointer, no jump to its middle", abs(after["cx"] - before["cx"] - d - 4) < 0.6 and abs(after["cy"] - before["cy"] - 90) < 0.6)
        await J("window.__guides=false; " + F)
        await pg.wait_for_timeout(300)
        await drag_by("f1", d + 4, 90, release=False)
        ok("switched off: no guides, no hint", await J("guides()") == [] and not await J("document.querySelector('.xs-hint')?.textContent.includes('Alt')"))
        await pg.mouse.up()
        await J("window.__guides=undefined")

        # branches and several topics
        await J(F)
        await pg.wait_for_timeout(300)
        rel = await J("[box('x').l-box('f3').l, box('x').t-box('f3').t]")
        await drag_by("f3", -160, 23, release=False)
        await eq("the whole branch moves along while dragging", "(()=>{const c=document.querySelector('.xs-drag-clone');return ['Third','x','y'].every(s=>[...c.querySelectorAll('text')].some(t=>t.textContent===s))&&!c.querySelector('[data-id]')})()", True)
        await pg.mouse.up()
        ok("and keeps its shape", await J("[box('x').l-box('f3').l, box('x').t-box('f3').t]") == rel)
        await J(F)
        await pg.wait_for_timeout(300)
        gap = await J("[box('f2').cx-box('f1').cx, box('f2').cy-box('f1').cy]")
        await J("ed.sel=new Set(['f1','f2']); ed.paintSelection()")
        await drag_by("f1", 37, 61)
        ok("several floating topics keep their arrangement", await J("(g)=>near(box('f2').cx-box('f1').cx,g[0])&&near(box('f2').cy-box('f1').cy,g[1])&&box('f1').cy>-270", gap))
        await J("ed.undo()")
        await eq("one undo puts them all back", "[box('f1').cy, box('f2').cx]", [-300, 300])
        await grab("f1")
        await pg.mouse.move(500, 700, steps=4)
        await pg.keyboard.press("Escape")
        await pg.mouse.up()
        await eq("Esc still cancels", "[box('f1').cx, document.querySelectorAll('.is-drag-source').length, document.querySelector('.xs-drag-clone')]", [-250, 0, None])
        await J("ed.select('f1')")
        await grab("f1")
        t = await J("(()=>{const r=document.querySelector('.xs-content [data-id=m0]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
        await pg.mouse.move(*t, steps=6)
        await pg.mouse.up()
        await eq("dropping on a topic still attaches", "names(ed.index().topic('m0').children.attached)", ["Child 0", "A short one"])
        await eq("large maps: finding the alignment is quick", """(()=>{const w=io.createWorkbook('R','S');const r=w.sheets[0].rootTopic;r.children={attached:[...Array(60)].map((_,i)=>({id:'a'+i,title:'M'+i,children:{attached:[...Array(50)].map((_,j)=>({id:'a'+i+'_'+j,title:'T'+j}))}})),detached:[{id:'f',title:'F',position:{x:-500,y:-200}}]};
            ed.loadWorkbook(w);ed.view.k=0.2;const moving=new Set(['f']);const t=performance.now();for(let i=0;i<20;i++)guidesMod.alignDragged(ed,{x:-500+i,y:-200,w:60,h:30},moving);return (performance.now()-t)/20<30})()""", True)

        # ================= fonts =================
        await J(F)
        await pg.wait_for_timeout(300)
        await J("ed.select('f2')")
        field = ".xs-panel .xs-font-field"
        await pg.click(field)
        # how many fonts there are differs a lot between computers (GitHub's runners have about 20)
        await pg.wait_for_function("document.querySelectorAll('.xs-font-row').length > 1 && document.querySelector('.xs-font-note').style.display === 'none'")
        real = await J("(async()=>new Set((await queryLocalFonts()).map(f=>f.family)).size)()")
        ok("lists every font of this computer", await J("document.querySelectorAll('.xs-font-row').length") >= real)
        ok("complete list: no note", await J("document.querySelector('.xs-font-note').style.display") == "none")
        ok("fonts are shown in their own look", await J("[...document.querySelectorAll('.xs-font-name')].filter(e=>/DejaVu Serif/.test(getComputedStyle(e).fontFamily)).length") >= 1)
        await pg.keyboard.type("dejavuser")
        await eq("search ignores spaces and case", "document.querySelector('.xs-font-row.is-active .xs-font-name').textContent", "DejaVu Serif")
        w0 = await J("box('f2').w")
        await pg.keyboard.press("Enter")
        await eq("Enter applies it: stored like XMind does, drawn, and in the panel", f"[ed.index().topic('f2').style.properties['fo:font-family'], /DejaVu Serif/.test(document.querySelector('.xs-content [data-id=f2] text').getAttribute('font-family')), document.querySelector('{field} .xs-color-code').textContent, !!document.querySelector('.xs-fonts')]", ["DejaVu Serif", True, "DejaVu Serif", False])
        ok("the topic is measured with the new font", abs(await J("box('f2').w") - w0) > 2)
        ok("the keyboard goes back to the map", await J("document.activeElement === ed.ime"))
        await eq("it survives saving and shows up in exports", "(()=>{const w=io.readWorkbook(io.writeWorkbook(ed.wb));return w.sheets[0].rootTopic.children.detached[1].style.properties['fo:font-family']})()", "DejaVu Serif")
        await J("ed.startEdit('f2')")
        ok("typing in the topic uses the font", "DejaVu Serif" in await J("getComputedStyle(ed.editing.ta).fontFamily"))
        await pg.keyboard.press("Escape")
        await J("ed.select('f2')")
        await pg.click(field)
        await pg.wait_for_timeout(150)
        await eq("the current font is marked and listed as used in this map", "[...document.querySelectorAll('.xs-font-row.is-current .xs-font-name')].map(e=>e.textContent)", ["DejaVu Serif", "DejaVu Serif"])
        await pg.keyboard.type("no such font")
        await eq("a name that is not installed cannot be picked by accident", "[document.querySelectorAll('.xs-font-row.is-none').length, document.querySelectorAll('.xs-font-row.is-active').length]", [1, 0])
        await pg.keyboard.press("Enter")
        await eq("Enter then does nothing", "ed.index().topic('f2').style.properties['fo:font-family']", "DejaVu Serif")
        await pg.keyboard.press("Escape")
        await eq("Esc closes the list", "[!!document.querySelector('.xs-fonts'), document.activeElement.classList.contains('xs-font-field')]", [False, True])
        await pg.click(field)
        await pg.click(".xs-font-row >> nth=0")
        await eq("default takes the font away again", "ed.index().topic('f2').style ?? null", None)
        await J("ed.sel=new Set(['f1','f2','m0']); ed.panel.refresh()")
        await pg.click(field)
        await pg.keyboard.type("DejaVu Sans Mono")
        await pg.keyboard.press("Enter")
        await eq("several topics at once, as one step", "[['f1','f2','m0'].every(i=>ed.index().topic(i).style.properties['fo:font-family']==='DejaVu Sans Mono'), (ed.undo(), ['f1','f2','m0'].some(i=>ed.index().topic(i).style))]", [True, False])

        # font of the whole map
        await J("ed.setStyleProp('fo:font-family','DejaVu Serif',['f1']); ed.select(null)")
        await pg.click(field)
        await pg.keyboard.type("DejaVu Sans Mono")
        await pg.keyboard.press("Enter")
        await eq("map font: every topic follows, a topic's own font wins", "['m1','k1','f2','f1'].map(i=>ed.layout.nodes.get(i).style.fontFamily)", ["DejaVu Sans Mono", "DejaVu Sans Mono", "DejaVu Sans Mono", "DejaVu Serif"])
        await J("ed.setTheme('ocean')")
        await eq("changing the theme keeps the map font", "[ed.layout.nodes.get('m1').style.fontFamily, ed.layout.theme.id]", ["DejaVu Sans Mono", "ocean"])
        await J("ed.addChildTopic(); ed.cancelEdit(); ed.setMapFont(null)")
        await eq("and can be reset", "ed.layout.nodes.get('m1').style.fontFamily", "")

        # values from XMind files
        await eq("font lists of XMind files are understood", "fontsMod.familyCss(\"'NeverMind','DejaVu Serif',sans-serif\",'X')", '"NeverMind", "DejaVu Serif", X')
        await J("ed.setStyleProp('fo:font-family',\"'NeverMind','DejaVu Serif',sans-serif\",['f2']); ed.select('f2')")
        await eq("the panel names the one that is used", f"document.querySelector('{field} .xs-color-code').textContent", "DejaVu Serif")
        await J("ed.setStyleProp('fo:font-family','NeverMind',['f2'])")
        ok("a missing font is pointed out", await J(f"document.querySelector('{field}').textContent !== 'NeverMind' && document.querySelector('{field}').textContent.startsWith('NeverMind')"))
        await eq("theme from XMind without a floating style: setting a font keeps its look", """(()=>{const w=io.createWorkbook('R','S');const r=w.sheets[0].rootTopic;r.children={detached:[{id:'z',title:'Z',position:{x:0,y:200}}]};
            w.sheets[0].theme={id:'x1',centralTopic:{properties:{}},mainTopic:{properties:{'svg:fill':'#123456'}}};ed.loadWorkbook(w);const a=ed.layout.nodes.get('z').fill;ed.setMapFont('DejaVu Serif');const n=ed.layout.nodes.get('z');return [a===n.fill,n.style.fontFamily]})()""", [True, "DejaVu Serif"])

        # no access to the list (phones, permission refused)
        await J(F)
        await J("""(()=>{const real=window.queryLocalFonts.bind(window);ed.select('f1');window.queryLocalFonts=()=>new Promise(r=>{window.__answer=()=>r(real())})})()""")
        await pg.click(field)
        await pg.wait_for_timeout(1500)
        kept = await J("[...document.querySelectorAll('.xs-font-row')].length")
        ok("no answer from the system: the list read before stays", kept >= real)
        await pg.keyboard.press("Escape")
        for how, code in (("not supported", "window.queryLocalFonts=undefined"), ("refused", "window.queryLocalFonts=()=>Promise.reject(new DOMException('denied','NotAllowedError'))")):
            pg3 = await ctx.new_page()
            await pg3.goto(f"file://{OUT}/index.html")
            await pg3.wait_for_function("window.ready")
            await pg3.evaluate(HELPERS)
            await pg3.evaluate(f"{F}; {code}; ed.select('f1'); 0")
            await pg3.click(field)
            await pg3.wait_for_timeout(300)
            ok(f"{how}: common fonts found on this device, with a note", await pg3.evaluate("[...document.querySelectorAll('.xs-font-name')].some(e=>e.textContent==='DejaVu Sans') && ![...document.querySelectorAll('.xs-font-name')].some(e=>e.textContent==='Comic Sans MS') && document.querySelector('.xs-font-note').textContent.length>40"))
            await pg3.keyboard.type("Anton")
            await pg3.keyboard.press("Enter")
            ok(f"{how}: any other font by name", await pg3.evaluate("ed.index().topic('f1').style?.properties['fo:font-family']") == "Anton")
            await pg3.close()

        # the system takes its time: a fresh page has no earlier list to show
        pg2 = await ctx.new_page()
        await pg2.goto(f"file://{OUT}/index.html")
        await pg2.wait_for_function("window.ready")
        await pg2.evaluate("(()=>{const real=window.queryLocalFonts.bind(window);window.queryLocalFonts=()=>new Promise(r=>{window.__answer=()=>r(real())});ed.loadWorkbook(sample('classic'));ed.select(ed.sheet.rootTopic.id)})()")
        await pg2.click(field)
        early = await pg2.evaluate("[document.querySelectorAll('.xs-font-row').length, document.querySelector('.xs-font-note').textContent.length>0]")
        await pg2.wait_for_timeout(1500)
        found = await pg2.evaluate("document.querySelectorAll('.xs-font-row').length")
        await pg2.evaluate("__answer()")
        await pg2.wait_for_timeout(300)
        full = await pg2.evaluate("[document.querySelectorAll('.xs-font-row').length, document.querySelector('.xs-font-note').style.display]")
        ok("slow system: a note, then common fonts, then the full list", early == [1, True] and 1 < found < full[0] and full[1] == "none")
        await pg2.close()

        # native names
        await eq("Chinese interface: Chinese names first, found by either name", """(()=>{const e=fontsMod.fontEntries(['Arial','Microsoft YaHei','SimSun','Zapfino'],true);return [e.map(x=>x.label).slice(0,2).sort(), e.slice(2).map(x=>x.label), fontsMod.searchFonts(e,'雅黑').map(x=>x.family), fontsMod.searchFonts(e,'yahei').map(x=>x.label)]})()""",
                 [["宋体", "微软雅黑"], ["Arial", "Zapfino"], ["Microsoft YaHei"], ["微软雅黑"]])
        await eq("English interface: Latin names, Chinese ones still found", "(()=>{const e=fontsMod.fontEntries(['SimSun','Arial'],false);return [e.map(x=>x.label),fontsMod.searchFonts(e,'宋体').map(x=>x.family)]})()", [["Arial", "SimSun"], ["SimSun"]])

        for l in logs:
            if "PAGEERROR" in l or l.startswith("error"):
                print(l)
        await b.close()

asyncio.run(main())
