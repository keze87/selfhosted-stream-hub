<!--
  ShortsSection.vue — Sección colapsable dedicada para YouTube Shorts en Los Links del Carpincho.
  Muestra los Shorts en una sola fila horizontal con scroll nativo y botones de paginación (estilo YouTube),
  estado colapsable persistido en localStorage y soporte para búsqueda en página (hidden="until-found" + beforematch).

  Uso:
    <ShortsSection :items="filteredShorts" :force-expanded="originFilter === 'shorts'" ... />
-->
<script setup lang="ts">
	import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
	import { useEventListener } from '@vueuse/core';
	import type { Enlace } from '../types';
	import LinkCard from './LinkCard.vue';

	const props = withDefaults(
		defineProps<{
			items: Enlace[];
			forceExpanded?: boolean;
			isCompleted: (item: Enlace) => boolean;
			getProgress: (item: Enlace) => number;
			getDisplayTimestamp: (item: Enlace) => string | null;
			shouldSuggestDelete?: (item: Enlace) => boolean;
		}>(),
		{
			forceExpanded: false,
			shouldSuggestDelete: () => false,
		}
	);

	const emit = defineEmits<{
		(e: 'cardClick', item: Enlace, event: MouseEvent): void;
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

	const STORAGE_KEY = 'carpincho_links_shorts_expanded';

	const readInitialExpanded = (): boolean => {
		try {
			if (typeof localStorage !== 'undefined') {
				const saved = localStorage.getItem(STORAGE_KEY);
				if (saved === 'false' || saved === '0') return false;
				if (saved === 'true' || saved === '1') return true;
			}
		} catch {
			// Ignorar errores de acceso a localStorage
		}
		return true;
	};

	const persistExpanded = (val: boolean) => {
		try {
			if (typeof localStorage !== 'undefined') {
				localStorage.setItem(STORAGE_KEY, String(val));
			}
		} catch {
			// Ignorar errores de acceso a localStorage
		}
	};

	const isExpanded = ref(readInitialExpanded());
	const effectiveExpanded = computed(() => props.forceExpanded || isExpanded.value);
	const contentRef = ref<HTMLElement | null>(null);
	const trackRef = ref<HTMLElement | null>(null);
	const prevBtnRef = ref<HTMLButtonElement | null>(null);
	const nextBtnRef = ref<HTMLButtonElement | null>(null);

	const canScrollPrev = ref(false);
	const canScrollNext = ref(false);
	const statusMessage = ref('');
	let rafId: number | null = null;
	let settleTimer: ReturnType<typeof setTimeout> | null = null;
	let resizeObserver: ResizeObserver | null = null;

	const syncScrollControls = () => {
		const el = trackRef.value;
		if (!el) {
			canScrollPrev.value = false;
			canScrollNext.value = false;
			return;
		}
		const prevFocused = typeof document !== 'undefined' && document.activeElement === prevBtnRef.value;
		const nextFocused = typeof document !== 'undefined' && document.activeElement === nextBtnRef.value;

		const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
		const nextCanPrev = el.scrollLeft > 2;
		const nextCanNext = maxScroll > 2 && el.scrollLeft < maxScroll - 2;

		canScrollPrev.value = nextCanPrev;
		canScrollNext.value = nextCanNext;

		// Si el botón enfocado queda deshabilitado al llegar a un extremo, redirigimos el foco al opuesto
		if (prevFocused && !nextCanPrev && nextCanNext) {
			nextTick(() => nextBtnRef.value?.focus());
		} else if (nextFocused && !nextCanNext && nextCanPrev) {
			nextTick(() => prevBtnRef.value?.focus());
		}
	};

	const announceVisiblePosition = () => {
		const el = trackRef.value;
		if (!el || props.items.length === 0) return;
		const approxStep = Math.max(1, el.scrollWidth / props.items.length);
		const approxIndex = Math.min(props.items.length, Math.max(1, Math.round(el.scrollLeft / approxStep) + 1));
		statusMessage.value = `Mostrando Shorts desde el ${approxIndex} de ${props.items.length}`;
	};

	const onTrackScroll = () => {
		if (rafId !== null) return;
		const schedule =
			typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 0);
		rafId = schedule(() => {
			rafId = null;
			syncScrollControls();
		}) as unknown as number;

		if (!('onscrollend' in window)) {
			if (settleTimer) clearTimeout(settleTimer);
			settleTimer = setTimeout(() => {
				syncScrollControls();
				announceVisiblePosition();
			}, 140);
		}
	};

	const onTrackScrollEnd = () => {
		syncScrollControls();
		announceVisiblePosition();
	};

	const paginate = (direction: -1 | 1) => {
		const el = trackRef.value;
		if (!el || typeof el.scrollBy !== 'function') return;
		const step = Math.max(220, Math.floor(el.clientWidth * 0.85));
		const prefersReduced =
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		el.scrollBy({
			left: direction * step,
			behavior: prefersReduced ? 'auto' : 'smooth',
		});
		// Actualizamos estado por si el entorno (e.g. happy-dom) no dispara scrollend automáticamente
		syncScrollControls();
	};

	const toggleExpanded = () => {
		if (props.forceExpanded) return;
		const next = !isExpanded.value;
		isExpanded.value = next;
		persistExpanded(next);
	};

	// Si el navegador encuentra texto oculto dentro de Shorts con Ctrl+F, desplegamos automáticamente
	useEventListener(contentRef, 'beforematch', () => {
		isExpanded.value = true;
		persistExpanded(true);
	});

	useEventListener(typeof window !== 'undefined' ? window : null, 'resize', syncScrollControls);

	watch(
		() => [props.items.length, effectiveExpanded.value],
		async () => {
			await nextTick();
			syncScrollControls();
		}
	);

	onMounted(() => {
		syncScrollControls();
		if (typeof ResizeObserver !== 'undefined' && trackRef.value) {
			resizeObserver = new ResizeObserver(syncScrollControls);
			resizeObserver.observe(trackRef.value);
		}
	});

	onBeforeUnmount(() => {
		if (rafId !== null && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(rafId);
		}
		if (settleTimer) clearTimeout(settleTimer);
		resizeObserver?.disconnect();
	});
