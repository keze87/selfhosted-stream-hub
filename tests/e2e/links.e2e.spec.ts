// Pruebas end-to-end reales para Los Links del Carpincho ejecutadas con Playwright.
// Verifican la sección colapsable de YouTube Shorts, alta/edición/posición, borrado lógico + restauración,
// autoplay aislado por sección y la acción "Cerrar y borrar link" contra FastAPI + SQLite temporal.
// Uso: npm run test:e2e
import { expect, type APIRequestContext, type Page, test } from '@playwright/test';

interface CarpinchoTestYTBridge {
	videoId: string | null;
	loadedVideoIds: string[];
	emitEnded: () => void;
}

declare global {
	interface Window {
		__carpinchoTestYT?: CarpinchoTestYTBridge;
	}
}

const VALID_THUMB_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
  <rect width="320" height="180" fill="#292524"/>
  <text x="160" y="96" fill="#f59e0b" font-size="22" text-anchor="middle" font-family="sans-serif">Carpincho</text>
</svg>`;

const YOUTUBE_API_STUB_SCRIPT = `
(() => {
  const loadedIds = [];
  window.YT = {
    Player: class FakeYTPlayer {
      constructor(elementId, config) {
        this._elementId = elementId;
        this._config = config || {};
        this._videoId = this._config.videoId || null;
        this._currentTime = this._config.playerVars?.start || 0;
        this._duration = 180;
        if (this._videoId) loadedIds.push(this._videoId);

        if (elementId === 'yt-player-target') {
          window.__carpinchoTestYT = {
            get videoId() {
              return this._player._videoId;
            },
            get loadedVideoIds() {
              return [...loadedIds];
            },
            _player: this,
            emitEnded: () => {
              this._currentTime = this._duration;
              this._config.events?.onStateChange?.({ data: 0, target: this });
            },
          };
        }

        setTimeout(() => {
          this._config.events?.onReady?.({ target: this });
          this._config.events?.onStateChange?.({ data: 1, target: this });
        }, 15);
      }

      loadVideoById(opts) {
        this._videoId = typeof opts === 'string' ? opts : opts?.videoId || null;
        this._currentTime = typeof opts === 'object' && opts?.startSeconds ? opts.startSeconds : 0;
        if (this._videoId) loadedIds.push(this._videoId);
        setTimeout(() => {
          this._config.events?.onStateChange?.({ data: 1, target: this });
        }, 15);
      }

      seekTo(sec) {
        this._currentTime = Number(sec) || 0;
      }

      getCurrentTime() {
        return this._currentTime;
      }

      getDuration() {
        return this._duration;
      }

      setPlaybackQuality() {}
      playVideo() {
        this._config.events?.onStateChange?.({ data: 1, target: this });
      }
      mute() {}
      destroy() {}
    },
  };
  if (typeof window.onYouTubeIframeAPIReady === 'function') {
    window.onYouTubeIframeAPIReady();
  }
})();
`;

async function resetBackend(request: APIRequestContext): Promise<void> {
	const res = await request.post('/api/test/reset');
	expect(res.ok()).toBe(true);
}

async function seedLink(
	request: APIRequestContext,
	payload: {
		url: string;
		title?: string;
		author?: string;
		description?: string;
	}
): Promise<Record<string, any>> {
	const res = await request.post('/api/links', { data: payload });
	expect(res.ok()).toBe(true);
	const data = await res.json();
	expect(data.success).toBe(true);
	return data.added[0];
}

async function stubExternalNetwork(page: Page): Promise<void> {
	await page.route('https://www.youtube.com/iframe_api', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/javascript; charset=utf-8',
			body: YOUTUBE_API_STUB_SCRIPT,
		});
	});

	await page.route('https://i.ytimg.com/**', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'image/svg+xml',
			body: VALID_THUMB_SVG,
		});
	});

	await page.route('https://www.google.com/s2/favicons**', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'image/svg+xml',
			body: VALID_THUMB_SVG,
		});
	});

	await page.route('https://www.youtube.com/oembed**', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				title: 'Video Stub oEmbed',
				author_name: 'Canal Stub',
				author_url: 'https://www.youtube.com/@CanalStub',
				thumbnail_url: 'https://i.ytimg.com/vi/stub/hqdefault.jpg',
			}),
		});
	});

	await page.route('https://noembed.com/**', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				title: 'Enlace Stub Noembed',
				author_name: 'Sitio Stub',
				thumbnail_url: 'https://i.ytimg.com/vi/noembed/hqdefault.jpg',
			}),
		});
	});
}

test.describe('Los Links del Carpincho — Flujo E2E completo en navegador', () => {
	test.beforeEach(async ({ page, request }) => {
		await resetBackend(request);
		await stubExternalNetwork(page);
	});

	test('separa YouTube Shorts en su sección colapsable persistente, filtra por tipo y busca sin estado vacío falso', async ({
		page,
		request,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await seedLink(request, {
			url: 'https://www.youtube.com/watch?v=longE2E0001',
			title: 'Documental Carpincho Largo 1',
			author: 'Canal Naturaleza',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/watch?v=longE2E0002',
			title: 'Recital Acústico Largo 2',
			author: 'Canal Música',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/shorts/shortE2E001',
			title: 'Short Mateando en el Río',
			author: 'Shorts Criollos',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/shorts/shortE2E002',
			title: 'Short Truco de Guitarra',
			author: 'Shorts Música',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/playlist?list=PLe2eTest0001',
			title: 'Playlist Mix del Carpincho',
			author: 'Canal Mix',
		});
		await seedLink(request, {
			url: 'https://example.com/guia-carpincho',
			title: 'Guía Externa Carpincho',
		});

		await page.goto('/');

		// Contador en cabecera con desglose videos · shorts
		const counterBadge = page.locator('[title="Cantidad de enlaces en tu lista"]');
		await expect(counterBadge).toContainText('4 videos');
		await expect(counterBadge).toContainText('2 shorts');

		const shortsSection = page.locator('section[aria-labelledby="shorts-section-heading"]');
		const regularSection = page.locator('section[aria-labelledby="regular-links-heading"]');
		await expect(shortsSection).toBeVisible();
		await expect(regularSection).toBeVisible();

		// La sección de Shorts aparece arriba de la sección principal de videos y enlaces
		const shortsBox = await shortsSection.boundingBox();
		const regularBox = await regularSection.boundingBox();
		expect(shortsBox?.y ?? 9999).toBeLessThan(regularBox?.y ?? 0);

		// Tarjetas de Shorts muestran badge SHORT y relación vertical 9:16
		const shortCards = shortsSection.locator('article');
		await expect(shortCards).toHaveCount(2);
		await expect(shortCards.first()).toContainText('SHORT');
		await expect(shortCards.first().locator('a').first()).toHaveClass(/aspect-\[9\/16\]/);

		const regularCards = regularSection.locator('article');
		await expect(regularCards).toHaveCount(4);

		// Colapsar sección Shorts y confirmar persistencia en localStorage tras recarga
		const toggleBtn = page.locator('button#shorts-section-heading');
		const shortsContent = page.locator('#shorts-section-content');
		await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
		await toggleBtn.click();
		await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
		await expect(shortsContent).toHaveAttribute('hidden', 'until-found');

		await page.reload();
		await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
		await expect(shortsContent).toHaveAttribute('hidden', 'until-found');

		// Filtro "Solo Shorts" auto-expande la sección, actualiza ?tipo=shorts y no muestra estado vacío
		const originSelect = page.locator('#origin-filter-select');
		await originSelect.selectOption('shorts');
		await expect(page).toHaveURL(/tipo=shorts/);
		await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
		await expect(shortsSection.locator('article')).toHaveCount(2);
		await expect(regularSection).toHaveCount(0);
		await expect(page.getByText('No se encontraron enlaces con los filtros aplicados.')).toHaveCount(0);

		// Filtro "Solo videos" oculta la sección Shorts y deja únicamente los 2 videos largos
		await originSelect.selectOption('video');
		await expect(shortsSection).toHaveCount(0);
		await expect(regularSection.locator('article')).toHaveCount(2);

		// Volver a Todos y usar el buscador
		await originSelect.selectOption('all');
		const searchInput = page.locator('input[aria-label="Buscar enlaces"]');
		await searchInput.fill('Mateando');
		await expect(shortsSection.locator('article')).toHaveCount(1);
		await expect(shortsSection).toContainText('Short Mateando en el Río');
		await expect(regularSection).toHaveCount(0);

		// Búsqueda sin coincidencias muestra el estado vacío unificado
		await searchInput.fill('zzznomatch999');
		await expect(page.getByText('No se encontraron enlaces con los filtros aplicados.')).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test('muestra los Shorts en una sola fila horizontal y pagina con botones prev/next', async ({ page, request }) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const bulkShorts = Array.from({ length: 8 }, (_, idx) => ({
			url: `https://www.youtube.com/shorts/shortRowE2E${idx + 1}`,
			title: `Short Fila #${idx + 1}`,
			author: 'Carpincho Shorts',
		}));
		for (const item of bulkShorts) {
			await seedLink(request, item);
		}

		await page.goto('/');

		const shortsSection = page.locator('section[aria-labelledby="shorts-section-heading"]');
		const track = shortsSection.locator('.shorts-shelf-track');
		const cards = shortsSection.locator('article');
		await expect(cards).toHaveCount(8);

		// Todas las tarjetas comparten la misma coordenada Y (una sola fila)
		const firstBox = await cards.nth(0).boundingBox();
		const lastBox = await cards.nth(7).boundingBox();
		expect(firstBox).not.toBeNull();
		expect(lastBox).not.toBeNull();
		expect(Math.abs((firstBox?.y ?? 0) - (lastBox?.y ?? 999))).toBeLessThan(2);

		const prevBtn = shortsSection.locator('button[aria-label="Shorts anteriores"]');
		const nextBtn = shortsSection.locator('button[aria-label="Siguientes Shorts"]');
		await expect(prevBtn).toBeDisabled();
		await expect(nextBtn).toBeEnabled();

		await nextBtn.click();
		await expect.poll(async () => track.evaluate((el) => el.scrollLeft), { timeout: 5_000 }).toBeGreaterThan(100);
		await expect(prevBtn).toBeEnabled();

		await prevBtn.click();
		await expect.poll(async () => track.evaluate((el) => el.scrollLeft), { timeout: 5_000 }).toBeLessThan(20);

		expect(pageErrors).toEqual([]);
	});

	test('permite agregar manualmente, editar metadatos, fijar posición, borrar lógicamente, restaurar y reactivar sin duplicados', async ({
		page,
		request,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.goto('/');

		// Alta manual combinada (1 video largo + 1 Short)
		await page.locator('button[title="Añadir enlaces manualmente"]').click();
		const textarea = page.locator('textarea');
		await textarea.fill('https://www.youtube.com/watch?v=manualE2E01\nhttps://www.youtube.com/shorts/shortManE2E1');
		await page.getByRole('button', { name: 'Guardar enlaces' }).click();

		const shortsSection = page.locator('section[aria-labelledby="shorts-section-heading"]');
		const regularSection = page.locator('section[aria-labelledby="regular-links-heading"]');
		await expect(regularSection.locator('article')).toHaveCount(1);
		await expect(shortsSection.locator('article')).toHaveCount(1);

		await page.reload();
		await expect(regularSection.locator('article')).toHaveCount(1);
		await expect(shortsSection.locator('article')).toHaveCount(1);

		// Editar metadatos del video largo desde menú contextual
		const regularCard = regularSection.locator('article').first();
		await regularCard.locator('button[aria-label="Opciones del enlace"]').click();
		await page.getByRole('button', { name: /Editar datos del video/ }).click();

		const editDialog = page.getByRole('dialog', { name: 'Editar datos del enlace' });
		await expect(editDialog).toBeVisible();
		await editDialog.locator('#edit-title').fill('Título Editado E2E');
		await editDialog.locator('#edit-author').fill('Carpincho E2E');
		await editDialog.getByRole('button', { name: /Guardar cambios/ }).click();

		await page.reload();
		const editedCard = regularSection.locator('article', { hasText: 'Título Editado E2E' });
		await expect(editedCard).toBeVisible();
		await expect(editedCard).toContainText('Carpincho E2E');

		// Definir posición de reproducción (1:30)
		await editedCard.locator('button[aria-label="Opciones del enlace"]').click();
		await page.getByRole('button', { name: /Definir posición/ }).click();

		const posDialog = page.getByRole('dialog', { name: 'Definir posición de reproducción' });
		await expect(posDialog).toBeVisible();
		await posDialog.locator('input[placeholder="mm:ss o segundos"]').fill('1:30');
		await posDialog.getByRole('button', { name: 'Guardar', exact: true }).click();

		await expect(editedCard).toContainText('desde 1:30');
		await page.reload();
		await expect(regularSection.locator('article', { hasText: 'Título Editado E2E' })).toContainText('desde 1:30');

		// Borrado lógico con doble confirmación desde menú contextual
		await regularSection
			.locator('article', { hasText: 'Título Editado E2E' })
			.locator('button[aria-label="Opciones del enlace"]')
			.click();
		await page
			.getByRole('menu')
			.getByRole('button', { name: /Eliminar enlace/ })
			.click();
		await page
			.getByRole('menu')
			.getByRole('button', { name: /Confirmar eliminación/ })
			.click();

		await expect(regularSection).toHaveCount(0);
		await page.reload();
		await expect(regularSection).toHaveCount(0);
		await expect(shortsSection.locator('article')).toHaveCount(1);

		// Verificar borrado lógico en SQLite vía API (/api/links vs /api/links/deleted)
		const activeRes = await request.get('/api/links');
		const activeItems = (await activeRes.json()) as Array<{ id: number; url: string }>;
		expect(activeItems.some((item) => item.url.includes('manualE2E01'))).toBe(false);

		const deletedRes = await request.get('/api/links/deleted');
		const deletedItems = (await deletedRes.json()) as Array<{
			id: number;
			url: string;
			deleted_at: string | null;
		}>;
		const deletedTarget = deletedItems.find((item) => item.url.includes('manualE2E01'));
		expect(deletedTarget).toBeDefined();
		expect(deletedTarget?.deleted_at).not.toBeNull();

		// Restaurar enlace y comprobar que vuelve a la UI
		const restoreRes = await request.post(`/api/links/${deletedTarget!.id}/restore`);
		expect(restoreRes.ok()).toBe(true);

		await page.reload();
		await expect(regularSection.locator('article', { hasText: 'Título Editado E2E' })).toBeVisible();

		// Volver a borrarlo lógicamente y re-agregar la misma URL: debe reactivar sin duplicados
		await regularSection
			.locator('article', { hasText: 'Título Editado E2E' })
			.locator('button[aria-label="Opciones del enlace"]')
			.click();
		await page
			.getByRole('menu')
			.getByRole('button', { name: /Eliminar enlace/ })
			.click();
		await page
			.getByRole('menu')
			.getByRole('button', { name: /Confirmar eliminación/ })
			.click();
		await expect(regularSection).toHaveCount(0);

		await page.locator('button[title="Añadir enlaces manualmente"]').click();
		await page.locator('textarea').fill('https://www.youtube.com/watch?v=manualE2E01');
		await page.getByRole('button', { name: 'Guardar enlaces' }).click();

		await expect(regularSection.locator('article', { hasText: 'Título Editado E2E' })).toBeVisible();

		const allRowsRes = await request.get('/api/links', { params: { include_deleted: 'true' } });
		const allRows = (await allRowsRes.json()) as Array<{ url: string }>;
		const matchingRows = allRows.filter((row) => row.url.includes('manualE2E01'));
		expect(matchingRows).toHaveLength(1);

		expect(pageErrors).toEqual([]);
	});

	test('mantiene autoplay aislado por sección y permite cerrar y borrar link al finalizar un video', async ({
		page,
		request,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await seedLink(request, {
			url: 'https://www.youtube.com/watch?v=vidAutoB002',
			title: 'Video Largo B',
			author: 'Canal Largo',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/watch?v=vidAutoA001',
			title: 'Video Largo A',
			author: 'Canal Largo',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/shorts/shortAutoB2',
			title: 'Short B',
			author: 'Canal Shorts',
		});
		await seedLink(request, {
			url: 'https://www.youtube.com/shorts/shortAutoA1',
			title: 'Short A',
			author: 'Canal Shorts',
		});

		await page.goto('/');

		// Confirmar que las tarjetas e imágenes están montadas en la vista de biblioteca
		await expect(page.locator('main article img').first()).toBeVisible();

		// Abrir Video Largo A en su propia vista de reproductor y descargar todas las imágenes de tarjetas
		await page.locator('a[aria-label="Abrir Video Largo A"]').click();
		const playerDialog = page.getByRole('dialog', { name: 'Video Largo A' });
		await expect(playerDialog).toBeVisible();
		await expect(page.locator('main')).toHaveCount(0);
		await expect(page.locator('article img')).toHaveCount(0);
		await expect.poll(async () => page.evaluate(() => window.__carpinchoTestYT?.videoId)).toBe('vidAutoA001');

		// Simular fin de reproducción: el autoplay debe proponer Video Largo B (nunca un Short)
		await page.evaluate(() => window.__carpinchoTestYT?.emitEnded());
		const countdownBanner = playerDialog.getByRole('status');
		await expect(countdownBanner).toBeVisible();
		await expect(countdownBanner).toContainText('Siguiente video en');
		await expect(countdownBanner).toContainText('Video Largo B');
		await expect(countdownBanner).not.toContainText('Short');

		// Hacer clic en "Cerrar y borrar link": cierra el modal y borra lógicamente Video Largo A
		await countdownBanner.getByRole('button', { name: /Cerrar visor y borrar enlace/ }).click();
		await expect(playerDialog).toHaveCount(0);

		const regularSection = page.locator('section[aria-labelledby="regular-links-heading"]');
		await expect(regularSection).not.toContainText('Video Largo A');
		await expect(regularSection).toContainText('Video Largo B');

		await page.reload();
		await expect(regularSection).not.toContainText('Video Largo A');
		await expect(regularSection).toContainText('Video Largo B');

		const deletedRes = await request.get('/api/links/deleted');
		const deletedItems = (await deletedRes.json()) as Array<{ url: string }>;
		expect(deletedItems.some((item) => item.url.includes('vidAutoA001'))).toBe(true);

		// Ahora abrir Short A: su autoplay debe proponer Short B (sin saltar a Video Largo B)
		await page.locator('a[aria-label="Abrir Short A"]').click();
		const shortDialog = page.getByRole('dialog', { name: 'Short A' });
		await expect(shortDialog).toBeVisible();
		await expect.poll(async () => page.evaluate(() => window.__carpinchoTestYT?.videoId)).toBe('shortAutoA1');

		await page.evaluate(() => window.__carpinchoTestYT?.emitEnded());
		const shortCountdown = shortDialog.getByRole('status');
		await expect(shortCountdown).toBeVisible();
		await expect(shortCountdown).toContainText('Short B');
		await expect(shortCountdown).not.toContainText('Video Largo B');

		// Avanzar con "Reproducir ahora" y validar carga del siguiente Short
		await shortCountdown.getByRole('button', { name: 'Reproducir siguiente video ahora' }).click();
		await expect.poll(async () => page.evaluate(() => window.__carpinchoTestYT?.videoId)).toBe('shortAutoB2');

		// Cerrar el visor limpiamente
		await page.getByRole('button', { name: 'Salir del visor de video (Esc)' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});
});
