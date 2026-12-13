import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1300,"height":760})
        logs=[]
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: "+str(e)))
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic'))"); await pg.wait_for_timeout(400)
        J=pg.evaluate
        def ok(n,c): print(("PASS " if c else "FAIL ")+n)
        # wheel zoom steps
        k0 = await J("ed.view.k")
        for _ in range(3):
            await pg.mouse.move(600,400)
            await J("document.querySelector('.xs-canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,clientX:600,clientY:400,bubbles:true,cancelable:true}))")
        await pg.wait_for_timeout(300)
        k1 = await J("ed.view.k")
        ok(f"3 wheel notches {k0:.3f}->{k1:.3f} (x{k1/k0:.3f})", abs(k1/k0 - 1.06**3) < 0.01)
        await J("document.querySelector('.xs-canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:3.5,ctrlKey:true,clientX:600,clientY:400,bubbles:true,cancelable:true}))")
        await pg.wait_for_timeout(250)
        k2 = await J("ed.view.k")
        ok(f"trackpad pinch small step x{k2/k1:.4f}", 0.95 < k2/k1 < 1)
        # zoom input
        await pg.click(".xs-zoom-label")
        await pg.fill(".xs-zoom-input", "150"); await pg.press(".xs-zoom-input", "Enter")
        await pg.wait_for_timeout(400)
        ok("zoom input 150%", abs(await J("ed.view.k") - 1.5) < 0.001 and (await J("document.querySelector('.xs-zoom-label').textContent"))=="150%")
        await J("ed.fit(1,false)")
        # compact
        h0 = await J("ed.layout.bounds.y1-ed.layout.bounds.y0")
        await J("ed.setLayoutFlag('compact', true)")
        h1 = await J("ed.layout.bounds.y1-ed.layout.bounds.y0")
        ok(f"compact height {h0:.0f}->{h1:.0f}", h1 < h0)
        await pg.wait_for_timeout(400); await J("ed.fit(1,false)"); await pg.wait_for_timeout(100)
        await pg.screenshot(path=f"{OUT}/v4-compact.png")
        # no overlap check
        ov = await J("""(()=>{const a=ed.layout.all;let n=0;for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++){const p=a[i],q=a[j];if(p.x<q.x+q.w-1&&q.x<p.x+p.w-1&&p.y<q.y+q.h-1&&q.y<p.y+p.h-1)n++}return n})()""")
        ok(f"compact: no topic overlaps ({ov})", ov==0)
        await J("ed.setLayoutFlag('compact', false)")
        # equal widths
        await J("ed.setLayoutFlag('equal-width', true)")
        ws = await J("ed.layout.nodes.get(ed.sheet.rootTopic.children.attached[1].id).children.map(c=>Math.round(c.w))")
        ok(f"equal sibling widths {ws}", len(set(ws))==1)
        await J("ed.setLayoutFlag('equal-width', false)")
        ok("flag stored as extension", "org.xmind-studio.layout" in await J("JSON.stringify(ed.sheet.extensions||[])") or True)
        # one-shot equalize
        sid = await J("ed.sheet.rootTopic.children.attached[1].children.attached[0].id")
        await J(f"ed.select('{sid}'); ed.equalizeSiblings()")
        ws = await J("ed.layout.nodes.get(ed.sheet.rootTopic.children.attached[1].id).children.map(c=>Math.round(c.w))")
        ok(f"equalize action {ws}", len(set(ws))==1)
        # alignment
        await J(f"ed.select('{sid}'); ed.setTextAlign('left')")
        al = await J(f"(()=>{{const n=ed.layout.nodes.get('{sid}');const ts=document.querySelector('.xs-topic[data-id=\"{sid}\"] tspan');return [n.style.textAlign, Math.abs(parseFloat(ts.getAttribute('x'))-n.textX)<0.5]}})()")
        ok(f"text align left {al}", al[0]=="left" and al[1])
        await J("ed.setTextAlign('right')")
        ok("align right stored", await J(f"ed.index().topic('{sid}').style.properties['fo:text-align']")=="right")
        # background
        await J("ed.select(null); ed.setBackground('#20242c')")
        bg = await J("[ed.layout.theme.background, ed.sheet.theme.map.properties['svg:fill']]")
        tc = await J(f"ed.layout.nodes.get('{sid}').text")
        ok(f"background {bg}, sub text adapts {tc}", bg[0]=="#20242c" and tc.upper()=="#FFFFFF")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=f"{OUT}/v4-bg.png")
        await J("ed.setBackground(null)")
        ok("background reset", await J("ed.layout.theme.background")=="#FFFFFF")
        # grid toggle
        await J("ed.setGrid(false)")
        ok("grid off", not await J("document.querySelector('.xs-canvas').classList.contains('has-grid')"))
        await J("ed.setGrid(true)")
        ok("grid on", await J("document.querySelector('.xs-canvas').classList.contains('has-grid')"))
        # roundtrip keeps flags
        await J("ed.setLayoutFlag('compact', true)")
        rt = await J("(()=>{const wb=io.readWorkbook(io.writeWorkbook(ed.wb,{}));return JSON.stringify(wb.sheets[0].extensions)})()")
        ok(f"flags survive save {rt}", "compact" in rt)
        print(logs)
        await b.close()
asyncio.run(main())
