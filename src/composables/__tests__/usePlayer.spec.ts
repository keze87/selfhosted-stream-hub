import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computed, ref } from 'vue';
import { usePlayer } from '../usePlayer';
import type { Enlace } from '@/types';

describe('usePlayer composable', () => {
	let mockDocListeners: Record<string, ((...args: any[]) => void)[]> = {};
	let mockFullscreenElement: any = null;

	beforeEach(() => {
		mockDocListeners = {};
		mockFullscreenElement = null;

		(globalThis as any).window = {
			location: {
				search: '',
				pathname: '/',
				hash: '',
			},
			history: {
				replaceState: vi.fn(),
			},
			YT: {
				Player: vi.fn().mockImplementation(function (this: any, _id: string, config: any) {
					this.seekTo = vi.fn();
					this.getCurrentTime = vi.fn(() => 45);
					this.getDuration = vi.fn(() => 200);
					this.destroy = vi.fn();
					this._config = config;
					return this;
				}),
			},
		};

		(globalThis as any).document = {
			getElementById: vi.fn(() => ({ id: 'yt-Modal-Player' })),
			get fullscreenElement() {
				return mockFullscreenElement;
			},
			exitFullscreen: vi.fn(() => {
				mockFullscreenElement = null;
				return Promise.resolve();
			}),
			addEventListener: vi.fn((event: string, cb: (...args: any[]) => void) => {
				if (!mockDocListeners[event]) mockDocListeners[event] = [];
				mockDocListeners[event].push(cb);
			}),
			removeEventListener: vi.fn((event: string, cb: (...args: any[]) => void) => {
				if (mockDocListeners[event]) {
					mockDocListeners[event] = mockDocListeners[event].filter((fn) => fn !== cb);
				}
			}),
		};
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	const createSampleItem = (overrides: Partial<Enlace> = {}): Enlace => ({
		id: 1,
		url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
		title: 'Sample Video',
		author: 'Rick',
		authorUrl: null,
		description: 'Desc',
		publishedAt: '2024-01-01',
		thumbnailUrl: null,
		noembedThumbnail: null,
		thumbStep: 0,
		hasImage: false,
		isYoutube: true,
		youtubeId: 'dQw4w9WgXcQ',
		playlistId: null,
		isPlaylist: false,
		embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&enablejsapi=1',
		watchedProgress: 0,
		timestampSec: 0,
		displayTimestamp: null,
		duration: 200,
		confirmDelete: false,
		shouldSuggestDelete: false,
		...overrides,
	});

	it('seeks immediately in active YT.Player when seekToTimestamp is called on the active video', async () => {
		const item = createSampleItem();
		const sortedEnlaces = ref([item]);
		const watchedProgress = ref<Record<string, any>>({});
		const saveProgressMock = vi.fn().mockResolvedValue(true);

		const player = usePlayer(sortedEnlaces, watchedProgress, saveProgressMock, vi.fn(), vi.fn());
		await player.openFullscreenEmbed(item, false);

		const ytInstance = (globalThis as any).window.YT.Player.mock.results[0].value;

		const ok = await player.seekToTimestamp(item, 90, '1:30');
		expect(ok).toBe(true);
		expect(item.timestampSec).toBe(90);
		expect(item.displayTimestamp).toBe('1:30');
		expect(saveProgressMock).toHaveBeenCalledWith('dQw4w9WgXcQ', 45, 90, 200, false);
		expect(ytInstance.seekTo).toHaveBeenCalledWith(90, true);

		// Rejects timestamp exceeding known duration (200s)
		const outOfBounds = await player.seekToTimestamp(item, 250, '4:10');
		expect(outOfBounds).toBe(false);
	});

	it('saves position without starting playback when seekToTimestamp is called on an inactive video', async () => {
		const item1 = createSampleItem({ id: 1, youtubeId: 'vid11111111' });
		const item2 = createSampleItem({ id: 2, youtubeId: 'vid22222222' });
		const sortedEnlaces = ref([item1, item2]);
		const watchedProgress = ref<Record<string, any>>({});
		const saveProgressMock = vi.fn().mockResolvedValue(true);

		const player = usePlayer(sortedEnlaces, watchedProgress, saveProgressMock, vi.fn(), vi.fn());

		const ok = await player.seekToTimestamp(item2, 65, '1:05');
		expect(ok).toBe(true);
		expect(player.activeEmbed.value).toBeNull();
		expect(item2.timestampSec).toBe(65);
		expect(item2.displayTimestamp).toBe('1:05');
		expect(saveProgressMock).toHaveBeenCalledWith('vid22222222', 33, 65, 200, false);
	});

	it('connects fullscreenContainerRef, calls requestFullscreen, and closes modal when exiting fullscreen', async () => {
		const item = createSampleItem();
		const sortedEnlaces = ref([item]);
		const watchedProgress = ref<Record<string, any>>({});
		const saveProgressMock = vi.fn().mockResolvedValue(true);

		const player = usePlayer(sortedEnlaces, watchedProgress, saveProgressMock, vi.fn(), vi.fn());

		const mockContainer = {
			requestFullscreen: vi.fn(() => {
				mockFullscreenElement = mockContainer;
				return Promise.resolve();
			}),
		} as any;

		player.setFullscreenContainer(mockContainer);
		player.openFullscreenEmbed(item, false);

		expect(mockContainer.requestFullscreen).toHaveBeenCalled();
		expect(player.activeEmbed.value?.youtubeId).toBe('dQw4w9WgXcQ');

		// Simulate browser firing fullscreenchange into fullscreen
		for (const fn of mockDocListeners['fullscreenchange'] || []) {
			fn();
		}
		expect(player.isFullscreen.value).toBe(true);

		// Simulate user pressing Escape in browser (fullscreenElement becomes null)
		mockFullscreenElement = null;
		for (const fn of mockDocListeners['fullscreenchange'] || []) {
			fn();
		}
		expect(player.isFullscreen.value).toBe(false);
		expect(player.activeEmbed.value).toBeNull();
	});

	it('picks the next video according to the frontend filtered list order', async () => {
		const itemFirst = createSampleItem({
			id: 1,
			url: 'https://www.youtube.com/watch?v=video_first',
			youtubeId: 'video_first',
			timestampSec: 10,
		});
		const itemSecond = createSampleItem({
			id: 2,
			url: 'https://www.youtube.com/watch?v=video_second',
			youtubeId: 'video_second',
			timestampSec: 75,
		});
		const sortedEnlaces = ref([itemFirst, itemSecond]);
		const watchedProgress = ref<Record<string, any>>({
			video_second: { currentTime: 75, maxWatchedTime: 75, duration: 300 },
		});
		const saveProgressMock = vi.fn().mockResolvedValue(true);

		const player = usePlayer(sortedEnlaces, watchedProgress, saveProgressMock, vi.fn(), vi.fn());
		await player.openFullscreenEmbed(itemFirst, false);

		// Current playing is itemFirst (index 0). Next in the frontend list is itemSecond (index 1)
		const next = player.getNextPlayableVideo(itemFirst);
		expect(next?.youtubeId).toBe('video_second');

		// When playing itemSecond (index 1), wrapping around picks itemFirst (index 0)
		const wrappedNext = player.getNextPlayableVideo(itemSecond);
		expect(wrappedNext?.youtubeId).toBe('video_first');
	});

	it('prompts via onPromptReplay when next autoplay video was already completed', async () => {
		const itemFirst = createSampleItem({
			id: 1,
			youtubeId: 'video_first',
		});
		const itemSecond = createSampleItem({
			id: 2,
			youtubeId: 'video_second',
			duration: 200,
		});
		const sortedEnlaces = ref([itemFirst, itemSecond]);
		const watchedProgress = ref<Record<string, any>>({
			video_second: { currentTime: 195, maxWatchedTime: 195, duration: 200, completed: true, percent: 98 },
		});
		const saveProgressMock = vi.fn().mockResolvedValue(true);
		const promptReplayMock = vi.fn();

		const player = usePlayer(
			sortedEnlaces,
			watchedProgress,
			ref(true),
			saveProgressMock,
			vi.fn(),
			promptReplayMock
		);
		await player.openFullscreenEmbed(itemFirst, false);

		// Trigger playNextVideo for itemSecond
		await player.playNextVideo(itemSecond);

		// Should not immediately play, but prompt via callback
		expect(promptReplayMock).toHaveBeenCalled();
		const [promptItem, resumeCb] = promptReplayMock.mock.calls[0];
		expect(promptItem.youtubeId).toBe('video_second');

		// Simular que el usuario elige arrancar de 0
		await resumeCb(true);
		// Debe haber reseteado el progreso en 0 con reset=true
		expect(saveProgressMock).toHaveBeenCalledWith('video_second', 0, 0, 200, true);
	});

	it('keeps autoplay within the same media section (Shorts with Shorts, regular videos with regular videos)', async () => {
		const short1 = createSampleItem({
			id: 1,
			url: 'https://www.youtube.com/shorts/short_1',
			youtubeId: 'short_1',
			isShort: true,
		});
		const regular1 = createSampleItem({
			id: 2,
			url: 'https://www.youtube.com/watch?v=regular_1',
			youtubeId: 'regular_1',
			isShort: false,
		});
		const short2 = createSampleItem({
			id: 3,
			url: 'https://www.youtube.com/shorts/short_2',
			youtubeId: 'short_2',
			isShort: true,
		});
		const regular2 = createSampleItem({
			id: 4,
			url: 'https://www.youtube.com/watch?v=regular_2',
			youtubeId: 'regular_2',
			isShort: false,
		});

		const allLinks = ref([short1, regular1, short2, regular2]);
		const watchedProgress = ref<Record<string, any>>({});
		const player = usePlayer(allLinks, watchedProgress, vi.fn().mockResolvedValue(true), vi.fn(), vi.fn());

		// Desde un Short salta el video largo y pasa al siguiente Short
		expect(player.getNextPlayableVideo(short1)?.youtubeId).toBe('short_2');
		expect(player.getNextPlayableVideo(short2)?.youtubeId).toBe('short_1');

		// Desde un video largo salta el Short y pasa al siguiente video largo
		expect(player.getNextPlayableVideo(regular1)?.youtubeId).toBe('regular_2');
		expect(player.getNextPlayableVideo(regular2)?.youtubeId).toBe('regular_1');
	});

	it('mantiene el orden de la sesión de autoplay aunque el orden por actividad reciente cambie al reproducir Shorts', async () => {
		const shortA = createSampleItem({
			id: 1,
			url: 'https://www.youtube.com/shorts/short_a',
			youtubeId: 'short_a',
			isShort: true,
		});
		const shortB = createSampleItem({
			id: 2,
			url: 'https://www.youtube.com/shorts/short_b',
			youtubeId: 'short_b',
			isShort: true,
		});
		const shortC = createSampleItem({
			id: 3,
			url: 'https://www.youtube.com/shorts/short_c',
			youtubeId: 'short_c',
			isShort: true,
		});

		const watchedProgress = ref<Record<string, any>>({
			short_a: { updatedAt: 300 },
			short_b: { updatedAt: 200 },
			short_c: { updatedAt: 100 },
		});
		const rawLinks = ref([shortA, shortB, shortC]);
		// Simula el orden por defecto 'recent' (actividad más reciente primero)
		const recentSortedLinks = computed(() =>
			[...rawLinks.value].sort(
				(x, y) =>
					(watchedProgress.value[y.youtubeId!]?.updatedAt || 0) -
					(watchedProgress.value[x.youtubeId!]?.updatedAt || 0)
			)
		);

		const player = usePlayer(
			recentSortedLinks,
			watchedProgress,
			ref(true),
			vi.fn().mockResolvedValue(true),
			vi.fn()
		);

		// Al abrir el Short A, la cola de la sesión queda fijada como [A, B, C]
		await player.openFullscreenEmbed(shortA, false);
		watchedProgress.value = {
			...watchedProgress.value,
			short_a: { updatedAt: 400 },
		};

		// A -> B
		const nextAfterA = player.getNextPlayableVideo(shortA);
		expect(nextAfterA?.youtubeId).toBe('short_b');

		// Al pasar por autoplay a B y actualizarse su actividad, B sube al índice 0 en recentSortedLinks
		await player.playNextVideo(shortB);
		watchedProgress.value = {
			...watchedProgress.value,
			short_b: { updatedAt: 500 },
		};

		// En la lista reactiva B quedó primero y A segundo, pero el autoplay debe seguir con C y no volver a A
		const nextAfterB = player.getNextPlayableVideo(shortB);
		expect(nextAfterB?.youtubeId).toBe('short_c');

		// Si se elimina C de la lista en vivo, se saltea y vuelve a A
		rawLinks.value = [shortA, shortB];
		expect(player.getNextPlayableVideo(shortB)?.youtubeId).toBe('short_a');

		// Al cerrar el visor y abrir uno nuevo, se toma el orden vigente de la lista
		player.closeFullscreenEmbed();
		await player.openFullscreenEmbed(shortB, false);
		expect(player.getNextPlayableVideo(shortB)?.youtubeId).toBe('short_a');
	});
});
