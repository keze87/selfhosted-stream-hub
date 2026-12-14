/**
 * useLinks.ts — Composable principal para gestión de enlaces, metadatos, sincronización y persistencia.
 */

import { ref, reactive, computed, watch, onMounted, onUnmounted, getCurrentInstance } from 'vue';
import type {
	Enlace,
	WatchedProgress,
	SortOrder,
	FilterOrigin,
	OriginContext,
	BackendStatus,
	YTAuthStatus,
	AddLinksReport,
	AddLinksReportItem,
	AddLinksUpdatedItem,
	AddLinksFailedItem,
} from '../types';
import { API_BASE } from '../utils/api';
import {
	extractUrlsFromText,
	parseYouTubeUrl,
	formatSecondsToTime,
	getDomain,
	normalizeInputUrl,
	getLinkIdentityKey,
	canonicalizeUrlParams,
	parseDateToMs,
} from '../utils/url';
import { getInitialThumbnail, getLocalImageUrl } from '../utils/thumbnail';

export function useLinks() {
	const enlaces = ref<Enlace[]>([]);
	const urlCache = reactive<Record<string, Enlace>>({});
	const watchedProgress = reactive<Record<string, WatchedProgress>>({});
	const showAddPanel = ref(false);
	const newLinksText = ref('');
	const addFeedback = ref('');
	const addFeedbackSuccess = ref(true);
	const addReport = ref<AddLinksReport>({ created: [], updated: [], failed: [] });
	const isPasting = ref(false);
	const isSubmitting = ref(false);
	const isLoading = ref(false);
	const isSyncing = ref(false);
	const isRefreshingAll = ref(false);
	const backendStatus = ref<BackendStatus>('connecting');
	const consecutiveFailures = ref(0);
	const lastServerModified = ref<string>('');

	const noembedInFlight = new Map<string, Promise<string | null>>();
	let healthCheckInFlight: Promise<void> | null = null;

	// Do not mark as logged_out solely from unverified cache before active probe runs
	const ytAuthStatus = ref<YTAuthStatus>('unknown');
	const isCheckingAuth = ref(false);

	const originContext = computed<OriginContext>(() => {
		if (typeof window === 'undefined') {
			return {
				isHttps: false,
				isFileProtocol: false,
				hostname: 'localhost',
				isLocalhost: true,
				isMdnsLocal: false,
				isLocalDomain: true,
				isSecure: false,
				isSecureContext: false,
				origin: '',
				currentPort: '17292',
				suggestedLocalUrl: 'http://localhost:17292',
				hasClipboard: false,
				clipboardBlocked: true,
				isCheckingAuth: isCheckingAuth.value,
				ytAuthStatus: ytAuthStatus.value,
				isYouTubeLoggedOut: false,
			};
		}
		const protocol = window.location.protocol;
		const isHttps = protocol === 'https:';
		const isFileProtocol = protocol === 'file:';
		const hostname = window.location.hostname || 'localhost';
		const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
		const isMdnsLocal = hostname.endsWith('.local');
		const isLocalDomain =
			isLocalhost || isMdnsLocal || hostname.startsWith('192.168.') || hostname.startsWith('10.');
		const isSecure = Boolean(window.isSecureContext);
		const hasClipboard = Boolean(
			isSecure && navigator.clipboard && (navigator.clipboard.readText || navigator.clipboard.read)
		);
		const clipboardBlocked = !hasClipboard;
		const isYouTubeLoggedOut = ytAuthStatus.value === 'logged_out';
		const currentPort = window.location.port || '80';
		const targetHost = hostname === 'localhost' ? 'localhost' : hostname;
		const suggestedLocalUrl = `http://${targetHost}:${currentPort}${window.location.pathname}${window.location.search}`;

		return {
			isHttps,
			isFileProtocol,
			hostname,
			isLocalhost,
			isMdnsLocal,
			isLocalDomain,
			isSecure,
			isSecureContext: isSecure,
			origin: window.location.origin,
			currentPort,
			suggestedLocalUrl,
			hasClipboard,
			clipboardBlocked,
			isCheckingAuth: isCheckingAuth.value,
			ytAuthStatus: ytAuthStatus.value,
			isYouTubeLoggedOut,
		};
	});

	const showLoginWarning = ref(
		typeof window !== 'undefined' && typeof localStorage !== 'undefined'
			? localStorage.getItem('carpincho_dismiss_login_warn') !== 'true'
			: false
	);

	const dismissLoginWarning = () => {
		showLoginWarning.value = false;
		try {
			if (typeof localStorage !== 'undefined') {
				localStorage.setItem('carpincho_dismiss_login_warn', 'true');
			}
		} catch {
			// Ignore
		}
	};

	// Toast
	const toastMsg = ref('');
	const toastType = ref<'success' | 'error' | 'warning' | 'info'>('success');
	let toastTimer: ReturnType<typeof setTimeout> | null = null;
	const showToast = (msg: string, type: 'success' | 'error' | 'warning' | 'info' = 'success', durationMs = 3500) => {
		toastMsg.value = msg;
		toastType.value = type;
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = setTimeout(() => {
			toastMsg.value = '';
		}, durationMs);
	};

	// URL Params & Persistence
	const getInitialParams = () => {
		if (typeof window === 'undefined' || !window.location) {
			return {
				sortVal: 'recent' as SortOrder,
				colsVal: 4,
				queryVal: '',
				filterVal: 'all' as FilterOrigin,
				embedVal: true,
				autoplayVal: true,
			};
		}
		const sp = new URLSearchParams(window.location.search);
		const rawSort = (sp.get('orden') || sp.get('sort') || '').toLowerCase();
		let sortVal: SortOrder = 'recent';
		if (rawSort === 'canal' || rawSort === 'channel') sortVal = 'channel';
		else if (rawSort === 'titulo' || rawSort === 'title') sortVal = 'title';
		else if (rawSort === 'publicacion' || rawSort === 'published' || rawSort === 'fecha') sortVal = 'published';
		else if (rawSort === 'guardado' || rawSort === 'line' || rawSort === 'orden') sortVal = 'line';
		else if (rawSort === 'oldest') sortVal = 'oldest';

		const rawCols = parseInt(sp.get('cols') || sp.get('maxCols') || '4', 10);
		const colsVal = Number.isInteger(rawCols) && rawCols >= 1 && rawCols <= 6 ? rawCols : 4;

		const queryVal = sp.get('q') || sp.get('buscar') || '';
		const rawTipo = (sp.get('tipo') || sp.get('filter') || '').toLowerCase();
		let filterVal: FilterOrigin = 'all';
		if (['youtube', 'yt'].includes(rawTipo)) filterVal = 'youtube';
		else if (['video'].includes(rawTipo)) filterVal = 'video';
		else if (['shorts', 'short'].includes(rawTipo)) filterVal = 'shorts';
		else if (['playlist'].includes(rawTipo)) filterVal = 'playlist';
		else if (['other', 'otros'].includes(rawTipo)) filterVal = 'other';
		else if (['hidden', 'ocultos', 'oculto'].includes(rawTipo)) filterVal = 'hidden';

		const rawEmbed = (sp.get('embed') || sp.get('fullscreen') || sp.get('fs') || '').toLowerCase();
		let embedVal = true;
		if (['0', 'false', 'no', 'off'].includes(rawEmbed)) {
			embedVal = false;
		}

		const rawAutoplay = (sp.get('autoplay') || sp.get('siguiente') || '').toLowerCase();
		let autoplayVal = true;
		try {
			if (typeof localStorage !== 'undefined') {
				const storedAutoplay = localStorage.getItem('carpincho_links_autoplay');
				if (storedAutoplay !== null) {
					autoplayVal = storedAutoplay === 'true' || storedAutoplay === '1';
				}
			}
		} catch {
			// Ignore
		}
		if (['0', 'false', 'no', 'off'].includes(rawAutoplay)) {
			autoplayVal = false;
		} else if (['1', 'true', 'si', 'on'].includes(rawAutoplay)) {
			autoplayVal = true;
		}

		return {
			sortVal,
			colsVal,
			queryVal,
			filterVal,
			embedVal,
			autoplayVal,
		};
	};

	const initial = getInitialParams();
	const sortOrder = ref<SortOrder>(initial.sortVal);
	const maxCols = ref(initial.colsVal);
	const searchQuery = ref(initial.queryVal);
	const originFilter = ref<FilterOrigin>(initial.filterVal);
	const contentFilter = originFilter;
	const embedFullscreen = ref(initial.embedVal);
	const autoplayNext = ref(initial.autoplayVal);

	watch(autoplayNext, (val) => {
		try {
			if (typeof localStorage !== 'undefined') {
				localStorage.setItem('carpincho_links_autoplay', String(val));
			}
		} catch {
			// Ignore
		}
	});

	const syncParamsToUrl = () => {
		if (typeof window === 'undefined' || !window.location || !window.history?.replaceState) return;
		try {
			const qs = canonicalizeUrlParams(window.location.search || '', {
				sortOrder: sortOrder.value,
				maxCols: maxCols.value,
				searchQuery: searchQuery.value,
				contentFilter: originFilter.value,
				embed: embedFullscreen.value ? null : false,
			});
			const hash = window.location.hash || '';
			const newUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${hash}`;
			const currentUrl = `${window.location.pathname}${window.location.search || ''}${hash}`;
			if (newUrl !== currentUrl) {
				window.history.replaceState(null, '', newUrl);
			}
		} catch {
			// Ignore
		}
	};

	watch([sortOrder, maxCols, searchQuery, originFilter, embedFullscreen], () => {
		syncParamsToUrl();
	});

	const getProgressKeyForItem = (item: Pick<Enlace, 'youtubeId' | 'playlistId' | 'id' | 'url'>): string => {
		return item.youtubeId || item.playlistId || (item.id ? `link_${item.id}` : item.url);
	};

	const parseUpdatedAtTimestamp = (val: unknown): number => {
		if (typeof val === 'number' && Number.isFinite(val)) return val;
		if (typeof val === 'string' && val.trim()) {
			const asNum = Number(val);
			if (Number.isFinite(asNum) && asNum > 0) return asNum;
			const parsed = parseDateToMs(val);
			if (parsed > 0) return parsed;
		}
		return 0;
	};

	const applyProgressToEnlaces = () => {
		for (const item of enlaces.value) {
			const key = getProgressKeyForItem(item);
			const prog = watchedProgress[key];
			if (!prog) continue;
			const sec = prog.currentTime ?? prog.timestamp ?? prog.maxWatchedTime ?? 0;
			const pct = prog.percent ?? prog.progress ?? 0;
			if (item.watchedProgress !== pct) {
				item.watchedProgress = pct;
			}
			if (sec > 0 || prog.completed || pct === 0) {
				const nextSec = Math.floor(sec);
				const nextDisplay = sec > 0 ? formatSecondsToTime(sec) : null;
				if (item.timestampSec !== nextSec) item.timestampSec = nextSec;
				if (item.displayTimestamp !== nextDisplay) item.displayTimestamp = nextDisplay;
			}
			if (prog.duration && item.duration !== prog.duration) {
				item.duration = prog.duration;
			}
			const nextSuggest = Boolean(prog.completed || pct >= 95);
			if (item.shouldSuggestDelete !== nextSuggest) {
				item.shouldSuggestDelete = nextSuggest;
			}
		}
	};

	// Fetching and Progress
	const fetchProgress = async (): Promise<boolean> => {
		try {
			const res = await fetch(`${API_BASE}/progress`, {
				headers: { 'Cache-Control': 'no-cache' },
			});
			if (!res.ok) return false;

			const data = (await res.json()) as Record<string, Record<string, any>>;
			if (data && typeof data === 'object') {
				let anyChanged = false;
				for (const [k, rawVal] of Object.entries(data)) {
					if (!rawVal || typeof rawVal !== 'object') continue;
					const existing = watchedProgress[k];
					const remoteUpdated = parseUpdatedAtTimestamp(rawVal.updatedAt ?? rawVal.updated_at);
					const localUpdated = parseUpdatedAtTimestamp(existing?.updatedAt);

					// Never overwrite newer local progress with stale remote progress
					if (existing && localUpdated > 0 && remoteUpdated > 0 && localUpdated > remoteUpdated) {
						continue;
					}

					const dur = Number(rawVal.duration ?? existing?.duration ?? 0);
					const curr = Number(rawVal.currentTime ?? rawVal.timestamp ?? 0);
					const maxW = Number(rawVal.maxWatchedTime ?? curr);
					let pct = Number(
						rawVal.percent ??
							rawVal.progress ??
							(dur > 0 ? Math.min(100, Math.round((curr / dur) * 100)) : 0)
					);
					let completed = Boolean(rawVal.completed);

					if (dur <= 0 && rawVal.progress === undefined && rawVal.percent === undefined) {
						completed = false;
						pct = 0;
					}

					const nextUpdatedAt = rawVal.updatedAt ?? rawVal.updated_at ?? existing?.updatedAt ?? Date.now();
					// Evitamos reescribir entradas sin cambios para no disparar recálculos en la grilla
					if (
						existing &&
						existing.currentTime === curr &&
						existing.maxWatchedTime === maxW &&
						existing.duration === dur &&
						existing.percent === pct &&
						existing.completed === completed &&
						(rawVal.updatedAt ?? rawVal.updated_at ?? existing.updatedAt) === existing.updatedAt
					) {
						continue;
					}

					anyChanged = true;
					watchedProgress[k] = {
						currentTime: curr,
						maxWatchedTime: maxW,
						duration: dur,
						percent: pct,
						progress: pct,
						timestamp: curr,
						completed,
						updatedAt: nextUpdatedAt,
					};
				}
				if (anyChanged) {
					applyProgressToEnlaces();
				}
			}
			return true;
		} catch (err) {
			console.warn('fetchProgress error:', err);
			return false;
		}
	};

	const saveProgressToBackend = async (
		itemOrKey: Enlace | string,
		arg2: number,
		arg3?: number,
		arg4?: boolean | number,
		arg5 = false
	): Promise<boolean> => {
		let itemKey = '';
		let targetItem: Enlace | undefined;
		let curr: number;
		let dur: number;
		let percent: number;
		let forceCompleted: boolean;
		const reset = Boolean(arg5);

		if (typeof itemOrKey === 'string') {
			itemKey = itemOrKey.trim();
			if (!itemKey || itemKey === 'undefined') return false;
			targetItem = enlaces.value.find((e) => getProgressKeyForItem(e) === itemKey);
			percent = reset ? 0 : Math.min(100, Math.max(0, Math.round(arg2)));
			curr = reset ? 0 : Math.floor(arg3 ?? 0);
			dur = typeof arg4 === 'number' ? Math.floor(arg4) : targetItem?.duration || 100;
			forceCompleted = percent >= 95;
		} else {
			if (!itemOrKey) return false;
			targetItem = itemOrKey;
			itemKey = getProgressKeyForItem(itemOrKey);
			if (!itemKey || itemKey === 'undefined') return false;
			curr = reset ? 0 : Math.floor(arg2);
			dur = Math.floor(arg3 || targetItem.duration || 0);
			percent =
				dur > 0
					? Math.min(100, Math.max(0, Math.round((curr / dur) * 100)))
					: reset
						? 0
						: watchedProgress[itemKey]?.percent || 0;
			forceCompleted = Boolean(arg4);
		}

		const prevEntry = watchedProgress[itemKey] ? { ...watchedProgress[itemKey] } : undefined;
		const prevItemSnapshot = targetItem
			? {
					watchedProgress: targetItem.watchedProgress,
					timestampSec: targetItem.timestampSec,
					displayTimestamp: targetItem.displayTimestamp,
					shouldSuggestDelete: targetItem.shouldSuggestDelete,
				}
			: null;

		const prevMax = prevEntry ? (prevEntry.maxWatchedTime ?? prevEntry.currentTime ?? 0) : 0;
		const isReplayingOrRewinding = curr < prevMax && Boolean(prevEntry?.completed);
		const maxWatched = reset || isReplayingOrRewinding ? curr : Math.max(prevMax, curr);
		const completed = reset
			? forceCompleted
			: forceCompleted ||
				(dur > 0 && dur - curr <= 15) ||
				(dur > 0 && percent >= 95) ||
				(dur > 0 && Boolean(prevEntry?.completed) && !isReplayingOrRewinding);

		const nowMs = Date.now();
		watchedProgress[itemKey] = {
			currentTime: curr,
			maxWatchedTime: maxWatched,
			duration: dur || prevEntry?.duration || 0,
			percent,
			progress: percent,
			timestamp: curr,
			completed,
			updatedAt: nowMs,
		};

		if (targetItem) {
			targetItem.watchedProgress = percent;
			targetItem.timestampSec = curr;
			targetItem.displayTimestamp = curr > 0 ? formatSecondsToTime(curr) : null;
			targetItem.shouldSuggestDelete = completed || percent >= 95;
		}

		const rollback = () => {
			if (prevEntry) {
				watchedProgress[itemKey] = prevEntry;
			} else {
				delete watchedProgress[itemKey];
			}
			if (targetItem && prevItemSnapshot) {
				targetItem.watchedProgress = prevItemSnapshot.watchedProgress;
				targetItem.timestampSec = prevItemSnapshot.timestampSec;
				targetItem.displayTimestamp = prevItemSnapshot.displayTimestamp;
				targetItem.shouldSuggestDelete = prevItemSnapshot.shouldSuggestDelete;
			}
		};

		try {
			const res = await fetch(`${API_BASE}/progress`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					item_key: itemKey,
					current_time: curr,
					duration: dur || prevEntry?.duration || 100,
					force_completed: completed,
					reset,
				}),
			});
			if (!res.ok) {
				rollback();
				return false;
			}
			return true;
		} catch (e) {
			console.warn('Error saving progress to backend:', e);
			rollback();
			return false;
		}
	};

	const toggleWatched = async (item: Enlace): Promise<boolean> => {
		if (!item) return false;
		const key = getProgressKeyForItem(item);
		const wasCompleted = isCompleted(item);
		const savedProg = watchedProgress[key] || {
			currentTime: 0,
			maxWatchedTime: 0,
			duration: 100,
			percent: 0,
			completed: false,
		};
		const dur = savedProg.duration || 100;

		if (wasCompleted) {
			const ok = await saveProgressToBackend(item, 0, dur, false, true);
			if (ok) showToast('Marcado como no visto', 'info');
			else showToast('Error al actualizar estado de visto', 'error');
			return ok;
		} else {
			const ok = await saveProgressToBackend(item, dur, dur, true, false);
			if (ok) showToast('Marcado como visto', 'success');
			else showToast('Error al actualizar estado de visto', 'error');
			return ok;
		}
	};

	const createEnlaceFromRaw = (item: Record<string, unknown>, existing?: Enlace): Enlace => {
		const urlStr = normalizeInputUrl(String(item.url || existing?.url || ''));
		const parsed = parseYouTubeUrl(urlStr);
		const hasImage = Boolean(item.has_image ?? item.hasImage ?? existing?.hasImage ?? false);
		const id = Number(item.id ?? existing?.id ?? 0);
		const updatedAt = (item.updated_at as string) || (item.updatedAt as string) || existing?.updatedAt;

		// Preserve originalThumbnail independently from generated maxresdefault or local /image URLs
		const rawThumbCandidate =
			(item.thumbnail_url as string | null) ??
			(item.thumbnailUrl as string | null) ??
			(item.originalThumbnail as string | null) ??
			null;
		const isGeneratedLocal =
			typeof rawThumbCandidate === 'string' &&
			rawThumbCandidate.includes('/links/') &&
			rawThumbCandidate.includes('/image');
		const originalThumbnail =
			(!isGeneratedLocal && rawThumbCandidate ? rawThumbCandidate : null) ?? existing?.originalThumbnail ?? null;

		const localImageUrl = getLocalImageUrl({ id, hasImage, updatedAt }, API_BASE);
		const noembedThumbnail = (item.noembedThumbnail as string | null) ?? existing?.noembedThumbnail ?? null;
		const noembedFetched = Boolean(item.noembedFetched ?? existing?.noembedFetched ?? Boolean(noembedThumbnail));

		const isYouTube =
			item.is_youtube != null
				? Boolean(item.is_youtube)
				: item.isYouTube != null
					? Boolean(item.isYouTube)
					: (existing?.isYouTube ?? parsed.isYouTube);
		const youtubeId =
			(item.youtube_id as string) ||
			(item.youtubeId as string) ||
			existing?.youtubeId ||
			parsed.youtubeId ||
			null;
		const isPlaylist =
			item.is_playlist != null
				? Boolean(item.is_playlist)
				: item.isPlaylist != null
					? Boolean(item.isPlaylist)
					: (existing?.isPlaylist ?? parsed.isPlaylist);
		const playlistId =
			(item.playlist_id as string) ||
			(item.playlistId as string) ||
			existing?.playlistId ||
			parsed.playlistId ||
			null;
		const isShort =
			item.is_short != null
				? Boolean(item.is_short)
				: item.isShort != null
					? Boolean(item.isShort)
					: (existing?.isShort ?? parsed.isShort);

		const rawTitle = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null;
		const rawAuthor = typeof item.author === 'string' && item.author.trim() ? item.author.trim() : null;
		const rawAuthorUrl =
			typeof (item.author_url ?? item.authorUrl) === 'string' && String(item.author_url ?? item.authorUrl).trim()
				? String(item.author_url ?? item.authorUrl).trim()
				: null;
		const rawDescription =
			typeof item.description === 'string' && item.description.trim() ? item.description.trim() : null;
		const rawPublishedAt =
			typeof (item.published_at ?? item.publishedAt) === 'string' &&
			String(item.published_at ?? item.publishedAt).trim()
				? String(item.published_at ?? item.publishedAt).trim()
				: null;
		const rawOverrides = item.user_overrides ?? item.userOverrides ?? existing?.userOverrides;
		const userOverrides = Array.isArray(rawOverrides) ? (rawOverrides as string[]) : [];

		const progKey = youtubeId || playlistId || (id ? `link_${id}` : urlStr);
		const prog = watchedProgress[progKey];
		const progSec = prog ? (prog.currentTime ?? prog.timestamp ?? prog.maxWatchedTime ?? 0) : undefined;
		const rawTsSec =
			progSec !== undefined
				? progSec
				: Number(item.timestamp_sec ?? item.timestampSec ?? existing?.timestampSec ?? parsed.timestampSec ?? 0);
		const watchedPct =
			prog?.percent ??
			prog?.progress ??
			Number(item.watched_progress ?? item.watchedProgress ?? existing?.watchedProgress ?? 0);

		const enlace: Enlace = reactive({
			id,
			url: urlStr,
			title: rawTitle ?? existing?.title ?? urlStr,
			author: rawAuthor ?? existing?.author ?? null,
			authorUrl: rawAuthorUrl ?? existing?.authorUrl ?? null,
			description: rawDescription ?? existing?.description ?? null,
			originalThumbnail,
			localImageUrl,
			thumbnailUrl: null,
			noembedThumbnail,
			noembedFetched,
			thumbStep: existing?.thumbStep ?? 0,
			hasImage,
			metadataFetched: Boolean(item.metadata_fetched ?? item.metadataFetched ?? existing?.metadataFetched),
			isYouTube,
			isYoutube: isYouTube,
			youtubeId: youtubeId || undefined,
			isPlaylist,
			playlistId: playlistId || undefined,
			isShort,
			embedUrl: parsed.embedUrl,
			watchedProgress: watchedPct,
			duration: prog?.duration ?? existing?.duration,
			timestampSec: Math.floor(rawTsSec),
			displayTimestamp: rawTsSec > 0 ? formatSecondsToTime(rawTsSec) : null,
			position: typeof item.position === 'number' ? item.position : existing?.position,
			publishedAt: rawPublishedAt ?? existing?.publishedAt ?? null,
			userOverrides,
			isHidden: Boolean(item.is_hidden ?? item.isHidden ?? existing?.isHidden),
			createdAt: (item.created_at as string | undefined) ?? existing?.createdAt,
			updatedAt,
			embedRestricted: existing?.embedRestricted ?? false,
			isYouTubeError: existing?.isYouTubeError ?? false,
			isSupported: existing?.isSupported ?? true,
			showDescription: existing?.showDescription ?? false,
			faviconFailed: existing?.faviconFailed ?? false,
			confirmDelete: existing?.confirmDelete ?? false,
			shouldSuggestDelete: Boolean(prog?.completed || watchedPct >= 95),
			loading: false,
		});

		enlace.thumbnailUrl = getInitialThumbnail(enlace, API_BASE);

		if (!enlace.metadataFetched && !enlace.author && (!rawTitle || enlace.title === enlace.url)) {
			void fetchNoembed(enlace);
		}

		return enlace;
	};

	const ensureNoembedFallback = async (item: Enlace): Promise<string | null> => {
		if (item.noembedThumbnail) return item.noembedThumbnail;
		if (item.noembedFetched) return null;

		const key = getLinkIdentityKey(item);
		const inflight = noembedInFlight.get(key);
		if (inflight) return inflight;

		const promise = (async (): Promise<string | null> => {
			try {
				const noembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(item.url)}`;
				const res = await fetch(noembedUrl);
				if (res.ok) {
					const data = await res.json();
					if (data && !data.error && typeof data.thumbnail_url === 'string' && data.thumbnail_url.trim()) {
						item.noembedThumbnail = data.thumbnail_url.trim();
						item.noembedFetched = true;
						return item.noembedThumbnail ?? null;
					}
				}
			} catch {
				// Ignore fallback network errors
			}
			item.noembedFetched = true;
			return null;
		})();

		noembedInFlight.set(key, promise);
		try {
			return await promise;
		} finally {
			noembedInFlight.delete(key);
		}
	};

	/**
	 * Recupera metadatos faltantes vía oEmbed o scraping de backend en videos restringidos (401).
	 */
	const fetchNoembed = async (item: Enlace) => {
		try {
			item.loading = true;
			if (item.isYouTube && item.youtubeId) {
				const ytOEmbedUrl = `https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D${item.youtubeId}&format=json`;
				const res = await fetch(ytOEmbedUrl);
				if (!res.ok) {
					item.loading = false;
					if (res.status === 404 || res.status === 400) {
						item.isYouTubeError = true;
						item.title = 'Video de YouTube no disponible';
						return;
					} else if (res.status === 401) {
						// 401 Unauthorized: El propietario restringió la inserción o requiere login
						item.embedRestricted = true;
						item.isYouTubeError = false;
						item.isSupported = true;
						try {
							const metaRes = await fetch(`${API_BASE}/metadata?url=${encodeURIComponent(item.url)}`);
							if (metaRes.ok) {
								const metaData = await metaRes.json();
								if (metaData.title) item.title = metaData.title;
								if (metaData.author) item.author = metaData.author;
								if (metaData.author_url) item.authorUrl = metaData.author_url;
								if (metaData.description && !item.description) item.description = metaData.description;
								if (metaData.published_at && !item.publishedAt)
									item.publishedAt = metaData.published_at;
								if (metaData.thumbnail_url && !item.originalThumbnail) {
									item.originalThumbnail = metaData.thumbnail_url;
								}
								if (metaData.thumbnail_url && !item.thumbnailUrl) {
									item.thumbnailUrl = metaData.thumbnail_url;
								}

								if (item.id && (metaData.title || metaData.author || metaData.description)) {
									fetch(`${API_BASE}/links/${item.id}`, {
										method: 'PATCH',
										headers: { 'Content-Type': 'application/json' },
										body: JSON.stringify({
											title: item.title,
											author: item.author,
											author_url: item.authorUrl,
											thumbnail_url: item.originalThumbnail,
											description: item.description,
											published_at: item.publishedAt,
										}),
									}).catch(() => {});
								}
							}
						} catch (metaErr) {
							console.debug('Backend metadata fallback error:', metaErr);
						}
						return;
					}
					return;
				}

				const data = await res.json();
				item.loading = false;
				item.isSupported = true;
				item.title = data.title || item.title;
				item.author = data.author_name || item.author || null;
				item.authorUrl = data.author_url || item.authorUrl || null;
				if (data.thumbnail_url) {
					item.noembedThumbnail = data.thumbnail_url;
					item.noembedFetched = true;
					if (!item.originalThumbnail) {
						item.originalThumbnail = data.thumbnail_url;
					}
				}

				if (!item.description || !item.publishedAt) {
					try {
						const metaRes = await fetch(`${API_BASE}/metadata?url=${encodeURIComponent(item.url)}`);
						if (metaRes.ok) {
							const metaData = await metaRes.json();
							if (metaData.description && !item.description) item.description = metaData.description;
							if (metaData.published_at && !item.publishedAt) item.publishedAt = metaData.published_at;
						}
					} catch {
						// Ignore
					}
				}

				// Persistir metadatos enriquecidos en SQLite para no tener que volver a consultarlos
				if (item.id && (data.title || data.author_name || item.description)) {
					fetch(`${API_BASE}/links/${item.id}`, {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							title: item.title,
							author: item.author,
							author_url: item.authorUrl,
							thumbnail_url: item.originalThumbnail,
							description: item.description,
							published_at: item.publishedAt,
						}),
					}).catch(() => {});
				}
			} else {
				// Enlaces generales o playlists
				const noembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(item.url)}`;
				const res = await fetch(noembedUrl);
				if (!res.ok) throw new Error('Noembed failed');
				const data = await res.json();
				item.loading = false;
				if (data.error) {
					item.isSupported = false;
				} else {
					item.isSupported = true;
					item.title = data.title || item.title;
					item.author = data.author_name || item.author || null;
					item.authorUrl = data.author_url || item.authorUrl || null;
					if (data.thumbnail_url) {
						item.noembedThumbnail = data.thumbnail_url;
						item.noembedFetched = true;
						if (!item.originalThumbnail) {
							item.originalThumbnail = data.thumbnail_url;
						}
						if (!item.youtubeId && !item.hasImage) {
							item.thumbnailUrl = data.thumbnail_url;
						}
					}

					if (item.id && (data.title || data.author_name)) {
						fetch(`${API_BASE}/links/${item.id}`, {
							method: 'PATCH',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								title: item.title,
								author: item.author,
								author_url: item.authorUrl,
								thumbnail_url: item.originalThumbnail,
								description: item.description,
							}),
						}).catch(() => {});
					}
				}
			}
		} catch {
			item.loading = false;
			item.isSupported = false;
		}
	};

	const findMatchingExistingLink = (raw: Record<string, unknown>, list: Enlace[]): Enlace | undefined => {
		if (raw.id != null) {
			const byId = list.find((e) => e.id === Number(raw.id));
			if (byId) return byId;
		}
		const key = getLinkIdentityKey({
			url: String(raw.url || ''),
			youtubeId: (raw.youtube_id as string) || (raw.youtubeId as string) || null,
			playlistId: (raw.playlist_id as string) || (raw.playlistId as string) || null,
			isPlaylist: Boolean(raw.is_playlist ?? raw.isPlaylist),
		});
		return list.find((e) => getLinkIdentityKey(e) === key);
	};

	const fetchEnlaces = async (): Promise<boolean> => {
		isLoading.value = true;
		isSyncing.value = true;
		try {
			const [linksRes] = await Promise.all([
				fetch(`${API_BASE}/links`, {
					headers: { 'Cache-Control': 'no-cache' },
				}),
				fetchProgress(),
			]);
			if (linksRes.ok) {
				const rawList = (await linksRes.json()) as Array<Record<string, unknown>>;
				const mergedList: Enlace[] = [];
				const indexByKey = new Map<string, number>();

				for (const raw of rawList) {
					const existing = findMatchingExistingLink(raw, enlaces.value);
					const item = createEnlaceFromRaw(raw, existing);
					const key = getLinkIdentityKey(item);
					const prevIdx = indexByKey.get(key);
					if (prevIdx !== undefined) {
						mergedList[prevIdx] = createEnlaceFromRaw(raw, mergedList[prevIdx]);
					} else {
						indexByKey.set(key, mergedList.length);
						mergedList.push(item);
					}
					urlCache[item.url] = item;
				}

				enlaces.value = mergedList;
				applyProgressToEnlaces();
				backendStatus.value = 'connected';
				consecutiveFailures.value = 0;
				return true;
			}
			backendStatus.value = 'disconnected';
			return false;
		} catch (err) {
			backendStatus.value = 'disconnected';
			console.error('fetchEnlaces error:', err);
			showToast('Error al cargar los enlaces del servidor', 'error');
			return false;
		} finally {
			isLoading.value = false;
			isSyncing.value = false;
		}
	};

	/**
	 * Actualiza manualmente los datos editados por el usuario llamando a PATCH /links/{id}.
	 */
	const updateLinkData = async (
		payload: {
			id: number;
			title?: string;
			author?: string | null;
			description?: string | null;
			thumbnailUrl?: string | null;
			publishedAt?: string | null;
			isHidden?: boolean;
		},
		toastMessage = '¡Datos del video guardados, joyita!'
	): Promise<boolean> => {
		try {
			const res = await fetch(`${API_BASE}/links/${payload.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					title: payload.title,
					author: payload.author,
					description: payload.description,
					thumbnail_url: payload.thumbnailUrl,
					published_at: payload.publishedAt,
					is_hidden: payload.isHidden,
				}),
			});
			if (res.ok) {
				const data = await res.json();
				if (data.link) {
					const idx = enlaces.value.findIndex((e) => e.id === payload.id);
					if (idx !== -1) {
						const updated = createEnlaceFromRaw(data.link as Record<string, unknown>, enlaces.value[idx]);
						Object.assign(enlaces.value[idx], updated);
					}
				} else {
					const target = enlaces.value.find((e) => e.id === payload.id);
					if (target) {
						if (payload.title !== undefined) target.title = payload.title;
						if (payload.author !== undefined) target.author = payload.author;
						if (payload.description !== undefined) target.description = payload.description;
						if (payload.thumbnailUrl !== undefined) {
							target.thumbnailUrl = payload.thumbnailUrl;
							target.originalThumbnail = payload.thumbnailUrl;
						}
						if (payload.publishedAt !== undefined) target.publishedAt = payload.publishedAt;
						if (payload.isHidden !== undefined) target.isHidden = payload.isHidden;
					}
				}
				showToast(toastMessage, 'success');
				return true;
			}
			showToast('Error al guardar cambios en el servidor', 'error');
			return false;
		} catch (err) {
			console.error('updateLinkData error:', err);
			showToast('Error de conexión al actualizar datos', 'error');
			return false;
		}
	};

	/**
	 * Alterna la visibilidad de un enlace entre la lista normal y la categoría Ocultos.
	 */
	const toggleHidden = async (item: Enlace): Promise<boolean> => {
		const nextHidden = !item.isHidden;
		return updateLinkData(
			{ id: item.id, isHidden: nextHidden },
			nextHidden ? '🙈 Enlace movido a Ocultos' : '👁️ Enlace visible nuevamente'
		);
	};

	/**
	 * Actualiza manualmente los metadatos de un enlace llamando a POST /links/{id}/refresh.
	 * Preserva originalThumbnail, descripción existente y estado de UI cuando la respuesta es parcial.
	 */
	const refreshLinkMetadata = async (item: Enlace): Promise<boolean> => {
		showToast('Actualizando datos...', 'info');
		try {
			const res = await fetch(`${API_BASE}/links/${item.id}/refresh`, {
				method: 'POST',
			});
			if (res.ok) {
				const data = await res.json();
				if (data.link) {
					const updated = createEnlaceFromRaw(data.link as Record<string, unknown>, item);
					updated.metadataFetched = true;
					Object.assign(item, updated);
					const idx = enlaces.value.findIndex((e) => e.id === item.id);
					if (idx !== -1) {
						Object.assign(enlaces.value[idx], updated);
					}
					if (!item.noembedThumbnail && !item.noembedFetched) {
						void ensureNoembedFallback(item);
					}
				}
				showToast('¡Datos actualizados joyita!', 'success');
				return true;
			}
			showToast('Error al actualizar datos en el servidor', 'error');
			return false;
		} catch {
			showToast('Error de conexión al actualizar metadatos', 'error');
			return false;
		}
	};

	/**
	 * Actualiza masivamente los metadatos y carátulas de todos los enlaces registrados.
	 */
	const refreshAllMetadata = async (): Promise<boolean> => {
		if (isRefreshingAll.value) return false;
		isRefreshingAll.value = true;
		showToast('Actualizando todos los videos... Paciencia, che.', 'info');
		try {
			const res = await fetch(`${API_BASE}/links/refresh-all`, {
				method: 'POST',
			});
			if (res.ok) {
				await fetchEnlaces();
				showToast('¡Metadatos y carátulas actualizados, una joyita!', 'success');
				return true;
			}
			showToast('No se pudieron actualizar todos los enlaces', 'error');
			return false;
		} catch (err) {
			console.error('Error al actualizar todos los metadatos:', err);
			showToast('Error de conexión al actualizar todos los videos', 'error');
			return false;
		} finally {
			isRefreshingAll.value = false;
		}
	};

	const getItemActivityTimestamp = (item: Enlace): number => {
		const key = getProgressKeyForItem(item);
		if (watchedProgress[key]?.updatedAt) {
			const t = parseUpdatedAtTimestamp(watchedProgress[key].updatedAt);
			if (t > 0) return t;
		}
		if (item.updatedAt) {
			const t = parseDateToMs(item.updatedAt);
			if (t > 0) return t;
		}
		if (item.createdAt) {
			const t = parseDateToMs(item.createdAt);
			if (t > 0) return t;
		}
		return 0;
	};

	const getChannelKey = (item: Enlace): string => {
		if (item.author && item.author.trim()) {
			return item.author.trim();
		}
		return getDomain(item.url) || item.url || '';
	};

	const sortedEnlaces = computed(() => {
		const list = [...enlaces.value];
		if (sortOrder.value === 'oldest') {
			return list.reverse();
		}
		if (sortOrder.value === 'published') {
			return list.sort((a, b) => {
				const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : NaN;
				const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : NaN;
				const validA = !Number.isNaN(timeA) && timeA > 0;
				const validB = !Number.isNaN(timeB) && timeB > 0;
				if (validA && validB && timeB !== timeA) return timeB - timeA;
				if (validA && !validB) return -1;
				if (!validA && validB) return 1;
				const posA = a.position != null ? a.position : 0;
				const posB = b.position != null ? b.position : 0;
				if (posA !== posB) return posA - posB;
				return (b.id || 0) - (a.id || 0);
			});
		}
		if (sortOrder.value === 'title') {
			return list.sort((a, b) => {
				const titleA = (a.title || a.url || '').trim();
				const titleB = (b.title || b.url || '').trim();
				return titleA.localeCompare(titleB, undefined, {
					sensitivity: 'base',
					numeric: true,
				});
			});
		}
		if (sortOrder.value === 'channel') {
			return list.sort((a, b) => {
				const chanA = getChannelKey(a);
				const chanB = getChannelKey(b);
				const comp = chanA.localeCompare(chanB, undefined, {
					sensitivity: 'base',
					numeric: true,
				});
				if (comp !== 0) return comp;
				const titleA = (a.title || a.url || '').trim();
				const titleB = (b.title || b.url || '').trim();
				return titleA.localeCompare(titleB, undefined, {
					sensitivity: 'base',
					numeric: true,
				});
			});
		}
		if (sortOrder.value === 'line') {
			return list.sort((a, b) => {
				const posA = a.position != null ? a.position : 0;
				const posB = b.position != null ? b.position : 0;
				if (posA !== posB) return posA - posB;
				return (a.id || 0) - (b.id || 0);
			});
		}
		// Default: recent (último visto / actividad)
		return list.sort((a, b) => {
			const timeA = getItemActivityTimestamp(a);
			const timeB = getItemActivityTimestamp(b);
			if (timeB !== timeA) return timeB - timeA;
			const posA = a.position != null ? a.position : 0;
			const posB = b.position != null ? b.position : 0;
			if (posA !== posB) return posA - posB;
			return (b.id || 0) - (a.id || 0);
		});
	});

	const filteredEnlaces = computed(() => {
		let list = sortedEnlaces.value;
		if (originFilter.value === 'hidden') {
			list = list.filter((item) => Boolean(item.isHidden));
		} else {
			// Por defecto, los enlaces ocultos quedan fuera de las vistas normales
			list = list.filter((item) => !item.isHidden);
			if (originFilter.value === 'youtube') {
				list = list.filter((item) => item.isYouTube);
			} else if (originFilter.value === 'video') {
				list = list.filter((item) => item.isYouTube && !item.isPlaylist && !item.isShort);
			} else if (originFilter.value === 'shorts') {
				list = list.filter((item) => Boolean(item.isShort));
			} else if (originFilter.value === 'playlist') {
				list = list.filter((item) => item.isPlaylist);
			} else if (originFilter.value === 'other') {
				list = list.filter((item) => !item.isYouTube);
			}
		}
		if (searchQuery.value && searchQuery.value.trim()) {
			const q = searchQuery.value.trim().toLowerCase();
			list = list.filter((item) => {
				const titleMatch = item.title && item.title.toLowerCase().includes(q);
				const authorMatch = item.author && item.author.toLowerCase().includes(q);
				const descMatch = item.description && item.description.toLowerCase().includes(q);
				const urlMatch = item.url && item.url.toLowerCase().includes(q);
				const domainMatch = getDomain(item.url).toLowerCase().includes(q);
				return titleMatch || authorMatch || descMatch || urlMatch || domainMatch;
			});
		}
		return list;
	});

	const filteredShorts = computed(() => filteredEnlaces.value.filter((item) => Boolean(item.isShort)));
	const filteredRegularEnlaces = computed(() => filteredEnlaces.value.filter((item) => !item.isShort));
	const shortsCount = computed(() => enlaces.value.filter((item) => !item.isHidden && Boolean(item.isShort)).length);
	const regularCount = computed(() => enlaces.value.filter((item) => !item.isHidden && !item.isShort).length);
	const hiddenCount = computed(() => enlaces.value.filter((item) => Boolean(item.isHidden)).length);

	const cancelDelete = (item: Enlace) => {
		item.confirmDelete = false;
	};

	const removeEnlace = async (item: Enlace, options: { skipConfirm?: boolean } = {}): Promise<boolean> => {
		// Exigir confirmación explícita salvo cuando el visor solicita borrado directo tras ver el video
		if (!options.skipConfirm && !item.confirmDelete) {
			for (const other of enlaces.value) {
				if (other !== item && other.confirmDelete) {
					other.confirmDelete = false;
				}
			}
			item.confirmDelete = true;
			showToast('Tocá confirmar para eliminar el enlace', 'warning');
			return false;
		}
		item.confirmDelete = false;

		try {
			const target = item.id || encodeURIComponent(item.url);
			const res = await fetch(`${API_BASE}/links/${target}`, {
				method: 'DELETE',
			});
			if (res.ok) {
				enlaces.value = enlaces.value.filter((e) => e.id !== item.id && e.url !== item.url);
				delete urlCache[item.url];
				showToast('Enlace eliminado del servidor', 'success');
				return true;
			} else {
				showToast('No se pudo eliminar el enlace', 'error');
				return false;
			}
		} catch {
			showToast('Error de conexión al eliminar el enlace', 'error');
			return false;
		}
	};

	const explainInvalidLine = (line: string): string => {
		const schemeMatch = line.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):\/\//);
		if (schemeMatch) {
			const scheme = schemeMatch[1].toLowerCase();
			if (scheme !== 'http' && scheme !== 'https') {
				return `Protocolo no soportado (${scheme}); solo se admiten HTTP y HTTPS`;
			}
			return 'URL inválida (revisá el dominio o formato)';
		}
		if (/^(javascript|data|vbscript|file|mailto|tel):/i.test(line)) {
			return 'Protocolo no soportado; solo se admiten HTTP y HTTPS';
		}
		if (/\s/.test(line)) {
			return 'No se encontró ninguna URL válida en la línea';
		}
		if (!line.includes('.')) {
			return `Dominio inválido ('${line}'): falta extensión (ej. .com)`;
		}
		return 'Formato de URL inválido';
	};

	const parseLinksInput = (
		rawTextOrUrls: string | string[],
		options: { allowBareDomains?: boolean; trackInvalidLines?: boolean } = {}
	): { validUrls: string[]; localFailed: AddLinksFailedItem[] } => {
		const allowBare = options.allowBareDomains ?? true;
		const trackInvalid = options.trackInvalidLines ?? false;
		const validSet = new Set<string>();
		const localFailed: AddLinksFailedItem[] = [];

		if (Array.isArray(rawTextOrUrls)) {
			for (const raw of rawTextOrUrls) {
				const trimmed = String(raw || '').trim();
				if (!trimmed) continue;
				const extracted = extractUrlsFromText(trimmed, { allowBareDomains: allowBare });
				if (extracted.length > 0) {
					extracted.forEach((u) => validSet.add(u));
				} else if (trackInvalid) {
					localFailed.push({ url: trimmed, reason: explainInvalidLine(trimmed) });
				}
			}
			return { validUrls: Array.from(validSet), localFailed };
		}

		const lines = String(rawTextOrUrls || '')
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);

		for (const line of lines) {
			const extracted = extractUrlsFromText(line, { allowBareDomains: allowBare });
			if (extracted.length > 0) {
				extracted.forEach((u) => validSet.add(u));
			} else if (trackInvalid) {
				localFailed.push({ url: line, reason: explainInvalidLine(line) });
			}
		}

		return { validUrls: Array.from(validSet), localFailed };
	};

	const formatAddReportSummary = (report: AddLinksReport): string => {
		const parts: string[] = [];
		if (report.created.length > 0) {
			const names = report.created.slice(0, 3).map((i) => i.title || i.url);
			const extra = report.created.length > 3 ? ` y ${report.created.length - 3} más` : '';
			parts.push(`Agregados (${report.created.length}): ${names.join(', ')}${extra}`);
		}
		if (report.updated.length > 0) {
			const details = report.updated.slice(0, 3).map((i) => {
				const label = i.title || i.url;
				const ch = i.changes.length > 0 ? ` (${i.changes.join(', ')})` : '';
				return `${label}${ch}`;
			});
			const extra = report.updated.length > 3 ? ` y ${report.updated.length - 3} más` : '';
			parts.push(`Actualizados (${report.updated.length}): ${details.join(', ')}${extra}`);
		}
		if (report.failed.length > 0) {
			const fails = report.failed.slice(0, 2).map((f) => `${f.url} (${f.reason})`);
			const extra = report.failed.length > 2 ? ` y ${report.failed.length - 2} más` : '';
			parts.push(`Fallidos (${report.failed.length}): ${fails.join('; ')}${extra}`);
		}
		return parts.join('\n');
	};

	interface SubmitLinksResult {
		count: number;
		created: AddLinksReportItem[];
		updated: AddLinksUpdatedItem[];
		failed: AddLinksFailedItem[];
		serverError?: string;
	}

	const submitLinksToBackend = async (
		rawTextOrUrls: string | string[],
		options: { allowBareDomains?: boolean; trackInvalidLines?: boolean } = {}
	): Promise<SubmitLinksResult> => {
		const { validUrls, localFailed } = parseLinksInput(rawTextOrUrls, options);
		if (validUrls.length === 0) {
			return { count: 0, created: [], updated: [], failed: localFailed };
		}

		const created: AddLinksReportItem[] = [];
		const updated: AddLinksUpdatedItem[] = [];
		const failed: AddLinksFailedItem[] = [...localFailed];

		try {
			const res = await fetch(`${API_BASE}/links`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ urls: validUrls }),
			});
			const data = await res.json().catch(() => ({}));

			if (Array.isArray(data.failed)) {
				for (const f of data.failed) {
					if (f && typeof f === 'object' && f.url) {
						failed.push({
							url: String(f.url),
							reason: String(f.reason || 'URL inválida o rechazada por el servidor'),
						});
					}
				}
			}

			if (!res.ok) {
				const errDetail =
					typeof data?.detail === 'string' && data.detail
						? data.detail
						: `Error del servidor (HTTP ${res.status})`;
				if (failed.length === 0) {
					failed.push({ url: validUrls[0], reason: errDetail });
				}
				return { count: 0, created, updated, failed, serverError: errDetail };
			}

			const upsertLocalLink = (raw: Record<string, unknown>, isCreatedHint: boolean): boolean => {
				const existing = findMatchingExistingLink(raw, enlaces.value);
				if (existing) {
					const merged = createEnlaceFromRaw(raw, existing);
					Object.assign(existing, merged);
					urlCache[existing.url] = existing;
					return false;
				}
				const newItem = createEnlaceFromRaw(raw);
				enlaces.value.unshift(newItem);
				urlCache[newItem.url] = newItem;
				return isCreatedHint;
			};

			const hasSplitLists = Array.isArray(data.created) || Array.isArray(data.updated);
			if (hasSplitLists) {
				const rawCreated = Array.isArray(data.created) ? data.created : [];
				const rawUpdated = Array.isArray(data.updated) ? data.updated : [];

				for (const d of rawCreated) {
					const rec = d as Record<string, unknown>;
					upsertLocalLink(rec, true);
					created.push({
						id: Number(rec.id || 0),
						url: String(rec.url || ''),
						title: String(rec.title || rec.url || ''),
						enrichmentWarning: rec.enrichment_warning ? String(rec.enrichment_warning) : undefined,
					});
				}
				for (const d of rawUpdated) {
					const rec = d as Record<string, unknown>;
					upsertLocalLink(rec, false);
					const rawChanges = Array.isArray(rec.changes) ? rec.changes.map(String) : ['actualizado'];
					updated.push({
						id: Number(rec.id || 0),
						url: String(rec.url || ''),
						title: String(rec.title || rec.url || ''),
						changes: rawChanges,
						reactivated: Boolean(rec.reactivated),
						enrichmentWarning: rec.enrichment_warning ? String(rec.enrichment_warning) : undefined,
					});
				}
			} else {
				// Compatibilidad con respuestas antiguas que solo incluyen `added`
				const addedList = Array.isArray(data.added) ? data.added : Array.isArray(data.items) ? data.items : [];
				for (const d of addedList) {
					const rec = d as Record<string, unknown>;
					const wasNew = upsertLocalLink(rec, true);
					if (wasNew) {
						created.push({
							id: Number(rec.id || 0),
							url: String(rec.url || ''),
							title: String(rec.title || rec.url || ''),
						});
					} else {
						updated.push({
							id: Number(rec.id || 0),
							url: String(rec.url || ''),
							title: String(rec.title || rec.url || ''),
							changes: ['actualizado'],
						});
					}
				}
			}

			return { count: created.length + updated.length, created, updated, failed };
		} catch (err) {
			console.error('submitLinksToBackend error:', err);
			const msg = err instanceof Error ? err.message : 'Error de conexión con el servidor';
			failed.push({ url: validUrls.join(', '), reason: msg });
			return { count: 0, created, updated, failed, serverError: msg };
		}
	};

	const submitManualLinks = async () => {
		isSubmitting.value = true;
		addReport.value = { created: [], updated: [], failed: [] };
		const result = await submitLinksToBackend(newLinksText.value, {
			allowBareDomains: true,
			trackInvalidLines: true,
		});
		isSubmitting.value = false;

		const report: AddLinksReport = {
			created: result.created,
			updated: result.updated,
			failed: result.failed,
		};
		addReport.value = report;

		const summary = formatAddReportSummary(report);

		if (result.failed.length > 0) {
			// Conservar solo las líneas fallidas para que el usuario pueda corregirlas sin reenviar las exitosas
			newLinksText.value = result.failed.map((f) => f.url).join('\n');
			showAddPanel.value = true;
			addFeedbackSuccess.value = false;
			addFeedback.value = summary || result.serverError || 'Algunos enlaces fallaron al guardarse.';
			showToast(addFeedback.value, result.count > 0 ? 'warning' : 'error', 6500);
			return;
		}

		if (result.count > 0) {
			newLinksText.value = '';
			showAddPanel.value = false;
			addFeedbackSuccess.value = true;
			addFeedback.value = summary;
			const allUnchanged =
				result.created.length === 0 &&
				result.updated.length > 0 &&
				result.updated.every((u) => u.changes.every((c) => c.toLowerCase().includes('sin cambios')));
			const toastKind = allUnchanged ? 'info' : 'success';
			const duration = result.updated.length > 0 || result.created.length > 1 ? 6000 : 4000;
			showToast(summary, toastKind, duration);
		} else {
			addFeedbackSuccess.value = false;
			addFeedback.value = 'Ingresá al menos una URL válida para guardar.';
		}
	};

	const addFromClipboard = async () => {
		isPasting.value = true;
		try {
			// En contextos no seguros (ej. http://media.local donde window.isSecureContext === false),
			// navigator.clipboard.readText arroja SecurityError o no está disponible.
			if (typeof window !== 'undefined' && !window.isSecureContext) {
				showAddPanel.value = true;
				showToast('En este contexto de red, usá el cuadro manual y pegá con Ctrl+V, che.', 'info');
				return;
			}

			let text: string | null = null;

			// Estrategia 1: navigator.clipboard.read() con soporte para text/html y enlaces enriquecidos
			if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
				try {
					const items = await navigator.clipboard.read();
					for (const item of items) {
						const textType = item.types.find((t) => t === 'text/plain' || t === 'text/uri-list');
						if (textType) {
							const blob = await item.getType(textType);
							const blobText = await blob.text();
							if (blobText && blobText.trim()) {
								text = blobText.trim();
								break;
							}
						}
						if (item.types.includes('text/html')) {
							const blob = await item.getType('text/html');
							const htmlText = await blob.text();
							if (htmlText && htmlText.trim()) {
								const parser = new DOMParser();
								const doc = parser.parseFromString(htmlText, 'text/html');
								const links = Array.from(doc.querySelectorAll('a[href]')).map(
									(a) => (a as HTMLAnchorElement).href
								);
								if (links.length > 0) {
									text = links.join('\n');
									break;
								}
							}
						}
					}
				} catch (readErr) {
					console.debug('navigator.clipboard.read() fallback a readText()', readErr);
				}
			}

			// Estrategia 2: navigator.clipboard.readText()
			if (!text && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
				const plainText = await navigator.clipboard.readText();
				if (plainText && plainText.trim()) {
					text = plainText.trim();
				}
			}

			if (text) {
				const result = await submitLinksToBackend(text, { allowBareDomains: false });
				if (result.count > 0 || result.failed.length > 0) {
					const summary = formatAddReportSummary({
						created: result.created,
						updated: result.updated,
						failed: result.failed,
					});
					const kind =
						result.failed.length > 0
							? result.count > 0
								? 'warning'
								: 'error'
							: result.created.length === 0
								? 'info'
								: 'success';
					showToast(summary, kind, 5500);
					return;
				}
				const extracted = extractUrlsFromText(text, { allowBareDomains: false });
				if (
					extracted.length > 0 &&
					extracted.every((u) => enlaces.value.some((e) => getLinkIdentityKey(e) === getLinkIdentityKey(u)))
				) {
					showToast('El enlace ya está en tu lista', 'warning');
					return;
				}
				showToast('No se encontraron enlaces válidos en el portapapeles', 'warning');
				return;
			}

			// Si el portapapeles no devolvió texto o no hay permisos
			showAddPanel.value = true;
			showToast('Portapapeles sin permisos o vacío. Pegá en el cuadro.', 'warning');
		} catch (err) {
			console.warn('addFromClipboard error:', err);
			showAddPanel.value = true;
			showToast('No se pudo leer del portapapeles', 'error');
		} finally {
			isPasting.value = false;
		}
	};

	const isCompleted = (item: Enlace): boolean => {
		const key = getProgressKeyForItem(item);
		const prog = watchedProgress[key];
		if (!prog) return false;
		if (prog.completed) return true;
		const dur = prog.duration || 0;
		if (dur > 0) {
			const furthest = getFurthestSeconds(item);
			return dur - furthest <= 15 || furthest / dur >= 0.95;
		}
		return false;
	};

	const getProgress = (item: Enlace): number => {
		const key = getProgressKeyForItem(item);
		const prog = watchedProgress[key];
		if (!prog) return item.watchedProgress || 0;
		const dur = prog.duration || 0;
		const furthest = getFurthestSeconds(item);
		if (dur > 0 && furthest > 0) {
			return Math.min(100, Math.max(0, (furthest / dur) * 100));
		}
		return prog.percent ?? prog.progress ?? item.watchedProgress ?? 0;
	};

	const getFurthestSeconds = (item: Enlace): number => {
		const key = getProgressKeyForItem(item);
		const prog = watchedProgress[key];
		if (prog) {
			if (prog.currentTime !== undefined && prog.currentTime !== null) {
				return prog.currentTime;
			}
			if (prog.timestamp !== undefined && prog.timestamp !== null) {
				return prog.timestamp;
			}
			if (prog.maxWatchedTime !== undefined && prog.maxWatchedTime !== null) {
				return prog.maxWatchedTime;
			}
		}
		return item.timestampSec || 0;
	};

	const getDisplayTimestamp = (item: Enlace): string | null => {
		const furthest = getFurthestSeconds(item);
		if (furthest > 0) {
			return formatSecondsToTime(furthest);
		}
		return item.displayTimestamp || null;
	};

	const shouldSuggestDelete = (item: Enlace): boolean => {
		return isCompleted(item) || getProgress(item) >= 95;
	};

	const checkYouTubeAuthStatus = async (): Promise<void> => {
		if (typeof window === 'undefined' || typeof document === 'undefined') return;
		if (window.location?.protocol === 'file:') {
			ytAuthStatus.value = 'logged_out';
			return;
		}

		// Leer primero el estado en caché para evitar crear iframes innecesarios en cada carga
		try {
			if (typeof localStorage !== 'undefined') {
				const cached = localStorage.getItem('carpincho_yt_auth_status');
				const cachedTime = localStorage.getItem('carpincho_yt_auth_time');
				if (cached === 'logged_in' || cached === 'logged_out') {
					const age = Date.now() - (Number(cachedTime) || 0);
					// Si el estado tiene menos de 15 minutos, reutilizarlo; si es más viejo, volver a sondear
					if (age < 15 * 60 * 1000) {
						ytAuthStatus.value = cached as YTAuthStatus;
						return;
					}
				}
			}
		} catch {
			// Ignorar error de acceso a localStorage
		}

		// Esperar que la API de YouTube esté disponible antes de sondear para evitar falsos 'unknown'
		try {
			if (typeof window !== 'undefined' && (!(window as any).YT || !(window as any).YT?.Player)) {
				await new Promise<void>((resolve) => {
					let waited = false;
					const timer = setTimeout(() => {
						if (!waited) {
							waited = true;
							resolve();
						}
					}, 4000);
					const oldCb = (window as any).onYouTubeIframeAPIReady;
					(window as any).onYouTubeIframeAPIReady = () => {
						if (typeof oldCb === 'function') oldCb();
						if (!waited) {
							waited = true;
							clearTimeout(timer);
							resolve();
						}
					};
				});
			}
		} catch {
			// Ignorar error de espera de API
		}

		isCheckingAuth.value = true;
		ytAuthStatus.value = 'checking';

		await new Promise<void>((resolve) => {
			let settled = false;
			let tempPlayer: any = null;
			let tempDiv: HTMLElement | null = null;
			let timeoutId: ReturnType<typeof setTimeout> | null = null;

			const finish = (status: YTAuthStatus) => {
				if (settled) return;
				settled = true;
				if (timeoutId) clearTimeout(timeoutId);
				ytAuthStatus.value = status;
				isCheckingAuth.value = false;
				try {
					if (typeof localStorage !== 'undefined') {
						localStorage.setItem('carpincho_yt_auth_status', status);
						localStorage.setItem('carpincho_yt_auth_time', String(Date.now()));
					}
				} catch {
					// Ignore
				}
				try {
					if (tempPlayer && typeof tempPlayer.destroy === 'function') {
						tempPlayer.destroy();
					}
				} catch {
					// Ignore
				}
				try {
					if (tempDiv && tempDiv.parentNode) {
						tempDiv.parentNode.removeChild(tempDiv);
					}
				} catch {
					// Ignore
				}
				resolve();
			};

			timeoutId = setTimeout(() => {
				finish('unknown');
			}, 6000);

			try {
				const YT = (window as any).YT;
				if (!YT || typeof YT.Player !== 'function') {
					finish('unknown');
					return;
				}

				tempDiv = document.createElement?.('div') || null;
				if (!tempDiv || !document.body?.appendChild) {
					finish('unknown');
					return;
				}
				const probeId = `yt-auth-probe-${Date.now()}`;
				tempDiv.id = probeId;
				if (tempDiv.style) {
					tempDiv.style.position = 'fixed';
					tempDiv.style.width = '1px';
					tempDiv.style.height = '1px';
					tempDiv.style.opacity = '0.01';
					tempDiv.style.pointerEvents = 'none';
					tempDiv.style.bottom = '-10px';
					tempDiv.style.right = '-10px';
				}
				document.body.appendChild(tempDiv);

				tempPlayer = new YT.Player(probeId, {
					videoId: 'tsVH9WHrkRE',
					width: 1,
					height: 1,
					playerVars: {
						autoplay: 1,
						mute: 1,
						controls: 0,
						disablekb: 1,
						fs: 0,
						modestbranding: 1,
						playsinline: 1,
						origin: window.location.origin,
					},
					events: {
						onReady: (ev: any) => {
							try {
								ev.target?.mute?.();
								ev.target?.playVideo?.();
							} catch {
								// Ignore
							}
						},
						onStateChange: (ev: any) => {
							if (ev.data === 1 || ev.data === 3) {
								finish('logged_in');
							}
						},
						onError: (ev: any) => {
							if ([100, 101, 150].includes(Number(ev.data))) {
								finish('logged_out');
							} else {
								finish('unknown');
							}
						},
					},
				});
			} catch {
				finish('unknown');
			}
		});
	};

	// Health Check periódico y auto-sincronización entre dispositivos
	let healthTimer: ReturnType<typeof setTimeout> | null = null;
	const checkBackendHealth = async (forceFullSync = false): Promise<void> => {
		if (healthCheckInFlight) return healthCheckInFlight;

		healthCheckInFlight = (async () => {
			isSyncing.value = true;
			const wasDisconnected = backendStatus.value === 'disconnected';
			const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
			const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;

			try {
				const res = await fetch(`${API_BASE}/health`, {
					headers: { 'Cache-Control': 'no-cache' },
					...(controller ? { signal: controller.signal } : {}),
				});
				if (timeoutId) clearTimeout(timeoutId);

				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`);
				}

				const data = await res.json();
				backendStatus.value = 'connected';
				consecutiveFailures.value = 0;

				const countChanged = typeof data.count === 'number' && data.count !== enlaces.value.length;
				const remoteModified = typeof data.last_modified === 'string' ? data.last_modified : '';
				const modifiedChanged =
					Boolean(remoteModified) &&
					Boolean(lastServerModified.value) &&
					remoteModified !== lastServerModified.value;

				if (remoteModified) {
					lastServerModified.value = remoteModified;
				}

				if (forceFullSync || wasDisconnected || countChanged || modifiedChanged) {
					await fetchEnlaces();
				} else {
					// Always sync watchedProgress on health check even when link count hasn't changed
					await fetchProgress();
				}
			} catch {
				if (timeoutId) clearTimeout(timeoutId);
				consecutiveFailures.value += 1;
				backendStatus.value = 'disconnected';
			} finally {
				isSyncing.value = false;
				healthCheckInFlight = null;
			}
		})();

		return healthCheckInFlight;
	};

	const scheduleHealthCheck = () => {
		if (typeof window === 'undefined') return;
		if (healthTimer) clearTimeout(healthTimer);
		const delay = backendStatus.value === 'disconnected' ? 4000 : 10000;
		healthTimer = setTimeout(async () => {
			await checkBackendHealth();
			scheduleHealthCheck();
		}, delay);
	};

	const onVisibilityOrFocusChange = () => {
		if (typeof document !== 'undefined' && document.hidden) return;
		void checkBackendHealth();
	};

	if (getCurrentInstance()) {
		onMounted(() => {
			scheduleHealthCheck();
			if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
				window.addEventListener('focus', onVisibilityOrFocusChange);
				window.addEventListener('online', onVisibilityOrFocusChange);
			}
			if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
				document.addEventListener('visibilitychange', onVisibilityOrFocusChange);
			}
		});

		onUnmounted(() => {
			if (healthTimer) clearTimeout(healthTimer);
			if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
				window.removeEventListener('focus', onVisibilityOrFocusChange);
				window.removeEventListener('online', onVisibilityOrFocusChange);
			}
			if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
				document.removeEventListener('visibilitychange', onVisibilityOrFocusChange);
			}
		});
	}

	return {
		enlaces,
		urlCache,
		watchedProgress,
		showAddPanel,
		newLinksText,
		addFeedback,
		addFeedbackSuccess,
		addReport,
		isPasting,
		isSubmitting,
		isLoading,
		isSyncing,
		isRefreshingAll,
		backendStatus,
		consecutiveFailures,
		sortOrder,
		maxCols,
		searchQuery,
		originFilter,
		contentFilter,
		embedFullscreen,
		autoplayNext,
		originContext,
		showLoginWarning,
		dismissLoginWarning,
		toastMsg,
		toastType,
		showToast,
		fetchEnlaces,
		fetchProgress,
		fetchNoembed,
		ensureNoembedFallback,
		refreshLinkMetadata,
		refreshAllMetadata,
		updateLinkData,
		toggleHidden,
		toggleWatched,
		saveProgressToBackend,
		sortedEnlaces,
		filteredEnlaces,
		filteredShorts,
		filteredRegularEnlaces,
		shortsCount,
		regularCount,
		hiddenCount,
		removeEnlace,
		cancelDelete,
		submitLinksToBackend,
		submitManualLinks,
		addFromClipboard,
		isCompleted,
		getProgress,
		getFurthestSeconds,
		getDisplayTimestamp,
		shouldSuggestDelete,
		checkBackendHealth,
		checkYouTubeAuthStatus,
	};
}