</script>

<template>
	<section aria-labelledby="shorts-section-heading" class="mb-8 flex flex-col gap-4">
		<div class="border-b border-stone-800 pb-2.5">
			<h2>
				<button
					id="shorts-section-heading"
					type="button"
					:aria-expanded="effectiveExpanded"
					aria-controls="shorts-section-content"
					class="group flex w-full cursor-pointer items-center justify-between gap-3 text-left select-none"
					@click="toggleExpanded"
				>
					<span
						class="flex items-center gap-2 text-sm font-bold text-rose-400 transition-colors group-hover:text-rose-300 md:text-base"
					>
						<svg class="h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
							<path
								d="M17.77 10.32l-1.2-.5L18 9.06a3.74 3.74 0 00-3.5-6.62L6 6.94a3.74 3.74 0 00.23 6.74l1.2.49L6 14.93a3.74 3.74 0 003.5 6.62l8.5-4.5a3.74 3.74 0 00-.23-6.73zM10 15V9l5.2 3L10 15z"
							/>
						</svg>
						<span>YouTube Shorts</span>
						<span
							class="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-rose-300"
						>
							{{ items.length }}
						</span>
					</span>

					<span
						v-if="!forceExpanded"
						class="flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 px-2.5 py-1 font-mono text-xs text-stone-400 transition-colors group-hover:border-rose-500/40 group-hover:text-rose-300"
					>
						<span>{{ effectiveExpanded ? 'Ocultar' : 'Mostrar' }}</span>
						<svg
							class="h-3.5 w-3.5 motion-safe:transition-transform motion-safe:duration-200"
							:class="effectiveExpanded ? 'rotate-180' : 'rotate-0'"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
							aria-hidden="true"
						>
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
						</svg>
					</span>
				</button>
			</h2>
		</div>

		<!-- El contenedor con hidden="until-found" no lleva padding ni bordes propios; van en el wrapper interno -->
		<div id="shorts-section-content" ref="contentRef" :hidden.attr="effectiveExpanded ? undefined : 'until-found'">
			<div class="relative" role="region" aria-roledescription="carrusel" aria-label="YouTube Shorts">
				<!-- Controles de paginación horizontal estilo YouTube (antes del track en orden DOM) -->
				<div
					class="pointer-events-none absolute inset-x-0 inset-y-0 z-20 flex items-center justify-between px-1"
				>
					<button
						ref="prevBtnRef"
						type="button"
						aria-label="Shorts anteriores"
						:disabled="!canScrollPrev"
						class="flex h-10 w-10 items-center justify-center rounded-full border border-stone-600/90 bg-stone-950/90 text-stone-100 shadow-xl backdrop-blur-md transition-all duration-150 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none"
						:class="
							canScrollPrev
								? 'pointer-events-auto cursor-pointer opacity-100 hover:scale-105 hover:border-rose-500/70 hover:text-rose-300'
								: 'pointer-events-none opacity-0'
						"
						@click="paginate(-1)"
					>
						<svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2.2"
								d="M15 19l-7-7 7-7"
							/>
						</svg>
					</button>

					<button
						ref="nextBtnRef"
						type="button"
						aria-label="Siguientes Shorts"
						:disabled="!canScrollNext"
						class="flex h-10 w-10 items-center justify-center rounded-full border border-stone-600/90 bg-stone-950/90 text-stone-100 shadow-xl backdrop-blur-md transition-all duration-150 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none"
						:class="
							canScrollNext
								? 'pointer-events-auto cursor-pointer opacity-100 hover:scale-105 hover:border-rose-500/70 hover:text-rose-300'
								: 'pointer-events-none opacity-0'
						"
						@click="paginate(1)"
					>
						<svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7" />
						</svg>
					</button>
				</div>

				<div
					ref="trackRef"
					tabindex="0"
					role="group"
					aria-label="Lista horizontal de YouTube Shorts"
					class="shorts-shelf-track flex flex-nowrap items-stretch gap-4 overflow-x-auto pb-1 focus-visible:ring-2 focus-visible:ring-rose-500/60 focus-visible:outline-none"
					:class="{ 'more-start': canScrollPrev, 'more-end': canScrollNext }"
					@scroll="onTrackScroll"
					@scrollend="onTrackScrollEnd"
				>
					<TransitionGroup tag="div" name="links-grid" class="relative flex flex-nowrap items-stretch gap-4">
						<div
							v-for="(item, idx) in items"
							:key="item.id || item.url"
							role="group"
							aria-roledescription="diapositiva"
							:aria-label="`${idx + 1} de ${items.length}`"
							class="flex w-44 shrink-0 snap-start flex-col sm:w-48 md:w-52"
						>
							<LinkCard
								:enlace="item"
								:short-layout="true"
								:is-completed="isCompleted(item)"
								:progress-percent="getProgress(item)"
								:display-timestamp="getDisplayTimestamp(item)"
								:should-suggest-delete="shouldSuggestDelete ? shouldSuggestDelete(item) : false"
								@click="(enlace, ev) => emit('cardClick', enlace, ev)"
								@delete="(enlace) => emit('delete', enlace)"
								@cancel-delete="(enlace) => emit('cancelDelete', enlace)"
								@ensure-noembed="(enlace) => emit('ensureNoembed', enlace)"
								@toggle-description="(enlace, expanded) => emit('toggleDescription', enlace, expanded)"
								@open-position-modal="(enlace) => emit('openPositionModal', enlace)"
								@context-menu="(enlace, ev) => emit('contextMenu', enlace, ev)"
								@copy-url="(url) => emit('copyUrl', url)"
								@seek-timestamp="(enlace, sec, ts) => emit('seekTimestamp', enlace, sec, ts)"
								@update-thumb-state="(enlace, step, url) => emit('updateThumbState', enlace, step, url)"
							/>
						</div>
					</TransitionGroup>
				</div>

				<p class="sr-only" role="status" aria-live="polite">{{ statusMessage }}</p>
			</div>
		</div>
	</section>
</template>
