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

        # G. text that is still being typed
        typing = """(()=>{const e=fv.view.editor;e.startEdit(e.sheet.rootTopic.id);e.editing.ta.value='Typed';e.editing.ta.dispatchEvent(new Event('input'))})()"""
        await mount(settings="{autosaveDelay:5000}")
        await J(typing)
        await J("fv.view.onUnloadFile(fv.file)")
        ok("closing the tab while typing keeps the text", await disk_title() == "Typed")
        await mount(settings="{autosaveDelay:5000}")
        await J(typing)
        await J("fv.view.saveNow()")
        ok("quitting or going to the background saves it without ending the edit", await disk_title() == "Typed" and await J("fv.view.editor.isEditing()"))
        await mount(settings="{autosaveDelay:5000}")
        await J("(()=>{const e=fv.view.editor;e.outline.toggle(true);const r=e.outline.rowText(e.sheet.rootTopic.id);r.focus();r.textContent='From outline'})()")
        await J("fv.view.onUnloadFile(fv.file)")
        ok("closing while typing in the outline keeps the text", await disk_title() == "From outline")
        await mount(settings="{autosaveDelay:5000}")
        await J("(()=>{const e=fv.view.editor;fv.view.contentEl.style.cssText='position:fixed;inset:0;height:800px;z-index:70;background:#fff';e.select(e.sheet.rootTopic.id);[...e.el.querySelectorAll('.xs-panel-tab')].pop().click();e.el.querySelector('.xs-textarea').focus()})()")
        await pg.keyboard.type("panel note")
        await J("fv.view.onUnloadFile(fv.file)")
        ok("closing while typing a note in the panel keeps it", await J("io.readWorkbook(fv.fs.data).sheets[0].rootTopic.notes?.plain?.content") == "panel note")
        await J("fv.view.contentEl.remove()")
        await mount(settings="{autosaveDelay:5000}")
        await J("window.__modal=null")
        await J(typing)
        await J(f"fv.external({other('Remote while typing')}); void fv.view.reloadFromDisk()")
        await pick(2)
        ok("a change arriving while typing asks instead of discarding the text", await J("io.readWorkbook(fv.fs['copy:'+fv.fs.copies[0]]).sheets[0].rootTopic.title") == "Typed" and await ed_title() == "Remote while typing")
        await J("fv.view.editor.undo()")
        ok("undo after loading the other version brings mine back", await ed_title() == "Typed")

        # H. recognising changes on disk
        await mount()
        await edit("v1")
        await pg.wait_for_timeout(150)
        await J("window.v1=fv.fs.data")
        await J(f"fv.external({other('v2')})")
        await J("fv.view.reloadFromDisk()")
        await J("fv.external(v1)")
        await J("fv.view.reloadFromDisk()")
        ok("restoring an older version (git, sync history) is noticed", await ed_title() == "v1")
        await mount()
        await J("window.wb0=fv.view.editor.wb; fv.file.stat.mtime+=9000")
        await J("fv.view.reloadFromDisk()")
        ok("a new timestamp alone does not reload the map", await J("fv.view.editor.wb===wb0"))

        # I. unreadable and deleted files
        await mount("new Uint8Array([1,2,3]).buffer")
        broken = await J("!!fv.view.contentEl.querySelector('.xs-error') && !fv.view.editor")
        await J(f"fv.external({other('Complete')})")
        await J("fv.view.reloadFromDisk()")
        ok("a half-synced file opens by itself once it is complete", broken and await ed_title() == "Complete" and await J("!fv.view.contentEl.querySelector('.xs-error')"))
        await mount()
        await J("fv.fs.good=fv.fs.data; fv.fs.data=new Uint8Array([9]).buffer")
        await J("fv.view.onLoadFile(fv.file)")
        await J("fv.view.save()")
        ok("a file that cannot be read is never overwritten with the previous map", await J("fv.fs.data.byteLength===1 && fv.fs.writes===0"))
        await mount()
        await edit("One")
        await pg.wait_for_timeout(150)
        await edit("Two")
        await pg.wait_for_timeout(150)
        await J("window.w0=fv.fs.writes; fv.fs.deleted=true")
        await J("fv.view.onUnloadFile(fv.file)")
        ok("a deleted map is not written again when its tab closes", await J("fv.fs.writes===w0"))
        await mount()
        await J("fv.failOnce=true; const m=fv.view.app.vault.modifyBinary; fv.view.app.vault.modifyBinary=async(...a)=>{ if(fv.failOnce){fv.failOnce=false;throw new Error('disk full')} return m(...a)}; window.__modal=null; 0")
        await edit("Retry")
        await pg.wait_for_timeout(120)
        await J("fv.view.save()")
        await pg.wait_for_timeout(60)
        ok("after a failed save the next one works without a false conflict", await disk_title() == "Retry" and await J("!window.__modal"))
        logs[:] = [l for l in logs if "save failed" not in l and "XMind Studio: Error" not in l]

        # J. links into the map, focus
        await J("window.multi=(()=>{const w=sample('classic');const s=JSON.parse(JSON.stringify(w.sheets[0]));s.id='second';s.title='Sheet 2';const w2=io.createWorkbook('x','y');s.rootTopic=w2.sheets[0].rootTopic;s.relationships=undefined;s.rootTopic.children.attached[1].id='target';w.sheets.push(s);return io.writeWorkbook(w)})()")
        await mount("multi")
        await J("fv.view.setEphemeralState({subpath:'#Sheet 2'})")
        ok("[[map.xmind#Sheet 2]] opens that sheet", await J("fv.view.editor.sheet.title") == "Sheet 2")
        await mount("multi")
        await J("fv.view.setEphemeralState({subpath:'#^target'})")
        ok("[[map.xmind#^id]] opens and selects that topic", await J("fv.view.editor.sheet.title") == "Sheet 2" and await J("fv.view.editor.primary()") == "target")
        await mount()
        await J("(()=>{document.activeElement?.blur();fv.view.setEphemeralState({focus:true})})()")
        ok("activating the tab with the keyboard gives the map the keyboard", await J("document.activeElement === fv.view.editor.ime"))
        await J("(()=>{const e=fv.view.editor;fv.plugin.settings.autoMaxWidth=120;e.relayout(false)})()")
        ok("the width limit setting applies to open maps", await J("Math.max(...fv.view.editor.layout.all.filter(n=>n.role==='sub').map(n=>n.textW)) <= 120"))
        await mount()
        await J("(()=>{const i=document.createElement('input');i.id='elsewhere';document.body.appendChild(i);i.focus();fv.fs.background=true})()")
        await J("fv.view.onLoadFile(fv.file)")
        await pg.wait_for_timeout(120)
        ok("a map loading in the background does not take the keyboard", await J("document.activeElement.id") == "elsewhere")

        for l in logs:
            if "PAGEERROR" in l or l.startswith("error"):
                print(l)
        await b.close()

asyncio.run(main())
