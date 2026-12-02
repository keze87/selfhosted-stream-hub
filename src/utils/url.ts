import type { FilterOrigin, SortOrder } from '../types';

const faviconCache = new Map<string, string>();

// Lista de parámetros de seguimiento que no afectan al contenido del enlace
const TRACKING_QUERY_PARAMS = [
	'si',
	'feature',
	'fbclid',
	'gclid',
	'igshid',
	'_ga',
	'utm_source',
	'utm_medium',
	'utm_campaign',
	'utm_term',
	'utm_content',
];

/**
 * Convierte una fecha o timestamp de SQLite ("YYYY-MM-DD HH:MM:SS" en UTC)
 * a milisegundos desde epoch en UTC, evitando el desvío de zona horaria local.
 */
export const parseDateToMs = (val: unknown): number => {
	if (!val) return 0;
	if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
	if (typeof val !== 'string') return 0;
	const s = val.trim();
	if (!s) return 0;

	// Si coincide con formato SQLite "YYYY-MM-DD HH:MM:SS", agregar T y Z para forzar UTC
	if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
		const parsed = Date.parse(`${s.replace(' ', 'T')}Z`);
		return Number.isNaN(parsed) ? 0 : parsed;
	}

	const parsed = Date.parse(s);
	return Number.isNaN(parsed) ? 0 : parsed;
};

export const parseTimestampToSeconds = (raw: unknown): number | null => {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === 'number') {
		if (!Number.isFinite(raw) || raw < 0) return null;
		return Math.floor(raw);
	}
	if (typeof raw !== 'string') return null;

	const clean = raw.trim().toLowerCase();
	if (!clean) return null;

	if (clean.includes(':')) {
		const parts = clean.split(':');
		if (parts.length < 2 || parts.length > 3) return null;

		const nums: number[] = [];
		for (const part of parts) {
			if (!/^\d+$/.test(part)) return null;
			nums.push(parseInt(part, 10));
		}

		if (nums.length === 3) {
			const [hours, minutes, seconds] = nums;
			if (minutes >= 60 || seconds >= 60) return null;
			return hours * 3600 + minutes * 60 + seconds;
		}

		const [minutes, seconds] = nums;
		if (seconds >= 60) return null;
		return minutes * 60 + seconds;
	}

	if (/[hms]/.test(clean)) {
		const hmsRegex = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/;
		const match = clean.match(hmsRegex);
		if (!match || (!match[1] && !match[2] && !match[3])) return null;
		const h = match[1] ? parseInt(match[1], 10) : 0;
		const m = match[2] ? parseInt(match[2], 10) : 0;
		const s = match[3] ? parseInt(match[3], 10) : 0;
		return h * 3600 + m * 60 + s;
	}

	if (/^\d+$/.test(clean)) {
		return parseInt(clean, 10);
	}

	return null;
};

export const formatSecondsToTime = (totalSec: number | null | undefined): string | null => {
	if (totalSec == null || Number.isNaN(totalSec) || !Number.isFinite(totalSec) || totalSec <= 0) return null;
	const total = Math.floor(totalSec);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = Math.floor(total % 60);
	const pad = (n: number) => String(n).padStart(2, '0');
	if (h > 0) {
		return `${h}:${pad(m)}:${pad(s)}`;
	}
	return `${m}:${pad(s)}`;
};

export const formatPublishedDate = (rawDate: string | null | undefined): string | null => {
	if (!rawDate || typeof rawDate !== 'string') return null;
	const trimmed = rawDate.trim();
	if (!trimmed) return null;

	const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
	if (ymdMatch) {
		const year = parseInt(ymdMatch[1], 10);
		const month = parseInt(ymdMatch[2], 10);
		const day = parseInt(ymdMatch[3], 10);
		if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
			const temporalObj = (globalThis as Record<string, any>).Temporal;
			if (temporalObj?.PlainDate?.from) {
				try {
					const plainDate = temporalObj.PlainDate.from({ year, month, day });
					return plainDate.toLocaleString('es-AR', {
						day: 'numeric',
						month: 'short',
						year: 'numeric',
					});
				} catch {
					// Fallback below
				}
			}
			const utcDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
			if (!Number.isNaN(utcDate.getTime())) {
				return new Intl.DateTimeFormat('es-AR', {
					day: 'numeric',
					month: 'short',
					year: 'numeric',
					timeZone: 'UTC',
				}).format(utcDate);
			}
		}
	}

	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	return new Intl.DateTimeFormat('es-AR', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(parsed);
};

