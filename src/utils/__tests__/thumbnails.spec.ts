import { describe, it, expect } from 'vitest';
import {
	getInitialThumbnail,
	getNextThumbnailFallback,
	isPlaceholderThumbnail,
	getYoutubeThumbnailByStep,
} from '../thumbnail';

describe('Thumbnail progressive resolution and placeholder detection', () => {
	it('prefers valid local image over external YouTube URLs with cache busting without losing originalThumbnail', () => {
		const item = {
			id: 42,
			url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			youtubeId: 'dQw4w9WgXcQ',
			hasImage: true,
			updatedAt: '2026-11-09T12:00:00Z',
			originalThumbnail: 'https://custom.cdn.com/saved-thumb.jpg',
			thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
		};
		const initial = getInitialThumbnail(item);
		expect(initial).toContain('/links/42/image?v=');
		expect(initial).not.toContain('maxresdefault.jpg');
	});

	it('uses maxresdefault as initial step for YouTube videos without local image', () => {
		const item = {
			id: 43,
			url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			youtubeId: 'dQw4w9WgXcQ',
			hasImage: false,
		};
		const initial = getInitialThumbnail(item);
		expect(initial).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg');
	});

	it('progresses through resolutions: maxres -> hq -> mq -> default -> oEmbed -> original -> null', () => {
		const item = {
			youtubeId: 'xyz123',
			noembedThumbnail: 'https://noembed.com/thumb.jpg',
			originalThumbnail: 'https://backend.example.com/alt-thumb.jpg',
		};

		// Step 0 is maxres
		expect(getYoutubeThumbnailByStep('xyz123', 0)).toBe('https://i.ytimg.com/vi/xyz123/maxresdefault.jpg');
		// Step 1 is hq
		expect(getYoutubeThumbnailByStep('xyz123', 1)).toBe('https://i.ytimg.com/vi/xyz123/hqdefault.jpg');
		// Step 2 is mq
		expect(getYoutubeThumbnailByStep('xyz123', 2)).toBe('https://i.ytimg.com/vi/xyz123/mqdefault.jpg');
		// Step 3 is default
		expect(getYoutubeThumbnailByStep('xyz123', 3)).toBe('https://i.ytimg.com/vi/xyz123/default.jpg');

		// Fallback progression
		const step0Result = getNextThumbnailFallback(item, 0, false);
		expect(step0Result.nextUrl).toBe('https://i.ytimg.com/vi/xyz123/hqdefault.jpg');
		expect(step0Result.nextStep).toBe(1);

		const step1Result = getNextThumbnailFallback(item, 1, false);
		expect(step1Result.nextUrl).toBe('https://i.ytimg.com/vi/xyz123/mqdefault.jpg');
		expect(step1Result.nextStep).toBe(2);

		const step2Result = getNextThumbnailFallback(item, 2, false);
		expect(step2Result.nextUrl).toBe('https://i.ytimg.com/vi/xyz123/default.jpg');
		expect(step2Result.nextStep).toBe(3);

		const step3Result = getNextThumbnailFallback(item, 3, false);
		expect(step3Result.nextUrl).toBe('https://noembed.com/thumb.jpg');
		expect(step3Result.nextStep).toBe(4);

		const step4Result = getNextThumbnailFallback(item, 4, false);
		expect(step4Result.nextUrl).toBe('https://backend.example.com/alt-thumb.jpg');
		expect(step4Result.nextStep).toBe(5);

		const step5Result = getNextThumbnailFallback(item, 5, false);
		expect(step5Result.nextUrl).toBeNull();
		expect(step5Result.nextStep).toBe(6);
	});

	it('recovers to maxresdefault or hqdefault when local image fails for a YouTube item', () => {
		const item = {
			id: 10,
			youtubeId: 'abc999',
			hasImage: true,
		};
		const fallback = getNextThumbnailFallback(item, 0, true);
		expect(fallback.nextUrl).toBe('https://i.ytimg.com/vi/abc999/maxresdefault.jpg');
		expect(fallback.nextStep).toBe(0);
	});

	it('does NOT discard default.jpg (step 3) when naturalWidth is 120px, but detects 120px placeholders on higher steps', () => {
		// Higher resolution steps returning 120px ARE YouTube placeholders
		expect(isPlaceholderThumbnail(120, 'https://i.ytimg.com/vi/xyz/maxresdefault.jpg', 0)).toBe(true);
		expect(isPlaceholderThumbnail(120, 'https://i.ytimg.com/vi/xyz/hqdefault.jpg', 1)).toBe(true);
		expect(isPlaceholderThumbnail(120, 'https://i.ytimg.com/vi/xyz/mqdefault.jpg', 2)).toBe(true);

		// default.jpg naturally has 120x90 resolution! Must NOT be discarded as placeholder
		expect(isPlaceholderThumbnail(120, 'https://i.ytimg.com/vi/xyz/default.jpg', 3)).toBe(false);
		expect(isPlaceholderThumbnail(120, 'https://i.ytimg.com/vi/xyz/default.jpg')).toBe(false);

		// Valid high resolution images
		expect(isPlaceholderThumbnail(1280, 'https://i.ytimg.com/vi/xyz/maxresdefault.jpg', 0)).toBe(false);
		expect(isPlaceholderThumbnail(480, 'https://i.ytimg.com/vi/xyz/hqdefault.jpg', 1)).toBe(false);
		expect(isPlaceholderThumbnail(320, 'https://i.ytimg.com/vi/xyz/mqdefault.jpg', 2)).toBe(false);

		// Local and alternative images should not be discarded when width is 120
		expect(isPlaceholderThumbnail(120, 'http://localhost:17292/links/1/image?v=123', 0)).toBe(false);
		expect(isPlaceholderThumbnail(120, 'https://cdn.example.com/small-thumb.jpg', 4)).toBe(false);
		expect(isPlaceholderThumbnail(0, 'https://i.ytimg.com/vi/xyz/maxresdefault.jpg', 0)).toBe(false);
	});
});
