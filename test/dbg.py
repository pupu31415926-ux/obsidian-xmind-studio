import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1300,"height":760})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic')); ed.panel.setVisible(false,false)")
        await pg.wait_for_timeout(500)
        c = await pg.evaluate("ed.sheet.rootTopic.children.attached[0].id")
        r = await pg.evaluate(f"""(()=>{{ed.select('{c}'); ed.toggleFold('{c}'); const ex=document.querySelector('.xs-exit-layer'); return [ex.children.length, [...ex.children].map(e=>e.getAttribute('data-key')+' '+e.getAnimations().map(a=>a.playState).join()).join(' | ')]}})()""")
        print(r)
        await b.close()
asyncio.run(main())
