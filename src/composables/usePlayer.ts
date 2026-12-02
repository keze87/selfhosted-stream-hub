/**
 * usePlayer.ts — Composable para control de reproducción de video en visor modal o pantalla completa.
 * Administra la instancia de la API IFrame de YouTube, polling de progreso y cuenta regresiva de autoplay.
 */

import { ref, reactive, nextTick, onUnmounted, getCurrentInstance, type Ref } from 'vue';
import type { Enlace, CountdownState, WatchedProgress } from '../types';
import { API_BASE } from '../utils/api';
import { formatSecondsToTime } from '../utils/url';

declare global {
	interface Window {
		YT?: any;
		onYouTubeIframeAPIReady?: () => void;
	}
}

export function usePlayer(
	enlacesList: Ref<Enlace[]>,
	watchedProgressOrRef: Record<string, WatchedProgress> | Ref<Record<string, any>>,
	autoplayNextOrSaveFn?: Ref<boolean> | ((...args: any[]) => Promise<boolean>),
	externalSaveFn?: (...args: any[]) => Promise<boolean>,
	externalToastFn?: (msg: string, type?: string) => void,
	onPromptReplayFn?: (item: Enlace, nextPlayFn: (fromBeginning: boolean) => void) => void
) {
	const activeEmbed = ref<Enlace | null>(null);
	const fullscreenContainerRef = ref<HTMLElement | null>(null);
	const isFullscreen = ref(false);
	const playerError = ref<{ code: number; message: string } | null>(null);
	const isSwitchingVideo = ref(false);

	const autoplayNext: Ref<boolean> =
		autoplayNextOrSaveFn && typeof autoplayNextOrSaveFn === 'object' && 'value' in autoplayNextOrSaveFn
			? autoplayNextOrSaveFn
			: ref(true);

	const customSaveProgress = typeof autoplayNextOrSaveFn === 'function' ? autoplayNextOrSaveFn : externalSaveFn;

	const getWatchedStore = (): Record<string, WatchedProgress> => {
		if (watchedProgressOrRef && typeof watchedProgressOrRef === 'object' && 'value' in watchedProgressOrRef) {
			return watchedProgressOrRef.value as Record<string, WatchedProgress>;
		}
		return watchedProgressOrRef as Record<string, WatchedProgress>;
	};

	const countdownState = reactive<CountdownState>({
		active: false,
		seconds: 10,
		totalSeconds: 10,
		timerId: null,
		nextItem: null,
	});

	let ytPlayerInstance: any = null;
	let progressInterval: ReturnType<typeof setInterval> | null = null;
	let ytApiReadyPromise: Promise<any> | null = null;
	let lastSavedSec = 0;
	let fullscreenListenersAttached = false;
	// Instantánea del orden de la lista al abrir el reproductor para evitar rebotes del autoplay
	let sessionListSnapshot: Enlace[] = [];

	const isSameEnlace = (a: Enlace, b: Enlace): boolean =>
		Boolean((a.id && b.id === a.id) || (a.youtubeId && b.youtubeId === a.youtubeId) || b.url === a.url);

	const ensureYTApiReady = (timeoutMs = 6000): Promise<any> => {
		if (typeof window !== 'undefined' && window.YT && window.YT.Player) {
			return Promise.resolve(window.YT);
		}
		if (!ytApiReadyPromise) {
			ytApiReadyPromise = new Promise((resolve) => {
				if (typeof window === 'undefined') {
					resolve(null);
					return;
				}
				const timeoutId = setTimeout(() => {
					resolve(window.YT || null);
				}, timeoutMs);

				const oldCallback = window.onYouTubeIframeAPIReady;
				window.onYouTubeIframeAPIReady = () => {
					clearTimeout(timeoutId);
					if (typeof oldCallback === 'function') oldCallback();
					resolve(window.YT);
				};
			});
		}
		return ytApiReadyPromise;
	};

	const destroyCurrentPlayer = () => {
		stopProgressPolling();
		if (ytPlayerInstance) {
			try {
				if (typeof ytPlayerInstance.destroy === 'function') {
					ytPlayerInstance.destroy();
				}
			} catch {
				// Ignore
			}
			ytPlayerInstance = null;
		}
	};

	const saveProgressToBackend = async (
		item: Enlace,
		currentSec: number,
		durationSec: number,
		forceCompleted = false,
		reset = false
	): Promise<boolean> => {
		if (!item) return false;
		const key = item.youtubeId || item.playlistId || (item.id ? `link_${item.id}` : item.url);
		if (!key || key === 'undefined') return false;

		const curr = Math.floor(currentSec);
		const dur = Math.floor(durationSec || item.duration || 0);
		const percent = dur > 0 ? Math.min(100, Math.max(0, Math.round((curr / dur) * 100))) : 0;

		if (customSaveProgress) {
			return await customSaveProgress(key, percent, curr, dur, reset);
		}

		const store = getWatchedStore();
		const prev = store[key] ? { ...store[key] } : undefined;
		const prevMax = prev ? (prev.maxWatchedTime ?? prev.currentTime ?? 0) : 0;
		const isReplayingOrRewinding = curr < prevMax && Boolean(prev?.completed);
		const maxWatched = reset || isReplayingOrRewinding ? curr : Math.max(prevMax, curr);
		const completed = reset
			? forceCompleted
			: forceCompleted ||
				(dur > 0 && dur - curr <= 15) ||
				(dur > 0 && percent >= 95) ||
				(dur > 0 && Boolean(prev?.completed) && !isReplayingOrRewinding);

		store[key] = {
			currentTime: curr,
			maxWatchedTime: maxWatched,
			duration: dur || prev?.duration || 0,
			percent,
			progress: percent,
			timestamp: curr,
			completed,
			updatedAt: new Date().toISOString(),
		};

		try {
			const res = await fetch(`${API_BASE}/progress`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					item_key: key,
					current_time: curr,
					duration: dur || prev?.duration || 100,
					force_completed: completed,
					reset,
				}),
			});
			if (!res.ok) {
				if (prev) store[key] = prev;
				else delete store[key];
				return false;
			}
			return true;
		} catch (e) {
			console.warn('Error saving progress to backend:', e);
			if (prev) store[key] = prev;
			else delete store[key];
			return false;
		}
	};

	const startProgressPolling = (item: Enlace) => {
		stopProgressPolling();
		progressInterval = setInterval(() => {
			if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
				const curr = ytPlayerInstance.getCurrentTime();
				const dur = ytPlayerInstance.getDuration();
				if (dur > 0 && curr >= 0 && Math.abs(curr - lastSavedSec) >= 2) {
					lastSavedSec = curr;
					void saveProgressToBackend(item, curr, dur);
				}
			}
		}, 2000);
	};

	const stopProgressPolling = () => {
		if (progressInterval) {
			clearInterval(progressInterval);
			progressInterval = null;
		}
	};

	/**
	 * Busca el siguiente video para autoplay: toma el siguiente video según el orden visible
	 * en la tabla/grilla del frontend (filteredEnlaces).
	 */
	const getNextPlayableVideo = (currentItem?: Enlace | null): Enlace | null => {
		const current = currentItem || activeEmbed.value;
		if (!current) return null;
		const liveList = enlacesList.value;
		if (!liveList || liveList.length === 0) return null;

		// Si hay una instantánea de sesión activa, preservamos su orden pero filtramos enlaces que ya no existan en la lista viva
		const list =
			sessionListSnapshot.length > 0
				? sessionListSnapshot
						.map((snapItem) => liveList.find((liveItem) => isSameEnlace(snapItem, liveItem)))
						.filter((item): item is Enlace => Boolean(item))
				: liveList;
		if (list.length === 0) return null;

		const isShortCurrent = Boolean(current.isShort);
		const isSameSectionCandidate = (candidate: Enlace) =>
			(candidate.isYouTube || candidate.isYoutube) &&
			!candidate.isYouTubeError &&
			!candidate.embedRestricted &&
			Boolean(candidate.isShort) === isShortCurrent;

		const currentIndex = list.findIndex((item) => isSameEnlace(current, item));

		if (currentIndex === -1) {
			return list.find(isSameSectionCandidate) || null;
		}

		// Buscar hacia adelante respetando la sección actual (Shorts con Shorts, videos con videos)
		for (let i = currentIndex + 1; i < list.length; i++) {
			const candidate = list[i];
			if (isSameSectionCandidate(candidate)) {
				return candidate;
			}
		}

		// Si no hay siguientes hacia el final, envolver desde el principio hasta el actual
		for (let i = 0; i < currentIndex; i++) {
			const candidate = list[i];
			if (isSameSectionCandidate(candidate)) {
				return candidate;
			}
		}

		return null;
	};

	const isItemWatched = (item: Enlace): boolean => {
		if (!item) return false;
		const key = item.youtubeId || item.playlistId || (item.id ? `link_${item.id}` : item.url);
		if (!key) return false;
		const store = getWatchedStore();
		const prog = store[key];
		if (!prog) return false;
		if (prog.completed) return true;
		const dur = prog.duration || item.duration || 0;
		const curr = prog.currentTime ?? prog.timestamp ?? prog.maxWatchedTime ?? 0;
		if (dur > 0 && (curr / dur) * 100 >= 95) return true;
		if (prog.percent >= 95) return true;
		return false;
	};

	const cancelNextVideoCountdown = () => {
		if (countdownState.timerId) {
			clearInterval(countdownState.timerId);
			countdownState.timerId = null;
		}
		countdownState.active = false;
		countdownState.nextItem = null;
		countdownState.seconds = 10;
	};

	const playNextVideo = async (item?: Enlace) => {
		const target = item || getNextPlayableVideo(activeEmbed.value);
		if (!target || !target.youtubeId) {
			closeFullscreenEmbed();
			return;
		}

		cancelNextVideoCountdown();

		// Si el video de autoplay ya fue visto en un 95% o completado, consultar al usuario con el diálogo modal
		if (onPromptReplayFn && isItemWatched(target)) {
			onPromptReplayFn(target, (fromBeginning: boolean) => {
				void playNextVideoTarget(target, fromBeginning);
			});
			return;
		}

		await playNextVideoTarget(target, false);
	};

	const playNextVideoTarget = async (target: Enlace, forceStartZero: boolean) => {
		isSwitchingVideo.value = true;
		activeEmbed.value = target;
		lastSavedSec = 0;

		if (forceStartZero) {
			target.timestampSec = 0;
			target.displayTimestamp = null;
			void saveProgressToBackend(target, 0, target.duration || 0, false, true);
		}

		await new Promise((r) => setTimeout(r, 250));

		let startSec = 0;
		if (!forceStartZero) {
			const store = getWatchedStore();
			const savedProg = target.youtubeId ? store[target.youtubeId] : null;
			const localSec = savedProg
				? (savedProg.currentTime ?? savedProg.timestamp ?? savedProg.maxWatchedTime ?? 0)
				: 0;
			const urlSec = target.timestampSec || 0;
			startSec = localSec > 0 ? localSec : urlSec;
			if (savedProg && savedProg.duration > 0 && startSec >= savedProg.duration - 3 && urlSec === 0) {
				startSec = 0;
			}
		}

		if (ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function') {
			try {
				ytPlayerInstance.loadVideoById({
					videoId: target.youtubeId,
					startSeconds: startSec,
					suggestedQuality: 'hd2160',
				});
				if (typeof ytPlayerInstance.setPlaybackQuality === 'function') {
					try {
						ytPlayerInstance.setPlaybackQuality('hd2160');
					} catch {
						// Ignore
					}
				}
				startProgressPolling(target);
				return;
			} catch (err) {
				console.warn('loadVideoById error, recreating embed:', err);
			}
		}

		await openFullscreenEmbed(target, forceStartZero);
	};

	const playNextVideoImmediately = () => {
		const nextItem = countdownState.nextItem || getNextPlayableVideo(activeEmbed.value);
		cancelNextVideoCountdown();
		if (nextItem) {
			void playNextVideo(nextItem);
		}
	};

	const startNextVideoCountdown = () => {
		cancelNextVideoCountdown();
		if (!autoplayNext.value) return;

		const nextItem = getNextPlayableVideo(activeEmbed.value);
		if (!nextItem) return;

		countdownState.active = true;
		countdownState.totalSeconds = 10;
		countdownState.seconds = 10;
		countdownState.nextItem = nextItem;

		const startTime = Date.now();
		const durationMs = 10000;

		countdownState.timerId = setInterval(() => {
			const elapsed = Date.now() - startTime;
			const remainingMs = Math.max(0, durationMs - elapsed);
			countdownState.seconds = Math.ceil(remainingMs / 1000);

			if (remainingMs <= 0) {
				cancelNextVideoCountdown();
				void playNextVideo(nextItem);
			}
		}, 100);
	};

	const handleFullscreenChange = () => {
		if (typeof document === 'undefined') return;
		const fsElement =
			document.fullscreenElement || (document as unknown as Record<string, unknown>).webkitFullscreenElement;
		const nowFullscreen = Boolean(fsElement);
		const wasFullscreen = isFullscreen.value;
		isFullscreen.value = nowFullscreen;

		// Synchronize modal state when user exits browser fullscreen (e.g. Escape)
		if (wasFullscreen && !nowFullscreen && activeEmbed.value) {
			closeFullscreenEmbed();
		}
	};

	const attachFullscreenListeners = () => {
		if (typeof document === 'undefined' || fullscreenListenersAttached) return;
		if (typeof document.addEventListener === 'function') {
			document.addEventListener('fullscreenchange', handleFullscreenChange);
			document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
			fullscreenListenersAttached = true;
		}
	};

	const detachFullscreenListeners = () => {
		if (typeof document === 'undefined' || !fullscreenListenersAttached) return;
		if (typeof document.removeEventListener === 'function') {
			document.removeEventListener('fullscreenchange', handleFullscreenChange);
			document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
			fullscreenListenersAttached = false;
		}
	};

	const requestContainerFullscreen = (container: HTMLElement | null) => {
		if (!container) return;
		try {
			const anyContainer = container as HTMLElement & {
				webkitRequestFullscreen?: () => Promise<void> | void;
			};
			if (typeof anyContainer.requestFullscreen === 'function') {
				const res = anyContainer.requestFullscreen();
				if (res && typeof res.catch === 'function') {
					res.catch((err) => console.warn('Fullscreen request error:', err));
				}
			} else if (typeof anyContainer.webkitRequestFullscreen === 'function') {
				anyContainer.webkitRequestFullscreen();
			}
		} catch (err) {
			console.warn('Fullscreen request error:', err);
		}
	};

	const setFullscreenContainer = (el: HTMLElement | null) => {
		fullscreenContainerRef.value = el;
		attachFullscreenListeners();
		if (el && activeEmbed.value && !isFullscreen.value) {
			requestContainerFullscreen(el);
		}
	};

	const initYouTubePlayer = (item: Enlace, startTime = 0) => {
		if (typeof window === 'undefined' || !window.YT || !window.YT.Player) return;
		destroyCurrentPlayer();

		const playerVars: any = {
			autoplay: 1,
			rel: 0,
			enablejsapi: 1,
			modestbranding: 1,
			playsinline: 1,
			suggestedQuality: 'hd2160',
		};
		if (startTime > 0) {
			playerVars.start = startTime;
		}
		if (item.playlistId && !item.youtubeId) {
			playerVars.listType = 'playlist';
			playerVars.list = item.playlistId;
		} else if (item.playlistId && item.youtubeId) {
			playerVars.list = item.playlistId;
		}

		playerError.value = null;
		ytPlayerInstance = new window.YT.Player('yt-player-target', {
			width: '100%',
			height: '100%',
			videoId: item.youtubeId || undefined,
			suggestedQuality: 'hd2160',
			playerVars,
			events: {
				onReady: (event: any) => {
					if (startTime > 0 && typeof event.target?.seekTo === 'function') {
						event.target.seekTo(startTime, true);
					}
					if (typeof event.target?.setPlaybackQuality === 'function') {
						try {
							event.target.setPlaybackQuality('hd2160');
						} catch {
							// Ignore
						}
					}
					event.target?.playVideo?.();
					if (isSwitchingVideo.value) {
						setTimeout(() => {
							isSwitchingVideo.value = false;
						}, 150);
					}
				},
				onError: (event: any) => {
					stopProgressPolling();
					let message = 'El reproductor de YouTube no pudo cargar este video.';
					if (event.data === 101 || event.data === 150) {
						message = 'Este video no permite reproducción externa o requiere inicio de sesión en YouTube.';
					} else if (event.data === 100) {
						message = 'El video no existe, fue eliminado o está marcado como privado.';
					} else if (event.data === 2) {
						message = 'Identificador de video de YouTube inválido.';
					}
					playerError.value = {
						code: event.data,
						message,
					};
					if (externalToastFn) externalToastFn(message, 'error');
				},
				onStateChange: (event: any) => {
					if (event.data === 1 || event.data === 3) {
						if (isSwitchingVideo.value) {
							setTimeout(() => {
								isSwitchingVideo.value = false;
							}, 150);
						}
					}
					if (event.data === 1) {
						startProgressPolling(activeEmbed.value || item);
						if (typeof event.target?.setPlaybackQuality === 'function') {
							try {
								event.target.setPlaybackQuality('hd2160');
							} catch {
								// Ignore
							}
						}
					} else if (event.data === 2) {
						stopProgressPolling();
						if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
							void saveProgressToBackend(
								activeEmbed.value || item,
								ytPlayerInstance.getCurrentTime(),
								ytPlayerInstance.getDuration()
							);
						}
					} else if (event.data === 0) {
						stopProgressPolling();
						if (ytPlayerInstance && typeof ytPlayerInstance.getDuration === 'function') {
							void saveProgressToBackend(
								activeEmbed.value || item,
								ytPlayerInstance.getDuration(),
								ytPlayerInstance.getDuration(),
								true
							);
						}
						if (autoplayNext.value) {
							startNextVideoCountdown();
						}
					}
				},
			},
		});
	};

	const openFullscreenEmbed = async (item: Enlace, forceStartZero = false) => {
		cancelNextVideoCountdown();
		// Congelamos el orden de la lista al iniciar la reproducción para que el orden por actividad reciente no genere bucles en el autoplay
		if (!isSwitchingVideo.value || sessionListSnapshot.length === 0) {
			sessionListSnapshot = [...(enlacesList.value || [])];
		}
		isSwitchingVideo.value = false;
		attachFullscreenListeners();
		destroyCurrentPlayer();
		activeEmbed.value = item;

		if (fullscreenContainerRef.value) {
			requestContainerFullscreen(fullscreenContainerRef.value);
		}

		await nextTick();

		let startTime: number;
		if (!forceStartZero) {
			const store = getWatchedStore();
			const savedProg = item.youtubeId ? store[item.youtubeId] : null;
			const localSec = savedProg
				? (savedProg.currentTime ?? savedProg.timestamp ?? savedProg.maxWatchedTime ?? 0)
				: 0;
			const urlSec = item.timestampSec || 0;
			startTime = localSec > 0 ? localSec : urlSec;

			if (savedProg && savedProg.duration > 0 && startTime >= savedProg.duration - 3 && urlSec === 0) {
				startTime = 0;
			}
		} else {
			// Si el usuario eligió empezar desde 0, reiniciamos el progreso en el backend y tienda local
			startTime = 0;
			item.timestampSec = 0;
			item.displayTimestamp = null;
			void saveProgressToBackend(item, 0, item.duration || 0, false, true);
		}

		const YT = await ensureYTApiReady();
		if (!activeEmbed.value || !YT) return;

		initYouTubePlayer(item, startTime);
	};

	const seekToTimestamp = async (item: Enlace, seconds: number, timeStr?: string | null): Promise<boolean> => {
		if (!Number.isFinite(seconds) || seconds < 0) {
			return false;
		}
		const targetSec = Math.floor(seconds);
		const store = getWatchedStore();
		const key = item.youtubeId || item.playlistId || (item.id ? `link_${item.id}` : item.url);
		const savedProg = key ? store[key] : undefined;
		const knownDuration = savedProg?.duration || item.duration || 0;

		if (knownDuration > 0 && targetSec > knownDuration) {
			return false;
		}

		const prevMax = savedProg ? (savedProg.currentTime ?? savedProg.timestamp ?? savedProg.maxWatchedTime ?? 0) : 0;
		const reset = targetSec < prevMax;

		const ok = await saveProgressToBackend(item, targetSec, knownDuration, false, reset);
		if (!ok) {
			return false;
		}

		item.timestampSec = targetSec;
		item.displayTimestamp = timeStr || (targetSec > 0 ? formatSecondsToTime(targetSec) : null);

		const isActiveVideo =
			activeEmbed.value &&
			((item.id && activeEmbed.value.id === item.id) ||
				(item.youtubeId && activeEmbed.value.youtubeId === item.youtubeId) ||
				activeEmbed.value.url === item.url);

		if (isActiveVideo && ytPlayerInstance && typeof ytPlayerInstance.seekTo === 'function') {
			try {
				ytPlayerInstance.seekTo(targetSec, true);
				if (typeof ytPlayerInstance.playVideo === 'function') {
					ytPlayerInstance.playVideo();
				}
			} catch {
				// Ignore player seek error
			}
		}

		return true;
	};

	const closeFullscreenEmbed = () => {
		cancelNextVideoCountdown();
		sessionListSnapshot = [];
		isSwitchingVideo.value = false;
		stopProgressPolling();
		playerError.value = null;
		if (ytPlayerInstance) {
			try {
				if (activeEmbed.value && typeof ytPlayerInstance.getCurrentTime === 'function') {
					void saveProgressToBackend(
						activeEmbed.value,
						ytPlayerInstance.getCurrentTime(),
						ytPlayerInstance.getDuration()
					);
				}
				ytPlayerInstance.destroy();
			} catch {
				// Ignore
			}
			ytPlayerInstance = null;
		}
		activeEmbed.value = null;
		isFullscreen.value = false;
		if (typeof document !== 'undefined' && document.fullscreenElement) {
			try {
				document.exitFullscreen().catch(() => {});
			} catch {
				// Ignore
			}
		}
	};

	if (getCurrentInstance()) {
		onUnmounted(() => {
			destroyCurrentPlayer();
			detachFullscreenListeners();
		});
	}

	return {
		activeEmbed,
		fullscreenContainerRef,
		isFullscreen,
		playerError,
		isSwitchingVideo,
		countdownState,
		setFullscreenContainer,
		openFullscreenEmbed,
		closeFullscreenEmbed,
		seekToTimestamp,
		getNextPlayableVideo,
		playNextVideo,
		cancelNextVideoCountdown,
		playNextVideoImmediately,
		startNextVideoCountdown,
		initYouTubePlayer,
	};
}
