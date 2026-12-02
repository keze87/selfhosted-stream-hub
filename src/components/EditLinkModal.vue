<!--
  EditLinkModal.vue — Diálogo modal para editar los datos y metadatos de un enlace.
  Permite al usuario personalizar título, canal, descripción, carátula y fecha,
  marcando dichos campos para que no sean sobreescritos por enriquecimientos automáticos.
-->
<script setup lang="ts">
	import { ref, watch, computed, nextTick } from 'vue';
	import type { Enlace } from '../types';

	const props = defineProps<{
		show: boolean;
		item: Enlace | null;
	}>();

	const emit = defineEmits<{
		(
			e: 'save',
			payload: {
				id: number;
				title: string;
				author: string | null;
				description: string | null;
				thumbnailUrl: string | null;
				publishedAt: string | null;
				isHidden: boolean;
			}
		): void;
		(e: 'close'): void;
	}>();

	const titleInputRef = ref<HTMLInputElement | null>(null);

	// Campos locales reactivos del formulario
	const formTitle = ref('');
	const formAuthor = ref('');
	const formDescription = ref('');
	const formThumbnailUrl = ref('');
	const formPublishedAt = ref('');
	const formIsHidden = ref(false);

	const overridesSet = computed<Set<string>>(() => {
		if (props.item?.userOverrides && Array.isArray(props.item.userOverrides)) {
			return new Set(props.item.userOverrides);
		}
		return new Set();
	});

	const isFieldOverridden = (field: string): boolean => {
		return overridesSet.value.has(field);
	};

	watch(
		() => [props.show, props.item] as const,
		([showVal, itemVal]) => {
			if (showVal && itemVal) {
				formTitle.value = itemVal.title || '';
				formAuthor.value = itemVal.author || '';
				formDescription.value = itemVal.description || '';
				formThumbnailUrl.value = itemVal.thumbnailUrl || itemVal.originalThumbnail || '';
				formPublishedAt.value = itemVal.publishedAt || '';
				formIsHidden.value = Boolean(itemVal.isHidden);

				nextTick(() => {
					titleInputRef.value?.focus();
				});
			}
		},
		{ immediate: true }
	);

	const handleSubmit = () => {
		if (!props.item) return;
		emit('save', {
			id: props.item.id,
			title: formTitle.value.trim() || props.item.url,
			author: formAuthor.value.trim() || null,
			description: formDescription.value.trim() || null,
			thumbnailUrl: formThumbnailUrl.value.trim() || null,
			publishedAt: formPublishedAt.value.trim() || null,
			isHidden: formIsHidden.value,
		});
	};
</script>

