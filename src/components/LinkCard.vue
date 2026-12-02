<!--
  LinkCard.vue — Tarjeta visual representativa de cada enlace guardado.
  Muestra miniatura progresiva, progreso de reproducción, descripción expandible,
  timestamps interactivos y acciones contextuales para el usuario.
-->
<script setup lang="ts">
	import { ref, watch, computed, onBeforeUnmount } from 'vue';
	import type { Enlace } from '../types';
	import {
		getDomain,
		getFaviconUrl,
		formatPublishedDate,
		isYouTubePlaceholderDescription,
		tokenizeDescription,
		type DescriptionToken,
	} from '../utils/url';
	import { getInitialThumbnail, getNextThumbnailFallback, isPlaceholderThumbnail } from '../utils/thumbnail';

	const props = withDefaults(
		defineProps<{
			enlace: Enlace;
			isCompleted: boolean;
			progressPercent: number;
			displayTimestamp: string | null;
			shouldSuggestDelete?: boolean;
			shortLayout?: boolean;
		}>(),
		{
			shouldSuggestDelete: false,
			shortLayout: false,
		}
	);

	const emit = defineEmits<{
		(e: 'click', item: Enlace, event: MouseEvent): void;
		(e: 'delete', item: Enlace): void;
		(e: 'cancelDelete', item: Enlace): void;
		(e: 'ensureNoembed', item: Enlace): void;
		(e: 'toggleDescription', item: Enlace, expanded: boolean): void;
		(e: 'openPositionModal', item: Enlace): void;
		(e: 'contextMenu', item: Enlace, event: MouseEvent | TouchEvent): void;
		(e: 'copyUrl', url: string): void;
		(e: 'seekTimestamp', item: Enlace, seconds: number, timeStr: string): void;
		(e: 'updateThumbState', item: Enlace, step: number, url: string | null): void;
	}>();

	// Manejo de carátulas y selección progresiva
	const thumbStep = ref(props.enlace.thumbStep || 0);
	const currentThumbnailUrl = ref<string | null>(getInitialThumbnail(props.enlace));
	const isDescriptionExpanded = ref(Boolean(props.enlace.showDescription));
	const faviconFailed = ref(Boolean(props.enlace.faviconFailed));

	// Notificar actualización de estado de thumbnail al padre
	watch([thumbStep, currentThumbnailUrl], ([step, url]) => {
		emit('updateThumbState', props.enlace, step, url);
	});

	const descriptionTokens = computed<DescriptionToken[]>(() => {
		return tokenizeDescription(props.enlace.description);
	});

	const setDescriptionExpanded = (val: boolean) => {
		isDescriptionExpanded.value = val;
		emit('toggleDescription', props.enlace, val);
	};

	const formattedPublishedDate = computed(() => formatPublishedDate(props.enlace.publishedAt));

	// Validar que la descripción sea un texto genuino y no un placeholder genérico de YouTube
	const hasValidDescription = computed(() => {
		return Boolean(props.enlace.description && !isYouTubePlaceholderDescription(props.enlace.description));
	});

	watch(
		() => [props.enlace.thumbnailUrl, props.enlace.localImageUrl, props.enlace.hasImage, props.enlace.id] as const,
		([nextThumb, nextLocal, nextHasImage, nextId], [prevThumb, prevLocal, prevHasImage, prevId]) => {
			if (nextId !== prevId) {
				thumbStep.value = props.enlace.thumbStep || 0;
				currentThumbnailUrl.value = getInitialThumbnail(props.enlace);
				return;
			}
			// Solo reiniciamos el fallback si cambió a una carátula nueva (evita bucle al limpiar hasImage/localImageUrl)
			const gainedLocal = Boolean(nextLocal && nextLocal !== prevLocal) || Boolean(nextHasImage && !prevHasImage);
			const changedCustomThumb = nextThumb !== prevThumb && Boolean(nextThumb);
			if (gainedLocal || changedCustomThumb) {
				thumbStep.value = 0;
				currentThumbnailUrl.value = getInitialThumbnail(props.enlace);
			}
		}
	);

	watch(
		() => props.enlace.showDescription,
		(val) => {
			isDescriptionExpanded.value = Boolean(val);
		}
	);

	watch(
		() => props.enlace.noembedThumbnail,
		(newNoembed) => {
			if (newNoembed && !currentThumbnailUrl.value && thumbStep.value >= 3) {
				thumbStep.value = 4;
				currentThumbnailUrl.value = newNoembed;
			}
		}
	);

	const advanceFallback = (failedLocalImage: boolean) => {
		if (thumbStep.value >= 2 && !props.enlace.noembedThumbnail && !props.enlace.noembedFetched) {
			emit('ensureNoembed', props.enlace);
		}
		const fallback = getNextThumbnailFallback(props.enlace, thumbStep.value, failedLocalImage);
		thumbStep.value = fallback.nextStep;
		currentThumbnailUrl.value = fallback.nextUrl;
	};

	const handleThumbnailLoad = (event: Event) => {
		const target = event.target as HTMLImageElement;
		if (!target) return;

		// Detect 120px YouTube placeholder on steps 0..2 while preserving legitimate 120x90 default.jpg (step 3)
		if (isPlaceholderThumbnail(target.naturalWidth, currentThumbnailUrl.value, thumbStep.value)) {
			advanceFallback(false);
		}
	};

	const handleThumbnailError = () => {
		const isLocal = Boolean(currentThumbnailUrl.value && currentThumbnailUrl.value.includes('/image'));
		advanceFallback(isLocal);
	};

	// Manejo de clicks en timestamps dentro de la descripción
	const handleDescriptionClick = (event: MouseEvent) => {
		const target = (event.target as HTMLElement)?.closest('.timestamp-btn') as HTMLElement | null;
		if (target) {
			event.preventDefault();
			event.stopPropagation();
			const sec = parseInt(target.getAttribute('data-seconds') || '0', 10);
			const ts = target.getAttribute('data-timestamp') || '';
			emit('seekTimestamp', props.enlace, sec, ts);
		}
	};

	const handlePreviewClick = (event: MouseEvent) => {
		const target = (event.target as HTMLElement)?.closest('.timestamp-btn') as HTMLElement | null;
		if (target) {
			handleDescriptionClick(event);
			return;
		}
		const link = (event.target as HTMLElement)?.closest('a') as HTMLElement | null;
		if (link) {
			return;
		}
		setDescriptionExpanded(true);
	};

	// Manejo de toggle de descripción en cuerpo de tarjeta
	const handleCardBodyClick = (event: MouseEvent) => {
		if (isLongPressTriggered) return;
		if (hasValidDescription.value) {
			setDescriptionExpanded(!isDescriptionExpanded.value);
		} else {
			emit('click', props.enlace, event);
		}
	};

	// Soporte de pulsación larga táctil (long-press para context menu en pantallas táctiles)
	let touchStartX = 0;
	let touchStartY = 0;
	let longPressTimer: ReturnType<typeof setTimeout> | null = null;
	let isLongPressTriggered = false;

	const handleTouchStart = (event: TouchEvent) => {
		if (!event.touches || event.touches.length > 1) return;
		touchStartX = event.touches[0].clientX;
		touchStartY = event.touches[0].clientY;
		isLongPressTriggered = false;
		if (longPressTimer) clearTimeout(longPressTimer);
		longPressTimer = setTimeout(() => {
			isLongPressTriggered = true;
			if (navigator.vibrate) {
				try {
					navigator.vibrate(40);
				} catch {
					// Ignore
				}
			}
			emit('contextMenu', props.enlace, event);
		}, 500);
	};

	const handleTouchMove = (event: TouchEvent) => {
		if (!longPressTimer || !event.touches || !event.touches[0]) return;
		const moveX = event.touches[0].clientX;
		const moveY = event.touches[0].clientY;
		if (Math.hypot(moveX - touchStartX, moveY - touchStartY) > 10) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
	};

	const handleTouchEnd = (event: TouchEvent) => {
		if (longPressTimer) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
		if (isLongPressTriggered) {
			if (event.cancelable) event.preventDefault();
			event.stopPropagation();
			isLongPressTriggered = false;
		}
	};

	const handleTouchCancel = () => {
		if (longPressTimer) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
		isLongPressTriggered = false;
	};

	const cardRef = ref<HTMLElement | null>(null);

	// Al desmontar la tarjeta (por ejemplo, al abrir el visor iframe), liberamos las imágenes del DOM inmediatamente
	onBeforeUnmount(() => {
		if (longPressTimer) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
		if (cardRef.value) {
			for (const img of cardRef.value.querySelectorAll('img')) {
				img.removeAttribute('src');
			}
		}
	});
