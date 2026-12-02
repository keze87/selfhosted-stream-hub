<!--
  ConfirmReplayModal.vue — Diálogo modal estilizado para consultar punto de inicio
  cuando se reproduce un video completado o visto en más del 95%.
  Incluye tarjeta de vista previa del video, soporte para pantalla completa
  y cuenta regresiva (countdown) automática para no interrumpir maratones de autoplay.
-->
<script setup lang="ts">
	import { ref, watch, computed, nextTick, onUnmounted } from 'vue';
	import type { Enlace } from '../types';

	const props = defineProps<{
		show: boolean;
		item: Enlace | null;
		progressPercent: number;
		resumeTimeStr?: string | null;
		teleportTarget?: HTMLElement | null;
		countdownSeconds?: number;
	}>();

	const emit = defineEmits<{
		(e: 'choose', fromBeginning: boolean): void;
		(e: 'close'): void;
	}>();

	const confirmBtnRef = ref<HTMLButtonElement | null>(null);
	const remainingSeconds = ref<number>(props.countdownSeconds || 0);
	let timerId: ReturnType<typeof setInterval> | null = null;

	const clearCountdown = () => {
		if (timerId !== null) {
			clearInterval(timerId);
			timerId = null;
		}
	};

	const startCountdown = (sec: number) => {
		clearCountdown();
		remainingSeconds.value = sec;
		timerId = setInterval(() => {
			if (remainingSeconds.value > 1) {
				remainingSeconds.value -= 1;
			} else {
				clearCountdown();
				remainingSeconds.value = 0;
				emit('choose', true);
			}
		}, 1000);
	};

	const handleChoose = (fromBeginning: boolean) => {
		clearCountdown();
		emit('choose', fromBeginning);
	};

	const handleClose = () => {
		clearCountdown();
		emit('close');
	};

	// Montar dentro del elemento fullscreen/modal activo o en body para que siempre salga arriba del iframe
	const targetMount = computed(() => {
		if (props.teleportTarget) return props.teleportTarget;
		if (typeof document !== 'undefined' && document.fullscreenElement) {
			return document.fullscreenElement as HTMLElement;
		}
		return 'body';
	});

	watch(
		() => [props.show, props.countdownSeconds] as const,
		([showVal, secVal]) => {
			if (showVal) {
				if (typeof secVal === 'number' && secVal > 0) {
					startCountdown(secVal);
				} else {
					clearCountdown();
					remainingSeconds.value = 0;
				}
				nextTick(() => {
					confirmBtnRef.value?.focus();
				});
			} else {
				clearCountdown();
			}
		},
		{ immediate: true }
	);

	onUnmounted(() => {
		clearCountdown();
	});
</script>

<template>
	<Teleport :to="targetMount">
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
				class="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md select-none"
				role="dialog"
				aria-modal="true"
				aria-label="Confirmación de punto de reproducción"
				@click.self="handleClose"
				@keydown.esc="handleClose"
			>
				<div
					class="w-full max-w-sm rounded-2xl border border-stone-700/80 bg-stone-900/95 p-5 text-stone-200 shadow-2xl backdrop-blur-md"
				>
					<!-- Header con ícono Carpincho -->
					<div class="mb-3.5 flex items-center gap-3">
						<span class="text-2xl select-none">🦫</span>
						<div>
							<h3 class="text-base font-bold text-white">¿Cómo querés verlo?</h3>
							<p class="text-[11px] font-semibold text-amber-400">
								Ya completaste el {{ progressPercent }}% de este video
							</p>
						</div>
					</div>

					<!-- Mini tarjeta de vista previa del video -->
					<div
						class="mb-4 flex items-center gap-3 overflow-hidden rounded-xl border border-stone-700/60 bg-stone-800/80 p-2.5 text-left shadow-inner"
					>
						<div
							class="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-stone-700 bg-stone-900"
						>
							<img
								v-if="item.thumbnailUrl || item.originalThumbnail"
								:src="item.thumbnailUrl || item.originalThumbnail || ''"
								:alt="item.title || 'Carátula del video'"
								class="h-full w-full object-cover"
							/>
							<span v-else class="text-xl select-none">🦫</span>
						</div>
						<div class="min-w-0 flex-1">
							<p class="line-clamp-2 text-xs font-bold text-white">
								{{ item.title || item.url }}
							</p>
							<p v-if="item.author" class="mt-0.5 truncate text-[11px] font-medium text-stone-400">
								{{ item.author }}
							</p>
						</div>
					</div>

					<!-- Botones de Acción Estilizados -->
					<div class="flex flex-col gap-2">
						<button
							ref="confirmBtnRef"
							type="button"
							class="flex cursor-pointer items-center justify-between rounded-xl border border-amber-500/40 bg-amber-600/90 px-4 py-2.5 text-xs font-bold text-white shadow-md transition-all hover:bg-amber-500 active:scale-98"
							@click="handleChoose(true)"
						>
							<span>⏮️ Desde el principio</span>
							<span class="flex items-center gap-1.5">
								<span
									v-if="remainingSeconds > 0"
									class="animate-pulse rounded bg-amber-950/60 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
								>
									{{ remainingSeconds }}s
								</span>
								<span class="rounded bg-black/20 px-1.5 py-0.5 font-mono text-[10px]">0:00</span>
							</span>
						</button>

						<button
							type="button"
							class="flex cursor-pointer items-center justify-between rounded-xl border border-stone-700 bg-stone-800 px-4 py-2.5 text-xs font-semibold text-stone-200 transition-colors hover:border-stone-600 hover:bg-stone-700 hover:text-white active:scale-98"
							@click="handleChoose(false)"
						>
							<span>▶️ Continuar donde quedó</span>
							<span
								v-if="resumeTimeStr"
								class="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[10px] text-amber-400"
							>
								{{ resumeTimeStr }}
							</span>
						</button>

						<button
							type="button"
							class="mt-1 cursor-pointer rounded-xl py-1.5 text-center text-xs font-medium text-stone-400 transition-colors hover:text-stone-200"
							@click="handleClose"
						>
							Cancelar
						</button>
					</div>
				</div>
			</div>
		</transition>
	</Teleport>
</template>
