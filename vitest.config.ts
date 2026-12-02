// Configuración de Vitest para pruebas unitarias de Los Links del Carpincho.
// Restringe la ejecución a `src/` (excluyendo `tests/e2e/`) y preserva el entorno por defecto para composables y utils.
// Uso: npm test
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [vue()],
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	test: {
		include: ['src/**/*.{test,spec}.ts'],
		exclude: ['tests/e2e/**', 'node_modules/**', 'dist/**'],
	},
});
