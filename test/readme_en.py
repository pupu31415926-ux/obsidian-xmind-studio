import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out"); IMG=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","images")
BUILD = """(theme, st) => {
  const wb = io.createWorkbook('Weekend Garden Project','Sheet 1'); const s = wb.sheets[0];
  let n=0; const T=(title,extra={},kids=[])=>{const t={id:'t'+(n++),class:'topic',title,...extra}; if(kids.length)t.children={attached:kids}; return t;};
  const plan = T('Plan', {markers:[{markerId:'priority-1'}], notes:{plain:{content:'Sketch the layout first'}}}, [T('Pick a sunny spot'), T('Measure the beds', {labels:['Saturday']}), T('Draw a simple layout')]);
  const buy = T('Shopping list', {markers:[{markerId:'task-half'}]}, [T('Seeds & seedlings'), T('Compost', {href:'https://example.com'}), T('Watering can')]);
  const plant = T('Plant', {}, [T('Tomatoes'), T('Basil'), T('Marigolds')]);
  const care = T('Care routine', {markers:[{markerId:'flag-green'},{markerId:'star-yellow'}]}, [T('Water every morning'), T('Mulch to keep moisture in the soil')]);
  const later = T('Later', {branch:'folded'}, [T('Build a compost bin'), T('Add a bench')]);
  const sum = T('Getting ready');
  plan.summaries=[{id:'s1',range:'(0,2)',topicId:sum.id}]; plan.children.summary=[sum];
  plant.boundaries=[{id:'b1',range:'(0,1)',title:'Kitchen herbs'}];
  const isMap = st.includes('.map');
  s.rootTopic.children={attached:[plan,buy,plant,care,later]};
  if (isMap) {
    s.rootTopic.children.detached=[T('Ideas?', {position:{x:-430,y:-200}})];
    s.relationships=[{id:'r1',end1Id:later.id,end2Id:s.rootTopic.children.detached[0].id,title:'maybe'}];
  }
  s.rootTopic.structureClass = st;
  io.theme(s, theme);
  return wb;
}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1500,"height":860}, device_scale_factor=2)
        await pg.add_init_script("window.__lang='en'")
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        for name, th, st in [("map-classic","classic","org.xmind.ui.map.unbalanced"),("org-dark","dark","org.xmind.ui.org-chart.down"),("logic-business","business","org.xmind.ui.logic.right")]:
            await pg.evaluate(f"ed.loadWorkbook(({BUILD})('{th}','{st}')); ed.panel.setVisible(false,false); document.querySelectorAll('.xs-toolbar,.xs-zoombar').forEach(e=>e.style.display='none'); ed.fit(1.2,false)")
            await pg.wait_for_timeout(700)
            box = await pg.evaluate("(()=>{const r=document.querySelector('.xs-canvas').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()")
            await pg.screenshot(path=f"{IMG}/{name}.png", clip=box)
        await b.close()
asyncio.run(main())
