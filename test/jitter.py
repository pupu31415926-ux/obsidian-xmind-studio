import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1400,"height":860})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic')); ed.panel.setVisible(false,false); ed.zoomTo(0.8)"); await pg.wait_for_timeout(500)
        await pg.keyboard.down("Control")
        res = await pg.evaluate("""(async()=>{
          const c=document.querySelector('.xs-canvas'); const r=c.getBoundingClientRect();
          const px=1150, py=650; // cursor far from the map origin
          const v=ed.view; const m={x:(px-r.left-v.x)/v.k, y:(py-r.top-v.y)/v.k};
          const devs=[]; let running=true;
          const vp=document.querySelector('.xs-viewport');
          const loop=()=>{ const t=vp.getAttribute('transform'); const n=t.match(/-?[\\d.]+/g).map(Number);
             const sx=n[0]+n[2]*m.x+r.left, sy=n[1]+n[2]*m.y+r.top; devs.push(Math.hypot(sx-px,sy-py)); if(running) requestAnimationFrame(loop)};
          requestAnimationFrame(loop);
          for(let i=0;i<12;i++){ c.dispatchEvent(new WheelEvent('wheel',{deltaY:i<6?-100:100,ctrlKey:true,clientX:px,clientY:py,bubbles:true,cancelable:true})); await new Promise(r=>setTimeout(r,45)); }
          await new Promise(r=>setTimeout(r,300)); running=false;
          return {max: Math.max(...devs).toFixed(2), mean:(devs.reduce((a,b)=>a+b,0)/devs.length).toFixed(2), frames: devs.length};
        })()""")
        print(("PASS " if float(res["max"])<0.5 else "FAIL ")+"zoom anchor stays under the cursor", res)
        await b.close()
asyncio.run(main())
