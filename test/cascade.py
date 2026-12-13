import os
import asyncio
from playwright.async_api import async_playwright
from PIL import Image
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1300,"height":760})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("""(()=>{const wb=sample('classic');const s=wb.sheets[0];const T=(t,k=[])=>({id:Math.random().toString(36).slice(2),class:'topic',title:t,...(k.length?{children:{attached:k}}:{})});
          const a=s.rootTopic.children.attached[0]; a.children.attached=[T('L2-a',[T('L3-a1',[T('L4-x'),T('L4-y')]),T('L3-a2')]),T('L2-b',[T('L3-b1'),T('L3-b2')]),T('L2-c')];
          ed.loadWorkbook(wb); ed.panel.setVisible(false,false); ed.fit(1,false)})()""")
        await pg.wait_for_timeout(500)
        c = await pg.evaluate("ed.sheet.rootTopic.children.attached[0].id")
        frames=[]
        clip={"x":620,"y":60,"width":660,"height":420}
        async def run(label, n=6, gap=200):
            await pg.evaluate(f"ed.toggleFold('{c}'); for (const a of document.getAnimations()) a.playbackRate=0.25")
            for i in range(n):
                await pg.wait_for_timeout(gap)
                f=f"{OUT}/cas-{label}-{i}.png"; await pg.screenshot(path=f, clip=clip); frames.append(f)
            await pg.wait_for_timeout(2500)
        await run("fold"); await run("unfold")
        ims=[Image.open(f).resize((330,210)) for f in frames]
        out=Image.new('RGB',(330*6+50,210*2+10),'white')
        for i,im in enumerate(ims): out.paste(im,((i%6)*340,(i//6)*220))
        out.save(f"{OUT}/cascade-grid.png")
        await b.close()
asyncio.run(main())
