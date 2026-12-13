"""Saving safety in the real file view: own writes, external changes, conflicts,
XMind 8 backups and throttled preview images (in-memory vault)."""
import os
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

LEGACY = """<?xml version="1.0" encoding="UTF-8"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0">
<sheet id="s1"><topic id="r1"><title>Old map</title><children><topics type="attached"><topic id="a1"><title>Child</title></topic></topics></children></topic><title>Sheet 1</title></sheet></xmap-content>"""


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1200, "height": 800})
        logs = []
        pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        J = lambda expr: pg.evaluate(expr)

        def ok(name, cond):
            print(("PASS " if cond else "FAIL ") + name, flush=True)

        async def mount(expr="io.writeWorkbook(sample('classic'))", settings="{}"):
            await J(f"(async()=>{{ await mountView({expr}, {settings}); }})()")
            await pg.wait_for_timeout(60)

        edit = lambda title: J(f"fv.view.editor.mutate(()=>{{fv.view.editor.sheet.rootTopic.title={title!r}}})")
        disk_title = lambda: J("io.readWorkbook(fv.fs.data).sheets[0].rootTopic.title")
        ed_title = lambda: J("fv.view.editor.sheet.rootTopic.title")
        other = lambda title: f"(()=>{{const w=sample('classic');w.sheets[0].rootTopic.title={title!r};return io.writeWorkbook(w)}})()"

        async def pick(index_from_end):
            await pg.wait_for_function("window.__modal && document.body.contains(__modal.modalEl)", timeout=3000)
            await J(f"(()=>{{const bs=[...__modal.contentEl.querySelectorAll('button')];bs[bs.length-{index_from_end}].click()}})()")
            await pg.wait_for_timeout(120)

        # A. own saves are not mistaken for external changes (timestamps rounded by the file system)
        await mount()
        await edit("Mine 1")
        await pg.wait_for_timeout(150)
        ok("autosave wrote the edit", await disk_title() == "Mine 1")
        await J("window.__modal=null")
        await J("fv.view.reloadFromDisk()")
        await edit("Mine 2")
        await pg.wait_for_timeout(150)
        ok("own write does not raise a conflict", await J("!window.__modal") and await disk_title() == "Mine 2")

        # B. external change with no local edits → reload silently
        await J(f"fv.external({other('From sync')})")
        await J("fv.view.reloadFromDisk()")
        await pg.wait_for_timeout(60)
        ok("clean editor reloads external changes", await ed_title() == "From sync" and await J("!window.__modal"))

        # C. local edits + external change → dialog → load the other version
        await J("fv.plugin.settings.autosaveDelay = 5000")
        await edit("Unsaved local")
        await J(f"fv.external({other('Remote A')})")
        await J("void fv.view.reloadFromDisk()")
        await pick(2)  # buttons: theirs, copy, mine → 2nd from end = copy; use explicit below
        # we clicked "copy" (keep both): mine saved as a copy, editor shows the remote version
        ok("keep both: my version saved as a conflicted copy", await J("fv.fs.copies.length") == 1)
        copy_title = await J("io.readWorkbook(fv.fs['copy:'+fv.fs.copies[0]]).sheets[0].rootTopic.title")
        ok("copy contains my unsaved edit (%s)" % copy_title, copy_title == "Unsaved local")
        ok("editor now shows the other version", await ed_title() == "Remote A")

        await edit("Unsaved 2")
        await J(f"fv.external({other('Remote B')})")
        await J("void fv.view.reloadFromDisk()")
        await pick(3)  # first button: load the other version
        ok("load other version discards local edits", await ed_title() == "Remote B" and await disk_title() == "Remote B")

        await edit("Unsaved 3")
        await J(f"fv.external({other('Remote C')})")
        await J("void fv.view.reloadFromDisk()")
        await pick(1)  # last button: keep mine
        await pg.wait_for_timeout(100)
        ok("keep mine overwrites the file", await disk_title() == "Unsaved 3" and await ed_title() == "Unsaved 3")

        # D. the change event was missed: the save itself notices the newer file
        await edit("Local D")
        await J(f"fv.external({other('Remote D')})")
        await J("void fv.view.save()")
        await pick(1)
        await pg.wait_for_timeout(100)
        ok("save checks the disk first and asks", await disk_title() == "Local D")
        await J("window.__modal=null")
        await J("void fv.view.save(); fv.view.save()")
        await pg.wait_for_timeout(150)
        ok("no dialog after resolving (and parallel saves are serialised)", await J("!window.__modal || !document.body.contains(__modal.modalEl)"))

        # E. XMind 8 backup before the first save
        await mount(f"(()=>{{const z=io.fromLegacyBytes({LEGACY!r});return z}})()")
        ok("legacy file loaded", await ed_title() == "Old map")
        await edit("Converted")
        await pg.wait_for_timeout(150)
        ok("original XMind 8 file backed up once", await J("fv.fs.copies.length") == 1 and "XMind 8" in await J("fv.fs.copies[0]"))
        legacy_backup_is_xml = await J("(()=>{const d=fv.fs['copy:'+fv.fs.copies[0]];return d.byteLength>0 && io.readWorkbook(d).legacy===true})()")
        ok("backup holds the untouched XMind 8 bytes", legacy_backup_is_xml)
        await edit("Converted 2")
        await pg.wait_for_timeout(150)
        ok("no second backup", await J("fv.fs.copies.length") == 1)
        await mount(f"io.fromLegacyBytes({LEGACY!r})", "{backupLegacy:false}")
        await edit("No backup")
        await pg.wait_for_timeout(150)
        ok("backup can be turned off", await J("fv.fs.copies.length") == 0)

        # F. preview image at most once a minute, always on close
        await mount()
        await J("window.__thumbs=0; const o=fv.view.editor.thumbnail.bind(fv.view.editor); fv.view.editor.thumbnail=async()=>{__thumbs++;return o()}; 0")
        await edit("T1")
        await pg.wait_for_timeout(150)
        await edit("T2")
        await pg.wait_for_timeout(150)
        await edit("T3")
        await pg.wait_for_timeout(150)
        n = await J("__thumbs")
        ok("preview rendered once for three quick saves (%d)" % n, n == 1)
        await J("fv.view.onUnloadFile(fv.file)")
        await pg.wait_for_timeout(100)
        ok("preview refreshed when the file is closed", await J("__thumbs") == 2)
        has_thumb = await J("io.readWorkbook(fv.fs.data).files.has('Thumbnails/thumbnail.png')")
        ok("saved file contains the preview", has_thumb)

        for l in logs:
            if "PAGEERROR" in l or l.startswith("error"):
                print(l)
        await b.close()

asyncio.run(main())
