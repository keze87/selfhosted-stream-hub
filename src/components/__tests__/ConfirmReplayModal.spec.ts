/**
 * @vitest-environment happy-dom
 */
/**
 * ConfirmReplayModal.spec.ts — Pruebas unitarias para el modal de confirmación de reproducción.
 *
 * Verifica la vista previa del video, las opciones de reproducción y el temporizador
 * de cuenta regresiva (countdown) automático para maratones de autoplay.
 *
 * Uso:
 *   $ npm test src/components/__tests__/ConfirmReplayModal.spec.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import ConfirmReplayModal from '../ConfirmReplayModal.vue';
import type { Enlace } from '../../types';

describe('ConfirmReplayModal', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	const sampleItem: Enlace = {
		id: 42,
		url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
		title: 'Carpincho Bailarín',
		author: 'Canal Carpincho',
		thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
	};

	it('dispara la opción por defecto al agotarse la cuenta regresiva en autoplay', async () => {
		const wrapper = mount(ConfirmReplayModal, {
			props: {
				show: true,
				item: sampleItem,
				progressPercent: 98,
				resumeTimeStr: '3:45',
				countdownSeconds: 5,
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		// Verificamos que se muestre el texto de la cuenta regresiva inicial
		expect(wrapper.text()).toContain('5s');

		// Avanzamos 3 segundos: debe mostrar 2s y no haber emitido todavía
		vi.advanceTimersByTime(3000);
		await wrapper.vm.$nextTick();
		expect(wrapper.text()).toContain('2s');
		expect(wrapper.emitted('choose')).toBeFalsy();

		// Avanzamos los 2 segundos restantes hasta agotar el tiempo
		vi.advanceTimersByTime(2000);
		await wrapper.vm.$nextTick();

		// Al llegar a 0, emite 'choose' con true (desde el principio) para no trabar la maratón
		expect(wrapper.emitted('choose')).toBeTruthy();
		expect(wrapper.emitted('choose')?.[0]).toEqual([true]);

		wrapper.unmount();
	});

	it('cancela la cuenta regresiva si el usuario elije manualmente continuar donde quedó', async () => {
		const wrapper = mount(ConfirmReplayModal, {
			props: {
				show: true,
				item: sampleItem,
				progressPercent: 95,
				resumeTimeStr: '10:20',
				countdownSeconds: 5,
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		// El usuario hace click manual en "Continuar donde quedó"
		const buttons = wrapper.findAll('button');
		const resumeBtn = buttons.find((b) => b.text().includes('Continuar'));
		expect(resumeBtn?.exists()).toBe(true);
		await resumeBtn?.trigger('click');

		expect(wrapper.emitted('choose')?.[0]).toEqual([false]);

		// Avanzamos el tiempo restante y verificamos que no emita una segunda vez
		vi.advanceTimersByTime(6000);
		await wrapper.vm.$nextTick();
		expect(wrapper.emitted('choose')?.length).toBe(1);

		wrapper.unmount();
	});
});
