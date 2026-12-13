import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
WHEEL="(d)=>{const c=document.querySelector('.xs-canvas');for(const ev of d)c.dispatchEvent(new WheelEvent('wheel',{deltaY:ev[0],deltaMode:ev[1]||0,ctrlKey:true,clientX:700,clientY:400,bubbles:true,cancelable:true}))}"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1400,"height":860})
        logs=[]; pg.on("pageerror", lambda e: logs.append(str(e)))
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic')); ed.zoomTo(1)"); await pg.wait_for_timeout(500)
        def ok(n,c): print(("PASS " if c else "FAIL ")+n)
        async def notch(events, label, expect, hold=True):
            await pg.evaluate("ed.zoomTo(1)"); await pg.wait_for_timeout(400)
            if hold: await pg.keyboard.down("Control")
            await pg.evaluate(f"({WHEEL})({events})")
            await pg.wait_for_timeout(350)
            if hold: await pg.keyboard.up("Control")
            k = await pg.evaluate("ed.view.k")
            ok(f"{label}: 100% -> {k*100:.1f}% (expect ~{expect*100:.1f}%)", abs(k-expect) < 0.012)
        await notch("[[-100]]", "Win notch 100", 1.06)
        await notch("[[-133.33333]]", "Win notch 133.33 (150% scaling)", 1.06)
        await notch("[[-120]]", "notch 120", 1.06)
        await notch("[[-3,1]]", "Firefox 3 lines", 1.06)
        await notch("[[-33.33],[-33.33],[-33.34]]", "hi-res wheel 3x33", 1.06)
        await notch("[[100]]", "zoom out notch", 1/1.06)
        await notch("[[-100],[-100],[-100],[-100],[-100]]", "5 quick notches", 1.06**5)
        await notch("[[-2],[-3],[-2.5],[-4]]", "trackpad pinch (no Ctrl key)", 1.1163, hold=False)
        await notch("[[-5000]]", "absurd delta capped", 1.06)
        print(logs)
        await b.close()
asyncio.run(main())
