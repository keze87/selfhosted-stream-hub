<!--
  ContextMenu.vue — Menú contextual flotante para acciones sobre un enlace.
  Permite alternar estado visto, actualizar metadatos, fijar posición manual,
  abrir en pestaña externa, copiar URL y eliminar enlaces.
-->
<script setup lang="ts">
	import { ref, watch, nextTick } from 'vue';
	import type { ContextMenuState } from '../types';

	const props = defineProps<{
		menuState: ContextMenuState;
		isCompleted?: (item: any) => boolean;
	}>();

	const emit = defineEmits<{
		(e: 'close'): void;
		(e: 'action', action: string): void;
	}>();

	const menuRef = ref<HTMLElement | null>(null);
	const adjustedX = ref(props.menuState.x);
	const adjustedY = ref(props.menuState.y);

	// Reajusta la posición tras el renderizado real para que ninguna opción quede recortada fuera del viewport
	watch(
		[
			() => props.menuState.show,
			() => props.menuState.x,
			() => props.menuState.y,
			() => props.menuState.item?.confirmDelete,
		],
		async ([show, x, y]) => {
			adjustedX.value = x;
			adjustedY.value = y;
			if (!show || typeof window === 'undefined') return;
			await nextTick();
			if (!menuRef.value) return;
			const rect = menuRef.value.getBoundingClientRect();
			adjustedX.value = Math.max(10, Math.min(x, window.innerWidth - rect.width - 10));
			adjustedY.value = Math.max(10, Math.min(y, window.innerHeight - rect.height - 10));
		},
		{ immediate: true }
	);
</script>

<template>
	<Teleport to="body">
		<Transition
			enter-active-class="transition duration-150 ease-out motion-reduce:transition-none"
			enter-from-class="opacity-0"
			enter-to-class="opacity-100"
			leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
			leave-from-class="opacity-100"
			leave-to-class="opacity-0"
		>
			<div
				v-if="menuState.show && menuState.item"
				class="fixed inset-0 z-50 bg-black/10 select-none"
				@click="emit('close')"
				@contextmenu.prevent="emit('close')"
			>
				<div
					ref="menuRef"
					role="menu"
					aria-label="Menú contextual del enlace"
					class="animate-fadeIn absolute z-50 max-h-[calc(100dvh-20px)] w-60 divide-y divide-stone-800 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 text-xs text-stone-200 shadow-2xl backdrop-blur-md sm:text-sm"
					:style="{ left: `${adjustedX}px`, top: `${adjustedY}px` }"
					@click.stop
				>
					<!-- Header: Title and Author -->
					<div class="border-b border-stone-800 px-3.5 py-2">
						<p class="truncate text-xs font-semibold text-amber-400">
							{{ menuState.item.title || menuState.item.url }}
						</p>
						<p v-if="menuState.item.author" class="truncate text-[11px] text-stone-400">
							{{ menuState.item.author }}
						</p>
					</div>

					<!-- Playback actions -->
					<div class="py-1">
						<button
							v-if="menuState.item.isYouTube && !menuState.item.isYouTubeError"
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'play_now')"
						>
							<span>▶️ Reproducir en visor</span>
						</button>
						<button
							v-if="menuState.item.isYouTube && !menuState.item.isYouTubeError"
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'play_from_start')"
						>
							<span>⏮️ Reproducir desde 0:00</span>
						</button>
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'set_position')"
						>
							<span>⏱️ Definir posición</span>
						</button>
						<button
							v-if="menuState.item.isYouTube"
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'toggle_watched')"
						>
							<span>
								{{
									props.isCompleted && props.isCompleted(menuState.item)
										? '↩️ Marcar como no visto (0%)'
										: '✅ Marcar como visto (100%)'
								}}
							</span>
						</button>
					</div>

					<!-- Metadata & External Links -->
					<div class="py-1">
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'edit_link')"
						>
							<span>✏️ Editar datos del video</span>
						</button>
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'toggle_hidden')"
						>
							<span>{{ menuState.item.isHidden ? '👁️ Sacar de Ocultos' : '🙈 Ocultar enlace' }}</span>
						</button>
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'refresh_metadata')"
						>
							<span>🔄 Actualizar datos / carátula</span>
						</button>
						<button
							v-if="menuState.item.authorUrl"
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'open_author')"
						>
							<span>👤 Ir al canal del autor</span>
						</button>
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'copy_url')"
						>
							<span>📋 Copiar URL</span>
						</button>
						<button
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-stone-200 transition-colors hover:bg-stone-800 hover:text-white"
							@click="emit('action', 'open_new_tab')"
						>
							<span>↗️ Abrir en nueva pestaña</span>
						</button>
					</div>

					<!-- Danger zone with two-step confirmation -->
					<div class="py-1">
						<template v-if="menuState.item.confirmDelete">
							<button
								type="button"
								class="flex w-full cursor-pointer items-center gap-2.5 bg-red-600/20 px-3.5 py-2 text-left font-bold text-red-300 transition-colors hover:bg-red-600/40 hover:text-white"
								@click="emit('action', 'delete')"
							>
								<span>⚠️ Confirmar eliminación</span>
							</button>
							<button
								type="button"
								class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-1.5 text-left text-xs text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-200"
								@click="emit('action', 'cancel_delete')"
							>
								<span>✖️ Cancelar</span>
							</button>
						</template>
						<button
							v-else
							type="button"
							class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-red-400 transition-colors hover:bg-red-950/40 hover:text-red-300"
							@click="emit('action', 'delete')"
						>
							<span>🗑️ Eliminar enlace</span>
						</button>
					</div>
				</div>
			</div>
		</Transition>
	</Teleport>
</template>
