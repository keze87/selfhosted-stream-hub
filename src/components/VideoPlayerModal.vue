<script setup lang="ts">
	import { ref, watch, onUnmounted } from 'vue';
	import type { Enlace, CountdownState } from '../types';

	const autoplayNext = defineModel<boolean>('autoplayNext', { required: true });

	const props = defineProps<{
		activeEmbed: Enlace | null;
		playerError: { code: number; message: string } | null;
		isSwitchingVideo: boolean;
		countdownState: CountdownState;
	}>();

	const emit = defineEmits<{
		(e: 'close'): void;
		(e: 'closeAndDelete'): void;
		(e: 'playNextImmediately'): void;
		(e: 'cancelCountdown'): void;
		(e: 'registerContainer', el: HTMLElement | null): void;
	}>();

	const containerRef = ref<HTMLElement | null>(null);
	watch(
		containerRef,
		(el) => {
			emit('registerContainer', el);
		},
		{ immediate: true }
	);

	// Estado para ocultar o mostrar el boton de salir por inactividad
	const isControlsVisible = ref(true);
	const isHoveringControls = ref(false);
	let hideTimer: ReturnType<typeof setTimeout> | null = null;
	let lastClientX = -1;
	let lastClientY = -1;

	// Despertar boton de salir ante movimiento o interaccion del usuario
	const wakeControls = () => {
		isControlsVisible.value = true;
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
		// Si no esta posicionado sobre el boton, ocultar tras 3 segundos de inactividad
		if (!isHoveringControls.value) {
			hideTimer = setTimeout(() => {
				if (!isHoveringControls.value) {
					isControlsVisible.value = false;
				}
			}, 3000);
		}
	};

	const handleUserMouseMove = (e: MouseEvent | PointerEvent) => {
		// Ignorar eventos sintéticos con coordenadas identicas
		if (e.clientX === lastClientX && e.clientY === lastClientY) {
			return;
		}
		lastClientX = e.clientX;
		lastClientY = e.clientY;
		wakeControls();
	};

	const onControlsMouseEnter = () => {
		isHoveringControls.value = true;
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
		isControlsVisible.value = true;
	};

	const onControlsMouseLeave = () => {
		isHoveringControls.value = false;
		wakeControls();
	};

	// Cancelar la cuenta regresiva de autoplay únicamente ante un toque o clic explícito
	const cancelCountdown = () => {
		if (props.countdownState.active) {
			emit('cancelCountdown');
		}
	};

	watch(
		() => props.activeEmbed,
		(val) => {
			if (val) {
				// Desenfocar elemento activo para evitar que el navegador deje colgado un tooltip nativo
				if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
					document.activeElement.blur();
				}
				wakeControls();
			} else {
				if (hideTimer) {
					clearTimeout(hideTimer);
					hideTimer = null;
				}
				isControlsVisible.value = true;
			}
		},
		{ immediate: true }
	);

	onUnmounted(() => {
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
	});

	defineExpose({ containerRef });
</script>