</script>

<template>
	<article
		ref="cardRef"
		class="group/card relative flex h-full flex-col overflow-hidden rounded-xl border bg-stone-800 shadow-lg transition-[transform,border-color,box-shadow] duration-200 ease-out select-none hover:-translate-y-0.5 hover:shadow-xl motion-reduce:transition-none motion-reduce:hover:translate-y-0"
		:class="
			enlace.confirmDelete
				? 'border-red-500/80 ring-1 ring-red-500/40'
				: 'border-stone-700/80 hover:border-amber-500/50'
		"
		@contextmenu="emit('contextMenu', enlace, $event)"
		@touchstart="handleTouchStart"
		@touchmove="handleTouchMove"
		@touchend="handleTouchEnd"
		@touchcancel="handleTouchCancel"
	>
		<!-- Card Actions Bar (Top overlay) -->
		<div
			class="absolute top-2 right-2 z-30 flex items-center gap-1.5 opacity-95 transition-opacity group-hover/card:opacity-100"
		>
			<!-- Inline Delete Confirmation Controls -->
			<template v-if="enlace.confirmDelete">
				<button
					type="button"
					class="cursor-pointer rounded-md border border-red-400/60 bg-red-600 px-2 py-1 text-[11px] font-bold text-white shadow backdrop-blur-md transition-colors hover:bg-red-500"
					aria-label="Confirmar eliminación del enlace"
					@click.stop.prevent="emit('delete', enlace)"
				>
					¿Eliminar?
				</button>
				<button
					type="button"
					class="cursor-pointer rounded-md border border-stone-600 bg-stone-900/90 px-2 py-1 text-[11px] font-medium text-stone-200 shadow backdrop-blur-md transition-colors hover:bg-stone-700"
					aria-label="Cancelar eliminación"
					@click.stop.prevent="emit('cancelDelete', enlace)"
				>
					Cancelar
				</button>
			</template>
			<template v-else-if="shouldSuggestDelete">
				<button
					type="button"
					class="cursor-pointer rounded-md border border-amber-500/40 bg-stone-900/85 px-2 py-1 text-[10px] font-semibold text-amber-300 shadow backdrop-blur-md transition-colors hover:bg-red-900/80 hover:text-red-200"
					aria-label="Ya terminaste este video. Tocá para borrar."
					@click.stop.prevent="emit('delete', enlace)"
				>
					🗑️ ¿Borrar visto?
				</button>
			</template>

			<!-- Kebab Context Menu Trigger -->
			<span
				v-if="enlace.isHidden"
				class="rounded-md border border-amber-500/40 bg-stone-900/90 px-2 py-1 text-[10px] font-bold tracking-wide text-amber-300 shadow backdrop-blur-md"
				title="Enlace en categoría Ocultos"
			>
				🙈 Oculto
			</span>
			<button
				type="button"
				class="cursor-pointer rounded-md border border-stone-700 bg-stone-900/80 p-1.5 text-stone-300 shadow backdrop-blur-md transition-colors hover:bg-stone-700 hover:text-white"
				aria-label="Opciones del enlace"
				@click.stop.prevent="emit('contextMenu', enlace, $event)"
			>
				<svg class="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
					<path
						d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"
					/>
				</svg>
			</button>
		</div>

		<!-- Visual Area (Thumbnail or Fallback) -->
		<a
			:href="enlace.url"
			target="_blank"
			rel="noopener noreferrer"
			:aria-label="'Abrir ' + enlace.title"
			class="group relative flex cursor-pointer items-center justify-center overflow-hidden border-b border-stone-700 bg-stone-900 transition-colors hover:bg-stone-700"
			:class="shortLayout ? 'aspect-[9/16]' : 'aspect-video'"
			@click="emit('click', enlace, $event)"
		>
			<template v-if="currentThumbnailUrl">
				<img
					:src="currentThumbnailUrl"
					:alt="enlace.title"
					loading="lazy"
					decoding="async"
					class="absolute inset-0 h-full w-full object-cover object-center opacity-90 transition-[opacity,transform] duration-300 ease-out group-hover:scale-[1.03] group-hover:opacity-100 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
					@load="handleThumbnailLoad"
					@error="handleThumbnailError"
				/>

				<!-- Playlist Badge -->
				<span
					v-if="enlace.isPlaylist"
					class="absolute top-2 left-2 z-20 flex items-center gap-1 rounded bg-amber-600/90 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white shadow backdrop-blur-sm"
				>
					<svg class="h-3 w-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
						<path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4zm12 0l6 4v-8z" />
					</svg>
					PLAYLIST
				</span>

				<!-- Short Badge -->
				<span
					v-else-if="enlace.isShort"
					class="absolute top-2 left-2 z-20 flex items-center gap-1 rounded bg-rose-600/90 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white shadow backdrop-blur-sm"
				>
					<svg class="h-3 w-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
						<path
							d="M17.77 10.32l-1.2-.5L18 9.06a3.74 3.74 0 00-3.5-6.62L6 6.94a3.74 3.74 0 00.23 6.74l1.2.49L6 14.93a3.74 3.74 0 003.5 6.62l8.5-4.5a3.74 3.74 0 00-.23-6.73zM10 15V9l5.2 3L10 15z"
						/>
					</svg>
					SHORT
				</span>

				<!-- Watched / In Progress Badge -->
				<span
					v-if="isCompleted"
					class="absolute bottom-2.5 left-2 z-20 flex items-center gap-1 rounded border border-emerald-500/30 bg-black/85 px-2 py-0.5 text-[10px] font-bold tracking-wider text-emerald-400 shadow backdrop-blur-sm"
				>
					<svg class="h-3 w-3 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
					</svg>
					VISTO
				</span>
				<span
					v-else-if="progressPercent > 0"
					class="absolute bottom-2.5 left-2 z-20 rounded border border-amber-500/20 bg-black/85 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 shadow backdrop-blur-sm"
				>
					{{ Math.round(progressPercent) }}%
				</span>

				<!-- Timestamp Badge -->
				<span
					v-if="displayTimestamp"
					class="absolute right-2 bottom-2.5 z-20 flex items-center gap-1 rounded bg-black/80 px-2 py-0.5 font-mono text-xs text-amber-300 shadow backdrop-blur-sm"
				>
					<svg class="h-3 w-3 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
						/>
					</svg>
					desde {{ displayTimestamp }}
				</span>

				<!-- Progress Bar -->
				<div
					v-if="progressPercent > 0"
					class="absolute right-0 bottom-0 left-0 z-20 h-1.5 overflow-hidden bg-stone-950/80"
				>
					<div
						class="h-full bg-red-600 transition-all duration-300"
						:style="{ width: `${progressPercent}%` }"
					></div>
				</div>

				<!-- YouTube Unavailable Error Overlay -->
				<div
					v-if="enlace.isYouTubeError"
					class="absolute inset-0 z-20 flex flex-col items-center justify-center bg-stone-950/85 p-3 text-center"
				>
					<svg class="mb-1 h-9 w-9 text-amber-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
						/>
					</svg>
					<span class="text-xs font-semibold text-amber-300">Video no disponible</span>
					<span class="text-[11px] text-stone-400">Privado, eliminado o inexistente</span>
				</div>

				<!-- Play icon hover overlay -->
				<div
					v-else
					class="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
				>
					<div
						v-if="enlace.embedRestricted"
						class="flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-stone-900/90 px-3 py-1.5 text-xs font-semibold text-amber-300 shadow-lg backdrop-blur-md"
					>
						<svg class="h-4 w-4 text-red-500" fill="currentColor" viewBox="0 0 24 24">
							<path
								d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"
							/>
						</svg>
						<span>Ver en YouTube ↗</span>
					</div>
					<svg
						v-else
						class="h-12 w-12 text-white/90 drop-shadow-lg transition-transform group-hover:scale-105"
						fill="currentColor"
						viewBox="0 0 24 24"
					>
						<path
							d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"
						/>
					</svg>
				</div>
			</template>

			<!-- Fallback visual when no thumbnail exists -->
			<template v-else>
				<div class="flex flex-col items-center gap-2 p-4 text-center">
					<svg
						v-if="enlace.isPlaylist"
						class="h-12 w-12 text-amber-500 transition-transform group-hover:scale-105"
						fill="currentColor"
						viewBox="0 0 24 24"
					>
						<path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4zm12 0l6 4v-8z" />
					</svg>
					<svg
						v-else-if="enlace.isYouTube"
						class="h-12 w-12 text-red-500/80 transition-transform group-hover:scale-105"
						fill="currentColor"
						viewBox="0 0 24 24"
					>
						<path
							d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"
						/>
					</svg>
					<svg
						v-else
						class="h-12 w-12 text-stone-500 transition-colors group-hover:text-amber-400"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
						/>
					</svg>
					<span v-if="enlace.isPlaylist" class="text-xs font-bold tracking-wider text-amber-400 uppercase">
						Playlist de YouTube
					</span>
					<span v-else-if="enlace.isShort" class="text-xs font-bold tracking-wider text-rose-400 uppercase">
						SHORT
					</span>
					<span v-else class="text-xs font-medium text-stone-400">Abrir enlace</span>
				</div>
			</template>
		</a>

		<!-- Card Body -->
		<div
			class="flex flex-1 flex-col justify-between transition-colors"
			:class="[shortLayout ? 'p-3' : 'p-4', hasValidDescription ? 'hover:bg-stone-750/70 cursor-pointer' : '']"
			@click="handleCardBodyClick"
		>
			<div>
				<div class="flex items-start gap-2.5">
					<img
						v-if="!faviconFailed"
						:src="getFaviconUrl(enlace.url)"
						:alt="getDomain(enlace.url)"
						class="mt-0.5 h-4 w-4 shrink-0 rounded-sm bg-stone-700"
						loading="lazy"
						@error="faviconFailed = true"
					/>
					<svg v-else class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" fill="currentColor" viewBox="0 0 20 20">
						<path
							d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"
						/>
					</svg>

					<div class="min-w-0 flex-1">
						<h3
							class="line-clamp-2 text-sm leading-snug font-bold text-white transition-colors group-hover/card:text-amber-400"
						>
							<span v-if="hasValidDescription">{{ enlace.title || enlace.url }}</span>
							<a
								v-else
								:href="enlace.url"
								target="_blank"
								rel="noopener noreferrer"
								class="hover:text-amber-400 hover:underline"
								@click.stop="emit('click', enlace, $event)"
							>
								{{ enlace.title || enlace.url }}
							</a>
						</h3>

						<div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-400">
							<a
								v-if="enlace.authorUrl"
								:href="enlace.authorUrl"
								target="_blank"
								rel="noopener noreferrer"
								class="max-w-[180px] truncate hover:text-amber-400 hover:underline"
								@click.stop
							>
								{{ enlace.author }}
							</a>
							<span v-else-if="enlace.author" class="max-w-[180px] truncate">
								{{ enlace.author }}
							</span>

							<span v-if="formattedPublishedDate" class="text-[11px] text-stone-500">
								• {{ formattedPublishedDate }}
							</span>
						</div>

						<!-- Full link URL displayed consistently alongside channel/author -->
						<a
							:href="enlace.url"
							target="_blank"
							rel="noopener noreferrer"
							class="mt-0.5 block truncate text-[11px] text-stone-500 transition-colors hover:text-stone-300 hover:underline"
							@click.stop
						>
							{{ enlace.url }}
						</a>
					</div>
				</div>

				<!-- Preview de descripción (primeras 3 líneas) cuando está colapsado sin v-html -->
				<div
					v-if="!isDescriptionExpanded && hasValidDescription"
					class="mt-3 line-clamp-3 cursor-pointer overflow-hidden text-xs leading-relaxed break-words text-stone-300/85 transition-colors hover:text-stone-100"
					@click.stop="handlePreviewClick"
				>
					<template v-for="(token, idx) in descriptionTokens" :key="idx">
						<a
							v-if="token.type === 'link'"
							:href="token.href"
							target="_blank"
							rel="noopener noreferrer"
							class="font-medium break-all text-amber-400 underline hover:text-amber-300"
							@click.stop
						>
							{{ token.content }}
						</a>
						<button
							v-else-if="token.type === 'timestamp'"
							type="button"
							class="timestamp-btn my-0.5 inline-flex cursor-pointer items-center gap-1 rounded border border-amber-500/40 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 shadow-sm transition-all select-none hover:border-amber-400 hover:bg-amber-500/35 hover:text-amber-100"
							@click.stop="emit('seekTimestamp', enlace, token.seconds ?? 0, token.content)"
						>
							⏱️ {{ token.content }}
						</button>
						<span v-else>{{ token.content }}</span>
					</template>
				</div>

				<!-- Description Box completa con Transición Suave y Scroll Interno cuando está expandido sin v-html -->
				<transition
					enter-active-class="transition duration-200 ease-out"
					enter-from-class="opacity-0 -translate-y-1"
					enter-to-class="opacity-100 translate-y-0"
					leave-active-class="transition duration-150 ease-in"
					leave-from-class="opacity-100 translate-y-0"
					leave-to-class="opacity-0 -translate-y-1"
				>
					<div
						v-if="isDescriptionExpanded && hasValidDescription"
						class="mt-3 max-h-64 cursor-auto scrollbar-thin overflow-y-auto rounded-md border border-stone-700/80 bg-stone-900/95 p-3 text-xs leading-relaxed break-words whitespace-pre-wrap text-stone-300 shadow-inner select-text"
						@click.stop="handleDescriptionClick"
					>
						<template v-for="(token, idx) in descriptionTokens" :key="idx">
							<a
								v-if="token.type === 'link'"
								:href="token.href"
								target="_blank"
								rel="noopener noreferrer"
								class="font-medium break-all text-amber-400 underline hover:text-amber-300"
								@click.stop
							>
								{{ token.content }}
							</a>
							<button
								v-else-if="token.type === 'timestamp'"
								type="button"
								class="timestamp-btn my-0.5 inline-flex cursor-pointer items-center gap-1 rounded border border-amber-500/40 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 shadow-sm transition-all select-none hover:border-amber-400 hover:bg-amber-500/35 hover:text-amber-100"
								@click.stop="emit('seekTimestamp', enlace, token.seconds ?? 0, token.content)"
							>
								⏱️ {{ token.content }}
							</button>
							<span v-else>{{ token.content }}</span>
						</template>
					</div>
				</transition>
			</div>
		</div>
	</article>
</template>
