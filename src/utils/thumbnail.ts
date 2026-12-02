/**
 * thumbnail.ts — Estrategia de resolución progresiva de miniaturas de YouTube e imágenes locales.
 *
 * Separación explícita de orígenes:
 * - localImageUrl: Imagen local almacenada en SQLite (`/links/{id}/image?v=...`)
 * - Pasos remotos de YouTube (0..3): maxresdefault.jpg -> hqdefault.jpg -> mqdefault.jpg -> default.jpg
 * - noembedThumbnail: Miniatura alternativa de oEmbed / noembed
 * - originalThumbnail: Miniatura original persistida en base de datos (`thumbnail_url`)
 * - thumbnailUrl: URL efectiva visualizada por la tarjeta
 */

export const YOUTUBE_THUMB_RESOLUTIONS = [
	'maxresdefault.jpg',
	'hqdefault.jpg',
	'mqdefault.jpg',
	'default.jpg',
] as const;

export interface ThumbnailCandidateItem {
	id?: number;
	url?: string;
	youtubeId?: string | null;
	hasImage?: boolean;
	updatedAt?: string;
	localImageUrl?: string | null;
	originalThumbnail?: string | null;
	thumbnailUrl?: string | null;
	noembedThumbnail?: string | null;
	thumbStep?: number;
}

export function getLocalImageUrl(item: ThumbnailCandidateItem, apiBase = ''): string | null {
	if (item.localImageUrl) return item.localImageUrl;
	if (item.hasImage && item.id) {
		const cacheBust = item.updatedAt ? encodeURIComponent(item.updatedAt) : '1';
		return `${apiBase}/links/${item.id}/image?v=${cacheBust}`;
	}
	return null;
}

export function getYoutubeThumbnailByStep(youtubeId: string, step: number): string | null {
	if (!youtubeId || step < 0 || step >= YOUTUBE_THUMB_RESOLUTIONS.length) {
		return null;
	}
	return `https://i.ytimg.com/vi/${youtubeId}/${YOUTUBE_THUMB_RESOLUTIONS[step]}`;
}

export function getInitialThumbnail(item: ThumbnailCandidateItem, apiBase = ''): string | null {
	// 1. Priorizar imagen local guardada en el backend si existe y es válida
	const localUrl = getLocalImageUrl(item, apiBase);
	if (localUrl) {
		return localUrl;
	}

	// 2. Si es video de YouTube, arrancar resolución progresiva en paso 0 (maxresdefault)
	if (item.youtubeId) {
		const step = item.thumbStep ?? 0;
		const ytUrl = getYoutubeThumbnailByStep(item.youtubeId, step);
		if (ytUrl) return ytUrl;
	}

	// 3. Miniatura alternativa proveniente de oEmbed
	if (item.noembedThumbnail) {
		return item.noembedThumbnail;
	}

	// 4. Miniatura original de los metadatos persistidos en SQLite
	if (item.originalThumbnail) {
		return item.originalThumbnail;
	}

	// 5. Fallback a thumbnailUrl actual si no está vacía
	if (item.thumbnailUrl) {
		return item.thumbnailUrl;
	}

	return null;
}

