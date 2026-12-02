<!--
  PositionModal.vue — Diálogo modal para fijar manualmente la posición de reproducción.
  Permite ingresar marcas de tiempo (mm:ss o hh:mm:ss) y cuenta con botones de presets rápidos.
-->
<script setup lang="ts">
	import { ref, watch, nextTick } from 'vue';
	import type { PositionModalState } from '../types';

	const timeStr = defineModel<string>('timeStr', { default: '' });

	const props = defineProps<{
		modalState: PositionModalState;
	}>();

	const emit = defineEmits<{
		(e: 'close'): void;
		(e: 'submit'): void;
		(e: 'setPreset', val: string): void;
	}>();

	const inputRef = ref<HTMLInputElement | null>(null);

	watch(
		() => props.modalState.show,
		(val) => {
			if (val) {
				nextTick(() => {
					inputRef.value?.focus();
					inputRef.value?.select();
				});
			}
		}
	);
</script>

<template>
	<Teleport to="body">
		<div
			v-if="modalState.show"
			class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm select-none"
			role="dialog"
			aria-modal="true"
			aria-label="Definir posición de reproducción"
			@click.self="emit('close')"
		>
			<div class="w-full max-w-sm rounded-xl border border-stone-700 bg-stone-900 p-5 text-stone-200 shadow-2xl">
				<h3 class="mb-2 flex items-center gap-2 text-base font-bold text-white">
					<svg class="h-5 w-5 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
						/>
					</svg>
					<span>Definir posición</span>
				</h3>
				<p class="mb-3 truncate text-xs text-stone-400">
					{{ modalState.item?.title }}
				</p>

				<div class="mb-4">
					<label class="mb-1 block text-xs font-semibold text-stone-300 uppercase">
						Tiempo (ej: 1:30, 90s, 01:15:00)
					</label>
					<input
						ref="inputRef"
						v-model="timeStr"
						type="text"
						placeholder="mm:ss o segundos"
						class="w-full rounded-lg border border-stone-700 bg-stone-800 px-3 py-2 font-mono text-sm text-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
						@keydown.enter.prevent="emit('submit')"
						@keydown.esc.prevent="emit('close')"
					/>
					<span v-if="modalState.error" class="mt-1 block text-xs text-rose-400">
						{{ modalState.error }}
					</span>
				</div>

				<!-- Quick presets -->
				<div class="mb-4 flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						class="cursor-pointer rounded bg-stone-800 px-2 py-1 text-[11px] text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('setPreset', '0:00')"
					>
						Inicio (0:00)
					</button>
					<button
						type="button"
						class="cursor-pointer rounded bg-stone-800 px-2 py-1 text-[11px] text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('setPreset', '1:00')"
					>
						1 min
					</button>
					<button
						type="button"
						class="cursor-pointer rounded bg-stone-800 px-2 py-1 text-[11px] text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('setPreset', '5:00')"
					>
						5 min
					</button>
					<button
						type="button"
						class="cursor-pointer rounded bg-stone-800 px-2 py-1 text-[11px] text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('setPreset', '10:00')"
					>
						10 min
					</button>
				</div>

				<div class="flex items-center justify-end gap-2">
					<button
						type="button"
						class="cursor-pointer rounded-lg bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('close')"
					>
						Cancelar
					</button>
					<button
						type="button"
						class="cursor-pointer rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-bold text-white shadow transition-all hover:bg-amber-500"
						@click="emit('submit')"
					>
						Guardar
					</button>
				</div>
			</div>
		</div>
	</Teleport>
</template>
