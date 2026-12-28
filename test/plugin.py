"""The plugin class itself on an in-memory vault: converting notes, exporting, links, start-up and quitting."""
import os, json
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

NOTE = "---\r\ntags: x\r\n---\r\n# Plan\r\n> why we do it\r\n- See [[Spec]]\r\n- **Budget** 3.5 k\r\n  - [Prices](https://x.org)\r\n"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1200, "height": 800})
        logs = []
        pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        J = pg.evaluate

        def ok(name, cond):
            print(("PASS " if cond else "FAIL ") + name, flush=True)

        async def eq(name, expr, want):
            try:
                got = await J(expr)
            except Exception as e:
                got = "threw " + str(e).splitlines()[0]
            ok(name if got == want else f"{name}: {got!r} instead of {want!r}", got == want)

        await J(f"mountPlugin({{'Plan.md':{json.dumps(NOTE)},'Spec.md':'','pic.png':'','map.xmind':''}})")
        await J("pl.plugin.convertNote(pl.files.get('Plan.md'), pl.files.get('Plan.md').data)")
        await eq("note → mind map: title, note, links, text", """(()=>{const r=io.readWorkbook(pl.files.get('Plan.xmind').data).sheets[0].rootTopic;const k=r.children.attached;
            return [r.title,r.notes?.plain?.content,k.map(x=>x.title),k[1].children.attached.map(x=>[x.title,x.href])]})()""",
                 ["Plan", "why we do it", ["See [[Spec]]", "Budget 3.5 k"], [["Prices", "https://x.org"]]])
        await J("pl.plugin.convertNote(pl.files.get('Spec.md'), '- [[Spec]]\\n- [[Missing]]')")
        await eq("note → mind map: wikilinks to existing notes work in XMind too", "io.readWorkbook(pl.files.get('Spec.xmind').data).sheets[0].rootTopic.children.attached.map(x=>x.href)", ["obsidian://open?vault=V&file=Spec.md", "[[Missing]]"])

        await eq("Markdown export uses the vault's own link format", """ops.sheetToMarkdown({rootTopic:{title:'R',children:{attached:[
            {id:'1',title:'The spec',href:'obsidian://open?vault=V&file=Spec.md'},{id:'2',title:'Web',href:'https://x.org'},{id:'3',title:'H',href:'[[Spec#Part|x]]'}]}}},(h,t)=>pl.plugin.vaultLink(h,t,''))""",
                 "# R\n\n- [[Spec|The spec]]\n- [Web](https://x.org)\n- [[Spec#Part|x]]\n")

        await J("window.opened=[]; window.open=(u)=>{opened.push(u)}; window.__notices=[]; 0")
        for bad in ("javascript:alert(1)", " JavaScript:alert(1)", "java\\tscript:alert(1)", "data:text/html,x", "vbscript:x"):
            await J(f"pl.plugin.openHref('{bad}','')")
        await eq("links that could run code are blocked, with a notice", "[opened.length, __notices.length]", [0, 5])
        await J("pl.plugin.openHref('https://x.org','');pl.plugin.openHref('mailto:a@b.c','');pl.plugin.openHref('[[Spec#Part]]','')")
        await eq("ordinary links still open", "[opened, pl.log.links]", [["https://x.org", "mailto:a@b.c"], ["Spec#Part"]])

        await J("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(t)=>{window.copied=t}}});0")
        await J("pl.plugin.copyTopicLink(pl.files.get('map.xmind'),'abc','My | [topic]',document.body)")
        await eq("link to a topic", "copied", "[[map.xmind#^abc|My topic]]")

        await J("(async()=>{window.saved=[];await pl.log.quit({add:(f)=>saved.push(f)})})()")
        ok("quitting is hooked up", await J("typeof pl.log.quit") == "function")
        started = await J("(async()=>{window.__notices=[];try{await mountPlugin({}, {__registerExtensions:()=>{throw new Error('Attempting to register an existing file extension')}});return typeof pl.log.quit==='function'&&__notices.length===1}catch(e){return String(e)}})()")
        ok("starts even when another plugin has claimed .xmind files", started is True)

        for l in logs:
            if "PAGEERROR" in l or (l.startswith("error") and "another plugin" not in l):
                print(l)
        await b.close()

asyncio.run(main())