/**
 * Detecta si una descripcion corresponde al texto generico que inyecta YouTube
 * cuando un video no cuenta con una descripcion redactada por el autor.
 */
export const isYouTubePlaceholderDescription = (desc?: string | null): boolean => {
	if (!desc || typeof desc !== 'string') return false;
	const lower = desc.trim().toLowerCase();
	return (
		lower.startsWith('disfruta los videos y la música') ||
		lower.startsWith('disfruta de los videos y la música') ||
		lower.startsWith('enjoy the videos and music you love') ||
		lower.startsWith('share your videos with friends, family, and the world') ||
		lower.startsWith('profitez des vidéos et de la musique') ||
		lower.startsWith('aproveite vídeos e música') ||
		lower.startsWith('auf youtube findest du die angesagtesten videos')
	);
};

export const normalizeInputUrl = (raw: string): string => {
	if (!raw) return '';
	let str = String(raw).trim();
	if (!str) return '';
	if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(str)) {
		str = `https://${str}`;
	}
	try {
		const u = new URL(str);
		for (const param of TRACKING_QUERY_PARAMS) {
			u.searchParams.delete(param);
		}
		for (const key of Array.from(u.searchParams.keys())) {
			if (key.toLowerCase().startsWith('utm_')) {
				u.searchParams.delete(key);
			}
		}
		str = u.toString();
	} catch {
		// Ignore invalid URL
	}
	return str;
};

export const extractUrlsFromText = (rawText: string, options: { allowBareDomains?: boolean } = {}): string[] => {
	if (!rawText || typeof rawText !== 'string') return [];

	const allowBare = options.allowBareDomains ?? false;
	const found = new Set<string>();
	const lines = rawText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);

	for (const line of lines) {
		// En modo bare domains (ingreso manual en modal), admitir dominios sin protocolo tipo github.com/user/repo
		const isBareCandidate =
			allowBare && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s<>"'`()[\]{}|\\^]*)?$/i.test(line);

		const hasExplicitSchemeOrDomain =
			/^(?:https?:\/\/|www\.|youtube\.com\/|youtu\.be\/|m\.youtube\.com\/)\S+$/i.test(line);

		if (hasExplicitSchemeOrDomain || isBareCandidate) {
			const directNorm = normalizeInputUrl(line);
			try {
				const parsed = new URL(directNorm);
				if (parsed.hostname && parsed.hostname.includes('.')) {
					found.add(directNorm);
					continue;
				}
			} catch {
				// Ignorar
			}
		}

		const urlRegex = /(?:https?:\/\/|www\.)[^\s<>"'`()[\]{}|\\^]+/gi;
		const matches = line.match(urlRegex);
		if (matches) {
			for (let match of matches) {
				match = match.replace(/[.,;:!?)]+$/, '');
				const norm = normalizeInputUrl(match);
				try {
					const parsed = new URL(norm);
					if (parsed.hostname && parsed.hostname.includes('.')) {
						found.add(norm);
					}
				} catch {
					// Ignorar
				}
			}
		}
	}

	return Array.from(found);
};

export interface ParsedYouTube {
	isYouTube: boolean;
	isYoutube: boolean;
	youtubeId: string | null;
	playlistId: string | null;
	isPlaylist: boolean;
	isShort: boolean;
	timestamp: string | null;
	displayTimestamp: string | null;
	timestampSec: number;
	embedUrl: string | null;
}

