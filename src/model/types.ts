/**
 * Data model that mirrors XMind (2020+/Zen) content.json.
 * Unknown fields are kept on the objects so they survive a round trip.
 */

export type StyleProps = Record<string, string>;

export interface XStyle {
	id?: string;
	properties?: StyleProps;
	[key: string]: unknown;
}

export interface XNotes {
	plain?: { content: string };
	realHTML?: { content: string };
	ops?: unknown;
	[key: string]: unknown;
}

export interface XMarker {
	markerId: string;
	[key: string]: unknown;
}

export interface XImage {
	src: string;
	width?: number;
	height?: number;
	align?: string;
	[key: string]: unknown;
}

export interface XBoundary {
	id: string;
	range: string; // "(0,2)" or "master"
	title?: string;
	style?: XStyle;
	[key: string]: unknown;
}

export interface XSummary {
	id: string;
	range: string; // "(0,2)"
	topicId: string;
	style?: XStyle;
	[key: string]: unknown;
}

export interface XChildren {
	attached?: XTopic[];
	detached?: XTopic[];
	summary?: XTopic[];
	callout?: XTopic[];
	[key: string]: XTopic[] | undefined;
}

export interface XTopic {
	id: string;
	class?: string;
	title?: string;
	structureClass?: string;
	children?: XChildren;
	notes?: XNotes;
	labels?: string[];
	markers?: XMarker[];
	href?: string;
	image?: XImage;
	boundaries?: XBoundary[];
	summaries?: XSummary[];
	branch?: string; // "folded"
	style?: XStyle;
	position?: { x: number; y: number };
	width?: number;
	titleUnedited?: boolean;
	extensions?: XExtension[];
	[key: string]: unknown;
}

export interface XExtension {
	provider: string;
	content?: unknown;
	[key: string]: unknown;
}

export interface XControlPoint {
	x: number;
	y: number;
	[key: string]: unknown;
}

export interface XRelationship {
	id: string;
	end1Id: string;
	end2Id: string;
	title?: string;
	controlPoints?: Record<string, XControlPoint>;
	style?: XStyle;
	[key: string]: unknown;
}

export interface XThemeSection {
	id?: string;
	properties?: StyleProps;
	[key: string]: unknown;
}

export interface XTheme {
	id?: string;
	title?: string;
	map?: XThemeSection;
	centralTopic?: XThemeSection;
	mainTopic?: XThemeSection;
	subTopic?: XThemeSection;
	floatingTopic?: XThemeSection;
	summaryTopic?: XThemeSection;
	calloutTopic?: XThemeSection;
	importantTopic?: XThemeSection;
	minorTopic?: XThemeSection;
	boundary?: XThemeSection;
	relationship?: XThemeSection;
	summary?: XThemeSection;
	[key: string]: unknown;
}

export interface XSheet {
	id: string;
	class?: string;
	title: string;
	rootTopic: XTopic;
	relationships?: XRelationship[];
	theme?: XTheme;
	topicPositioning?: string;
	extensions?: XExtension[];
	[key: string]: unknown;
}

/** A whole .xmind workbook: sheets + every other file of the archive kept verbatim. */
export interface XWorkbook {
	sheets: XSheet[];
	/** Raw files from the archive (resources, thumbnails, comments ...), by path. */
	files: Map<string, Uint8Array>;
	metadata: Record<string, unknown>;
	/** True if this workbook was converted from an XMind 8 (content.xml) file. */
	legacy: boolean;
	/** Number of damaged values that had to be left out when the file was read. */
	dropped: number;
}
