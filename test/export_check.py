import os
import asyncio, base64, sys
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
tag=sys.argv[1] if len(sys.argv)>1 else "check"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic'))")
        svg = await pg.evaluate("new XMLSerializer().serializeToString(ed.buildExportSvg())")
        open(f"{OUT}/export-{tag}.svg","w").write(svg)
        png = await pg.evaluate("""(async()=>{const m=await import('data:text/javascript,');return null})().catch(()=>null)""")
        # rasterise exactly like the plugin does
        b64 = await pg.evaluate("""(async()=>{const svg=ed.buildExportSvg();const w=+svg.getAttribute('width'),h=+svg.getAttribute('height');
          const url='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
          const img=new Image(); await new Promise(r=>{img.onload=r;img.src=url}); const c=document.createElement('canvas'); c.width=w;c.height=h;
          c.getContext('2d').drawImage(img,0,0); return c.toDataURL('image/png').split(',')[1]})()""")
        open(f"{OUT}/export-{tag}.png","wb").write(base64.b64decode(b64))
        import re
        bad=[m.group(0) for m in re.finditer(r'<(rect|path|circle|ellipse|polygon)\b[^>]*>', svg) if 'fill=' not in m.group(0)]
        print(("PASS " if not bad else "FAIL ")+f"every exported shape has an explicit fill ({len(bad)} without)")
        await b.close()
asyncio.run(main())
