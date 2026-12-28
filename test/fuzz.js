/* Damages the sheets of a map at random places and checks that every part of the plugin copes with the result. */
window.fuzzSheets = (rounds, seed) => {
	let s0 = seed * 7919 + 13;
	const R = (n) => { s0 = (Math.imul(s0, 1103515245) + 12345) & 0x7fffffff; return (s0 >> 8) % n; };
	const wb = sample("classic");
	const s = wb.sheets[0];
	const root = s.rootTopic;
	const k = root.children.attached;
	k[0].image = { src: "xap:resources/a.png", width: 60, height: 40 };
	k[1].style = { id: "st", properties: { "svg:fill": "#ff0000", "fo:font-size": "18pt", "shape-class": "org.xmind.topicShape.diamond", "fo:font-family": "Arial", "line-class": "org.xmind.branchConnection.elbow" } };
	k[2].notes = { plain: { content: "p" }, realHTML: { content: "<div><b>x</b></div>" } };
	k[2].boundaries[0].style = { properties: { "line-color": "#123456" } };
	k[3].children.callout = [{ id: "co", title: "call" }];
	s.relationships[0].controlPoints = { 0: { x: 10, y: 20 }, 1: { x: -10, y: 20 } };
	s.relationships[0].style = { properties: { "line-color": "#00ff00", "line-width": "2pt" } };
	root.extensions = [{ provider: "org.xmind.ui.map.unbalanced", content: [{ name: "right-number", content: "3" }] }];
	s.extensions = [{ provider: "org.xmind-studio.layout", content: [{ name: "compact", content: "true" }] }];
	const foreign = JSON.parse(JSON.stringify(wb.sheets));
	foreign[0].theme.id = "abc";
	const base = [JSON.stringify(wb.sheets.concat(sample("dark").sheets)), JSON.stringify(foreign)];
	const VALUES = [null, 0, -5, 1e308, "", "x", "rgb(1", "#12345", true, false, [], {}, [null], { a: 1 }, [1, 2], "(9,2)", "(-1,4)", "org.xmind.ui.map", [[]], { 0: null }];
	const paths = (o, p = [], out = []) => {
		if (o && typeof o === "object") for (const q of Object.keys(o)) { out.push([...p, q]); paths(o[q], [...p, q], out); }
		return out;
	};
	const problems = [];
	for (let i = 0; i < rounds; i++) {
		const j = JSON.parse(base[i % 2]);
		const all = paths(j);
		const what = [];
		for (let m = 0, n = 1 + R(3); m < n; m++) {
			const p = all[R(all.length)];
			let o = j;
			for (const q of p.slice(0, -1)) o = o?.[q];
			if (!o || typeof o !== "object") continue;
			const key = p[p.length - 1];
			if (R(6) === 0) { delete o[key]; what.push("without " + p.join(".")); }
			else { o[key] = VALUES[R(VALUES.length)]; what.push(p.join(".") + " = " + JSON.stringify(o[key])); }
		}
		const step = (name, fn) => { try { fn(); return true; } catch (e) { if (!/no sheets/.test(e.message)) problems.push(`${name}: ${e.message} [${what.join("; ")}]`); return false; } };
		let w;
		if (!step("read", () => { w = io.fromJson(j); })) continue;
		if (!step("show", () => {
			ed.loadWorkbook(w);
			if (/NaN|Infinity/.test(ed.content.innerHTML)) throw new Error("not a number in the drawing");
		})) continue;
		step("panel", () => {
			ed.panel.refresh();
			for (const id of [...ed.layout.nodes.keys()].slice(0, 6)) {
				ed.select(id);
				for (const tab of ["style", "topic"]) { ed.panel.tab = tab; ed.panel.refresh(); }
			}
			for (const r of ed.sheet.relationships ?? []) { ed.sel.clear(); ed.selRel = r.id; ed.paintSelection(); ed.panel.refresh(); }
			ed.selRel = null;
		});
		step("search and outline", () => { ed.search.open(); ed.search.update("a", false); ed.search.close(); ed.outline.toggle(true); ed.outline.toggle(false); });
		step("edit", () => {
			ed.select(ed.sheet.rootTopic.id); ed.addChildTopic(); ed.cancelEdit();
			const ids = [...ed.layout.nodes.keys()];
			ed.select(ids[2] ?? ids[0]); ed.setStyleProp("fo:color", "#111111"); ed.addBoundaryToSelection();
			ed.select(ids[1] ?? ids[0]); ed.deleteSelection();
			ed.setLayoutFlag("compact", true); ed.setBackground("#eeeeee"); ed.setMapFont("Arial"); ed.setTheme("dark"); ed.duplicateSheet(0);
		});
		step("export", () => { ops.sheetToMarkdown(ed.sheet); ed.buildExportSvg(); });
		step("write", () => { if (JSON.stringify(io.readWorkbook(io.writeWorkbook(ed.wb)).sheets) !== JSON.stringify(ed.wb.sheets)) throw new Error("it changes when it is read again"); });
		step("undo", () => { while (ed.undoStack.length) ed.undo(); });
	}
	return problems.slice(0, 5);
};

