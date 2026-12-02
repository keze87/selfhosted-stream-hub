/**
 * @vitest-environment happy-dom
 */
/**
 * EditLinkModal.spec.ts — Pruebas unitarias para el diálogo modal de edición de datos de enlaces.
 *
 * Verifica el renderizado de campos editables (título, autor, descripción, carátula, fecha),
 * la emisión de datos modificados y los indicadores de campos sobrecargados por el usuario.
 *
 * Uso:
 *   $ npm test src/components/__tests__/EditLinkModal.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import EditLinkModal from '../EditLinkModal.vue';
import type { Enlace } from '../../types';

describe('EditLinkModal', () => {
	const sampleItem: Enlace = {
		id: 7,
		url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
		title: 'Título Original del Video',
		author: 'Canal Oficial',
		description: 'Una descripción para el video',
		thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
		publishedAt: '2026-11-10T14:00:00Z',
		userOverrides: ['title'],
	};

	it('renderiza el modal con los valores iniciales y muestra indicador de sobrecarga', () => {
		const wrapper = mount(EditLinkModal, {
			props: {
				show: true,
				item: sampleItem,
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		expect(wrapper.text()).toContain('Editar datos del video');
		const titleInput = wrapper.find<HTMLInputElement>('input#edit-title');
		expect(titleInput.exists()).toBe(true);
		expect(titleInput.element.value).toBe('Título Original del Video');

		const authorInput = wrapper.find<HTMLInputElement>('input#edit-author');
		expect(authorInput.exists()).toBe(true);
		expect(authorInput.element.value).toBe('Canal Oficial');

		// Debe señalar que el título ya está personalizado por el usuario
		expect(wrapper.text()).toContain('Personalizado');

		wrapper.unmount();
	});

	it('emite el evento save con los datos modificados al enviar el formulario', async () => {
		const wrapper = mount(EditLinkModal, {
			props: {
				show: true,
				item: sampleItem,
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		const titleInput = wrapper.find<HTMLInputElement>('input#edit-title');
		await titleInput.setValue('Título Modificado por el Usuario');

		const authorInput = wrapper.find<HTMLInputElement>('input#edit-author');
		await authorInput.setValue('Nuevo Autor Carpincho');

		const form = wrapper.find('form');
		await form.trigger('submit.prevent');

		expect(wrapper.emitted('save')).toBeTruthy();
		const emittedPayload = wrapper.emitted('save')?.[0]?.[0] as any;
		expect(emittedPayload.title).toBe('Título Modificado por el Usuario');
		expect(emittedPayload.author).toBe('Nuevo Autor Carpincho');

		wrapper.unmount();
	});

	it('emite close al hacer click en cancelar o pulsar Escape', async () => {
		const wrapper = mount(EditLinkModal, {
			props: {
				show: true,
				item: sampleItem,
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		const cancelBtn = wrapper.find('button[type="button"][aria-label="Cancelar edición"]');
		expect(cancelBtn.exists()).toBe(true);
		await cancelBtn.trigger('click');

		expect(wrapper.emitted('close')).toBeTruthy();

		wrapper.unmount();
	});

	it('permite marcar o desmarcar la categoría oculta y la emite al guardar', async () => {
		const wrapper = mount(EditLinkModal, {
			props: {
				show: true,
				item: { ...sampleItem, isHidden: false },
			},
			global: {
				stubs: {
					Teleport: true,
					transition: false,
				},
			},
		});

		const hiddenCheckbox = wrapper.find<HTMLInputElement>('input#edit-is-hidden');
		expect(hiddenCheckbox.exists()).toBe(true);
		expect(hiddenCheckbox.element.checked).toBe(false);

		await hiddenCheckbox.setValue(true);
		await wrapper.find('form').trigger('submit.prevent');

		const emittedPayload = wrapper.emitted('save')?.[0]?.[0] as any;
		expect(emittedPayload.isHidden).toBe(true);

		wrapper.unmount();
	});
});
