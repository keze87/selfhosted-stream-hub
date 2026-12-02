/**
 * vite.config.ts — Configuración del bundler Vite para Los Links del Carpincho.
 * Configura plugins de Vue, Tailwind CSS v4, proxy de API local y compilación hacia `dist/`.
 */

import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const apiPort = process.env.LINKS_PORT || process.env.PORT || '17292';

export default defineConfig({
	base: './',
	plugins: [vue(), tailwindcss()],
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	server: {
		host: true,
		port: 17293,
		proxy: {
			'/api': {
				target: `http://127.0.0.1:${apiPort}`,
				changeOrigin: true,
			},
			'/progress': {
				target: `http://127.0.0.1:${apiPort}`,
				changeOrigin: true,
			},
			'/url/api': {
				target: `http://127.0.0.1:${apiPort}`,
				changeOrigin: true,
			},
		},
	},
	build: {
		outDir: 'dist',
		emptyOutDir: true,
	},
});
