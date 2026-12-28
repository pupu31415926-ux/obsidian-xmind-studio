import type { LNode, MapLayout } from "../render/layout";
import { EASE, SUPPORTS_D, commands, collapsePath } from "./util";
import type { MindMapEditor } from "./editor";

/**
 * FLIP-style transition between two renders. Topics that appear or disappear are
 * animated level by level: expanding shows one level, then the next; collapsing
 * folds the deepest level first and works back up.
 */
export function animateTransition(ed: MindMapEditor, prev: MapLayout, oldKeyed: Map<string, Element>, duration: number, oldGeo: Map<string, { tx: string | null; ty: string | null; d: string | null }>): void {
	const fast = duration < 200;
	const levelDur = fast ? duration : 230;
	const S0 = 0.2;
	const newEls = [...Array.from(ed.content.querySelectorAll("[data-key]")), ...Array.from(ed.selLayer.querySelectorAll("[data-key]"))];

	// ---- appearing topics: depth below the nearest topic that already existed ----
	const spawn = new Map<string, { depth: number; cx: number; cy: number }>();
	const spawnOf = (id: string): { depth: number; cx: number; cy: number } | null => {
		if (prev.nodes.has(id)) return null;
		const hit = spawn.get(id);
		if (hit) return hit;
		const n = ed.layout.nodes.get(id);
		const p = n?.parent;
		if (!n || !p) return null;
		let info: { depth: number; cx: number; cy: number };
		const old = prev.nodes.get(p.id);
		if (old) info = { depth: 1, cx: old.x + old.w / 2, cy: old.y + old.h / 2 };
		else {
			const ps = spawnOf(p.id);
			info = { depth: (ps?.depth ?? 0) + 1, cx: p.x + p.w / 2, cy: p.y + p.h / 2 };
		}
		spawn.set(id, info);
		return info;
	};
	for (const n of ed.layout.all) spawnOf(n.id);

	// ---- disappearing topics: depth below the nearest surviving ancestor ----
	const exit = new Map<string, { depth: number; cx: number; cy: number }>();
	const exitOf = (id: string): { depth: number; cx: number; cy: number } | null => {
		if (ed.layout.nodes.has(id)) return null;
		const hit = exit.get(id);
		if (hit) return hit;
		const o = prev.nodes.get(id);
		const p = o?.parent;
		if (!o || !p) return null;
		let info: { depth: number; cx: number; cy: number };
		const now = ed.layout.nodes.get(p.id);
		if (now) info = { depth: 1, cx: now.x + now.w / 2, cy: now.y + now.h / 2 };
		else {
			const pe = exitOf(p.id);
			// fold into the parent while it is still visible, at its old place
			info = { depth: (pe?.depth ?? 0) + 1, cx: p.x + p.w / 2, cy: p.y + p.h / 2 };
		}
		exit.set(id, info);
		return info;
	};
	for (const n of prev.all) exitOf(n.id);

	const maxSpawn = Math.max(0, ...[...spawn.values()].map((v) => v.depth));
	const maxExit = Math.max(0, ...[...exit.values()].map((v) => v.depth));
	const depthMax = Math.max(maxSpawn, maxExit, 1);
	const step = fast ? 0 : Math.min(150, 560 / depthMax);
	const exitDelay = (depth: number) => (maxExit - depth) * step;
	const exitSpan = maxExit ? (maxExit - 1) * step + levelDur * 0.55 : 0;
	const moveDelay = maxExit > 1 ? (maxExit - 1) * step : 0;
	const spawnDelay = (depth: number) => (depth - 1) * step;
	const spawnSpan = maxSpawn ? (maxSpawn - 1) * step + levelDur * 0.6 : 0;
	const timing = (delay: number, dur = duration): KeyframeAnimationOptions => ({ duration: dur, delay, easing: EASE, fill: delay ? "backwards" : "none" });

	// What is off the screen before and after needs no animation: starting one takes longer than
	// drawing the topic, and in a large map at a readable size that is nearly all of them.
	const { x, y, k } = ed.view;
	const w = ed.canvas.clientWidth / k;
	const h = ed.canvas.clientHeight / k;
	const near = (n: LNode | undefined) => !!n && n.x < -x / k + w * 1.5 && n.x + n.w > -x / k - w * 0.5 && n.y < -y / k + h * 1.5 && n.y + n.h > -y / k - h * 0.5;
	const offscreen = (key: string) => {
		const [, id] = /^(?:t|c|co|sel):(.*)$/s.exec(key) ?? [];
		if (id === undefined) return false;
		const now = ed.layout.nodes.get(id);
		const before = prev.nodes.get(id);
		// a line is on the screen as soon as one of its ends is
		return ![now, before, now?.parent, before?.parent].some((n) => near(n ?? undefined));
	};

	const seen = new Set<string>();
	for (const el of newEls) {
		const key = el.getAttribute("data-key") as string;
		seen.add(key);
		if (offscreen(key)) continue;
		const old = oldGeo.get(key);
		if (el.hasAttribute("data-tx")) {
			const nx = parseFloat(el.getAttribute("data-tx") as string);
			const ny = parseFloat(el.getAttribute("data-ty") as string);
			if (old?.tx != null && old.ty != null) {
				const ox = parseFloat(old.tx);
				const oy = parseFloat(old.ty);
				if (Math.abs(ox - nx) > 0.5 || Math.abs(oy - ny) > 0.5) {
					el.animate([{ transform: `translate(${ox}px, ${oy}px)` }, { transform: `translate(${nx}px, ${ny}px)` }], timing(moveDelay));
				}
			} else if (key.startsWith("t:")) {
				const n = ed.layout.nodes.get(key.slice(2));
				if (!n) continue;
				const sp = spawn.get(n.id);
				const c = sp ?? { cx: nx + n.w / 2, cy: ny + n.h / 2, depth: 1 };
				const from = `translate(${c.cx - (n.w * S0) / 2}px, ${c.cy - (n.h * S0) / 2}px) scale(${S0})`;
				el.animate(
					[
						{ transform: from, opacity: 0 },
						{ opacity: 1, offset: 0.5 },
						{ transform: `translate(${nx}px, ${ny}px) scale(1)`, opacity: 1 },
					],
					timing(spawnDelay(c.depth), levelDur),
				);
			} else if (!key.startsWith("sel:") && !key.startsWith("rh:") && !key.startsWith("ih:")) {
				el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnSpan + moveDelay, 200));
			}
		} else {
			const nd = el.getAttribute("d") ?? "";
			const od = old?.d;
			if (od && od !== nd) {
				if (SUPPORTS_D && commands(od) === commands(nd)) el.animate([{ d: `path("${od}")` }, { d: `path("${nd}")` }], timing(moveDelay));
			} else if (!od) {
				const sp = key.startsWith("c:") ? spawn.get(key.slice(2)) : undefined;
				if (sp && SUPPORTS_D) {
					el.animate([{ d: `path("${collapsePath(nd)}")`, opacity: 0 }, { opacity: 1, offset: 0.25 }, { d: `path("${nd}")`, opacity: 1 }], timing(spawnDelay(sp.depth), levelDur));
				} else if (sp) {
					el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnDelay(sp.depth) + levelDur * 0.4, levelDur));
				} else {
					el.animate([{ opacity: 0 }, { opacity: 1 }], timing(spawnSpan + moveDelay, 220));
				}
			}
		}
	}

	// ---- exits ----
	for (const [key, el] of oldKeyed) {
		if (seen.has(key) || offscreen(key)) continue;
		const exitOpts = (delay: number, dur: number): KeyframeAnimationOptions => ({ duration: dur, delay, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "both" });
		if (key.startsWith("t:")) {
			const id = key.slice(2);
			const on = prev.nodes.get(id);
			const info = exit.get(id);
			const ox = parseFloat(el.getAttribute("data-tx") ?? "0");
			const oy = parseFloat(el.getAttribute("data-ty") ?? "0");
			const w = on?.w ?? 0;
			const h = on?.h ?? 0;
			const cx = info ? info.cx : ox + w / 2;
			const cy = info ? info.cy : oy + h / 2;
			ed.exitLayer.appendChild(el);
			const a = el.animate(
				[
					{ transform: `translate(${ox}px, ${oy}px) scale(1)`, opacity: 1 },
					{ opacity: 0.9, offset: 0.4 },
					{ transform: `translate(${cx - (w * S0) / 2}px, ${cy - (h * S0) / 2}px) scale(${S0})`, opacity: 0 },
				],
				exitOpts(info ? exitDelay(info.depth) : 0, levelDur),
			);
			a.onfinish = () => el.remove();
		} else if (key.startsWith("c:")) {
			const info = exit.get(key.slice(2));
			const d0 = el.getAttribute("d") ?? "";
			ed.exitLayer.appendChild(el);
			const delay = info ? exitDelay(info.depth) : 0;
			const a = SUPPORTS_D
				? el.animate([{ d: `path("${d0}")`, opacity: 1 }, { opacity: 0.8, offset: 0.55 }, { d: `path("${collapsePath(d0)}")`, opacity: 0 }], exitOpts(delay, levelDur))
				: el.animate([{ opacity: 1 }, { opacity: 0 }], exitOpts(delay, levelDur * 0.8));
			a.onfinish = () => el.remove();
		} else if (key.startsWith("b:") || key.startsWith("s:") || key.startsWith("r:") || key.startsWith("ra:")) {
			ed.exitLayer.appendChild(el);
			const a = el.animate([{ opacity: 1 }, { opacity: 0 }], exitOpts(0, Math.max(160, exitSpan * 0.5)));
			a.onfinish = () => el.remove();
		}
	}
}

export function fadeInContent(ed: MindMapEditor): void {
	if (ed.reducedMotion) return;
	ed.content.animate([{ opacity: 0, transform: "scale(0.985)" }, { opacity: 1, transform: "scale(1)" }], { duration: 280, easing: EASE });
}
