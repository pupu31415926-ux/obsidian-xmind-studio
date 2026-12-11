import asyncio
from playwright.async_api import async_playwright
OUT="/home/claude/xmind-studio/test/out"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width":1200,"height":700}, permissions=["clipboard-read","clipboard-write"])
        pg = await ctx.new_page()
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic'))")
        J=pg.evaluate
        a = await J("ed.sheet.rootTopic.children.attached[0].id")
        r = await J(f"(()=>{{const r=document.querySelector('[data-id=\"{a}\"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
        await pg.mouse.click(*r)
        await pg.keyboard.press("Control+c")
        print("clipboard after copy:", repr((await J("navigator.clipboard.readText()"))[:60]))
        n = await J("ed.sheet.rootTopic.children.attached[0].children.attached.length")
        await pg.keyboard.press("Control+v")
        await pg.wait_for_timeout(100)
        print("children before/after paste:", n, await J("ed.sheet.rootTopic.children.attached[0].children.attached.length"))
        await J("navigator.clipboard.writeText('- X\\n  - X1\\n  - X2\\n- Y')")
        await pg.mouse.click(*r)
        await pg.keyboard.press("Control+v"); await pg.wait_for_timeout(100)
        print("after outline paste:", await J("ed.sheet.rootTopic.children.attached.map(t=>t.title).join('|')"), await J("ed.sheet.rootTopic.children.attached[0].children.attached.map(t=>t.title+':'+((t.children&&t.children.attached)||[]).length).join(', ')"))
        await b.close()
asyncio.run(main())
