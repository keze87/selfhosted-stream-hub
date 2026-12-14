<!--
  AddLinksModal.vue — Panel modal para agregar nuevos enlaces de forma manual o en lote.
  Soporta pegado de múltiples URLs, muestra feedback de procesamiento y atajos de teclado.
-->
<script setup lang="ts">
	import { ref, watch, nextTick } from 'vue';
	import type { AddLinksReport } from '../types';

	const text = defineModel<string>({ required: true });

	const props = defineProps<{
		show: boolean;
		isSubmitting: boolean;
		feedback: string;
		feedbackSuccess: boolean;
		report?: AddLinksReport;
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

			<div
				v-if="report && (report.created.length > 0 || report.updated.length > 0 || report.failed.length > 0)"
				class="mt-3 space-y-2 rounded-lg border border-stone-700/80 bg-stone-900/80 p-3 text-xs"
			>
				<div v-if="report.created.length > 0" class="space-y-1">
					<p class="font-bold text-emerald-400">Agregados ({{ report.created.length }})</p>
					<ul class="space-y-0.5 pl-3 text-stone-300">
						<li v-for="item in report.created" :key="`created-${item.id}-${item.url}`" class="break-all">
							<span class="font-medium text-white">{{ item.title || item.url }}</span>
							<span v-if="item.title && item.title !== item.url" class="text-stone-500">
								— {{ item.url }}
							</span>
							<span v-if="item.enrichmentWarning" class="block text-[11px] text-amber-400">
								Aviso de metadatos: {{ item.enrichmentWarning }}
							</span>
						</li>
					</ul>
				</div>

				<div v-if="report.updated.length > 0" class="space-y-1">
					<p class="font-bold text-amber-400">Actualizados ({{ report.updated.length }})</p>
					<ul class="space-y-0.5 pl-3 text-stone-300">
						<li v-for="item in report.updated" :key="`updated-${item.id}-${item.url}`" class="break-all">
							<span class="font-medium text-white">{{ item.title || item.url }}</span>
							<span class="text-amber-300/90">— {{ item.changes.join(', ') }}</span>
						</li>
					</ul>
				</div>

				<div v-if="report.failed.length > 0" class="space-y-1">
					<p class="font-bold text-rose-400">Fallidos ({{ report.failed.length }})</p>
					<ul class="space-y-0.5 pl-3 text-rose-200">
						<li v-for="(fail, idx) in report.failed" :key="`failed-${idx}-${fail.url}`" class="break-all">
							<span class="font-mono text-rose-300">{{ fail.url }}</span>
							<span class="text-rose-200/90">— {{ fail.reason }}</span>
						</li>
					</ul>
				</div>
			</div>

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