export const parseYouTubeUrl = (urlString: string): ParsedYouTube => {
	const emptyResult: ParsedYouTube = {
		isYouTube: false,
		isYoutube: false,
		youtubeId: null,
		playlistId: null,
		isPlaylist: false,
		isShort: false,
		timestamp: null,
		displayTimestamp: null,
		timestampSec: 0,
		embedUrl: null,
	};
	try {
		const u = new URL(urlString);
		const host = u.hostname.toLowerCase();

		const isYTDomain =
			host === 'youtu.be' ||
			host === 'youtube.com' ||
			host.endsWith('.youtube.com') ||
			host === 'youtube-nocookie.com' ||
			host.endsWith('.youtube-nocookie.com');

		if (!isYTDomain) {
			return emptyResult;
		}

		let youtubeId: string | null = null;
		let playlistId = u.searchParams.get('list') || null;
		let isShort = false;

		if (host === 'youtu.be') {
			const id = u.pathname.slice(1).split('/')[0];
			if (id) youtubeId = id;
		} else {
			const v = u.searchParams.get('v');
			const parts = u.pathname.split('/').filter(Boolean);
			if (v) {
				youtubeId = v;
			} else if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0].toLowerCase())) {
				youtubeId = parts[1];
			}
			if (parts.length >= 2 && parts[0].toLowerCase() === 'shorts' && youtubeId) {
				isShort = true;
			}
		}

		if (!playlistId && u.pathname.startsWith('/playlist')) {
			playlistId = u.searchParams.get('list');
		}

		let timestampSec = 0;
		let timestamp: string | null = null;
		const rawT =
			u.searchParams.get('t') ||
			u.searchParams.get('start') ||
			(u.hash.includes('t=') ? u.hash.split('t=')[1] : null);

		if (rawT) {
			const parsedT = parseTimestampToSeconds(rawT);
			if (parsedT !== null && parsedT > 0) {
				timestampSec = parsedT;
				timestamp = formatSecondsToTime(parsedT);
			}
		}

		const isPlaylist = Boolean(playlistId && !youtubeId);
		let embedUrl: string | null = null;
		if (isPlaylist && playlistId) {
			embedUrl = `https://www.youtube.com/embed/videoseries?list=${playlistId}&autoplay=1&enablejsapi=1`;
		} else if (youtubeId) {
			embedUrl = `https://www.youtube.com/embed/${youtubeId}?autoplay=1&enablejsapi=1`;
			if (playlistId) embedUrl += `&list=${playlistId}`;
			if (timestampSec > 0) embedUrl += `&start=${timestampSec}`;
		}

		return {
			isYouTube: true,
			isYoutube: true,
			youtubeId,
			playlistId,
			isPlaylist,
			isShort,
			timestamp,
			displayTimestamp: timestamp,
			timestampSec,
			embedUrl,
		};
	} catch {
		return emptyResult;
	}
};

export const getLinkIdentityKey = (
	input:
		| string
		| {
				url: string;
				youtubeId?: string | null;
				playlistId?: string | null;
				isPlaylist?: boolean;
		  }
): string => {
	if (typeof input === 'string') {
		const normalized = normalizeInputUrl(input);
		const yt = parseYouTubeUrl(normalized);
		if (yt.isPlaylist && yt.playlistId) return `pl:${yt.playlistId}`;
		if (yt.youtubeId) return `yt:${yt.youtubeId}`;
		try {
			const u = new URL(normalized);
			// No eliminar t ni start si la URL no es de YouTube
			return `url:${u.toString().replace(/\/$/, '')}`;
		} catch {
			return `url:${normalized}`;
		}
	}

	if (input.isPlaylist && input.playlistId) return `pl:${input.playlistId}`;
	if (input.youtubeId) return `yt:${input.youtubeId}`;
	return getLinkIdentityKey(input.url);
};

export const getDomain = (urlString: string): string => {
	try {
		return new URL(urlString).hostname.replace(/^www\./i, '');
	} catch {
		return urlString;
	}
};

