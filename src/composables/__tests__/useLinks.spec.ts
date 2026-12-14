import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLinks } from '../useLinks';

describe('useLinks composable', () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		globalThis.fetch = vi.fn();
		const store = new Map<string, string>();
		globalThis.localStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => store.set(k, String(v)),
			removeItem: (k: string) => store.delete(k),
			clear: () => store.clear(),
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			length: 0,
		} as any;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it('loads links from backend separating originalThumbnail, localImageUrl, and effective thumbnailUrl', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Rick Astley - Never Gonna Give You Up',
				author: 'Rick Astley',
				author_url: 'https://www.youtube.com/@RickAstley',
				description: 'Official music video for Never Gonna Give You Up',
				has_image: 1,
				updated_at: '2026-11-09T10:00:00Z',
				thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
				is_youtube: 1,
				youtube_id: 'dQw4w9WgXcQ',
				metadata_fetched: 1,
			},
			{
				id: 2,
				url: 'https://www.youtube.com/watch?v=abc12345678',
				title: 'No Local Image Video',
				has_image: 0,
				thumbnail_url: 'https://custom.backend.thumb/abc.jpg',
				is_youtube: 1,
				youtube_id: 'abc12345678',
				metadata_fetched: 1,
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled URL: ${url}`));
		});

		const { enlaces, fetchEnlaces } = useLinks();
		await fetchEnlaces();

		expect(enlaces.value.length).toBe(2);
		const link1 = enlaces.value[0];
		expect(link1.id).toBe(1);
		expect(link1.originalThumbnail).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
		expect(link1.localImageUrl).toContain('/links/1/image?v=');
		expect(link1.thumbnailUrl).toBe(link1.localImageUrl);

		// Link 2 has no local image, uses maxresdefault as effective thumbnailUrl but preserves originalThumbnail!
		const link2 = enlaces.value[1];
		expect(link2.originalThumbnail).toBe('https://custom.backend.thumb/abc.jpg');
		expect(link2.localImageUrl).toBeNull();
		expect(link2.thumbnailUrl).toBe('https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg');
	});

	it('filters by domain name in addition to title and author', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://gentlemanprogramming.com/post/vue-architecture',
				title: 'Arquitectura limpia',
				author: 'Alan',
				is_youtube: 0,
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled URL: ${url}`));
		});

		const { fetchEnlaces, searchQuery, filteredEnlaces } = useLinks();
		await fetchEnlaces();

		searchQuery.value = 'gentlemanprogramming';
		expect(filteredEnlaces.value.length).toBe(1);

		searchQuery.value = 'nonexistentdomain';
		expect(filteredEnlaces.value.length).toBe(0);
	});

	it('refreshes link metadata via /links/{id}/refresh without losing valid persisted thumbnails or UI state when response is partial', async () => {
		const mockLinks = [
			{
				id: 5,
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Old Title',
				author: 'Old Author',
				description: 'Existing Complete Description',
				thumbnail_url: 'https://existing.valid/thumb.jpg',
				has_image: 1,
				is_youtube: 1,
				youtube_id: 'dQw4w9WgXcQ',
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links/5/refresh') && opts?.method === 'POST') {
				return Promise.resolve({
					ok: true,
					json: () =>
						Promise.resolve({
							status: 'refreshed',
							link: {
								id: 5,
								url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
								title: 'Updated Title Joyita',
								author: 'Updated Author',
								author_url: 'https://www.youtube.com/@UpdatedAuthor',
								description: '', // Partial empty description must NOT overwrite existing description
								has_image: true,
								thumbnail_url: null, // Null thumbnail in partial response must NOT destroy originalThumbnail
							},
						}),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, refreshLinkMetadata } = useLinks();
		await fetchEnlaces();
		enlaces.value[0].showDescription = true;
		enlaces.value[0].noembedThumbnail = 'https://noembed.com/saved.jpg';

		const success = await refreshLinkMetadata(enlaces.value[0]);
		expect(success).toBe(true);
		expect(enlaces.value[0].title).toBe('Updated Title Joyita');
		expect(enlaces.value[0].description).toBe('Existing Complete Description');
		expect(enlaces.value[0].originalThumbnail).toBe('https://existing.valid/thumb.jpg');
		expect(enlaces.value[0].noembedThumbnail).toBe('https://noembed.com/saved.jpg');
		expect(enlaces.value[0].showDescription).toBe(true);
	});

	it('requires explicit confirmation before deleting a link and clears stale confirmDelete on other items', async () => {
		const mockLinks = [
			{ id: 99, url: 'https://example.com/delete-1', title: 'Item 1' },
			{ id: 100, url: 'https://example.com/delete-2', title: 'Item 2' },
		];

		let deleteCalls = 0;
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links/99') && opts?.method === 'DELETE') {
				deleteCalls++;
				return Promise.resolve({ ok: true });
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, removeEnlace, cancelDelete } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value.length).toBe(2);

		// First call on item 2 sets confirmDelete = true without deleting
		await removeEnlace(enlaces.value[1]);
		expect(enlaces.value[1].confirmDelete).toBe(true);
		expect(deleteCalls).toBe(0);

		// Calling removeEnlace on item 1 sets item 1 confirmDelete = true AND clears item 2 confirmDelete!
		await removeEnlace(enlaces.value[0]);
		expect(enlaces.value[0].confirmDelete).toBe(true);
		expect(enlaces.value[1].confirmDelete).toBe(false);
		expect(deleteCalls).toBe(0);

		// Canceling delete clears confirmDelete and keeps all items intact
		cancelDelete(enlaces.value[0]);
		expect(enlaces.value[0].confirmDelete).toBe(false);
		expect(enlaces.value.length).toBe(2);

		// Confirming (1st call -> confirmDelete=true, 2nd call -> executes DELETE)
		await removeEnlace(enlaces.value[0]);
		expect(enlaces.value[0].confirmDelete).toBe(true);
		await removeEnlace(enlaces.value[0]);
		expect(deleteCalls).toBe(1);
		expect(enlaces.value.length).toBe(1);
		expect(enlaces.value[0].id).toBe(100);
	});

	it('allows single-step deletion when skipConfirm option is true without breaking normal confirmation', async () => {
		const mockLinks = [
			{ id: 10, url: 'https://example.com/auto-del-1', title: 'Item Auto 1' },
			{ id: 11, url: 'https://example.com/auto-del-2', title: 'Item Auto 2' },
		];

		let deleteCalls = 0;
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links/10') && opts?.method === 'DELETE') {
				deleteCalls++;
				return Promise.resolve({ ok: true });
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, removeEnlace } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value.length).toBe(2);

		// Sin skipConfirm exige confirmación en dos pasos
		const firstNormal = await removeEnlace(enlaces.value[1]);
		expect(firstNormal).toBe(false);
		expect(enlaces.value[1].confirmDelete).toBe(true);
		expect(deleteCalls).toBe(0);

		// Con skipConfirm: true borra directo en un paso
		const deletedDirect = await removeEnlace(enlaces.value[0], { skipConfirm: true });
		expect(deletedDirect).toBe(true);
		expect(deleteCalls).toBe(1);
		expect(enlaces.value.map((e) => e.id)).toEqual([11]);
	});

	it('sorts links by publication date (most recent first)', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=video1',
				title: 'Old Video 2022',
				published_at: '2022-01-15T00:00:00Z',
			},
			{
				id: 2,
				url: 'https://www.youtube.com/watch?v=video2',
				title: 'Newest Video 2024',
				published_at: '2024-06-01T12:00:00Z',
			},
			{
				id: 3,
				url: 'https://www.youtube.com/watch?v=video3',
				title: 'Mid Video 2023',
				published_at: '2023-05-10T00:00:00Z',
			},
			{
				id: 4,
				url: 'https://example.com/no-date',
				title: 'No Date Video',
				published_at: null,
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled URL: ${url}`));
		});

		const { fetchEnlaces, sortOrder, sortedEnlaces } = useLinks();
		await fetchEnlaces();

		sortOrder.value = 'published';

		const titles = sortedEnlaces.value.map((e) => e.title);
		expect(titles).toEqual(['Newest Video 2024', 'Mid Video 2023', 'Old Video 2022', 'No Date Video']);
	});

	it('syncs watchedProgress on health check even when link count has not changed and protects newer local progress', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Rick Astley',
				is_youtube: 1,
				youtube_id: 'dQw4w9WgXcQ',
			},
		];

		let progressResponse: Record<string, any> = {
			dQw4w9WgXcQ: { progress: 10, timestamp: 20, updatedAt: 1000 },
		};

		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('/api/health')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ status: 'ok', count: 1, last_modified: '2026-11-09T10:00:00Z' }),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(progressResponse),
				});
			}
			return Promise.reject(new Error(`Unhandled URL: ${url}`));
		});

		const { enlaces, fetchEnlaces, checkBackendHealth, backendStatus, saveProgressToBackend } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value[0].timestampSec).toBe(20);

		// Simulate another device updating progress on the backend while link count stays 1
		progressResponse = {
			dQw4w9WgXcQ: { progress: 50, timestamp: 120, updatedAt: 2000 },
		};
		await checkBackendHealth();
		expect(backendStatus.value).toBe('connected');
		expect(enlaces.value[0].timestampSec).toBe(120);
		expect(enlaces.value[0].watchedProgress).toBe(50);

		// Now simulate newer local progress (updatedAt > remote) and ensure stale remote doesn't overwrite it
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/progress') && opts?.method === 'POST') {
				return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok' }) });
			}
			if (url.includes('/api/health')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ status: 'ok', count: 1, last_modified: '2026-11-09T10:00:00Z' }),
				});
			}
			if (url.includes('/progress')) {
				// Stale remote progress (updatedAt: 2000)
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ dQw4w9WgXcQ: { progress: 50, timestamp: 120, updatedAt: 2000 } }),
				});
			}
			return Promise.resolve({ ok: true, json: () => Promise.resolve(mockLinks) });
		});

		await saveProgressToBackend('dQw4w9WgXcQ', 60, 150);
		await checkBackendHealth();
		expect(enlaces.value[0].timestampSec).toBe(150);
	});

	it('validates HTTP response in saveProgressToBackend and reverts optimistic state on error', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Rick Astley',
				is_youtube: 1,
				youtube_id: 'dQw4w9WgXcQ',
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/progress') && opts?.method === 'POST') {
				return Promise.resolve({
					ok: false,
					status: 500,
					json: () => Promise.resolve({ detail: 'Database locked' }),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({ ok: true, json: () => Promise.resolve(mockLinks) });
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ dQw4w9WgXcQ: { progress: 10, timestamp: 30, updatedAt: 1000 } }),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, saveProgressToBackend } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value[0].timestampSec).toBe(30);

		const ok = await saveProgressToBackend('dQw4w9WgXcQ', 80, 200);
		expect(ok).toBe(false);
		// Must revert to previous 30s on failure
		expect(enlaces.value[0].timestampSec).toBe(30);
	});

	it('lazily fetches noembedThumbnail via ensureNoembedFallback even for links with metadataFetched=true', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Already Fetched Metadata Video',
				is_youtube: 1,
				youtube_id: 'dQw4w9WgXcQ',
				metadata_fetched: 1,
			},
		];

		let noembedCalls = 0;
		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('noembed.com')) {
				noembedCalls++;
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ thumbnail_url: 'https://noembed.com/fallback-thumb.jpg' }),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({ ok: true, json: () => Promise.resolve(mockLinks) });
			}
			if (url.includes('/progress')) {
				return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, ensureNoembedFallback } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value[0].noembedThumbnail).toBeNull();

		const thumb = await ensureNoembedFallback(enlaces.value[0]);
		expect(thumb).toBe('https://noembed.com/fallback-thumb.jpg');
		expect(enlaces.value[0].noembedThumbnail).toBe('https://noembed.com/fallback-thumb.jpg');
		expect(noembedCalls).toBe(1);

		// Calling again should not trigger duplicate network requests
		await ensureNoembedFallback(enlaces.value[0]);
		expect(noembedCalls).toBe(1);
	});

	it('probes YouTube authentication status and cleans up temporary player and DOM node', async () => {
		const removeChildMock = vi.fn();
		const destroyMock = vi.fn();
		const fakeDiv: any = {
			id: '',
			style: {},
			parentNode: { removeChild: removeChildMock },
		};

		(globalThis as any).window = {
			location: {
				protocol: 'http:',
				hostname: 'localhost',
				port: '17292',
				pathname: '/',
				search: '',
				origin: 'http://localhost:17292',
			},
			isSecureContext: true,
			YT: {
				Player: vi.fn().mockImplementation(function (this: any, _id: string, cfg: any) {
					this.destroy = destroyMock;
					setTimeout(() => {
						cfg.events.onError({ data: 150 });
					}, 5);
					return this;
				}),
			},
		};
		(globalThis as any).document = {
			createElement: vi.fn(() => fakeDiv),
			body: {
				appendChild: vi.fn(),
			},
		};

		const { originContext, checkYouTubeAuthStatus } = useLinks();
		expect(originContext.value.isYouTubeLoggedOut).toBe(false);

		await checkYouTubeAuthStatus();
		expect(originContext.value.ytAuthStatus).toBe('logged_out');
		expect(originContext.value.isYouTubeLoggedOut).toBe(true);
		expect(destroyMock).toHaveBeenCalled();
		expect(removeChildMock).toHaveBeenCalledWith(fakeDiv);
	});

	it('refreshes all links metadata via /links/refresh-all updating local state and tracking isRefreshingAll', async () => {
		const mockLinks = [
			{ id: 1, url: 'https://www.youtube.com/watch?v=1', title: 'Video 1' },
			{ id: 2, url: 'https://www.youtube.com/watch?v=2', title: 'Video 2' },
		];

		let refreshAllCalled = false;
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links/refresh-all') && opts?.method === 'POST') {
				refreshAllCalled = true;
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ success: true, count: 2 }),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const { enlaces, fetchEnlaces, refreshAllMetadata, isRefreshingAll } = useLinks();
		await fetchEnlaces();
		expect(enlaces.value.length).toBe(2);
		expect(isRefreshingAll.value).toBe(false);

		const promise = refreshAllMetadata();
		// Debe estar en proceso
		expect(isRefreshingAll.value).toBe(true);
		const success = await promise;
		expect(success).toBe(true);
		expect(refreshAllCalled).toBe(true);
		expect(isRefreshingAll.value).toBe(false);
	});

	it('arma suggestedLocalUrl con media.local cuando se accede desde una IP de red o dominio no local', () => {
		(globalThis as any).window = {
			location: {
				protocol: 'http:',
				hostname: '192.0.2.50',
				port: '17292',
				pathname: '/',
				search: '',
				origin: 'http://192.0.2.50:17292',
			},
			isSecureContext: false,
		};

		const { originContext } = useLinks();
		expect(originContext.value.isLocalhost).toBe(false);
		expect(originContext.value.suggestedLocalUrl).toContain('192.0.2.50:17292');
		expect(originContext.value.suggestedLocalUrl).not.toContain('localhost:17292');
	});

	it('no agrega bare domains como README.md o node.js al pegar desde el portapapeles', async () => {
		(globalThis as any).window = {
			location: {
				protocol: 'http:',
				hostname: 'media.local',
				port: '17292',
				pathname: '/',
				search: '',
				origin: 'http://media.local:17292',
			},
			isSecureContext: true,
		};

		let submittedUrls: string[] = [];
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links') && opts?.method === 'POST') {
				const body = JSON.parse(opts.body);
				submittedUrls = body.urls || [body.url];
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ success: true, added: [] }),
				});
			}
			return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
		});

		Object.defineProperty(globalThis, 'navigator', {
			value: {
				clipboard: {
					readText: vi.fn().mockResolvedValue('README.md\nnode.js'),
				},
			},
			configurable: true,
			writable: true,
		});

		const { addFromClipboard } = useLinks();
		await addFromClipboard();

		// No debe enviar https://README.md ni https://node.js al backend
		expect(submittedUrls.length).toBe(0);
	});

	it('separates YouTube Shorts into filteredShorts and filteredRegularEnlaces with counts and filters', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/shorts/short000001',
				title: 'Short Copado',
				author: 'Carpincho Short',
				is_youtube: 1,
				youtube_id: 'short000001',
				is_short: 1,
			},
			{
				id: 2,
				url: 'https://www.youtube.com/watch?v=long0000002',
				title: 'Documental Largo',
				author: 'Canal Largo',
				is_youtube: 1,
				youtube_id: 'long0000002',
				is_short: 0,
			},
			{
				id: 3,
				url: 'https://www.youtube.com/playlist?list=PLshorttest01',
				title: 'Mi Playlist',
				is_youtube: 1,
				is_playlist: 1,
				playlist_id: 'PLshorttest01',
			},
			{
				id: 4,
				url: 'https://example.com/articulo',
				title: 'Artículo Externo',
				is_youtube: 0,
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string) => {
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const {
			fetchEnlaces,
			originFilter,
			searchQuery,
			filteredEnlaces,
			filteredShorts,
			filteredRegularEnlaces,
			shortsCount,
			regularCount,
		} = useLinks();
		await fetchEnlaces();

		expect(shortsCount.value).toBe(1);
		expect(regularCount.value).toBe(3);

		// En 'all' y 'youtube', filteredEnlaces incluye todo lo compatible pero separado por sección
		expect(filteredShorts.value.map((e) => e.id)).toEqual([1]);
		expect(filteredRegularEnlaces.value.map((e) => e.id)).toEqual([4, 3, 2]);
		expect(filteredEnlaces.value.length).toBe(4);

		// Filtro 'youtube' mantiene short + video + playlist
		originFilter.value = 'youtube';
		expect(filteredShorts.value.map((e) => e.id)).toEqual([1]);
		expect(filteredRegularEnlaces.value.map((e) => e.id)).toEqual([3, 2]);

		// Filtro 'video' excluye Shorts y playlists
		originFilter.value = 'video';
		expect(filteredShorts.value).toEqual([]);
		expect(filteredRegularEnlaces.value.map((e) => e.id)).toEqual([2]);

		// Filtro 'shorts' muestra solo Shorts
		originFilter.value = 'shorts';
		expect(filteredShorts.value.map((e) => e.id)).toEqual([1]);
		expect(filteredRegularEnlaces.value).toEqual([]);

		// Búsqueda aplica coherentemente sobre ambas listas
		originFilter.value = 'all';
		searchQuery.value = 'copado';
		expect(filteredShorts.value.map((e) => e.id)).toEqual([1]);
		expect(filteredRegularEnlaces.value).toEqual([]);
	});

	it('excluye enlaces ocultos de los filtros normales y los muestra solo en categoría hidden', async () => {
		const mockLinks = [
			{
				id: 1,
				url: 'https://www.youtube.com/watch?v=vis00000001',
				title: 'Video Público',
				is_youtube: true,
				youtube_id: 'vis00000001',
				is_hidden: false,
				position: 0,
			},
			{
				id: 2,
				url: 'https://www.youtube.com/watch?v=hid00000002',
				title: 'Video Oculto',
				is_youtube: true,
				youtube_id: 'hid00000002',
				is_hidden: true,
				position: 1,
			},
			{
				id: 3,
				url: 'https://www.youtube.com/shorts/shh00000003',
				title: 'Short Oculto',
				is_youtube: true,
				youtube_id: 'shh00000003',
				is_short: true,
				is_hidden: true,
				position: 2,
			},
		];

		(globalThis.fetch as any).mockImplementation((url: string, init?: RequestInit) => {
			if (url.includes('/links/1') && init?.method === 'PATCH') {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({ success: true, link: { ...mockLinks[0], is_hidden: true } }),
				});
			}
			if (url.includes('/links')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockLinks),
				});
			}
			if (url.includes('/progress')) {
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve({}),
				});
			}
			return Promise.reject(new Error(`Unhandled: ${url}`));
		});

		const {
			fetchEnlaces,
			originFilter,
			filteredEnlaces,
			filteredShorts,
			filteredRegularEnlaces,
			shortsCount,
			regularCount,
			hiddenCount,
			toggleHidden,
		} = useLinks();
		await fetchEnlaces();

		// En 'all' y otros filtros normales no aparecen enlaces ocultos
		expect(filteredEnlaces.value.map((e) => e.id)).toEqual([1]);
		expect(shortsCount.value).toBe(0);
		expect(regularCount.value).toBe(1);
		expect(hiddenCount.value).toBe(2);

		originFilter.value = 'youtube';
		expect(filteredEnlaces.value.map((e) => e.id)).toEqual([1]);

		originFilter.value = 'shorts';
		expect(filteredShorts.value).toEqual([]);

		// Al elegir la categoría 'hidden' muestra únicamente los ocultos
		originFilter.value = 'hidden';
		expect(filteredRegularEnlaces.value.map((e) => e.id)).toEqual([2]);
		expect(filteredShorts.value.map((e) => e.id)).toEqual([3]);

		// Alternar visibilidad del enlace 1 lo mueve a ocultos
		originFilter.value = 'all';
		const ok = await toggleHidden(filteredEnlaces.value[0]);
		expect(ok).toBe(true);
		expect(filteredEnlaces.value).toEqual([]);
		expect(hiddenCount.value).toBe(3);
	});

	it('informa explícitamente qué links se agregaron, cuáles se actualizaron y cuáles fallaron en submitManualLinks', async () => {
		(globalThis.fetch as any).mockImplementation((url: string, opts?: any) => {
			if (url.includes('/links') && opts?.method === 'POST') {
				const body = JSON.parse(opts.body);
				expect(body.urls).toEqual([
					'https://www.youtube.com/watch?v=nuevo000001',
					'https://youtu.be/existe00001?t=90',
				]);
				return Promise.resolve({
					ok: true,
					json: () =>
						Promise.resolve({
							success: true,
							count: 2,
							added: [
								{
									id: 1,
									url: 'https://www.youtube.com/watch?v=nuevo000001',
									title: 'Video Recién Agregado',
								},
								{
									id: 2,
									url: 'https://youtu.be/existe00001?t=90',
									title: 'Video Existente',
									timestamp_sec: 90,
									changes: ['timestamp (0:00 → 1:30)'],
								},
							],
							created: [
								{
									id: 1,
									url: 'https://www.youtube.com/watch?v=nuevo000001',
									title: 'Video Recién Agregado',
								},
							],
							updated: [
								{
									id: 2,
									url: 'https://youtu.be/existe00001?t=90',
									title: 'Video Existente',
									timestamp_sec: 90,
									changes: ['timestamp (0:00 → 1:30)'],
								},
							],
							failed: [],
						}),
				});
			}
			return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
		});

		const { newLinksText, showAddPanel, submitManualLinks, addReport, toastMsg } = useLinks();
		showAddPanel.value = true;
		newLinksText.value = [
			'https://www.youtube.com/watch?v=nuevo000001',
			'https://youtu.be/existe00001?t=90',
			'ftp://archivo.local/no-soportado',
			'esto no es una url',
		].join('\n');

		await submitManualLinks();

		// Como hubo líneas fallidas, el panel permanece abierto y conserva solo las líneas fallidas para corregir
		expect(showAddPanel.value).toBe(true);
		expect(newLinksText.value).toContain('ftp://archivo.local/no-soportado');
		expect(newLinksText.value).not.toContain('nuevo000001');

		expect(addReport.value.created).toHaveLength(1);
		expect(addReport.value.created[0].title).toBe('Video Recién Agregado');
		expect(addReport.value.updated).toHaveLength(1);
		expect(addReport.value.updated[0].changes).toContain('timestamp (0:00 → 1:30)');
		expect(addReport.value.failed).toHaveLength(2);
		expect(addReport.value.failed[0].reason).toMatch(/ftp/i);
		expect(toastMsg.value).toContain('Agregados (1)');
		expect(toastMsg.value).toContain('Actualizados (1)');
		expect(toastMsg.value).toContain('Fallidos (2)');
	});
});
