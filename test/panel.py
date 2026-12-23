"""Format panel: colour palette, segmented buttons, grouped rows, light and dark."""
import os
import asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        logs = []
        for mode in ["light", "dark"]:
            pg = await b.new_page(viewport={"width": 1200, "height": 900})
            pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
            await pg.goto(f"file://{OUT}/index.html?{mode}")
            await pg.wait_for_function("window.ready")
            await pg.evaluate("ed.loadWorkbook(sample('classic'))")
            await pg.wait_for_timeout(200)
            J = pg.evaluate

            def ok(name, cond):
                print(("PASS " if cond else "FAIL ") + f"[{mode}] " + name, flush=True)

            tid = await J("(()=>{let id;const w=t=>{if(t.title==='用户访谈')id=t.id;(t.children?.attached??[]).forEach(w)};w(ed.sheet.rootTopic);return id})()")
            await J(f"ed.select('{tid}'); ed.panel.tab='style'; ed.panel.refresh()")
            await pg.wait_for_timeout(50)
            prop = lambda k: J(f"ed.index().topic('{tid}').style?.properties?.['{k}'] ?? null")

            # sections are cards with headings and icons
            ok("style tab grouped into cards", await J("document.querySelectorAll('.xs-panel-section').length") >= 5)
            ok("every card has a heading", await J("[...document.querySelectorAll('.xs-panel-section')].every(s=>s.querySelector('.xs-panel-heading'))"))
            # labels of a card share one column, so controls line up
            lefts = await J("[...document.querySelectorAll('.xs-panel-section')[1].querySelectorAll('.xs-panel-control')].map(c=>Math.round(c.getBoundingClientRect().left))")
            ok("controls in a card are aligned " + str(lefts), len(set(lefts)) == 1)
            over = await J("[...document.querySelectorAll('.xs-panel-inner *')].filter(e=>{const r=e.getBoundingClientRect(),p=document.querySelector('.xs-panel-inner').getBoundingClientRect();return r.width>0&&r.right>p.right+0.5}).length")
            ok("nothing overflows the panel at default width", over == 0)

            # a shape that can be filled (sample subtopics are underlined)
            await J("(()=>{const s=document.querySelectorAll('.xs-panel-section')[1].querySelector('select');s.value='roundedRect';s.dispatchEvent(new Event('change'))})()")
            await pg.wait_for_timeout(50)
            # palette: open, pick a standard colour
            fill = pg.locator(".xs-color-field").nth(0)
            await fill.click()
            ok("palette opens", await J("!!document.querySelector('.xs-palette')"))
            inside = await J("(()=>{const p=document.querySelector('.xs-palette').getBoundingClientRect(),r=document.querySelector('.xs-panel').getBoundingClientRect();return p.top>=r.top&&p.bottom<=r.bottom+0.5&&p.left>=r.left&&p.right<=r.right+0.5})()")
            ok("palette stays inside the panel", inside)
            await pg.locator(".xs-palette-swatch[aria-label='#EF4444']").click()
            ok("swatch sets the fill", await prop("svg:fill") == "#EF4444")
            ok("palette closes after picking", await J("!document.querySelector('.xs-palette')"))
            # current colour marked
            await pg.locator(".xs-color-field").nth(0).click()
            ok("current colour is marked", await J("document.querySelector('.xs-palette-swatch.is-active')?.getAttribute('aria-label')") == "#EF4444")
            # none
            await pg.locator(".xs-palette-action").nth(0).click()
            ok("None sets fill to none", await prop("svg:fill") == "none")
            ok("field shows the none pattern", await J("!!document.querySelector('.xs-color-field .xs-swatch.is-none')"))
            # default
            await pg.locator(".xs-color-field").nth(0).click()
            await pg.locator(".xs-palette-action").nth(1).click()
            ok("Default removes the property", await prop("svg:fill") is None)
            # Escape and outside click close without changing anything
            await pg.locator(".xs-color-field").nth(0).click()
            await pg.keyboard.press("Escape")
            ok("Esc closes the palette", await J("!document.querySelector('.xs-palette')"))
            ok("Esc did not deselect the topic", await J(f"ed.sel.has('{tid}')"))
            await pg.locator(".xs-color-field").nth(0).click()
            await pg.locator(".xs-panel-heading").first.click()
            ok("clicking elsewhere closes the palette", await J("!document.querySelector('.xs-palette')"))
            await pg.locator(".xs-color-field").nth(0).click()
            await pg.locator(".xs-color-field").nth(0).click()
            ok("second click on the field closes it", await J("!document.querySelector('.xs-palette')"))
            # text colour has no "none"
            n_actions = await J("(()=>{const f=[...document.querySelectorAll('.xs-color-field:not(.xs-font-field)')];f[2].click();return document.querySelectorAll('.xs-palette-action').length})()")
            ok("text colour palette has no None", n_actions == 2)
            await pg.keyboard.press("Escape")
            # theme colours row uses the map's branch colours
            await pg.locator(".xs-color-field").nth(0).click()
            first_theme = await J("document.querySelector('.xs-palette-grid .xs-palette-swatch').getAttribute('aria-label')")
            branch0 = await J("ed.layout.theme.branchColors[0].toUpperCase()")
            ok("theme colours come first", first_theme == branch0)
            await pg.keyboard.press("Escape")

            # segmented buttons
            await pg.locator(".xs-seg-btn[aria-label]").filter(has=pg.locator("[data-icon=bold]")).click()
            ok("bold toggle", await prop("fo:font-weight") == "bold")
            ok("bold shown active", await J("document.querySelector('.xs-seg-btn [data-icon=bold]').parentElement.classList.contains('is-active')"))
            await pg.locator(".xs-seg.is-fill .xs-seg-btn").nth(2).click()
            ok("align right", await J(f"ed.layout.nodes.get('{tid}').style.textAlign") == "right")
            # border colour + width on one row
            pair = await J("document.querySelectorAll('.xs-panel-control.is-pair').length")
            ok("paired rows (border, font size, line)", pair == 3)
            await J("(()=>{const s=document.querySelectorAll('.xs-panel-control.is-pair')[0].querySelector('select');s.value='3';s.dispatchEvent(new Event('change'))})()")
            ok("border width select", await prop("border-line-width") == "3pt")
            # reset
            await pg.locator(".xs-btn-danger").click()
            ok("reset style clears everything", await J(f"!ed.index().topic('{tid}').style"))

            # dark mode: swatch ring visible against the card
            if mode == "dark":
                ring = await J("getComputedStyle(document.querySelector('.xs-swatch')).boxShadow")
                ok("swatches have a light ring in dark mode (%s)" % ring, "255, 255, 255" in ring)
                card = await J("getComputedStyle(document.querySelector('.xs-panel-section')).backgroundColor")
                bg = await J("getComputedStyle(document.querySelector('.xs-panel')).backgroundColor")
                ok("cards stand out from the panel background", card != bg)
            await pg.close()
        for l in logs:
            print(l)
        await b.close()

asyncio.run(main())
