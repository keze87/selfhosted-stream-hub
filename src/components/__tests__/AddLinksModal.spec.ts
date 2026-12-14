/**
 * @vitest-environment happy-dom
 */
/**
 * AddLinksModal.spec.ts — Pruebas unitarias para el panel de carga manual y reporte de cambios/fallos.
 */
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import AddLinksModal from '../AddLinksModal.vue';

describe('AddLinksModal.vue', () => {
	it('muestra de forma explícita los enlaces agregados, actualizados con sus cambios y los fallidos con su motivo', () => {
		const wrapper = mount(AddLinksModal, {
			props: {
				show: true,
				modelValue: 'ftp://bad.example/file',
				isSubmitting: false,
				feedback: '1 agregado, 1 actualizado, 1 fallido.',
				feedbackSuccess: false,
				report: {
					created: [
						{
							id: 10,
							url: 'https://www.youtube.com/watch?v=new00000001',
							title: 'Video Nuevo',
						},
					],
					updated: [
						{
							id: 11,
							url: 'https://www.youtube.com/watch?v=upd00000002',
							title: 'Video Ya Guardado',
							changes: ['timestamp (0:00 → 1:30)', 'título'],
							reactivated: false,
						},
					],
					failed: [
						{
							url: 'ftp://bad.example/file',
							reason: 'Protocolo no soportado (ftp); solo se admiten HTTP y HTTPS',
						},
					],
				},
			},
		});

		const text = wrapper.text();
		expect(text).toContain('Agregados (1)');
		expect(text).toContain('Video Nuevo');
		expect(text).toContain('Actualizados (1)');
		expect(text).toContain('Video Ya Guardado');
		expect(text).toContain('timestamp (0:00 → 1:30)');
		expect(text).toContain('Fallidos (1)');
		expect(text).toContain('ftp://bad.example/file');
		expect(text).toContain('Protocolo no soportado');
	});
});