export function getNextThumbnailFallback(
	item: ThumbnailCandidateItem,
	currentStep: number,
	failedLocalImage = false
): { nextUrl: string | null; nextStep: number } {
	// Si la imagen local falló, recuperar mediante la cadena remota de YouTube arrancando en paso 0 (maxresdefault)
	if (failedLocalImage) {
		if (item.youtubeId) {
			return {
				nextUrl: getYoutubeThumbnailByStep(item.youtubeId, 0),
				nextStep: 0,
			};
		}
		if (item.noembedThumbnail) {
			return { nextUrl: item.noembedThumbnail, nextStep: 4 };
		}
		if (item.originalThumbnail && !item.originalThumbnail.includes('/image')) {
			return { nextUrl: item.originalThumbnail, nextStep: 5 };
		}
		return { nextUrl: null, nextStep: 6 };
	}

	// Cadena progresiva estándar para YouTube:
	// 0: maxresdefault -> 1: hqdefault -> 2: mqdefault -> 3: default -> 4: noembed -> 5: original -> 6: null
	if (item.youtubeId) {
		const nextStep = currentStep + 1;
		if (nextStep < YOUTUBE_THUMB_RESOLUTIONS.length) {
			return {
				nextUrl: getYoutubeThumbnailByStep(item.youtubeId, nextStep),
				nextStep,
			};
		}

		const candidates: { url: string; step: number }[] = [];
		const currentYtDefault = getYoutubeThumbnailByStep(item.youtubeId, 3);

		if (item.noembedThumbnail && item.noembedThumbnail !== currentYtDefault) {
			candidates.push({ url: item.noembedThumbnail, step: 4 });
		}
		if (
			item.originalThumbnail &&
			!item.originalThumbnail.includes('/image') &&
			item.originalThumbnail !== item.noembedThumbnail &&
			!YOUTUBE_THUMB_RESOLUTIONS.some((res) => item.originalThumbnail?.endsWith(`/${res}`))
		) {
			candidates.push({ url: item.originalThumbnail, step: 5 });
		}

		for (const candidate of candidates) {
			if (candidate.step >= nextStep) {
				return { nextUrl: candidate.url, nextStep: candidate.step };
			}
		}

		return { nextUrl: null, nextStep: 6 };
	}

	// Enlaces que no son de YouTube: probar noembedThumbnail -> originalThumbnail -> null
	if (currentStep < 4 && item.noembedThumbnail) {
		return { nextUrl: item.noembedThumbnail, nextStep: 4 };
	}
	if (currentStep < 5 && item.originalThumbnail && item.originalThumbnail !== item.noembedThumbnail) {
		return { nextUrl: item.originalThumbnail, nextStep: 5 };
	}

	return { nextUrl: null, nextStep: 6 };
}

/**
 * Detecta si una imagen cargada es el placeholder gris de 120x90 que devuelve YouTube cuando falta la miniatura.
 *
 * Distinción fundamental:
 * - Pasos 0 (`maxresdefault.jpg`), 1 (`hqdefault.jpg`) y 2 (`mqdefault.jpg`) devuelven un placeholder gris de 120px.
 * - Paso 3 (`default.jpg`) tiene una resolución nativa legítima de 120x90: ¡NUNCA debe descartarse por la regla de 120px!
 * - Imágenes locales (`/links/{id}/image`) y miniaturas externas jamás se descartan con esta regla.
 */
export function isPlaceholderThumbnail(naturalWidth: number, currentUrl: string | null, currentStep?: number): boolean {
	if (!currentUrl || naturalWidth <= 0) return false;

	// Nunca tratar imágenes locales de la base de datos como placeholders de YouTube
	if (currentUrl.includes('/links/') && currentUrl.includes('/image')) {
		return false;
	}

	// Únicamente los servidores de miniaturas de YouTube sirven este placeholder
	const isYoutubeThumbHost = currentUrl.includes('ytimg.com/vi/') || currentUrl.includes('img.youtube.com/vi/');
	if (!isYoutubeThumbHost) {
		return false;
	}

	// Paso 3 (default.jpg) mide legítimamente 120x90: ¡no descartar jamás!
	if (currentStep !== undefined && currentStep >= 3) {
		return false;
	}
	if (/\/default\.jpg(?:$|\?)/i.test(currentUrl)) {
		return false;
	}

	// En pasos 0 (maxresdefault), 1 (hqdefault) o 2 (mqdefault), 120px de ancho indica placeholder gris
	if (
		/\/(maxresdefault|hqdefault|mqdefault|sddefault)\.jpg(?:$|\?)/i.test(currentUrl) ||
		(currentStep !== undefined && currentStep < 3)
	) {
		return naturalWidth === 120;
	}

	return false;
}
