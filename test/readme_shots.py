import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out"); IMG=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","images")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1500,"height":860}, device_scale_factor=2)
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        for name, th, st in [("map-classic","classic","org.xmind.ui.map.unbalanced"),("org-dark","dark","org.xmind.ui.org-chart.down"),("logic-business","business","org.xmind.ui.logic.right")]:
            await pg.evaluate(f"ed.loadWorkbook(sample('{th}','{st}')); ed.panel.setVisible(false,false); document.querySelectorAll('.xs-toolbar,.xs-zoombar').forEach(e=>e.remove()); ed.fit(1.2,false)")
            await pg.wait_for_timeout(600)
            box = await pg.evaluate("(()=>{const r=document.querySelector('.xs-canvas').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()")
            await pg.screenshot(path=f"{IMG}/{name}.png", clip=box)
        await b.close()
asyncio.run(main())
