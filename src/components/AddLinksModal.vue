<!--
  AddLinksModal.vue — Panel modal para agregar nuevos enlaces de forma manual o en lote.
  Soporta pegado de múltiples URLs, muestra feedback de procesamiento y atajos de teclado.
-->
<script setup lang="ts">
	import { ref, watch, nextTick } from 'vue';

	const text = defineModel<string>({ required: true });

	const props = defineProps<{
		show: boolean;
		isSubmitting: boolean;
		feedback: string;
		feedbackSuccess: boolean;
	}>();

	const emit = defineEmits<{
		(e: 'close'): void;
		(e: 'submit'): void;
	}>();

	const textareaRef = ref<HTMLTextAreaElement | null>(null);

	watch(
		() => props.show,
		(val) => {
			if (val) {
				nextTick(() => {
					textareaRef.value?.focus();
				});
			}
		}
	);
</script>

<template>
	<transition
		enter-active-class="transition duration-200 ease-out"
		enter-from-class="opacity-0 -translate-y-2 scale-98"
		enter-to-class="opacity-100 translate-y-0 scale-100"
		leave-active-class="transition duration-150 ease-in"
		leave-from-class="opacity-100 translate-y-0 scale-100"
		leave-to-class="opacity-0 -translate-y-2 scale-98"
	>
		<div v-if="show" class="mb-6 rounded-xl border border-stone-700 bg-stone-800/90 p-4 shadow-xl backdrop-blur-md">
			<div class="mb-2 flex items-center justify-between">
				<h2 class="flex items-center gap-2 text-sm font-bold text-white">
					<span>Añadir enlaces manualmente</span>
				</h2>
				<button
					type="button"
					class="cursor-pointer text-xs text-stone-400 transition-colors hover:text-stone-200"
					@click="emit('close')"
				>
					Cerrar ✕
				</button>
			</div>

			<p class="mb-3 text-xs text-stone-400">
				Pegá una o varias URLs (separadas por salto de línea o mezcladas en texto).
			</p>

			<textarea
				ref="textareaRef"
				v-model="text"
				rows="3"
				placeholder="https://youtu.be/...&#10;https://example.com/..."
				class="w-full rounded-lg border border-stone-700 bg-stone-900 p-3 font-mono text-sm text-stone-200 placeholder-stone-600 focus:ring-2 focus:ring-amber-500 focus:outline-none"
				@keydown.ctrl.enter.prevent="emit('submit')"
				@keydown.meta.enter.prevent="emit('submit')"
			></textarea>

			<div class="mt-3 flex flex-wrap items-center justify-between gap-2">
				<div
					v-if="feedback"
					:class="feedbackSuccess ? 'text-emerald-400' : 'text-rose-400'"
					class="text-xs font-medium"
				>
					{{ feedback }}
				</div>
				<div v-else></div>

				<div class="flex items-center gap-2">
					<button
						type="button"
						class="cursor-pointer rounded-lg bg-stone-700 px-3 py-1.5 text-xs font-semibold text-stone-300 transition-colors hover:bg-stone-600"
						@click="emit('close')"
					>
						Cancelar
					</button>
					<button
						type="button"
						:disabled="isSubmitting || !text.trim()"
						class="cursor-pointer rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-bold text-white shadow transition-all hover:bg-amber-500 disabled:opacity-50"
						@click="emit('submit')"
					>
						{{ isSubmitting ? 'Guardando...' : 'Guardar enlaces' }}
					</button>
				</div>
			</div>
		</div>
	</transition>
</template>
