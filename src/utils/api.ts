/**
 * api.ts — Configuración del cliente API y base URL del backend.
 *
 * Determina el prefijo dinámico según el contexto del path (/url/api o /api)
 * y provee el cliente fuertemente tipado con openapi-fetch.
 */

import createClient from 'openapi-fetch';
import type { paths } from '../types/openapi';

export const getApiBase = (): string => {
	const path = typeof window !== 'undefined' ? window.location.pathname : '';
	if (path === '/url' || path.startsWith('/url/')) {
		return '/url/api';
	}
	return '/api';
};

export const API_BASE = getApiBase();

/** Cliente API fuertemente tipado utilizando el esquema OpenAPI generado */
export const apiClient = createClient<paths>({ baseUrl: API_BASE });
