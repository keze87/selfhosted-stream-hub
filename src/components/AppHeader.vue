<!--
  AppHeader.vue — Cabecera de Los Links del Carpincho con estética inspirada en Las Series del Dr@gón.
  Muestra contador de videos, botón de actualización masiva, filtros, orden y acciones rápidas.
-->
<script setup lang="ts">
	import type { SortOrder, FilterOrigin, BackendStatus } from '../types';

	const searchQuery = defineModel<string>('searchQuery', { required: true });
	const originFilter = defineModel<FilterOrigin>('originFilter', {
		required: true,
	});
	const sortOrder = defineModel<SortOrder>('sortOrder', { required: true });
	const maxCols = defineModel<number>('maxCols', { required: true });
	const autoplayNext = defineModel<boolean>('autoplayNext', { required: true });

	withDefaults(
		defineProps<{
			totalCount?: number;
			filteredCount?: number;
			shortsCount?: number;
			regularCount?: number;
			showAddPanel: boolean;
			isPasting: boolean;
			isRefreshingAll?: boolean;
			backendStatus?: BackendStatus;
			isSyncing?: boolean;
		}>(),
		{
			totalCount: 0,
			filteredCount: 0,
			shortsCount: 0,
			regularCount: 0,
			isRefreshingAll: false,
			backendStatus: 'connected',
			isSyncing: false,
		}
	);

	const emit = defineEmits<{
		(e: 'toggleAddPanel'): void;
		(e: 'addFromClipboard'): void;
		(e: 'clearSearch'): void;
		(e: 'refreshAll'): void;
		(e: 'retrySync'): void;
	}>();
</script>

