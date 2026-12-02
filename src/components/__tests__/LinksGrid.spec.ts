/**
 * @vitest-environment happy-dom
 */
/**
 * LinksGrid.spec.ts — Pruebas para verificar estabilidad del DOM en la grilla de enlaces.
 *
 * Asegura que al ocultar o quitar un enlace de la lista, las tarjetas restantes
 * conserven su instancia de DOM sin desmontarse ni recargar sus carátulas.
 *
 * Uso:
 *   $ npm test src/components/__tests__/LinksGrid.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import LinksGrid from '../LinksGrid.vue';
import type { Enlace } from '../../types';

const makeLink = (id: number): Enlace => ({
	id,
	url: `https://www.youtube.com/watch?v=vid0000000${id}`,
	title: `Video ${id}`,
	isYouTube: true,
	youtubeId: `vid0000000${id}`,
	hasImage: true,
	localImageUrl: `/api/links/${id}/image`,
});

describe('LinksGrid', () => {
	it('preserva los nodos DOM de las tarjetas restantes cuando se quita un enlace', async () => {
		const item1 = makeLink(1);
		const item2 = makeLink(2);
		const item3 = makeLink(3);

		const wrapper = mount(LinksGrid, {
			props: {
				items: [item1, item2, item3],
				maxCols: 4,
				isCompleted: () => false,
				getProgress: () => 0,
				getDisplayTimestamp: () => null,
			},
		});

		await wrapper.vm.$nextTick();

		const articlesBefore = wrapper.findAll('article');
		expect(articlesBefore.length).toBe(3);
		const domNode1 = articlesBefore[0].element;
		const domNode3 = articlesBefore[2].element;

		// Simulamos ocultar el item 2 (nuevo array sin item2)
		await wrapper.setProps({ items: [item1, item3] });
		await wrapper.vm.$nextTick();

		const articlesAfter = wrapper.findAll('article');
		expect(articlesAfter.length).toBe(2);
		expect(articlesAfter[0].element).toBe(domNode1);
		expect(articlesAfter[1].element).toBe(domNode3);

		wrapper.unmount();
	});
});
