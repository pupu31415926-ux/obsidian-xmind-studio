import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1400,"height":860})
        logs=[]; pg.on("pageerror", lambda e: logs.append(str(e)))
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic'))"); await pg.wait_for_timeout(500)
        J=pg.evaluate
        def ok(n,c): print(("PASS " if c else "FAIL ")+n)
        anims = "document.querySelector('.xs-viewport').getAnimations({subtree:true}).filter(a=>a.playState==='running').length"
        await J("ed.zoomTo(1.3)"); await pg.wait_for_timeout(400)
        v0 = await J("JSON.stringify(ed.view)")
        await J("ed.addSheet()")
        ok("addSheet: no topic animations", await J(anims)==0 and await J("document.querySelector('.xs-exit-layer').childElementCount")==0)
        await pg.wait_for_timeout(50)
        await pg.click(".xs-sheet-tab >> nth=0")
        ok("switch back: no animations", await J(anims)==0)
        ok("switch back restores view", await J("JSON.stringify(ed.view)")==v0)
        await pg.click(".xs-sheet-tab >> nth=1")
        ok("switch: no animations", await J(anims)==0)
        # edits within a sheet still animate
        await J("ed.select(ed.sheet.rootTopic.id); ed.addChildTopic(); ed.commitEdit()")
        ok("same-sheet edit still animates", await J(anims)>0)
        await pg.wait_for_timeout(600)
        await J("ed.undo(); ed.undo()")  # back across to sheet removal? undo addChild then addSheet
        ok("undo across sheets: no animation", await J(anims)==0)
        print(logs)
        await b.close()
asyncio.run(main())
