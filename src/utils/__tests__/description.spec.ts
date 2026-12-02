/**
 * description.spec.ts — Pruebas unitarias para detección de placeholders de YouTube y tokenización de descripciones.
 *
 * Uso:
 *   $ npm test src/utils/__tests__/description.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { isYouTubePlaceholderDescription, tokenizeDescription } from '../url';

describe('isYouTubePlaceholderDescription', () => {
	it('detects Spanish and English default YouTube description placeholders', () => {
		const esPlaceholder =
			'Disfruta los videos y la música que te encantan, sube contenido original y compártelo con tus amigos, familiares y el resto del mundo en YouTube.';
		const enPlaceholder =
			'Enjoy the videos and music you love, upload original content, and share it all with friends, family, and the world on YouTube.';
		const sharePlaceholder = 'Share your videos with friends, family, and the world.';

		expect(isYouTubePlaceholderDescription(esPlaceholder)).toBe(true);
		expect(isYouTubePlaceholderDescription(enPlaceholder)).toBe(true);
		expect(isYouTubePlaceholderDescription(sharePlaceholder)).toBe(true);
	});

	it('returns false for authentic video descriptions', () => {
		const realDesc = 'Resumen del video con timestamps:\n0:00 Intro\n1:00 Desarrollo';
		expect(isYouTubePlaceholderDescription(realDesc)).toBe(false);
		expect(isYouTubePlaceholderDescription('')).toBe(false);
		expect(isYouTubePlaceholderDescription(null)).toBe(false);
		expect(isYouTubePlaceholderDescription(undefined)).toBe(false);
	});
});

describe('tokenizeDescription', () => {
	it('handles empty or undefined descriptions gracefully', () => {
		expect(tokenizeDescription('')).toEqual([]);
		expect(tokenizeDescription(undefined)).toEqual([]);
		expect(tokenizeDescription(null)).toEqual([]);
	});

	it('tokenizes plain text, links, and timestamps', () => {
		const raw = 'Mirá https://example.com en 01:23 para más info';
		const tokens = tokenizeDescription(raw);

		expect(tokens.length).toBeGreaterThan(0);
		const linkToken = tokens.find((t) => t.type === 'link');
		expect(linkToken).toBeDefined();
		expect(linkToken?.href).toBe('https://example.com');

		const tsToken = tokens.find((t) => t.type === 'timestamp');
		expect(tsToken).toBeDefined();
		expect(tsToken?.content).toBe('01:23');
		expect(tsToken?.seconds).toBe(83);
	});
});
