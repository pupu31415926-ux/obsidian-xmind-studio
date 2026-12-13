import os
import asyncio, json
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
LEGACY='''<?xml version="1.0" encoding="UTF-8" standalone="no"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink" version="2.0"><sheet id="s1"><topic id="root" structure-class="org.xmind.ui.logic.right"><title>Legacy root</title><children><topics type="attached"><topic id="a" xlink:href="http://x.com"><title>A</title><notes><plain>note A</plain></notes><labels><label>L1</label></labels><marker-refs><marker-ref marker-id="priority-2"/></marker-refs><children><topics type="attached"><topic id="a1"><title>A1</title></topic><topic id="a2"><title>A2</title></topic></topics><topics type="summary"><topic id="sa"><title>Sum</title></topic></topics></children><summaries><summary id="s" range="(0,1)" topic-id="sa"/></summaries></topic><topic id="b" branch="folded"><title>B</title><children><topics type="attached"><topic id="b1"><title>B1</title></topic></topics></children></topic></topics><topics type="detached"><topic id="f"><position svg:x="200" svg:y="-150"/><title>Float</title></topic></topics></children><boundaries><boundary id="bd" range="(0,1)"><title>Box</title></boundary></boundaries></topic><title>Old sheet</title><relationships><relationship id="r" end1="a1" end2="b"><title>rel</title></relationship></relationships></sheet></xmap-content>'''
FOREIGN=[{"id":"s","class":"sheet","title":"Map 1","rootTopic":{"id":"r","class":"topic","title":"Central Topic","structureClass":"org.xmind.ui.map.unbalanced","children":{"attached":[{"id":"m%d"%i,"class":"topic","title":"Main Topic %d"%i,"children":{"attached":[{"id":"s%d"%i,"class":"topic","title":"Subtopic"}]}} for i in range(1,5)]}},
 "theme":{"id":"abc","map":{"properties":{"svg:fill":"#F5F2EA","multi-line-colors":"#F9423A #F6A04D #F3D321 #00BC7B #486AFF #4D49BE"}},"centralTopic":{"properties":{"fo:font-family":"NeverMind","fo:font-size":"30pt","fo:color":"#FFFFFF","svg:fill":"#000229","shape-class":"org.xmind.topicShape.roundedRect","line-width":"3pt","line-color":"#000229"}},"mainTopic":{"properties":{"fo:font-size":"18pt","svg:fill":"#FFFFFF","border-line-width":"2pt","line-color":"#333"}},"subTopic":{"properties":{"fo:font-size":"14pt","shape-class":"org.xmind.topicShape.underline"}}},"topicPositioning":"fixed"}]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":700})
        logs=[]
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: "+str(e)))
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.add_script_tag(url="https://unpkg.com/fflate@0.8.2/umd/index.js") if False else None
        res = await pg.evaluate("""([xml, foreign]) => {
          const sheets = io.legacy ? null : null;
          return true }""", [LEGACY, FOREIGN])
        # use parseLegacyXml via readWorkbook of a zip built by writeWorkbook-like path: expose zipping through io
        r = await pg.evaluate("""([xml]) => { const wb = window.io.fromLegacy(xml); ed.loadWorkbook(wb); return JSON.stringify({n: wb.sheets[0].rootTopic.children.attached.length, title: wb.sheets[0].title, legacy: wb.legacy, rel: wb.sheets[0].relationships.length, sum: wb.sheets[0].rootTopic.children.attached[0].summaries.length}) }""", [LEGACY])
        print("legacy:", r)
        await pg.wait_for_timeout(100); await pg.screenshot(path=f"{OUT}/legacy.png")
        r = await pg.evaluate("""([f]) => { const wb = window.io.fromJson(f); ed.loadWorkbook(wb); return wb.sheets.length }""", [FOREIGN])
        await pg.wait_for_timeout(100); await pg.screenshot(path=f"{OUT}/foreign.png")
        print(logs)
        await b.close()
asyncio.run(main())
