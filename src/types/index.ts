/**
 * index.ts — Modelos y tipos TypeScript para la suite Links del Carpincho.
 */

export interface Enlace {
	id: number;
	url: string;
	title: string;
	author?: string | null;
	authorUrl?: string | null;
	description?: string | null;
	originalThumbnail?: string | null;
	localImageUrl?: string | null;
	thumbnailUrl?: string | null;
	currentThumbnailUrl?: string | null;
	noembedThumbnail?: string | null;
	noembedFetched?: boolean;
	thumbStep?: number;
	hasImage?: boolean;
	metadataFetched?: boolean;
	isYouTube?: boolean;
	isYoutube?: boolean;
	youtubeId?: string | null;
	isPlaylist?: boolean;
	playlistId?: string | null;
	isShort?: boolean;
	embedUrl?: string | null;
	watchedProgress?: number;
	duration?: number;
	timestampSec?: number;
	displayTimestamp?: string | null;
	embedRestricted?: boolean;
	isYouTubeError?: boolean;
	isSupported?: boolean;
	position?: number;
	publishedAt?: string | null;
	userOverrides?: string[];
	isHidden?: boolean;
	createdAt?: string;
	updatedAt?: string;
	confirmDelete?: boolean;
	shouldSuggestDelete?: boolean;
	showDescription?: boolean;
	faviconFailed?: boolean;
	loading?: boolean;
}

export interface WatchedProgress {
	currentTime: number;
	duration: number;
	maxWatchedTime: number;
	percent: number;
	completed: boolean;
	updatedAt?: string | number;
	progress?: number;
	timestamp?: number;
}

export type WatchedItem = WatchedProgress;

export interface CountdownState {
	active: boolean;
	seconds: number;
	totalSeconds: number;
	timerId: ReturnType<typeof setInterval> | null;
	nextItem: Enlace | null;
}

export interface ContextMenuState {
	show: boolean;
	x: number;
	y: number;
	item: Enlace | null;
}

export interface PositionModalState {
	show: boolean;
	item: Enlace | null;
	timeStr: string;
	error: string | null;
}

export type BackendStatus = 'connecting' | 'connected' | 'disconnected';
export type YTAuthStatus = 'checking' | 'logged_in' | 'logged_out' | 'unknown';

export interface OriginContext {
	isHttps: boolean;
	isFileProtocol?: boolean;
	hostname: string;
	isLocalhost: boolean;
	isMdnsLocal?: boolean;
	isLocalDomain?: boolean;
	isSecure: boolean;
	isSecureContext?: boolean;
	origin?: string;
	currentPort?: string;
	suggestedLocalUrl?: string;
	hasClipboard: boolean;
	clipboardBlocked: boolean;
	isCheckingAuth?: boolean;
	ytAuthStatus?: YTAuthStatus;
	isYouTubeLoggedOut: boolean;
}

export type SortOrder = 'recent' | 'oldest' | 'published' | 'line' | 'channel' | 'title';

export interface AddLinksReportItem {
	id: number;
	url: string;
	title: string;
	enrichmentWarning?: string;
}

export interface AddLinksUpdatedItem extends AddLinksReportItem {
	changes: string[];
	reactivated?: boolean;
}

export interface AddLinksFailedItem {
	url: string;
	reason: string;
}

export interface AddLinksReport {
	created: AddLinksReportItem[];
	updated: AddLinksUpdatedItem[];
	failed: AddLinksFailedItem[];
}
export type FilterOrigin = 'all' | 'youtube' | 'video' | 'shorts' | 'playlist' | 'other' | 'hidden';
export type ContentFilter = FilterOrigin;
