import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
JS = """(async(k)=>{
  ed.view.k=k; ed.view.x=200; ed.view.y=300; ed['applyView']();
  await new Promise(r=>setTimeout(r,300));
  const times=[]; let last=performance.now();
  for(let i=0;i<40;i++){ ed.view.k=k*(1+0.002*i); ed.view.x+=3; ed['applyView'](); await new Promise(r=>requestAnimationFrame(r)); const t=performance.now(); times.push(t-last); last=t; }
  times.sort((a,b)=>a-b); return {median: times[20].toFixed(1), p90: times[36].toFixed(1)};
})"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1400,"height":860})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("""(()=>{const wb=sample('classic');const s=wb.sheets[0];let n=0;const T=(t,k=[])=>({id:'p'+(n++),class:'topic',title:t,...(k.length?{children:{attached:k}}:{})});
          s.rootTopic.children.attached=[...Array(12)].map((_,i)=>T('主题 '+i,[...Array(10)].map((_,j)=>T('子主题 '+i+'-'+j+' 一些文字',[...Array(9)].map((_,k)=>T('细节 '+k+' with some text'))))));
          ed.loadWorkbook(wb)})()""")
        for k in [0.3, 1, 4]:
            print("current k", k, await pg.evaluate(JS, k))
        await pg.add_style_tag(content=".xs-topic-shape{filter:none!important}.xs-toolbar,.xs-zoombar{backdrop-filter:none!important}")
        for k in [0.3, 1, 4]:
            print("no filters k", k, await pg.evaluate(JS, k))
        await b.close()
asyncio.run(main())
