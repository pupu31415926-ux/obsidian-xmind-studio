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
        await pg.evaluate("ed.loadWorkbook(sample('classic'))")
        await pg.wait_for_timeout(400)
        J=pg.evaluate
        def ok(n,c): print(("PASS " if c else "FAIL ")+n)
        view = lambda: J("[ed.view.x, ed.view.y]")
        # right drag pans (default mode)
        await J("window.__lastMenu=null")
        v0 = await view()
        await pg.mouse.move(200,650); await pg.mouse.down(button="right")
        await pg.mouse.move(260,600, steps=6); await pg.mouse.up(button="right")
        v1 = await view()
        ok(f"right-drag pans {v0}->{v1}", abs(v1[0]-v0[0]-60)<2 and abs(v1[1]-v0[1]+50)<2)
        ok("no menu after right-drag", await J("window.__lastMenu===null"))
        # right click (no move) on topic opens menu & selects
        rid = await J("ed.sheet.rootTopic.children.attached[2].id")
        r = await J(f"(()=>{{const r=document.querySelector('.xs-topic[data-id=\"{rid}\"] .xs-topic-shape').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
        await pg.mouse.click(r[0], r[1], button="right")
        await pg.wait_for_timeout(50)
        ok("right click opens topic menu", await J("window.__lastMenu && window.__lastMenu.items.length>10") and await J(f"ed.sel.has('{rid}')"))
        # left drag on blank = marquee
        await J("window.__lastMenu=null")
        v0 = await view()
        await pg.mouse.move(700,80); await pg.mouse.down(); await pg.mouse.move(1000,720, steps=8)
        await pg.screenshot(path=f"{OUT}/v3-marquee.png")
        await pg.mouse.up()
        n = await J("ed.sel.size"); v1 = await view()
        ok(f"left-drag marquee selects {n} topics, no pan", n>=3 and v0==v1)
        # left click blank clears
        await pg.mouse.click(150,120)
        ok("click blank clears", await J("ed.sel.size")==0)
        # middle drag pans
        v0 = await view()
        await pg.mouse.move(300,300); await pg.mouse.down(button="middle"); await pg.mouse.move(340,300, steps=4); await pg.mouse.up(button="middle")
        ok("middle drag pans", (await view())[0]-v0[0] > 35)
        # left mode
        await J("window.__panMode='left'")
        v0 = await view()
        await pg.mouse.move(200,650); await pg.mouse.down(); await pg.mouse.move(250,650, steps=5); await pg.mouse.up()
        ok("left mode: left-drag pans", (await view())[0]-v0[0] > 45)
        await pg.mouse.move(700,80); await pg.keyboard.down("Shift"); await pg.mouse.down(); await pg.mouse.move(1000,720, steps=8); await pg.mouse.up(); await pg.keyboard.up("Shift")
        ok("left mode: shift-drag marquee", await J("ed.sel.size")>=3)
        await J("window.__lastMenu=null")
        await pg.mouse.click(150, 700, button="right")
        ok("left mode: right click menu", await J("window.__lastMenu!==null"))
        print(logs)
        await b.close()
asyncio.run(main())
