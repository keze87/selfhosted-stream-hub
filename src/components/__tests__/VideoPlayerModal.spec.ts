/**
 * @vitest-environment happy-dom
 */
// Test unitario para verificar comportamiento del modal del reproductor y visibilidad de controles
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import VideoPlayerModal from '../VideoPlayerModal.vue';
import type { Enlace } from '../../types';

describe('VideoPlayerModal', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	const sampleItem: Enlace = {
		id: 1,
		url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
		title: 'Video de prueba',
		category: 'Musica',
		description: '',
		currentTime: 0,
		duration: 100,
	};

	it('no altera document.body.style.cursor ni agrega clases cursor-none al ocultar controles por inactividad', async () => {
		const wrapper = mount(VideoPlayerModal, {
			props: {
				activeEmbed: sampleItem,
				playerError: null,
				isSwitchingVideo: false,
				countdownState: { active: false, seconds: 0, totalSeconds: 5, nextItem: null },
				autoplayNext: true,
			},
			attachTo: document.body,
			global: {
				stubs: {
					teleport: true,
					transition: false,
				},
			},
		});

		// Inicialmente el botón de salir debe estar visible
		const closeButton = wrapper.find('button[aria-label="Salir del visor de video (Esc)"]');
		expect(closeButton.exists()).toBe(true);
		expect(closeButton.classes()).toContain('opacity-100');

		// Pasamos 3.5 segundos para disparar el temporizador de inactividad
		vi.advanceTimersByTime(3500);
		await wrapper.vm.$nextTick();

		// El botón de salir se debe haber ocultado
		expect(closeButton.classes()).toContain('opacity-0');

		// Verificamos que no exista clase cursor-none en el contenedor ni en el target
		expect(wrapper.html()).not.toContain('cursor-none');
		expect(document.body.style.cursor).toBe('');

		wrapper.unmount();
	});

	it('muestra el botón Cerrar y borrar link cuando el countdown de autoplay está activo y emite closeAndDelete al hacer clic', async () => {
		const nextItem: Enlace = {
			id: 2,
			url: 'https://www.youtube.com/watch?v=next1234567',
			title: 'Siguiente video de prueba',
		};

		const wrapper = mount(VideoPlayerModal, {
			props: {
				activeEmbed: sampleItem,
				playerError: null,
				isSwitchingVideo: false,
				countdownState: {
					active: true,
					seconds: 8,
					totalSeconds: 10,
					timerId: null,
					nextItem,
				},
				autoplayNext: true,
			},
			attachTo: document.body,
			global: {
				stubs: {
					teleport: true,
					transition: false,
				},
			},
		});

		const buttons = wrapper.findAll('button');
		const closeAndDeleteBtn = buttons.find((btn) => btn.text().includes('Cerrar y borrar link'));

		expect(closeAndDeleteBtn).toBeDefined();
		expect(closeAndDeleteBtn?.attributes('aria-label')).toContain('Cerrar visor y borrar enlace');

		await closeAndDeleteBtn?.trigger('click');

		expect(wrapper.emitted('closeAndDelete')).toHaveLength(1);
		expect(wrapper.emitted('playNextImmediately')).toBeUndefined();
		expect(wrapper.emitted('cancelCountdown')).toBeUndefined();

		wrapper.unmount();
	});
});