/* Random notes in XMind's HTML: editing one line must not touch the rest, and rewriting all of it must keep the words. */
window.fuzzNotes = (rounds) => {
	let s = 7;
	const R = (n) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n; };
	const pick = (a) => a[R(a.length)];
	const WORDS = ["a", "中文", "x*y", "2*3*4", "__init__", "snake_case_name", "[x](y)", "`code`", "a`b", "~~", "~~z~~", "# h", "1.one", "-dash", "<b>", "&amp;", "C:\\_tmp\\[1]", "**", "*", "_e_", "http://x.org/a_b_c", "|", "!", "end.", "(p)", ">", "\\", "\\*", "<u>q</u>", "a  b", "\uE000\uE1A0", "👍🏽"];
	const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	const inline = (d) => {
		let o = "";
		for (let i = 0, n = 1 + R(4); i < n; i++) {
			const w = pick(WORDS);
			const k = R(d > 1 ? 3 : 9);
			o += k === 4 ? `<b>${inline(d + 1)}</b>` : k === 5 ? `<i>${inline(d + 1)}</i>` : k === 6 ? `<span style="color:red">${inline(d + 1)}</span>` : k === 7 ? `<a href="https://e.org/${R(9)}">${esc(w)}</a>` : k === 8 ? `<img src="xap:resources/${R(9)}.png">` : esc(w);
			if (R(2)) o += " ";
		}
		return o;
	};
	const list = (d) => { const t = pick(["ul", "ol"]); let o = `<${t}>`; for (let i = 0, n = 1 + R(3); i < n; i++) o += `<li>${inline(0)}${d < 2 && R(4) === 0 ? list(d + 1) : ""}</li>`; return `${o}</${t}>`; };
	const block = () => { const k = R(12); return k === 0 ? list(0) : k === 1 ? "<div><br></div>" : k === 2 ? `<h2>${inline(0)}</h2>` : k === 3 ? `<table><tbody><tr><td>${inline(0)}</td><td>2</td></tr></tbody></table>` : k === 4 ? inline(0) : `<div>${inline(0)}</div>`; };
	const body = (h) => new DOMParser().parseFromString(h, "text/html").body;
	const words = (h) => body(h).textContent.replace(/\u00a0/g, " ").replace(/\s+/g, "");
	const pictures = (h) => body(h).querySelectorAll("img").length;
	const bad = [];
	for (let i = 0; i < rounds; i++) {
		let h = "";
		for (let j = 0, n = 1 + R(6); j < n; j++) h += block();
		if (!words(h) && !pictures(h)) continue;
		const t = { id: "a", notes: { plain: { content: "p" }, realHTML: { content: h } } };
		notes.setNoteMarkdown(t, notes.noteMarkdown(t) + "\nADDED");
		const now = t.notes.realHTML.content;
		if (words(now) !== words(h) + "ADDED" || pictures(now) !== pictures(h) || (now.match(/<table/g) ?? []).length !== (h.match(/<table/g) ?? []).length) bad.push(h);
	}
	return bad.sort((a, b) => a.length - b.length).slice(0, 3);
};
