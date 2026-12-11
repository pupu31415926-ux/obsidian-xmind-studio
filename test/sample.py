import asyncio, base64
from playwright.async_api import async_playwright
OUT="/home/claude/xmind-studio/test/out"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(); await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        b64 = await pg.evaluate("""(async()=>{const wb=sample('classic');ed.loadWorkbook(wb);const th=await ed.thumbnail();const buf=io.writeWorkbook(wb,{thumbnail:th});let s='';const u=new Uint8Array(buf);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)})()""")
        open("/home/claude/xmind-studio/dist/示例-Stewart平台论文.xmind","wb").write(base64.b64decode(b64))
        await b.close()
asyncio.run(main())
