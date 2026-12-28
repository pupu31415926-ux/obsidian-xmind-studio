"""1.8.0: nothing is lost. Damaged files, saving under bad conditions, notes, copies, embeds, settings,
memory, and how often the browser is asked to measure text."""
import os, json
import asyncio
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")

HELPERS = """(()=>{
    window.sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
    window.titled=(t)=>io.writeWorkbook(io.createWorkbook(t,'S'));
    window.titleIn=(b)=>io.readWorkbook(b).sheets[0].rootTopic.title;
    window.until=async(f,ms=6000)=>{const t=performance.now();while(!f()){if(performance.now()-t>ms)return false;await sleep(20)}return true};
    /** A view on a file with the given title that has settled, and shortcuts to it. */
    window.open1=async(t='ORIG',settings={})=>{await mountView(typeof t==='string'?titled(t):t,settings);await sleep(80);const v=fv.view;return {view:v,fs:fv.fs,file:fv.file,e:v.editor,vault:v.app.vault,edit:(x)=>v.editor.mutate(()=>{v.editor.sheet.rootTopic.title=x})}};
    window.close1=()=>{fv.view.unload();fv.view.contentEl.remove()};
    window.main=()=>ed.sheet.rootTopic.children.attached;
})()"""


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1300, "height": 820})
        pg.on("pageerror", lambda e: print("PAGEERROR", str(e)[:300], flush=True))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        await pg.add_script_tag(path=os.path.join(HERE, "fuzz.js"))
        J = pg.evaluate
        await J(HELPERS)

        def ok(name, cond):
            print(("PASS " if cond else "FAIL ") + name, flush=True)

        async def eq(name, expr, want):
            try:
                got = await J(expr)
            except Exception as e:
                got = "threw " + str(e).splitlines()[0]
            ok(name if got == want else f"{name}: {got!r} instead of {want!r}", got == want)

        # ---------- files that are not quite right ----------
        await J("ed.reducedMotion=true;0")
        await eq("100 damaged files: read, shown, edited, exported and saved without an error", "fuzzSheets(100, 3)", [])
        await eq("a file without mistakes keeps every value, also those we do not know", """(()=>{const w=sample('classic');const s=w.sheets[0];s.custom={a:[1,null,{b:2}]};s.rootTopic.children.attached[0].unknown='x';s.rootTopic.children.other=[{id:'o1',class:'topic',title:'?',children:{attached:[{id:'o2',class:'topic',title:'!'}]}}];s.rootTopic.children.attached[1].title=undefined;
            const j=JSON.parse(JSON.stringify(w.sheets));const r=io.fromJson(j);return [JSON.stringify(r.sheets)===JSON.stringify(w.sheets),r.dropped]})()""", [True, 0])
        await eq("broken archives are refused with a reason, never with a crash", """(()=>{const src=new Uint8Array(titled('x'));const out=new Set();for(let i=0;i<300;i++){const d=i%2?src.slice(0,i*7%src.length):src.slice();if(!(i%2)){d[(i*131)%d.length]^=255;d[(i*977)%d.length]^=85}
            try{io.readWorkbook(d.buffer.byteLength===d.length?d.buffer:d.slice().buffer);out.add('opened')}catch(e){out.add(e.name)}}return [...out].filter(x=>x!=='opened'&&x!=='MapFileError')})()""", [])
        await eq("password-protected files are recognised", """['{"file-entries":{"content.json":{"encryption-data":{}}}}'].map(m=>{try{io.readWorkbook(io.zip({'content.json':new Uint8Array([9,200,3]),'manifest.json':m}));return 'opened'}catch(e){return e.reason}})""", ["password"])
        await eq("an archive that would unpack to gigabytes is refused at once", """(()=>{const b=new Uint8Array(io.zip({'content.json':'[]','big.bin':'x'.repeat(5000)}));const v=new DataView(b.buffer);for(let i=0;i<b.length-46;i++)if(v.getUint32(i,true)===0x02014b50&&v.getUint16(i+28,true)===7)v.setUint32(i+24,2000000000,true);const t=performance.now();try{io.readWorkbook(b.buffer);return 'opened'}catch(e){return [e.reason,/too large/.test(e.message),performance.now()-t<500]}})()""", ["damaged", True, True])
        await eq("a single sheet without the list around it opens", "io.readWorkbook(io.zip({'content.json':JSON.stringify({id:'s',title:'One',rootTopic:{id:'r',title:'R'}})})).sheets.map(s=>s.title)", ["One"])
        await eq("damaged parts: the original is kept once, before the first save", """(async()=>{const w=sample('classic');w.sheets[0].rootTopic.children.attached[0].style='oops';window.__notices=[];const {view,fs,edit}=await open1(io.zip({'content.json':JSON.stringify(w.sheets)}));
            const told=__notices.length;const before=fs.copies.length;edit('A');await until(()=>fs.writes===1);edit('B');await until(()=>fs.writes===2);const copy=JSON.stringify(io.readWorkbook(fs['copy:'+fs.copies[0]]).sheets).length>0;close1();return [told,before,fs.copies.length,copy]})()""", [1, 0, 1, True])
        await eq("an unreadable file says why and is left alone", """(async()=>{const {view,fs}=await open1(new Uint8Array([1,2,3]).buffer);const t=view.contentEl.textContent;await view.onClose();const r=[/zip/i.test(t),t.length>40,fs.writes];close1();return r})()""", [True, True, 0])

        # ---------- saving ----------
        await eq("a slow file does not end up in the one opened after it", """(async()=>{const {view,file,vault}=await open1('AAA');const B={...file,path:'b.xmind',name:'b.xmind',basename:'b',stat:{mtime:5}};const disk={'m.xmind':titled('AAA'),'b.xmind':titled('BBB')};
            vault.getAbstractFileByPath=(p)=>p===file.path?file:p===B.path?B:null;vault.readBinary=async(f)=>{const d=disk[f.path];if(f===file)await sleep(120);return d};vault.modifyBinary=async(f,d)=>{disk[f.path]=d};
            const one=view.onLoadFile(file);view.file=B;const two=view.onLoadFile(B);await one;await two;const shown=view.editor.sheet.rootTopic.title;view.editor.mutate(()=>{view.editor.sheet.rootTopic.labels=['x']});await sleep(250);
            const r=[shown,titleIn(disk['b.xmind']),titleIn(disk['m.xmind'])];close1();return r})()""", ["BBB", "BBB", "AAA"])
        await eq("a locked file: saving is tried again by itself, and says so once", """(async()=>{const {vault,fs,edit}=await open1();const write=vault.modifyBinary;let n=0;vault.modifyBinary=async(...a)=>{if(++n<2)throw new Error('EBUSY');return write(...a)};window.__notices=[];edit('T1');await until(()=>fs.writes===1);await sleep(30);const r=[n,titleIn(fs.data),__notices.length];close1();return r})()""", [2, "T1", 2])
        await eq("closing while the file stays locked: the edits go into a new file", """(async()=>{const {view,vault,fs,edit}=await open1();vault.modifyBinary=async()=>{throw new Error('EPERM')};edit('PRECIOUS');await view.onClose();const r=[fs.copies.length,titleIn(fs['copy:'+fs.copies[0]]),titleIn(fs.data)];close1();return r})()""", [1, "PRECIOUS", "ORIG"])
        await eq("closing in the middle of an autosave: it is finished first", """(async()=>{const {view,e,fs,file,edit}=await open1();let drawing=false;e.thumbnail=async()=>{drawing=true;await sleep(150);return null};edit('LAST');await until(()=>drawing);await view.onUnloadFile(file);await sleep(200);const r=titleIn(fs.data);close1();return r})()""", "LAST")
        await eq("closing in the middle of an autosave that fails: the edits go into a new file", """(async()=>{const {view,vault,fs,file,edit}=await open1();let n=0;vault.modifyBinary=async()=>{n++;await sleep(100);throw new Error('EPERM')};edit('PRECIOUS');await until(()=>n>0);await view.onUnloadFile(file);const r=[fs.copies.length,fs.copies.length&&titleIn(fs['copy:'+fs.copies[0]])];close1();return r})()""", [1, "PRECIOUS"])
        await eq("another version arrives while the preview is being drawn: the user is asked, nothing is overwritten", """(async()=>{const {view,e,fs,file,edit}=await open1();let drawing=false;e.thumbnail=async()=>{drawing=true;await sleep(100);return null};edit('MINE');await until(()=>drawing);fs.data=titled('THEIRS');file.stat.mtime+=9000;void view.reloadFromDisk();const asked=await until(()=>!!window.__modal?.modalEl.isConnected,1500);const r=[asked,titleIn(fs.data)];window.__modal?.close();await sleep(50);close1();return r})()""", [True, "THEIRS"])
        await eq("closing an unchanged map whose file was replaced asks nothing", """(async()=>{const {view,fs,file}=await open1();view.previewStale=true;fs.data=titled('THEIRS');file.stat.mtime+=9000;window.__modal=null;await Promise.race([view.onClose(),sleep(400)]);const r=[!!window.__modal,titleIn(fs.data)];close1();return r})()""", [False, "THEIRS"])
        await eq("Escape after an autosave: the text that was taken back is not in the file", """(async()=>{const {e,fs}=await open1();e.mutate(()=>{e.sheet.rootTopic.labels=['l']});e.startEdit(e.sheet.rootTopic.id);e.editing.ta.value='HALF';e.editing.ta.dispatchEvent(new Event('input'));await until(()=>titleIn(fs.data)==='HALF');e.cancelEdit();await until(()=>titleIn(fs.data)==='ORIG');const r=[e.sheet.rootTopic.title,titleIn(fs.data)];close1();return r})()""", ["ORIG", "ORIG"])
        await eq("another version arrives while a width is being dragged: Escape does not bring the old one back", """(async()=>{const {view,e,fs,file}=await open1();const id=e.sheet.rootTopic.id;e.drag={kind:'resize',id,sx:0,startW:100,sign:1,snap:e.snapshot(),moved:true};e.index().topic(id).width=333;fs.data=titled('NEW');file.stat.mtime+=9000;await view.reloadFromDisk();e.cancelDrag();await sleep(150);const r=[e.sheet.rootTopic.title,titleIn(fs.data),!!window.__modal?.modalEl.isConnected];close1();return r})()""", ["NEW", "NEW", False])
        await eq("the same for a width that was being dragged", """(async()=>{const {e,fs}=await open1();const id=e.sheet.rootTopic.id;const w=()=>io.readWorkbook(fs.data).sheets[0].rootTopic.width??null;e.mutate(()=>{e.sheet.rootTopic.labels=['l']});e.drag={kind:'resize',id,sx:0,startW:100,sign:1,snap:e.snapshot(),moved:true};e.index().topic(id).width=555;await until(()=>w()===555);e.cancelDrag();await until(()=>w()===null);const r=w();close1();return r})()""", None)
        await eq("a second finger while a width is being dragged zooms, and the width goes back", """(()=>{const e=mountEditor();const r=e.canvas.getBoundingClientRect();e.select(e.sheet.rootTopic.id);const t=e.sheet.rootTopic;const was=t.width??null;const ev=(type,pid,x,y)=>new PointerEvent(type,{pointerId:pid,pointerType:'touch',clientX:r.left+x,clientY:r.top+y,bubbles:true,button:0});
            const capture=e.canvas.setPointerCapture;e.canvas.setPointerCapture=()=>{};e.svg.querySelector('[data-resize]').dispatchEvent(ev('pointerdown',21,300,300));e.canvas.dispatchEvent(ev('pointermove',21,340,300));const during=e.sheet.rootTopic.width;e.canvas.dispatchEvent(ev('pointerdown',22,400,400));const kind=e.drag.kind;const after=e.sheet.rootTopic.width??null;e.unload();return [during!==was,kind,after===was,e.undoStack.length]})()""", [True, "pinch", True, 0])
        await eq("an edit that was undone writes nothing", """(async()=>{const {e,fs,edit}=await open1();edit('x');e.undo();await sleep(200);const r=fs.writes;close1();return r})()""", 0)
        await eq("somebody else writes right after us: their version is noticed", """(async()=>{const {view,e,vault,file,fs,edit}=await open1();const write=vault.modifyBinary;vault.modifyBinary=async(f,d,o)=>{vault.modifyBinary=write;await write(f,d,o);fs.data=titled('THEIRS');file.stat.mtime+=9000;void view.reloadFromDisk();await sleep(20)};edit('mine');await until(()=>e.sheet.rootTopic.title==='THEIRS',2000);const r=[e.sheet.rootTopic.title,titleIn(fs.data)];close1();return r})()""", ["THEIRS", "THEIRS"])
        await eq("the file cannot be read for a moment: the edit is written later", """(async()=>{const {vault,file,fs,edit}=await open1();file.stat.mtime+=9000;const read=vault.readBinary;let n=0;vault.readBinary=async(f)=>{if(n++<1)throw new Error('EIO');return read(f)};edit('later');await until(()=>titleIn(fs.data)==='later');const r=titleIn(fs.data);close1();return r})()""", "later")
        await eq("a note still being typed is saved when the app goes to the background", """(async()=>{const {view,e,fs}=await open1();const id=e.sheet.rootTopic.id;e.select(id);e.panel.setVisible(true,false);e.panel.tab='topic';e.panel.refresh();const ta=e.el.querySelector('.xs-textarea');ta.focus();ta.value='typed on the train';await view.saveNow();const r=[io.readWorkbook(fs.data).sheets[0].rootTopic.notes?.plain?.content,ta.isConnected];close1();return r})()""", ["typed on the train", True])
        await eq("an operation that fails halfway leaves the map as it was", """(()=>{ed.loadWorkbook(sample('classic'));const was=JSON.stringify(ed.wb.sheets);let threw=false;try{ed.mutate(()=>{ed.sheet.rootTopic.title='broken';main().pop();throw new Error('boom')})}catch{threw=true}return [threw,JSON.stringify(ed.wb.sheets)===was,ed.undoStack.length,ed.layout.root.lines[0]]})()""", [True, True, 0, "产品发布计划"])
        await eq("a map that was closed ignores a dialog that ends later", "(()=>{const e=mountEditor();const box=e.el.parentElement;e.unload();box.remove();const was=JSON.stringify(e.wb.sheets);e.mutate(()=>{e.sheet.rootTopic.title='late'});return JSON.stringify(e.wb.sheets)===was})()", True)

        # ---------- notes ----------
        await eq("2000 random notes: adding a line leaves words, pictures and tables alone", "fuzzNotes(2000)", [])
        await eq("typed Markdown is the same when the note is opened again", """(()=>{const bad=[];for(const s of ['# Title\\ntext','3. three\\n4. four','```\\n  a *b* c_d_\\n```','- a\\n  - b\\n- c','**b** *i* ~~s~~ `c`','a\\n\\n\\nb','| a | b |\\n| - | - |','> quote','**a *b* c**','2 * 3 * 4','![p](xap:resources/p.png)']){const t={id:'a'};notes.setNoteMarkdown(t,s);if(notes.noteMarkdown(t)!==s)bad.push([s,notes.noteMarkdown(t)])}return bad})()""", [])
        await eq("colours and tables survive an edit elsewhere in the note", """(()=>{const h='<div><span style="color:red">red</span></div><table><tbody><tr><td>1</td></tr></tbody></table><div>end</div>';const t={id:'a',notes:{plain:{content:'x'},realHTML:{content:h}}};notes.setNoteMarkdown(t,notes.noteMarkdown(t).replace('end','END'));return t.notes.realHTML.content===h.replace('end','END')})()""", True)

        # ---------- copies, relationships, callouts ----------
        await eq("a relationship to a boundary is drawn and survives unrelated edits", """(()=>{const w=sample('classic');const k=w.sheets[0].rootTopic.children.attached;w.sheets[0].relationships.push({id:'rb',end1Id:k[0].id,end2Id:'bd1'},{id:'rx',end1Id:k[0].id,end2Id:'who-knows'});ed.loadWorkbook(w);const ids=()=>(ed.sheet.relationships??[]).map(r=>r.id);
            ed.select(k[4].id);ed.deleteSelection();const kept=ids();const drawn=!!ed.content.querySelector('[data-rel=rb]');ed.sel.clear();ed.selBoundary={owner:k[2].id,id:'bd1'};ed.deleteSelection();return [kept,drawn,ids()]})()""", [["r1", "rb", "rx"], True, ["r1", "rx"]])
        await eq("pasting between maps never shows another map's picture of the same name", """(()=>{const a=mountEditor(),c=mountEditor();const id=a.sheet.rootTopic.children.attached[0].id;const p='resources/image1.png';a.wb.files.set(p,new Uint8Array([1,1]));c.wb.files.set(p,new Uint8Array([2,2]));a.mutate(()=>{a.index().topic(id).image={src:'xap:'+p,width:9,height:9}});a.select(id);a.copyFromMenu(false);c.select(c.sheet.rootTopic.id);c.pasteFromMenu();
            const src=c.selectedTopics()[0].image.src;const r=[[...c.wb.files.get(src.slice(4))],[...c.wb.files.get(p)]];for(const x of [a,c]){const box=x.el.parentElement;x.unload();box.remove()}return r})()""", [[1, 1], [2, 2]])
        await eq("in a duplicated sheet, links between topics lead to the copies", "(()=>{const w=sample('classic');const k=w.sheets[0].rootTopic.children.attached;k[0].href='xmind:#'+k[2].id;ed.loadWorkbook(w);ed.duplicateSheet(0);const c=main();const ids=new Set();let twice=0;for(const s of ed.wb.sheets){const f=t=>{if(ids.has(t.id))twice++;ids.add(t.id);for(const l of Object.values(t.children??{}))l.forEach(f)};f(s.rootTopic)}return [c[0].href==='xmind:#'+c[2].id,twice]})()", [True, 0])
        await eq("callouts are shown, editable, and moved with their topic", """(()=>{const w=sample('classic');w.sheets[0].rootTopic.children.attached[1].children.callout=[{id:'co1',title:'标注'}];ed.loadWorkbook(io.readWorkbook(io.writeWorkbook(w)));const n=ed.layout.nodes.get('co1'),o=n.parent;const above=n.y+n.h<=o.y&&Math.abs(n.x+n.w/2-o.x-o.w/2)<1;
            ed.startEdit('co1');ed.editing.ta.value='改';ed.editing.ta.dispatchEvent(new Event('input'));ed.commitEdit();const t=ed.content.textContent.includes('改');ed.select('co1');ed.deleteSelection();const gone=!ed.layout.nodes.has('co1');ed.undo();return [above,t,gone,ed.layout.nodes.has('co1')]})()""", [True, True, True, True])
        await eq("text from a spreadsheet is pasted as text, although a picture lies next to it", """(async()=>{ed.loadWorkbook(sample('classic'));const id=main()[2].id;ed.select(id);const n=ed.index().topic(id).children.attached.length;const dt=new DataTransfer();dt.setData('text/plain','甲\\n乙');dt.items.add(new File([new Uint8Array([1])],'image.png',{type:'image/png'}));ed.onPaste(new ClipboardEvent('paste',{clipboardData:dt}));await sleep(50);const t=ed.index().topic(id);return [t.children.attached.length-n,!!t.image]})()""", [2, False])
        await eq("three pictures dropped at once are three topics", """(async()=>{ed.loadWorkbook(sample('classic'));const id=main()[2].id;const dt=new DataTransfer();for(const n of ['a','b','c'])dt.items.add(new File([new Uint8Array([1])],n+'.png',{type:'image/png'}));ed.topicEl(id).querySelector('.xs-topic-shape').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));await until(()=>ed.undoStack.length);return ed.index().topic(id).children.attached.slice(-3).map(t=>[t.title,!!t.image])})()""", [["a", True], ["b", True], ["c", True]])
        await eq("a border colour is one step to undo", "(()=>{ed.loadWorkbook(sample('classic'));ed.select(main()[0].id);ed.setStyleProps({'border-line-width':'2pt','border-line-color':'#FF0000'});const n=ed.undoStack.length;ed.undo();return [n,main()[0].style===undefined]})()", [1, True])

        # ---------- embeds ----------
        await eq("embed: a link to another topic moves the preview there", """(async()=>{const w=sample('classic');const k=w.sheets[0].rootTopic.children.attached;k[0].href='xmind:#'+k[4].children.attached[1].id;window.__openedHref=null;const box=await mountEmbed(io.writeWorkbook(w));const el=box.querySelector('.xs-topic[data-id="'+k[0].id+'"] [data-icon=link] path');for(const t of ['pointerdown','pointerup'])el.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:1,button:0}));
            const r=[__openedHref,!!box.querySelector('.xs-topic[data-id="'+k[4].children.attached[1].id+'"]')];emb.unload();box.remove();return r})()""", [None, True])
        await eq("embed: a map that is saved again and again is read once, and not at all off the screen", """(async()=>{const box=await mountEmbed(titled('one'));let n=0;const load=emb.loadFile.bind(emb);emb.loadFile=()=>{n++;return load()};await sleep(50);for(let i=0;i<5;i++){emb.changed();await sleep(30)}await until(()=>n>0,2000);await sleep(100);const near=n;box.style.top='5000px';await sleep(150);emb.changed();await sleep(600);const far=n;box.style.top='20px';await until(()=>n>far,2000);const r=[near,far,n];emb.unload();box.remove();return r})()""", [1, 1, 2])
        await eq("embed: photos are scaled down, small pictures stay as they are", """(async()=>{const c=document.createElement('canvas');c.width=2400;c.height=1600;const x=c.getContext('2d');const d=x.createImageData(2400,1600);for(let i=0;i<d.data.length;i++)d.data[i]=i%4===3?255:(i*7919)%256;x.putImageData(d,0,0);const big=new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/jpeg',.9))).arrayBuffer());
            const w=sample('classic');const k=w.sheets[0].rootTopic.children.attached;w.files.set('resources/big.jpg',big);k[0].image={src:'xap:resources/big.jpg',width:120,height:80};const box=await mountEmbed(io.writeWorkbook(w));const url=box.querySelector('image').getAttribute('href');const i=new Image();i.src=url;await i.decode();const r=[i.naturalWidth<=512,url.length<big.length];emb.unload();box.remove();return r})()""", [True, True])

        # ---------- settings ----------
        await eq("nonsense in data.json becomes the default, options of other versions are kept", """(async()=>{await mountPlugin({}, {__data:{zoomStep:'abc',autosaveDelay:-5,panMode:7,exportOptions:'x',defaultTheme:'gone',panelWidth:{},language:3,embedHeight:500,fromTheFuture:1}});const s=pl.plugin.settings;return [s.zoomStep,s.autosaveDelay,s.panMode,s.exportOptions.scale,s.defaultTheme,s.panelWidth,s.language,s.embedHeight,s.fromTheFuture]})()""", [6, 200, "right", 2, "classic", 280, "auto", 500, 1])
        await eq("both settings pages (before and since Obsidian 1.13) offer the same settings", """(async()=>{await mountPlugin();const tab=new settingsMod.XMindStudioSettingTab(pl.plugin.app,pl.plugin);const defs=tab.getSettingDefinitions();tab.display();const old=[...tab.containerEl.querySelectorAll('.stub-name')].map(e=>e.textContent);const missing=defs.filter(d=>!(d.control.key in pl.plugin.settings)).length;return [defs.length,JSON.stringify(old)===JSON.stringify(defs.map(d=>d.name)),missing,tab.containerEl.querySelectorAll('input[type=range]').length===tab.containerEl.querySelectorAll('input[data-tip]').length]})()""", [14, True, 0, True])
        await eq("a changed setting is stored once after a pause and takes effect", """(async()=>{const app={};await mountPlugin({}, app);const a=pl.plugin.app;const tab=new settingsMod.XMindStudioSettingTab(a,pl.plugin);for(let v=200;v<=400;v+=10)tab.setControlValue('embedHeight',v);const now=[tab.getControlValue('embedHeight'),a.__saves??0];await sleep(550);tab.setControlValue('zoomStep',9);pl.plugin.unload();await sleep(20);return [...now,a.__saves,a.__data.embedHeight,a.__data.zoomStep]})()""", [400, 0, 2, 400, 9])
        await eq("settings changed by a sync service are taken over", "(async()=>{await mountPlugin();pl.plugin.app.__data={showGrid:false,language:'en'};await pl.plugin.onExternalSettingsChange();return [pl.plugin.settings.showGrid,pl.plugin.settings.language]})()", [False, "en"])
        await eq("the language can be changed on either version of the settings page", """(async()=>{const out=[];for(const v of ['1.14.4','1.8.7']){window.__api=v;window.__updates=0;await mountPlugin();const tab=new settingsMod.XMindStudioSettingTab(pl.plugin.app,pl.plugin);tab.display();tab.setControlValue('language','de');out.push([__updates,tab.containerEl.textContent.includes('Sprache')])}pl.plugin.changeSettings({language:'auto'});return out})()""", [[1, False], [0, True]])
        await eq("a map that cannot be created says so", "(async()=>{await mountPlugin({}, {__data:{newFileFolder:'a/b'}});pl.plugin.app.vault.createFolder=async()=>{throw new Error('EPERM')};window.__notices=[];const f=await pl.plugin.createMindMap();return [f,__notices.length]})()", [None, 1])
        await eq("names that differ only in case do not collide", "(async()=>{await mountPlugin({'Plan.xmind':''});return pl.plugin.uniquePath('','plan','xmind')})()", "plan 1.xmind")

        # ---------- memory and speed ----------
        cdp = await pg.context.new_cdp_session(pg)
        await cdp.send("Performance.enable")
        await cdp.send("HeapProfiler.enable")

        async def alive():
            for _ in range(3):
                await cdp.send("HeapProfiler.collectGarbage")
            m = {x["name"]: x["value"] for x in (await cdp.send("Performance.getMetrics"))["metrics"]}
            return int(m["Nodes"]), int(m["JSEventListeners"])

        cycle = """(async()=>{const e=mountEditor();const id=e.sheet.rootTopic.children.attached[1].id;e.select(id);e.addChildTopic();e.commitEdit();e.search.open();e.search.update('品',true);e.outline.toggle(true);e.outline.toggle(false);const click=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=()=>{};e.insertImageFromComputer();HTMLInputElement.prototype.click=click;
            e.panel.setVisible(true,false);e.select(id);e.el.querySelector('.xs-font-field').click();const box=e.el.parentElement;e.unload();box.remove()})()"""
        for _ in range(3):
            await J(cycle)
        await pg.wait_for_timeout(1500)
        before = await alive()
        for _ in range(12):
            await J(cycle)
        await pg.wait_for_timeout(1500)
        after = await alive()
        ok(f"closed maps leave nothing behind (nodes {before[0]} → {after[0]}, listeners {before[1]} → {after[1]})", after[0] <= before[0] + 50 and after[1] <= before[1] + 5)
        counts = await J("""(()=>{const P=CanvasRenderingContext2D.prototype,m=P.measureText;let n=0;P.measureText=function(t){n++;return m.call(this,t)};const w=io.createWorkbook('大','S');const text='这是一段比较长的描述文字，用来测试换行时的表现和耗时情况，再补充一些字以便多出几行内容';w.sheets[0].rootTopic.children={attached:[...Array(40)].map((_,i)=>({id:'a'+i,title:'主题'+i,children:{attached:[...Array(25)].map((_,j)=>({id:'b'+i+'_'+j,title:text+i+'-'+j}))}}))};
            ed.loadWorkbook(w);const load=n;n=0;ed.relayout(false);const again=n;n=0;ed.mutate(()=>{ed.index().topic('a3').title='neu'});const edit=n;P.measureText=m;
            const q=Element.prototype.querySelector;let s=0;Element.prototype.querySelector=function(x){s++;return q.call(this,x)};ed.selectAll();Element.prototype.querySelector=q;return [load/1040,again,edit,s]})()""")
        ok(f"text is measured rarely: {counts[0]:.1f} times per topic when a map opens, {counts[1]} on a redraw, {counts[2]} after an edit", counts[0] < 20 and counts[1] == 0 and counts[2] < 12)
        ok(f"selecting 1040 topics does not search the page ({counts[3]} look-ups)", counts[3] < 30)
        await b.close()

asyncio.run(main())
