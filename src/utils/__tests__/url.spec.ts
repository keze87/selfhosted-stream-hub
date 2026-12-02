import { describe, it, expect } from 'vitest';
import {
	parseTimestampToSeconds,
	formatSecondsToTime,
	parseDateToMs,
	tokenizeDescription,
	normalizeInputUrl,
	extractUrlsFromText,
	parseYouTubeUrl,
	getDomain,
	formatPublishedDate,
	canonicalizeUrlParams,
	getLinkIdentityKey,
} from '../url';

describe('url utility functions', () => {
	it('parses valid timestamps and returns null for invalid inputs', () => {
		expect(parseTimestampToSeconds('0')).toBe(0);
		expect(parseTimestampToSeconds('0s')).toBe(0);
		expect(parseTimestampToSeconds('0:00')).toBe(0);
		expect(parseTimestampToSeconds('0:00:00')).toBe(0);
		expect(parseTimestampToSeconds('120')).toBe(120);
		expect(parseTimestampToSeconds('1:23')).toBe(83);
		expect(parseTimestampToSeconds('2:30')).toBe(150);
		expect(parseTimestampToSeconds('12:34')).toBe(754);
		expect(parseTimestampToSeconds('1:02:03')).toBe(3723);
		expect(parseTimestampToSeconds('1:23:45')).toBe(5025);
		expect(parseTimestampToSeconds('1h2m3s')).toBe(3723);

		// Invalid inputs must return null, never 0
		expect(parseTimestampToSeconds('')).toBeNull();
		expect(parseTimestampToSeconds('   ')).toBeNull();
		expect(parseTimestampToSeconds(null)).toBeNull();
		expect(parseTimestampToSeconds(undefined)).toBeNull();
		expect(parseTimestampToSeconds('texto arbitrario')).toBeNull();
		expect(parseTimestampToSeconds(':30')).toBeNull();
		expect(parseTimestampToSeconds('1:')).toBeNull();
		expect(parseTimestampToSeconds('1:2:3:4')).toBeNull();
		expect(parseTimestampToSeconds('1:65')).toBeNull();
		expect(parseTimestampToSeconds('1:75:00')).toBeNull();
		expect(parseTimestampToSeconds('-15')).toBeNull();
	});

	it('formats seconds to time string', () => {
		expect(formatSecondsToTime(150)).toBe('2:30');
		expect(formatSecondsToTime(3723)).toBe('1:02:03');
		expect(formatSecondsToTime(0)).toBeNull();
		expect(formatSecondsToTime(-5)).toBeNull();
	});

	it('parses sqlite utc timestamps to epoch ms without local timezone drift', () => {
		const sqliteDate = '2024-03-15 12:00:00';
		const ms = parseDateToMs(sqliteDate);
		expect(ms).toBe(Date.parse('2024-03-15T12:00:00Z'));
		expect(parseDateToMs('')).toBe(0);
		expect(parseDateToMs(null)).toBe(0);
	});

	it('tokenizes description into safe tokens without v-html', () => {
		const text = 'Probá este canal https://youtube.com/watch?v=123 o andá a 01:23 para ver.';
		const tokens = tokenizeDescription(text);
		expect(tokens.length).toBeGreaterThan(0);
		expect(tokens.some((t) => t.type === 'link' && t.href?.includes('youtube.com'))).toBe(true);
		expect(tokens.some((t) => t.type === 'timestamp' && t.seconds === 83)).toBe(true);
	});

	it('normalizes URLs and strips tracking params', () => {
		expect(normalizeInputUrl('youtu.be/abc?si=track')).toBe('https://youtu.be/abc');
		expect(normalizeInputUrl('https://youtube.com/watch?v=123&feature=shared&fbclid=xyz&utm_source=ig')).toBe(
			'https://youtube.com/watch?v=123'
		);
	});

	it('generates consistent identity keys for equivalent URLs', () => {
		const k1 = getLinkIdentityKey('https://youtu.be/dQw4w9WgXcQ?si=abc&t=15');
		const k2 = getLinkIdentityKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=shared');
		expect(k1).toBe('yt:dQw4w9WgXcQ');
		expect(k2).toBe('yt:dQw4w9WgXcQ');
	});

	it('extracts URLs from multiline text and ignores plain text without URLs', () => {
		const text = `Mirá este link https://youtu.be/xyz! y también http://example.com/test.`;
		const urls = extractUrlsFromText(text);
		expect(urls).toContain('https://youtu.be/xyz');
		expect(urls).toContain('http://example.com/test');

		expect(extractUrlsFromText('Hola mundo, esto es texto común sin enlaces')).toEqual([]);
	});

	it('parses YouTube URLs and timestamps', () => {
		const res1 = parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?t=42');
		expect(res1.isYouTube).toBe(true);
		expect(res1.youtubeId).toBe('dQw4w9WgXcQ');
		expect(res1.timestampSec).toBe(42);
		expect(res1.isShort).toBe(false);

		const res2 = parseYouTubeUrl('https://example.com');
		expect(res2.isYouTube).toBe(false);
		expect(res2.isShort).toBe(false);
	});

	it('detects YouTube Shorts URLs and distinguishes them from regular videos and playlists', () => {
		const s1 = parseYouTubeUrl('https://www.youtube.com/shorts/vowZqd7kbcM');
		expect(s1.isYouTube).toBe(true);
		expect(s1.youtubeId).toBe('vowZqd7kbcM');
		expect(s1.isShort).toBe(true);
		expect(s1.isPlaylist).toBe(false);

		const s2 = parseYouTubeUrl('https://m.youtube.com/Shorts/RUhSTIV8OPM?t=5');
		expect(s2.isYouTube).toBe(true);
		expect(s2.youtubeId).toBe('RUhSTIV8OPM');
		expect(s2.isShort).toBe(true);
		expect(s2.timestampSec).toBe(5);

		const watch = parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
		expect(watch.isShort).toBe(false);

		const pl = parseYouTubeUrl('https://www.youtube.com/playlist?list=PL12345');
		expect(pl.isShort).toBe(false);
		expect(pl.isPlaylist).toBe(true);
	});

	it('extracts domain correctly', () => {
		expect(getDomain('https://youtube.com/watch?v=123')).toBe('youtube.com');
		expect(getDomain('https://sub.domain.org/path')).toBe('sub.domain.org');
	});

	it('formats YYYY-MM-DD dates without timezone drift', () => {
		const formatted = formatPublishedDate('2024-03-15');
		expect(formatted).toBeTruthy();
		expect(formatted).toContain('15');
		expect(formatted).toContain('2024');

		const newYear = formatPublishedDate('2024-01-01');
		expect(newYear).toContain('1');
		expect(newYear).toContain('2024');
		expect(newYear).not.toContain('2023');
	});

	it('canonicalizes URL parameters and strips obsolete aliases while preserving unrelated params', () => {
		const search = '?sort=channel&maxCols=2&buscar=rock&filter=youtube&fs=0&utm_source=test';
		const qs = canonicalizeUrlParams(search, {
			sortOrder: 'recent',
			maxCols: 4,
			searchQuery: '',
			originFilter: 'all',
			embedFullscreen: true,
		});
		expect(qs).toBe('utm_source=test');

		const shortsQs = canonicalizeUrlParams('', {
			sortOrder: 'recent',
			maxCols: 4,
			searchQuery: '',
			originFilter: 'shorts',
			embedFullscreen: true,
		});
		expect(shortsQs).toBe('tipo=shorts');
	});
});