<template>
	<transition
		enter-active-class="transition-all duration-300 ease-out"
		enter-from-class="opacity-0 scale-95"
		enter-to-class="opacity-100 scale-100"
		leave-active-class="transition-all duration-200 ease-in"
		leave-from-class="opacity-100 scale-100"
		leave-to-class="opacity-0 scale-95"
	>
		<div
			v-if="activeEmbed"
			ref="containerRef"
			class="group fixed inset-0 z-50 flex h-screen w-screen items-center justify-center overflow-hidden bg-black select-none"
			role="dialog"
			aria-modal="true"
			:aria-label="activeEmbed.title || 'Reproductor de video'"
			@mousemove="handleUserMouseMove"
			@touchstart.passive="wakeControls"
			@pointermove="handleUserMouseMove"
			@click="wakeControls"
		>
			<!-- Botón flotante para salir del visor ubicado a la izquierda y centrado verticalmente para no tapar controles de YouTube -->
			<button
				type="button"
				class="group/exit absolute top-1/2 left-4 z-40 flex -translate-y-1/2 cursor-pointer items-center gap-2 rounded-xl border border-stone-700/80 bg-stone-900/90 px-3.5 py-2.5 text-xs font-bold text-stone-200 shadow-2xl backdrop-blur-md transition-all duration-300 hover:border-amber-500/60 hover:bg-stone-800 hover:text-white active:scale-95"
				:class="
					isControlsVisible
						? 'pointer-events-auto translate-x-0 opacity-100'
						: 'pointer-events-none -translate-x-6 opacity-0'
				"
				aria-label="Salir del visor de video (Esc)"
				@mouseenter="onControlsMouseEnter"
				@mouseleave="onControlsMouseLeave"
				@click.stop="emit('close')"
			>
				<svg
					class="h-4 w-4 text-amber-400 transition-transform group-hover/exit:rotate-90"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
				<span>Salir del visor</span>
				<kbd
					class="hidden rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-stone-400 group-hover/exit:text-amber-300 sm:inline"
				>
					Esc
				</kbd>
			</button>

			<!-- Franja lateral sensible para despertar controles sin tapar la botonera del reproductor -->
			<div
				class="pointer-events-auto absolute inset-y-16 left-0 z-30 w-12 bg-transparent"
				aria-hidden="true"
				@mousemove="handleUserMouseMove"
				@pointermove="handleUserMouseMove"
				@touchstart.passive="wakeControls"
			></div>

			<!-- Telón transparente activo ÚNICAMENTE durante el countdown para capturar cualquier toque o clic y cancelar el autoplay -->
			<div
				v-if="countdownState.active"
				class="absolute inset-0 z-20 cursor-pointer"
				aria-label="Cancelar autoplay y permanecer en el video"
				@click.stop="cancelCountdown"
				@touchstart.passive.stop="cancelCountdown"
				@pointerdown.stop="cancelCountdown"
				@mousemove="handleUserMouseMove"
				@pointermove="handleUserMouseMove"
			></div>

			<!-- Target Container for YouTube IFrame API with Transition -->
			<div
				class="h-full w-full transition-all duration-500 ease-in-out"
				:class="isSwitchingVideo ? 'scale-95 opacity-0 blur-sm' : 'blur-0 scale-100 opacity-100'"
			>
				<div id="yt-player-target" class="pointer-events-auto h-full w-full"></div>
			</div>

			<!-- Smooth Video Switch Loading Indicator -->
			<transition
				enter-active-class="transition duration-200 ease-out"
				enter-from-class="opacity-0 scale-90"
				enter-to-class="opacity-100 scale-100"
				leave-active-class="transition duration-300 ease-in"
				leave-from-class="opacity-100 scale-100"
				leave-to-class="opacity-0 scale-90"
			>
				<div
					v-if="isSwitchingVideo"
					class="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm"
				>
					<div class="relative mb-3 flex h-16 w-16 items-center justify-center">
						<div class="absolute inset-0 rounded-full border-4 border-amber-500/20"></div>
						<div
							class="absolute inset-0 animate-spin rounded-full border-4 border-amber-500 border-t-transparent"
						></div>
						<span class="text-2xl select-none">🦫</span>
					</div>
					<span class="flex animate-pulse items-center gap-1.5 text-sm font-semibold text-amber-300">
						Cargando siguiente video...
					</span>
				</div>
			</transition>

			<!-- Next Video Countdown Overlay -->
			<transition
				enter-active-class="transition duration-300 ease-out"
				enter-from-class="opacity-0 translate-y-4 scale-95"
				enter-to-class="opacity-100 translate-y-0 scale-100"
				leave-active-class="transition duration-200 ease-in"
				leave-from-class="opacity-100 translate-y-0 scale-100"
				leave-to-class="opacity-0 translate-y-4 scale-95"
			>
				<div
					v-if="countdownState.active && countdownState.nextItem"
					role="status"
					aria-live="polite"
					class="absolute right-6 bottom-6 z-30 flex w-[calc(100%-3rem)] max-w-sm flex-col gap-4 rounded-2xl border border-amber-500/50 bg-stone-900/95 p-5 text-left shadow-2xl backdrop-blur-md select-none sm:max-w-md"
					@mouseenter="onControlsMouseEnter"
					@mouseleave="onControlsMouseLeave"
				>
					<!-- Header with Countdown badge -->
					<div class="flex items-center justify-between gap-3">
						<div class="flex items-center gap-2">
							<span class="relative flex h-3 w-3">
								<span
									class="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"
								></span>
								<span class="relative inline-flex h-3 w-3 rounded-full bg-amber-500"></span>
							</span>
							<span class="text-xs font-bold tracking-wider text-amber-400 uppercase">
								Siguiente video en {{ countdownState.seconds }}s
							</span>
						</div>
						<!-- Autoplay quick toggle inside overlay -->
						<button
							type="button"
							class="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-stone-400 transition-colors hover:text-stone-200"
							aria-label="Desactivar autoplay"
							@click="
								autoplayNext = !autoplayNext;
								if (!autoplayNext) emit('cancelCountdown');
							"
						>
							<span>Autoplay</span>
							<span class="font-bold text-amber-400">({{ autoplayNext ? 'On' : 'Off' }})</span>
						</button>
					</div>

					<!-- Animated Progress Bar -->
					<div class="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
						<div
							class="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-100 ease-linear"
							:style="{
								width: (countdownState.seconds / countdownState.totalSeconds) * 100 + '%',
							}"
						></div>
					</div>

					<!-- Next Video Preview Card -->
					<div
						class="flex items-center gap-3 overflow-hidden rounded-xl border border-stone-700/60 bg-stone-800/70 p-2.5"
					>
						<div
							class="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-stone-700 bg-stone-900"
						>
							<img
								v-if="countdownState.nextItem.thumbnailUrl"
								:src="countdownState.nextItem.thumbnailUrl"
								:alt="countdownState.nextItem.title"
								class="h-full w-full object-cover"
							/>
							<span v-else class="text-lg">🦫</span>
						</div>
						<div class="min-w-0 flex-1">
							<p class="line-clamp-2 truncate text-xs font-semibold text-white">
								{{ countdownState.nextItem.title || 'Siguiente video' }}
							</p>
							<p v-if="countdownState.nextItem.author" class="mt-0.5 truncate text-[11px] text-stone-400">
								{{ countdownState.nextItem.author }}
							</p>
						</div>
					</div>

					<!-- Action Buttons -->
					<div class="flex flex-wrap items-center justify-end gap-2">
						<button
							type="button"
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-950/70 px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:border-red-400 hover:bg-red-900/80 hover:text-white active:scale-95"
							:aria-label="
								activeEmbed
									? 'Cerrar visor y borrar enlace: ' + (activeEmbed.title || activeEmbed.url)
									: 'Cerrar visor y borrar enlace'
							"
							:title="
								activeEmbed
									? 'Cerrar visor y borrar: ' + (activeEmbed.title || activeEmbed.url)
									: 'Cerrar visor y borrar enlace'
							"
							@click.stop="emit('closeAndDelete')"
						>
							<svg
								class="h-3.5 w-3.5 text-red-400"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
								/>
							</svg>
							<span>Cerrar y borrar link</span>
						</button>
						<button
							type="button"
							class="cursor-pointer rounded-lg bg-stone-800 px-3.5 py-2 text-xs font-medium text-stone-300 transition-colors hover:bg-stone-700 hover:text-white"
							aria-label="Cancelar siguiente video"
							@click.stop="emit('cancelCountdown')"
						>
							Cancelar
						</button>
						<button
							type="button"
							class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-md transition-all hover:bg-amber-500 active:scale-95"
							aria-label="Reproducir siguiente video ahora"
							@click.stop="emit('playNextImmediately')"
						>
							<span>Reproducir ahora</span>
							<svg
								class="h-3.5 w-3.5"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M13 5l7 7-7 7M5 5l7 7-7 7"
								/>
							</svg>
						</button>
					</div>
				</div>
			</transition>

			<!-- Error Overlay if YouTube embed / login / cookies fail -->
			<div
				v-if="playerError"
				class="absolute inset-4 z-10 flex flex-col items-center rounded-xl border border-amber-500/40 bg-stone-900/95 p-6 text-center shadow-2xl backdrop-blur-md sm:inset-auto sm:w-full sm:max-w-md"
			>
				<div
					class="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/20 text-amber-400"
				>
					<svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
						/>
					</svg>
				</div>
				<h3 class="mb-2 text-base font-bold text-white">No se pudo reproducir en el visor embebido</h3>
				<p class="mb-4 text-xs leading-relaxed text-stone-300">
					{{ playerError.message }}
				</p>
				<div class="flex w-full items-center justify-center gap-3">
					<a
						:href="activeEmbed.url"
						target="_blank"
						rel="noopener noreferrer"
						class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white shadow transition-all hover:bg-amber-500"
					>
						<span>Abrir en YouTube</span>
						<svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2"
								d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
							/>
						</svg>
					</a>
					<button
						type="button"
						class="cursor-pointer rounded-lg bg-stone-800 px-4 py-2 text-xs font-medium text-stone-300 transition-colors hover:bg-stone-700"
						@click="emit('close')"
					>
						Cerrar
					</button>
				</div>
			</div>
		</div>
	</transition>
</template>
