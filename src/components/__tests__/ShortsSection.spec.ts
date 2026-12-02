/**
 * @vitest-environment happy-dom
 */
// Pruebas unitarias para la sección colapsable de YouTube Shorts y sus tarjetas verticales.
import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import ShortsSection from '../ShortsSection.vue';
import type { Enlace } from '../../types';

describe('ShortsSection', () => {
	const sampleShorts: Enlace[] = [
		{
			id: 1,
			url: 'https://www.youtube.com/shorts/shortA12345',
			title: 'Short del Carpincho',
			author: 'Canal Carpincho',
			isYouTube: true,
			youtubeId: 'shortA12345',
			isShort: true,
		},
		{
			id: 2,
			url: 'https://www.youtube.com/shorts/shortB67890',
			title: 'Otro Short Copado',
			author: 'Canal Mate',
			isYouTube: true,
			youtubeId: 'shortB67890',
			isShort: true,
		},
	];

	beforeEach(() => {
		const store = new Map<string, string>();
		Object.defineProperty(globalThis, 'localStorage', {
			value: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => store.set(k, String(v)),
				removeItem: (k: string) => store.delete(k),
				clear: () => store.clear(),
			},
			configurable: true,
			writable: true,
		});
	});

	it('renderiza la sección accesible con botón dentro de h2, contador, badge SHORT y aspecto vertical 9:16', () => {
		const wrapper = mount(ShortsSection, {
			props: {
				items: sampleShorts,
				isCompleted: () => false,
				getProgress: () => 0,
				getDisplayTimestamp: () => null,
				shouldSuggestDelete: () => false,
			},
		});

		const section = wrapper.find('section[aria-labelledby="shorts-section-heading"]');
		expect(section.exists()).toBe(true);

		const toggleBtn = wrapper.find('h2 > button#shorts-section-heading[type="button"]');
		expect(toggleBtn.exists()).toBe(true);
		expect(toggleBtn.attributes('aria-expanded')).toBe('true');
		expect(toggleBtn.text()).toContain('YouTube Shorts');
		expect(toggleBtn.text()).toContain('2');

		const content = wrapper.find('#shorts-section-content');
		expect(content.exists()).toBe(true);
		expect(content.attributes('hidden')).toBeUndefined();

		const cards = wrapper.findAll('article');
		expect(cards).toHaveLength(2);
		expect(cards[0].text()).toContain('SHORT');
		expect(cards[0].find('a').classes()).toContain('aspect-[9/16]');
		expect(cards[0].find('img').classes()).toContain('object-cover');
		expect(cards[0].find('img').classes()).toContain('object-center');

		wrapper.unmount();
	});

	it('colapsa y expande guardando estado en localStorage, usa hidden=until-found y responde a beforematch y forceExpanded', async () => {
		const wrapper = mount(ShortsSection, {
			props: {
				items: sampleShorts,
				forceExpanded: false,
				isCompleted: () => false,
				getProgress: () => 0,
				getDisplayTimestamp: () => null,
				shouldSuggestDelete: () => false,
			},
		});

		const toggleBtn = wrapper.find('h2 > button#shorts-section-heading');
		const content = wrapper.find('#shorts-section-content');

		// Al hacer clic colapsa con hidden="until-found" y persiste en localStorage
		await toggleBtn.trigger('click');
		expect(toggleBtn.attributes('aria-expanded')).toBe('false');
		expect(content.attributes('hidden')).toBe('until-found');
		expect(globalThis.localStorage.getItem('carpincho_links_shorts_expanded')).toBe('false');

		// Al dispararse beforematch (Ctrl+F del navegador), se vuelve a expandir
		content.element.dispatchEvent(new Event('beforematch'));
		await wrapper.vm.$nextTick();
		expect(toggleBtn.attributes('aria-expanded')).toBe('true');
		expect(content.attributes('hidden')).toBeUndefined();

		// Volvemos a colapsar y verificamos forceExpanded
		await toggleBtn.trigger('click');
		expect(toggleBtn.attributes('aria-expanded')).toBe('false');
		await wrapper.setProps({ forceExpanded: true });
		expect(toggleBtn.attributes('aria-expanded')).toBe('true');
		expect(content.attributes('hidden')).toBeUndefined();

		wrapper.unmount();
	});

	it('reenvía eventos de acciones de las tarjetas de Shorts', async () => {
		const wrapper = mount(ShortsSection, {
			props: {
				items: [sampleShorts[0]],
				isCompleted: () => false,
				getProgress: () => 100,
				getDisplayTimestamp: () => null,
				shouldSuggestDelete: () => true,
			},
		});

		const deleteBtn = wrapper.find('button[aria-label="Ya terminaste este video. Tocá para borrar."]');
		await deleteBtn.trigger('click');
		expect(wrapper.emitted('delete')).toBeTruthy();
		expect(wrapper.emitted('delete')?.[0]?.[0]).toEqual(sampleShorts[0]);

		const contextBtn = wrapper.find('button[aria-label="Opciones del enlace"]');
		await contextBtn.trigger('click');
		expect(wrapper.emitted('contextMenu')).toBeTruthy();

		await wrapper.find('a[aria-label="Abrir Short del Carpincho"]').trigger('click');
		expect(wrapper.emitted('cardClick')).toBeTruthy();

		wrapper.unmount();
	});

	it('renderiza los Shorts en una sola fila horizontal con botones de paginación', async () => {
		const manyShorts: Enlace[] = Array.from({ length: 8 }, (_, idx) => ({
			id: idx + 1,
			url: `https://www.youtube.com/shorts/short_${idx + 1}`,
			title: `Short #${idx + 1}`,
			author: 'Canal Carpincho',
			isYouTube: true,
			youtubeId: `short_${idx + 1}`,
			isShort: true,
		}));

		const wrapper = mount(ShortsSection, {
			props: {
				items: manyShorts,
				isCompleted: () => false,
				getProgress: () => 0,
				getDisplayTimestamp: () => null,
				shouldSuggestDelete: () => false,
			},
		});

		const track = wrapper.find('.shorts-shelf-track');
		expect(track.exists()).toBe(true);
		expect(track.classes()).toContain('flex');
		expect(track.classes()).toContain('flex-nowrap');
		expect(track.classes()).toContain('overflow-x-auto');

		const prevBtn = wrapper.find('button[aria-label="Shorts anteriores"]');
		const nextBtn = wrapper.find('button[aria-label="Siguientes Shorts"]');
		expect(prevBtn.exists()).toBe(true);
		expect(nextBtn.exists()).toBe(true);

		const trackEl = track.element as HTMLElement;
		let scrollLeftVal = 0;
		Object.defineProperty(trackEl, 'clientWidth', { value: 400, configurable: true });
		Object.defineProperty(trackEl, 'scrollWidth', { value: 1200, configurable: true });
		Object.defineProperty(trackEl, 'scrollLeft', {
			get: () => scrollLeftVal,
			set: (v: number) => {
				scrollLeftVal = v;
			},
			configurable: true,
		});

		const scrollByMock = (opts: ScrollToOptions | number) => {
			if (typeof opts === 'object' && opts !== null && typeof opts.left === 'number') {
				scrollLeftVal = Math.max(0, Math.min(800, scrollLeftVal + opts.left));
			}
		};
		trackEl.scrollBy = scrollByMock as unknown as typeof trackEl.scrollBy;

		window.dispatchEvent(new Event('resize'));
		await wrapper.vm.$nextTick();

		expect(prevBtn.attributes('disabled')).toBeDefined();
		expect(nextBtn.attributes('disabled')).toBeUndefined();

		await nextBtn.trigger('click');
		expect(scrollLeftVal).toBeGreaterThan(0);

		await track.trigger('scroll');
		await new Promise((r) => setTimeout(r, 20));
		await wrapper.vm.$nextTick();
		expect(prevBtn.attributes('disabled')).toBeUndefined();

		await prevBtn.trigger('click');
		expect(scrollLeftVal).toBe(0);

		wrapper.unmount();
	});
});