export const getFaviconUrl = (urlString: string): string => {
	const domain = getDomain(urlString);
	if (faviconCache.has(domain)) {
		return faviconCache.get(domain)!;
	}
	const faviconUrl = `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;
	faviconCache.set(domain, faviconUrl);
	return faviconUrl;
};

export interface DescriptionToken {
	type: 'text' | 'link' | 'timestamp';
	content: string;
	href?: string;
	seconds?: number;
}

/**
 * Tokeniza una descripción en segmentos seguros (texto plano, enlaces y botones de timestamp)
 * para renderizar con v-for en plantillas Vue sin requerir v-html.
 */
export const tokenizeDescription = (raw: string | undefined | null): DescriptionToken[] => {
	if (!raw) return [];

	const tokens: DescriptionToken[] = [];
	const combinedRegex =
		/(https?:\/\/[^\s<]+)|(?:(?:^|[\s([])(?:@\s*)?)(\d{1,2}:[0-5]\d(?::[0-5]\d)?)(?=[)\],\s.!]|$)/gm;

	let lastIdx = 0;
	let match: RegExpExecArray | null;

	while ((match = combinedRegex.exec(raw)) !== null) {
		const matchStart = match.index;
		const matchFull = match[0];

		if (matchStart > lastIdx) {
			tokens.push({
				type: 'text',
				content: raw.slice(lastIdx, matchStart),
			});
		}

		if (match[1]) {
			// Es una URL
			let cleanUrl = match[1];
			let trailing = '';
			while (cleanUrl.length > 0 && ['.', ',', ';', ')', ']', '!'].includes(cleanUrl[cleanUrl.length - 1])) {
				trailing = cleanUrl[cleanUrl.length - 1] + trailing;
				cleanUrl = cleanUrl.slice(0, -1);
			}
			tokens.push({
				type: 'link',
				content: cleanUrl,
				href: cleanUrl,
			});
			if (trailing) {
				tokens.push({
					type: 'text',
					content: trailing,
				});
			}
		} else if (match[2]) {
			// Es un timestamp
			const rawPrefix = matchFull.slice(0, matchFull.indexOf(match[2]));
			if (rawPrefix) {
				tokens.push({
					type: 'text',
					content: rawPrefix,
				});
			}
			const sec = parseTimestampToSeconds(match[2]) ?? 0;
			tokens.push({
				type: 'timestamp',
				content: match[2],
				seconds: sec,
			});
		}

		lastIdx = matchStart + matchFull.length;
	}

	if (lastIdx < raw.length) {
		tokens.push({
			type: 'text',
			content: raw.slice(lastIdx),
		});
	}

	return tokens;
};

export interface UrlParamsState {
	sortOrder: SortOrder;
	maxCols: number;
	searchQuery: string;
	contentFilter?: FilterOrigin;
	originFilter?: FilterOrigin;
	embed?: string | boolean | null;
	embedFullscreen?: boolean;
	autoplayNext?: boolean;
}

export const canonicalizeUrlParams = (currentSearch: string, state: UrlParamsState): string => {
	const params = new URLSearchParams(currentSearch);

	for (const key of [
		'orden',
		'sort',
		'cols',
		'maxCols',
		'q',
		'buscar',
		'tipo',
		'filter',
		'embed',
		'fullscreen',
		'fs',
		'siguiente',
		'autoplay',
	]) {
		params.delete(key);
	}

	if (state.sortOrder && state.sortOrder !== 'recent') {
		params.set('orden', state.sortOrder);
	}
	if (state.maxCols && state.maxCols !== 4) {
		params.set('cols', String(state.maxCols));
	}
	if (state.searchQuery && state.searchQuery.trim() !== '') {
		params.set('q', state.searchQuery.trim());
	}
	const filterVal = state.contentFilter ?? state.originFilter;
	if (filterVal && filterVal !== 'all') {
		params.set('tipo', filterVal);
	}
	if (typeof state.embed === 'string' && state.embed) {
		params.set('embed', state.embed);
	} else if (state.embed === false || state.embedFullscreen === false) {
		params.set('embed', 'false');
	}

	return params.toString();
};
