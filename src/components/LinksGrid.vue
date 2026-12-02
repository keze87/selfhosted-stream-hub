<!--
  LinksGrid.vue — Grilla CSS adaptativa para la colección de enlaces.
  Organiza las tarjetas de enlace en columnas dinámicas sin desmontar el DOM al filtrar u ocultar.
-->
<script setup lang="ts">
	import { computed } from 'vue';
	import type { Enlace } from '../types';
	import LinkCard from './LinkCard.vue';

	const props = withDefaults(
		defineProps<{
			items: Enlace[];
			maxCols: number;
			isCompleted: (item: Enlace) => boolean;
			getProgress: (item: Enlace) => number;
			getDisplayTimestamp: (item: Enlace) => string | null;
			shouldSuggestDelete?: (item: Enlace) => boolean;
			hideEmptyState?: boolean;
		}>(),
		{
			shouldSuggestDelete: () => false,
			hideEmptyState: false,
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

	// Grilla CSS pura acotada por maxCols para evitar remounts destructivos al cambiar la lista
	const gridStyle = computed(() => {
		const cols = Math.max(1, Math.min(6, Number(props.maxCols) || 4));
		return {
			gridTemplateColumns: `repeat(auto-fill, minmax(max(300px, calc((100% - ${cols - 1} * 1.25rem) / ${cols})), 1fr))`,
		};
	});
</script>

<template>
	<div v-if="items.length === 0 && !hideEmptyState" class="py-16 text-center text-stone-500">
		<span class="mb-2 block text-4xl">🦫</span>
		<p class="text-sm">No se encontraron enlaces con los filtros aplicados.</p>
	</div>

	<TransitionGroup
		v-else-if="items.length > 0"
		tag="div"
		name="links-grid"
		class="relative grid items-stretch gap-5"
		:style="gridStyle"
	>
		<LinkCard
			v-for="item in items"
			:key="item.id || item.url"
			:enlace="item"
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
	</TransitionGroup>
</template>
