import type { Guide } from "./guides";

export interface Snapshot {
	/** One JSON string per sheet; sheets that did not change share the string of the previous snapshot. */
	sheets: string[];
	sheetIdx: number;
	sel: string[];
	/** Characters this snapshot keeps in memory on top of the one before it (set when it enters the history). */
	size?: number;
}

export type DragMode =
	| { kind: "none" }
	| { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean; clear: boolean; button: number; target: EventTarget | null }
	| { kind: "marquee"; sx: number; sy: number; moved: boolean; base: Set<string>; clear: boolean }
	| { kind: "topic"; id: string; sx: number; sy: number; moved: boolean; collapseSel: boolean; toggle: string | null; icon: string | null; clone: SVGGElement | null; grab: { x: number; y: number } | null }
	| { kind: "cp"; relId: string; cp: "0" | "1"; snap: Snapshot; moved: boolean }
	| { kind: "resize"; id: string; sx: number; startW: number; sign: number; snap: Snapshot; moved: boolean }
	| { kind: "imgResize"; id: string; sx: number; sy: number; startW: number; ratio: number; factor: number; snap: Snapshot; moved: boolean }
	| { kind: "pinch"; d0: number; k0: number; cx: number; cy: number };

export interface DropTarget {
	id: string | null;
	mode: "child" | "before" | "after" | "float";
	x: number;
	y: number;
	/** What a floating topic is aligned with at this position. */
	guides?: Guide[];
}

export interface Hit {
	topic?: string;
	toggle?: string;
	icon?: string;
	rel?: string;
	cp?: "0" | "1";
	resize?: string;
	imgResize?: string;
	boundary?: { owner: string; id: string };
	summary?: { owner: string; id: string };
}