<template>
	<Teleport to="body">
		<transition
			enter-active-class="transition duration-200 ease-out"
			enter-from-class="opacity-0 scale-95"
			enter-to-class="opacity-100 scale-100"
			leave-active-class="transition duration-150 ease-in"
			leave-from-class="opacity-100 scale-100"
			leave-to-class="opacity-0 scale-95"
		>
			<div
				v-if="show && item"
				class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md select-none"
				role="dialog"
				aria-modal="true"
				aria-label="Editar datos del enlace"
				@click.self="emit('close')"
				@keydown.esc="emit('close')"
			>
				<div
					class="w-full max-w-lg rounded-2xl border border-stone-700/80 bg-stone-900/95 p-5 text-stone-200 shadow-2xl backdrop-blur-md sm:p-6"
					@click.stop
				>
					<!-- Cabecera del modal -->
					<div class="mb-4 flex items-center justify-between border-b border-stone-800 pb-3">
						<div class="flex items-center gap-2.5">
							<span class="text-2xl select-none">✏️</span>
							<div>
								<h3 class="text-base font-bold text-white sm:text-lg">Editar datos del video</h3>
								<p class="text-[11px] font-medium text-amber-400">
									Los datos personalizados quedan protegidos de actualizaciones automáticas
								</p>
							</div>
						</div>
						<button
							type="button"
							class="cursor-pointer rounded-lg p-1.5 text-stone-400 transition-colors hover:bg-stone-800 hover:text-white"
							aria-label="Cerrar diálogo"
							@click="emit('close')"
						>
							<svg
								class="h-4 w-4"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M6 18L18 6M6 6l12 12"
								/>
							</svg>
						</button>
					</div>

					<!-- Formulario de edición -->
					<form class="space-y-4 text-left" @submit.prevent="handleSubmit">
						<!-- Campo: Título -->
						<div>
							<div class="mb-1 flex items-center justify-between">
								<label for="edit-title" class="text-xs font-semibold text-stone-300">
									Título del enlace
								</label>
								<span
									v-if="isFieldOverridden('title')"
									class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300"
								>
									Personalizado
								</span>
							</div>
							<input
								id="edit-title"
								ref="titleInputRef"
								v-model="formTitle"
								type="text"
								required
								class="w-full rounded-xl border border-stone-700 bg-stone-800/90 px-3.5 py-2 text-xs text-white placeholder-stone-500 shadow-inner transition-colors focus:border-amber-500 focus:outline-none sm:text-sm"
								placeholder="Título personalizado..."
							/>
						</div>

						<!-- Campo: Autor / Canal -->
						<div>
							<div class="mb-1 flex items-center justify-between">
								<label for="edit-author" class="text-xs font-semibold text-stone-300">
									Autor o Canal
								</label>
								<span
									v-if="isFieldOverridden('author')"
									class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300"
								>
									Personalizado
								</span>
							</div>
							<input
								id="edit-author"
								v-model="formAuthor"
								type="text"
								class="w-full rounded-xl border border-stone-700 bg-stone-800/90 px-3.5 py-2 text-xs text-white placeholder-stone-500 shadow-inner transition-colors focus:border-amber-500 focus:outline-none sm:text-sm"
								placeholder="Nombre del creador o canal..."
							/>
						</div>

						<!-- Campo: URL de Carátula personalizada -->
						<!-- <div>
							<div class="mb-1 flex items-center justify-between">
								<label for="edit-thumb" class="text-xs font-semibold text-stone-300">
									URL de Carátula (miniatura)
								</label>
								<span
									v-if="isFieldOverridden('thumbnail_url')"
									class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300"
								>
									Personalizado
								</span>
							</div>
							<input
								id="edit-thumb"
								v-model="formThumbnailUrl"
								type="url"
								class="w-full rounded-xl border border-stone-700 bg-stone-800/90 px-3.5 py-2 text-xs text-white placeholder-stone-500 shadow-inner transition-colors focus:border-amber-500 focus:outline-none sm:text-sm"
								placeholder="https://.../caratula.jpg"
							/>
						</div> -->

						<!-- Campo: Fecha de Publicación -->
						<div>
							<div class="mb-1 flex items-center justify-between">
								<label for="edit-published" class="text-xs font-semibold text-stone-300">
									Fecha de publicación (ISO UTC)
								</label>
								<span
									v-if="isFieldOverridden('published_at')"
									class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300"
								>
									Personalizado
								</span>
							</div>
							<input
								id="edit-published"
								v-model="formPublishedAt"
								type="text"
								class="w-full rounded-xl border border-stone-700 bg-stone-800/90 px-3.5 py-2 text-xs text-white placeholder-stone-500 shadow-inner transition-colors focus:border-amber-500 focus:outline-none sm:text-sm"
								placeholder="2026-11-10T14:30:00Z"
							/>
						</div>

						<!-- Campo: Descripción -->
						<div>
							<div class="mb-1 flex items-center justify-between">
								<label for="edit-desc" class="text-xs font-semibold text-stone-300">Descripción</label>
								<span
									v-if="isFieldOverridden('description')"
									class="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300"
								>
									Personalizado
								</span>
							</div>
							<textarea
								id="edit-desc"
								v-model="formDescription"
								rows="3"
								class="w-full rounded-xl border border-stone-700 bg-stone-800/90 px-3.5 py-2 text-xs text-white placeholder-stone-500 shadow-inner transition-colors focus:border-amber-500 focus:outline-none sm:text-sm"
								placeholder="Descripción o capítulos..."
							/>
						</div>

						<!-- Campo: Categoría Oculta -->
						<label
							for="edit-is-hidden"
							class="flex cursor-pointer items-center justify-between rounded-xl border border-stone-700/80 bg-stone-800/60 px-3.5 py-2.5 transition-colors hover:border-amber-500/40"
						>
							<span class="flex items-center gap-2 text-xs font-semibold text-stone-200 sm:text-sm">
								<span aria-hidden="true">🙈</span>
								<span>Ocultar enlace (mover a categoría Ocultos)</span>
							</span>
							<input
								id="edit-is-hidden"
								v-model="formIsHidden"
								type="checkbox"
								class="h-4 w-4 cursor-pointer rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
							/>
						</label>

						<!-- Botones de Acción -->
						<div class="mt-6 flex items-center justify-end gap-3 pt-2">
							<button
								type="button"
								aria-label="Cancelar edición"
								class="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-stone-400 transition-colors hover:bg-stone-800 hover:text-white"
								@click="emit('close')"
							>
								Cancelar
							</button>
							<button
								type="submit"
								class="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-600 px-5 py-2 text-xs font-bold text-white shadow-md transition-all hover:bg-amber-500 active:scale-98"
							>
								<span>💾 Guardar cambios</span>
							</button>
						</div>
					</form>
				</div>
			</div>
		</transition>
	</Teleport>
</template>