<template>
	<div class="flex w-full flex-col gap-4">
		<!-- Fila superior: Logo del Carpincho, Contador y Estados de Red -->
		<div class="flex flex-wrap items-center justify-between gap-4">
			<!-- Logo, Título y Badge de Versión estilo Dr@gón -->
			<div class="flex cursor-pointer items-center gap-3 select-none" @click.prevent="emit('clearSearch')">
				<span class="text-3xl transition-transform duration-200 hover:scale-110">🦫</span>
				<div>
					<div class="flex flex-wrap items-center gap-2">
						<h1 class="text-xl font-black tracking-tight text-white md:text-2xl">
							Los links del carpincho
						</h1>

						<!-- Indicador de Sincronización del Servidor -->
						<button
							v-if="backendStatus"
							type="button"
							class="flex cursor-pointer items-center gap-2 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors"
							:class="{
								'border-emerald-500/30 bg-emerald-950/40 text-emerald-300':
									backendStatus === 'connected' && !isSyncing,
								'border-amber-500/30 bg-amber-950/40 text-amber-300':
									backendStatus === 'connecting' || isSyncing,
								'border-red-500/40 bg-red-950/50 text-red-300 hover:bg-red-900/60':
									backendStatus === 'disconnected',
							}"
							:title="
								backendStatus === 'disconnected'
									? 'Sin conexión con el servidor. Tocá para reintentar.'
									: 'Estado de sincronización con el servidor'
							"
							@click="emit('retrySync')"
						>
							<span
								class="h-2 w-2 rounded-full"
								:class="{
									'bg-emerald-400': backendStatus === 'connected' && !isSyncing,
									'animate-pulse bg-amber-400': backendStatus === 'connecting' || isSyncing,
									'bg-red-400': backendStatus === 'disconnected',
								}"
							></span>
							<span v-if="isSyncing">Sincronizando...</span>
							<span v-else-if="backendStatus === 'connected'">OK</span>
							<span v-else-if="backendStatus === 'disconnected'">Desconectado (Reintentar)</span>
							<span v-else>Conectando...</span>
						</button>
					</div>
				</div>
			</div>

			<!-- Acciones del sistema: Contador de videos, Botón Actualizar Todo y Estado de Servidor -->
			<div class="flex flex-wrap items-center gap-2.5 sm:gap-3">
				<!-- Contador de Videos -->
				<div
					class="flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-900/90 px-3 py-1.5 font-mono text-xs font-semibold text-stone-300 shadow-sm backdrop-blur-sm"
					title="Cantidad de enlaces en tu lista"
				>
					<span class="text-amber-400">🎬</span>
					<span v-if="filteredCount !== totalCount">
						<strong class="text-amber-400">{{ filteredCount }}</strong>
						<span class="text-stone-500">/</span>
						{{ totalCount }} videos
					</span>
					<span v-else-if="shortsCount > 0">
						<strong class="text-amber-400">{{ regularCount }}</strong>
						{{ regularCount === 1 ? 'video' : 'videos' }}
						<span class="mx-1 text-stone-500">·</span>
						<strong class="text-rose-400">{{ shortsCount }}</strong>
						{{ shortsCount === 1 ? 'short' : 'shorts' }}
					</span>
					<span v-else>
						<strong class="text-amber-400">{{ totalCount }}</strong>
						{{ totalCount === 1 ? 'video' : 'videos' }}
					</span>
				</div>

				<!-- Botón para actualizar todos los videos -->
				<button
					type="button"
					:disabled="isRefreshingAll"
					class="flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/30 bg-stone-900 px-3 py-1.5 text-xs font-bold text-amber-300 shadow-sm transition-all hover:border-amber-400 hover:bg-stone-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
					:title="
						isRefreshingAll
							? 'Actualizando metadatos y carátulas de todos los videos...'
							: 'Actualizar metadatos y carátulas de todos los enlaces'
					"
					@click="emit('refreshAll')"
				>
					<svg
						class="h-3.5 w-3.5"
						:class="isRefreshingAll ? 'animate-spin text-amber-400' : 'text-amber-400'"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
						/>
					</svg>
					<span>{{ isRefreshingAll ? 'Actualizando todo...' : 'Actualizar todo' }}</span>
				</button>
			</div>
		</div>

		<!-- Fila inferior: Buscador, Filtro, Orden, Columnas, Autoplay y Acciones de Pegado -->
		<div class="flex w-full flex-wrap items-center justify-between gap-2.5">
			<div class="flex w-full flex-1 flex-wrap items-center gap-2.5 md:w-auto">
				<!-- Buscador con estilo Dr@gón -->
				<div class="relative min-w-[200px] flex-1 sm:w-60 sm:flex-initial xl:w-72">
					<input
						v-model="searchQuery"
						type="text"
						placeholder="Buscate alto video o canal, che..."
						aria-label="Buscar enlaces"
						class="w-full rounded-xl border border-stone-700 bg-stone-900 py-1.5 pr-3 pl-9 text-sm font-medium text-stone-200 placeholder-stone-500 transition-colors focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 focus:outline-none"
					/>
					<svg
						class="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
						/>
					</svg>
				</div>

				<!-- Filtro por Origen -->
				<div
					class="flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-200 shadow-sm"
				>
					<label
						for="origin-filter-select"
						class="text-xs font-semibold tracking-wider text-stone-400 uppercase"
					>
						Origen:
					</label>
					<select
						id="origin-filter-select"
						v-model="originFilter"
						aria-label="Filtrar por origen"
						class="cursor-pointer bg-transparent text-sm font-semibold text-amber-400 focus:outline-none"
					>
						<option value="all" class="bg-stone-900 text-stone-200">Todos</option>
						<option value="youtube" class="bg-stone-900 text-stone-200">Solo YouTube</option>
						<option value="video" class="bg-stone-900 text-stone-200">Solo videos</option>
						<option value="shorts" class="bg-stone-900 text-stone-200">Solo Shorts</option>
						<option value="playlist" class="bg-stone-900 text-stone-200">Playlists</option>
						<option value="other" class="bg-stone-900 text-stone-200">Otros sitios</option>
						<option value="hidden" class="bg-stone-900 text-stone-200">Ocultos</option>
					</select>
				</div>

				<!-- Selector de Orden -->
				<div
					class="flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-200 shadow-sm"
				>
					<label
						for="sort-order-select"
						class="text-xs font-semibold tracking-wider text-stone-400 uppercase"
					>
						↕️ Orden:
					</label>
					<select
						id="sort-order-select"
						v-model="sortOrder"
						aria-label="Ordenar enlaces por"
						class="cursor-pointer bg-transparent text-sm font-semibold text-amber-400 focus:outline-none"
					>
						<option value="recent" class="bg-stone-900 text-stone-200">Último visto / actualizado</option>
						<option value="published" class="bg-stone-900 text-stone-200">Fecha de publicación</option>
						<option value="line" class="bg-stone-900 text-stone-200">Por orden de guardado</option>
						<option value="oldest" class="bg-stone-900 text-stone-200">Más antiguos</option>
						<option value="channel" class="bg-stone-900 text-stone-200">Por canal</option>
						<option value="title" class="bg-stone-900 text-stone-200">Por título</option>
					</select>
				</div>

				<!-- Control de Columnas -->
				<div
					class="flex items-center gap-2.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 shadow-sm"
				>
					<label
						for="max-cols-slider"
						class="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-stone-400 uppercase"
					>
						Columnas:
						<span class="min-w-[12px] text-center font-bold text-amber-400">{{ maxCols }}</span>
					</label>
					<input
						id="max-cols-slider"
						v-model.number="maxCols"
						type="range"
						min="1"
						max="6"
						step="1"
						aria-label="Número máximo de columnas"
						class="w-18 cursor-pointer accent-amber-500"
					/>
				</div>
			</div>

			<!-- Botones de Acción: Autoplay, Pegar y Añadir Enlaces -->
			<div class="flex flex-wrap items-center gap-2">
				<!-- Botón Autoplay Continuo -->
				<button
					type="button"
					:title="autoplayNext ? 'Reproducción continua activada' : 'Reproducción continua desactivada'"
					:aria-label="autoplayNext ? 'Desactivar reproducción continua' : 'Activar reproducción continua'"
					:aria-pressed="autoplayNext"
					class="flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all select-none"
					:class="
						autoplayNext
							? 'border-amber-500/50 bg-amber-600/90 text-white shadow-sm hover:bg-amber-500'
							: 'border-stone-700 bg-stone-900 text-stone-300 hover:bg-stone-800'
					"
					@click="autoplayNext = !autoplayNext"
				>
					<svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"
						/>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
						/>
					</svg>
					<span class="hidden sm:inline">Autoplay</span>
				</button>

				<button
					type="button"
					:disabled="isPasting"
					class="flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-md transition-all hover:bg-amber-500 disabled:opacity-50"
					title="Pegar links desde el portapapeles"
					@click="emit('addFromClipboard')"
				>
					<svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
						/>
					</svg>
					<span>{{ isPasting ? 'Pegando...' : 'Pegar' }}</span>
				</button>

				<button
					type="button"
					class="flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 px-3.5 py-1.5 text-xs font-bold text-stone-950 shadow-md shadow-amber-500/10 transition hover:from-amber-400 hover:to-amber-500"
					title="Añadir enlaces manualmente"
					@click="emit('toggleAddPanel')"
				>
					<svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
					</svg>
					<span>Añadir</span>
				</button>
			</div>
		</div>
	</div>
</template>
