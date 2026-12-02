// Configuración de Playwright para pruebas end-to-end aisladas de Los Links del Carpincho.
// Levanta un servidor FastAPI con base SQLite temporal y Vite dev server dedicado sin tocar `../DB/links.db`.
// Uso: npm run test:e2e
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

const e2eTmpDir = process.env.LINKS_E2E_TMP_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'links-e2e-'));
process.env.LINKS_E2E_TMP_DIR = e2eTmpDir;

function resolveBrowserExecutable(): { executablePath?: string; channel?: string } {
	const chromePath = process.env.CHROME_PATH?.trim();
	if (chromePath) return { executablePath: chromePath };

	const chromeChannel = process.env.CHROME_CHANNEL?.trim();
	if (chromeChannel) return { channel: chromeChannel };

	try {
		const bundled = chromium.executablePath();
		if (bundled && fs.existsSync(bundled)) {
			return {};
		}
	} catch {
		// Sin binario empaquetado de Playwright; probamos binarios instalados en el sistema.
	}

	const systemBinary = [
		'/usr/bin/google-chrome-stable',
		'/usr/sbin/google-chrome-stable',
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
	].find((p) => fs.existsSync(p));
	return systemBinary ? { executablePath: systemBinary } : {};
}

const browserConfig = resolveBrowserExecutable();

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: 0,
	timeout: 60000,
	use: {
		baseURL: 'http://127.0.0.1:4175',
		headless: true,
		launchOptions: {
			...browserConfig,
			args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
		},
		trace: 'retain-on-failure',
	},
	webServer: [
		{
			command: 'python3 main.py',
			url: 'http://127.0.0.1:8099/api/health',
			reuseExistingServer: false,
			timeout: 30000,
			env: {
				...process.env,
				HOST: '127.0.0.1',
				PORT: '8099',
				LINKS_DB_PATH: path.join(e2eTmpDir, 'links-e2e.db'),
				LINKS_DISABLE_SEED: '1',
				LINKS_DISABLE_AUTO_SYNC: '1',
				LINKS_DISABLE_EXTERNAL_FETCH: '1',
				LINKS_ENABLE_TEST_ROUTES: '1',
			},
		},
		{
			command: 'npm run dev -- --host 127.0.0.1 --port 4175 --strictPort',
			url: 'http://127.0.0.1:4175',
			reuseExistingServer: false,
			timeout: 60000,
			env: {
				...process.env,
				LINKS_PORT: '8099',
			},
		},
	],
});
