import os
import asyncio, sys
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox","--enable-gpu-rasterization"])
        pg = await b.new_page(viewport={"width":1400,"height":860})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("""(()=>{const wb=sample('classic');const s=wb.sheets[0];let n=0;const T=(t,k=[])=>({id:'p'+(n++),class:'topic',title:t,...(k.length?{children:{attached:k}}:{})});
          s.rootTopic.children.attached=[...Array(8)].map((_,i)=>T('主题 '+i,[...Array(6)].map((_,j)=>T('子主题 '+i+'-'+j+' 一些文字',[...Array(5)].map((_,k)=>T('细节 '+k+' with some text'))))));
          ed.loadWorkbook(wb); ed.fit(1,false); window.__count=ed.layout.all.length})()""")
        print("topics", await pg.evaluate("window.__count"))
        await pg.wait_for_timeout(500)
        await pg.keyboard.down("Control")
        # simulate 10 wheel notches like Windows at 125% scaling (deltaY=125) and measure frame times
        res = await pg.evaluate("""(async()=>{
          const c=document.querySelector('.xs-canvas'); const times=[]; let last=performance.now(); let frames=0; let running=true;
          const loop=(t)=>{times.push(t-last); last=t; if(running) requestAnimationFrame(loop)}; requestAnimationFrame(loop);
          const k0=ed.view.k;
          for(let i=0;i<10;i++){ c.dispatchEvent(new WheelEvent('wheel',{deltaY:-133.33333,ctrlKey:true,clientX:700,clientY:400,bubbles:true,cancelable:true})); await new Promise(r=>setTimeout(r,40)); }
          await new Promise(r=>setTimeout(r,600)); running=false;
          const t=times.slice(1).sort((a,b)=>b-a);
          return {k0, k1: ed.view.k, maxFrame: t[0], p90: t[Math.floor(t.length*0.1)], frames: t.length};
        })()""")
        print(res)
        await b.close()
asyncio.run(main())
