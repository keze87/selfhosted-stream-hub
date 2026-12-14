<!--
  App.vue — Componente raíz de Los Links del Carpincho.
  Gestiona la vista principal, grilla responsiva, modales, atajos de teclado y menú contextual.
-->
<script setup lang="ts">
	import { ref, reactive, watch, nextTick, onMounted } from 'vue';
	import { useClipboard, useEventListener } from '@vueuse/core';
	import type { Enlace, PositionModalState, ContextMenuState } from './types';
	import { useLinks } from './composables/useLinks';
	import { usePlayer } from './composables/usePlayer';
	import { parseTimestampToSeconds, formatSecondsToTime, extractUrlsFromText } from './utils/url';

	import AppHeader from './components/AppHeader.vue';
	import AddLinksModal from './components/AddLinksModal.vue';
	import ShortsSection from './components/ShortsSection.vue';
	import LinksGrid from './components/LinksGrid.vue';
	import VideoPlayerModal from './components/VideoPlayerModal.vue';
	import PositionModal from './components/PositionModal.vue';
	import ConfirmReplayModal from './components/ConfirmReplayModal.vue';
	import EditLinkModal from './components/EditLinkModal.vue';
	import ContextMenu from './components/ContextMenu.vue';
	import ToastNotification from './components/ToastNotification.vue';

	const {
		enlaces,
		watchedProgress,
		showAddPanel,
		newLinksText,
		addFeedback,
		addFeedbackSuccess,
		addReport,
		isPasting,
		isSubmitting,
		isSyncing,
		isRefreshingAll,
		backendStatus,
		sortOrder,
		maxCols,
		searchQuery,
		originFilter,
		embedFullscreen,
		autoplayNext,
		originContext,
		showLoginWarning,
		dismissLoginWarning,
		toastMsg,
		toastType,
		showToast,
		fetchEnlaces,
		ensureNoembedFallback,
		refreshLinkMetadata,
		refreshAllMetadata,
		updateLinkData,
		toggleHidden,
		toggleWatched,
		saveProgressToBackend,
		filteredEnlaces,
		filteredShorts,
		filteredRegularEnlaces,
		shortsCount,
		regularCount,
		removeEnlace,
		cancelDelete,
		submitManualLinks,
		addFromClipboard,
		isCompleted,
		getProgress,
		getFurthestSeconds,
		getDisplayTimestamp,
		shouldSuggestDelete,
		checkBackendHealth,
		checkYouTubeAuthStatus,
	} = useLinks();

	const {
		activeEmbed,
		fullscreenContainerRef,
		playerError,
		isSwitchingVideo,
		countdownState,
		setFullscreenContainer,
		openFullscreenEmbed,
		closeFullscreenEmbed,
		seekToTimestamp,
		playNextVideoImmediately,
		cancelNextVideoCountdown,
	} = usePlayer(
		filteredEnlaces,
		watchedProgress,
		autoplayNext,
		(key, pct, sec, dur, reset) => saveProgressToBackend(key, pct, sec, dur, reset),
		(msg, type) => showToast(msg, (type as any) || 'info'),
		(item, nextPlayFn) => {
			const pct = getProgress(item);
			const curr = getFurthestSeconds(item);
			confirmReplayModal.item = item;
			confirmReplayModal.percent = pct;
			confirmReplayModal.resumeTimeStr = curr > 0 ? formatSecondsToTime(curr) : null;
			confirmReplayModal.resumeCallback = nextPlayFn;
			confirmReplayModal.countdownSeconds = 5;
			confirmReplayModal.show = true;
		}
	);

	// Position Modal State
	const positionModal = reactive<PositionModalState>({
		show: false,
		item: null,
		timeStr: '',
		error: null,
	});

	// Replay Choice Modal State (para videos vistos en >=95% o autoplay)
	const confirmReplayModal = reactive<{
		show: boolean;
		item: Enlace | null;
		percent: number;
		resumeTimeStr: string | null;
		resumeCallback: ((fromBeginning: boolean) => void) | null;
		countdownSeconds?: number;
	}>({
		show: false,
		item: null,
		percent: 0,
		resumeTimeStr: null,
		resumeCallback: null,
		countdownSeconds: undefined,
	});

	const handleReplayChoice = (fromBeginning: boolean) => {
		const target = confirmReplayModal.item;
		const cb = confirmReplayModal.resumeCallback;
		confirmReplayModal.show = false;
		confirmReplayModal.item = null;
		confirmReplayModal.resumeCallback = null;
		if (cb) {
			cb(fromBeginning);
		} else if (target) {
			void openFullscreenEmbed(target, fromBeginning);
		}
	};

	const closeConfirmReplayModal = () => {
		confirmReplayModal.show = false;
		confirmReplayModal.item = null;
		confirmReplayModal.resumeCallback = null;
	};

	const openPositionModal = (item: Enlace) => {
		positionModal.item = item;
		const curr = getFurthestSeconds(item);
		positionModal.timeStr = curr > 0 ? formatSecondsToTime(curr) || String(curr) : '';
		positionModal.error = null;
		positionModal.show = true;
	};

	const closePositionModal = () => {
		positionModal.show = false;
		positionModal.item = null;
		positionModal.error = null;
	};

	const submitPositionModal = async () => {
		if (!positionModal.item) return;
		const targetSec = parseTimestampToSeconds(positionModal.timeStr);
		if (targetSec === null || targetSec < 0) {
			positionModal.error = 'Formato de tiempo inválido. Usá mm:ss, hh:mm:ss o segundos.';
			return;
		}
		const item = positionModal.item;
		const savedProg = item.youtubeId ? watchedProgress[item.youtubeId] : null;
		const dur = savedProg?.duration || item.duration || 0;
		if (dur > 0 && targetSec > dur) {
			positionModal.error = `El tiempo ingresado supera la duración del video (${formatSecondsToTime(dur)}).`;
			return;
		}

		const formatted = targetSec > 0 ? formatSecondsToTime(targetSec) : '0:00';
		const ok = await seekToTimestamp(item, targetSec, formatted);
		if (ok) {
			showToast(`Posición guardada: ${formatted}`, 'success');
			closePositionModal();
		} else {
			positionModal.error = 'Error al guardar la posición en el servidor.';
			showToast('Error al guardar posición en el servidor', 'error');
		}
	};

	// Estado del modal para editar datos del enlace
	const editModal = reactive<{
		show: boolean;
		item: Enlace | null;
	}>({
		show: false,
		item: null,
	});

	const openEditModal = (item: Enlace) => {
		editModal.item = item;
		editModal.show = true;
	};

	const closeEditModal = () => {
		editModal.show = false;
		editModal.item = null;
	};

	const handleSaveEdit = async (payload: {
		id: number;
		title: string;
		author: string | null;
		description: string | null;
		thumbnailUrl: string | null;
		publishedAt: string | null;
		isHidden: boolean;
	}) => {
		closeEditModal();
		await updateLinkData(payload);
	};

	// Context Menu State
	const contextMenu = reactive<ContextMenuState>({
		show: false,
		x: 0,
		y: 0,
		item: null,
	});

	const openContextMenu = (item: Enlace, event: MouseEvent | TouchEvent) => {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		let clientX = window.innerWidth / 2;
		let clientY = window.innerHeight / 2;
		if (event) {
			if ('touches' in event && event.touches && event.touches[0]) {
				clientX = event.touches[0].clientX;
				clientY = event.touches[0].clientY;
			} else if ('clientX' in event && event.clientX != null && event.clientX > 0) {
				clientX = event.clientX;
				clientY = event.clientY;
			}
		}

		const menuWidth = 240;
		const menuHeight = 480;
		const posX = Math.max(10, Math.min(clientX, window.innerWidth - menuWidth - 10));
		const posY = Math.max(10, Math.min(clientY, window.innerHeight - menuHeight - 10));

		contextMenu.item = item;
		contextMenu.x = posX;
		contextMenu.y = posY;
		contextMenu.show = true;
	};

	const closeContextMenu = () => {
		contextMenu.show = false;
		contextMenu.item = null;
	};

	const handleContextAction = async (action: string) => {
		const item = contextMenu.item;
		if (!item) {
			closeContextMenu();
			return;
		}

		if (action === 'delete') {
			if (!item.confirmDelete) {
				// First step: require explicit confirmation, keep menu open so user can confirm or cancel
				await removeEnlace(item);
				return;
			}
			closeContextMenu();
			await removeEnlace(item);
			return;
		}

		if (action === 'cancel_delete') {
			cancelDelete(item);
			closeContextMenu();
			return;
		}

		closeContextMenu();

		switch (action) {
			case 'play_now':
				void openFullscreenEmbed(item);
				break;
			case 'play_from_start':
				void openFullscreenEmbed(item, true);
				break;
			case 'set_position':
				openPositionModal(item);
				break;
			case 'toggle_watched':
				await toggleWatched(item);
				break;
			case 'refresh_metadata':
				await refreshLinkMetadata(item);
				break;
			case 'edit_link':
				openEditModal(item);
				break;
			case 'toggle_hidden':
				await toggleHidden(item);
				break;
			case 'open_author':
				if (item.authorUrl) {
					window.open(item.authorUrl, '_blank', 'noopener,noreferrer');
				}
				break;
			case 'copy_url':
				await copyUrl(item.url);
				break;
			case 'open_new_tab':
				window.open(item.url, '_blank', 'noopener,noreferrer');
				break;
		}
	};

	const handleCardClick = (item: Enlace, event: MouseEvent) => {
		if (item.embedRestricted) {
			if (event) event.preventDefault();
			window.open(item.url, '_blank', 'noopener,noreferrer');
			return;
		}
		if (embedFullscreen.value && item.isYouTube && !item.isYouTubeError) {
			if (event) event.preventDefault();

			// Si el video ya está visto en un 95% o marcado como completado, consultar al usuario con popup estilizado
			const pct = getProgress(item);
			if (isCompleted(item) || pct >= 95) {
				const curr = getFurthestSeconds(item);
				confirmReplayModal.item = item;
				confirmReplayModal.percent = pct;
				confirmReplayModal.resumeTimeStr = curr > 0 ? formatSecondsToTime(curr) : null;
				confirmReplayModal.resumeCallback = null;
				confirmReplayModal.countdownSeconds = undefined;
				confirmReplayModal.show = true;
				return;
			}

			void openFullscreenEmbed(item);
		}
	};

	const { copy } = useClipboard();

	const copyUrl = async (url: string) => {
		try {
			await copy(url);
			showToast('URL copiada al portapapeles', 'success');
		} catch {
			showToast('No se pudo copiar la URL', 'error');
		}
	};

	const seekTimestamp = async (item: Enlace, seconds: number, timeStr: string) => {
		if (!Number.isFinite(seconds) || seconds < 0) {
			showToast('Formato de timestamp inválido', 'error');
			return;
		}
		const formatted = timeStr || formatSecondsToTime(seconds);
		const ok = await seekToTimestamp(item, seconds, formatted);
		if (ok) {
			showToast(`Posición guardada: ${formatted}`, 'success');
		} else {
			showToast('Error al guardar la posición en el servidor', 'error');
		}
	};

	const clearSearch = () => {
		searchQuery.value = '';
	};

	// Cancela el autoplay, cierra el visor y aplica borrado lógico al enlace recién terminado
	const handleCloseAndDeleteActive = async () => {
		const currentItem = activeEmbed.value;
		cancelNextVideoCountdown();
		closeFullscreenEmbed();
		if (currentItem) {
			await removeEnlace(currentItem, { skipConfirm: true });
		}
	};

	// Global Keys & Global Paste
	const handleKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			if (countdownState.active) {
				cancelNextVideoCountdown();
				return;
			}
			if (contextMenu.show) {
				closeContextMenu();
			} else if (positionModal.show) {
				closePositionModal();
			} else if (activeEmbed.value) {
				closeFullscreenEmbed();
			}
		}
	};

	const handleGlobalPaste = (event: ClipboardEvent) => {
		const activeEl = document.activeElement;
		if (
			activeEl &&
			(activeEl.tagName === 'INPUT' ||
				activeEl.tagName === 'TEXTAREA' ||
				activeEl.tagName === 'SELECT' ||
				(activeEl as HTMLElement).isContentEditable)
		) {
			return;
		}
		if (activeEmbed.value) return;

		const clipboardData = event.clipboardData;
		if (!clipboardData) return;

		let pastedText = clipboardData.getData('text/plain') || clipboardData.getData('text');
		if (!pastedText && clipboardData.getData('text/html')) {
			try {
				const parser = new DOMParser();
				const doc = parser.parseFromString(clipboardData.getData('text/html'), 'text/html');
				const links = Array.from(doc.querySelectorAll('a[href]')).map((a) => (a as HTMLAnchorElement).href);
				if (links.length > 0) pastedText = links.join('\n');
			} catch {
				// Ignore
			}
		}

		if (!pastedText || !pastedText.trim()) return;

		// Only intercept paste when there is at least one valid URL in the clipboard text
		const extractedUrls = extractUrlsFromText(pastedText);
		if (extractedUrls.length === 0) {
			return;
		}

		event.preventDefault();
		newLinksText.value = extractedUrls.join('\n');
		showAddPanel.value = true;
		void submitManualLinks();
	};

	// Ocultamiento inteligente de cabecera en scroll hacia abajo para pantallas petizas o angostas
	const isHeaderHidden = ref(false);
	let lastScrollY = 0;

	const handleScroll = () => {
		if (typeof window === 'undefined') return;
		const currentScrollY = window.scrollY || document.documentElement.scrollTop || 0;
		const isShortOrNarrow = window.innerWidth < 768 || window.innerHeight < 650;

		if (!isShortOrNarrow) {
			isHeaderHidden.value = false;
			lastScrollY = currentScrollY;
			return;
		}

		// Cerrar menú contextual si se hace scroll
		if (contextMenu.show) {
			closeContextMenu();
		}

		// Si estamos cerca de la cima, siempre mostrar la cabecera
		if (currentScrollY <= 20) {
			isHeaderHidden.value = false;
			lastScrollY = currentScrollY;
			return;
		}

		// Scroll hacia abajo oculta la cabecera; scroll hacia arriba la muestra
		if (currentScrollY > lastScrollY && currentScrollY > 60) {
			isHeaderHidden.value = true;
		} else if (currentScrollY < lastScrollY) {
			isHeaderHidden.value = false;
		}
		lastScrollY = currentScrollY;
	};

	useEventListener('keydown', handleKeyDown);
	useEventListener('paste', handleGlobalPaste);
	useEventListener('scroll', handleScroll, { passive: true });
	useEventListener('resize', closeContextMenu, { passive: true });

	// Guardar y restaurar posición de scroll al cambiar entre la vista de tarjetas y la vista del iframe
	let savedLibraryScrollY = 0;
	watch(activeEmbed, async (next, prev) => {
		if (!prev && next) {
			savedLibraryScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
			isHeaderHidden.value = false;
			closeContextMenu();
		} else if (prev && !next) {
			await nextTick();
			if (typeof window !== 'undefined') {
				window.scrollTo({ top: savedLibraryScrollY, behavior: 'auto' });
			}
			lastScrollY = savedLibraryScrollY;
		}
	});

	onMounted(() => {
		void fetchEnlaces();
		void checkYouTubeAuthStatus();
	});
</script>

<template>
	<div class="flex min-h-screen flex-col bg-stone-950 text-stone-100">
		<!-- Toast Notificaciones -->
		<ToastNotification :message="toastMsg" :type="toastType" />

		<!-- Vista de biblioteca: se desmonta por completo al abrir el iframe para liberar memoria e imágenes -->
		<template v-if="!activeEmbed">
			<!-- Cabecera de ancho completo inspirada en Las Series del Dr@gón -->
			<header
				:inert="isHeaderHidden"
				class="sticky top-0 z-40 w-full border-b border-stone-800 bg-stone-900/90 px-4 py-3.5 shadow-xl backdrop-blur-md transition-transform duration-300 ease-in-out sm:px-6 md:px-8"
				:class="isHeaderHidden ? 'pointer-events-none -translate-y-full' : 'translate-y-0'"
			>
				<AppHeader
					v-model:search-query="searchQuery"
					v-model:origin-filter="originFilter"
					v-model:sort-order="sortOrder"
					v-model:max-cols="maxCols"
					v-model:autoplay-next="autoplayNext"
					:total-count="enlaces.length"
					:filtered-count="filteredEnlaces.length"
					:shorts-count="shortsCount"
					:regular-count="regularCount"
					:show-add-panel="showAddPanel"
					:is-pasting="isPasting"
					:is-refreshing-all="isRefreshingAll"
					:backend-status="backendStatus"
					:is-syncing="isSyncing"
					@toggle-add-panel="showAddPanel = !showAddPanel"
					@add-from-clipboard="addFromClipboard"
					@clear-search="clearSearch"
					@refresh-all="refreshAllMetadata"
					@retry-sync="checkBackendHealth(true)"
				/>
			</header>

			<!-- Contenido principal centrado y responsivo según cantidad de columnas -->
			<main
				class="mx-auto w-full flex-1 p-4 transition-all duration-300 sm:p-6"
				:class="maxCols > 3 ? 'max-w-[2000px]' : 'max-w-7xl'"
			>
				<!-- Aviso de sesión de YouTube -->
				<div
					v-if="originContext.isYouTubeLoggedOut && showLoginWarning"
					class="animate-fadeIn mb-6 flex items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-950/40 p-4 text-amber-200 shadow-lg"
				>
					<div class="flex items-start gap-3">
						<span class="text-xl">⚠️</span>
						<div class="space-y-1 text-xs">
							<p class="font-bold text-amber-300">Aviso de sesión de YouTube</p>
							<p class="text-stone-300">
								Algunos videos con restricción de edad pueden requerir que inicies sesión en YouTube en
								este navegador.
							</p>
							<p v-if="originContext.suggestedLocalUrl && !originContext.isMdnsLocal" class="mt-1">
								<a
									:href="originContext.suggestedLocalUrl"
									class="font-semibold text-amber-400 underline hover:text-amber-300"
								>
									Abrir vía {{ originContext.suggestedLocalUrl }}
								</a>
							</p>
						</div>
					</div>
					<button
						type="button"
						class="rounded px-2 py-1 text-xs text-stone-400 hover:text-stone-200"
						@click="dismissLoginWarning"
					>
						Descartar
					</button>
				</div>

				<!-- Panel para añadir enlaces -->
				<AddLinksModal
					v-model="newLinksText"
					:show="showAddPanel"
					:is-submitting="isSubmitting"
					:feedback="addFeedback"
					:feedback-success="addFeedbackSuccess"
					:report="addReport"
					@close="showAddPanel = false"
					@submit="submitManualLinks"
				/>

				<!-- Sección colapsable dedicada a YouTube Shorts -->
				<ShortsSection
					v-if="filteredShorts.length > 0"
					:items="filteredShorts"
					:force-expanded="originFilter === 'shorts'"
					:is-completed="isCompleted"
					:get-progress="getProgress"
					:get-display-timestamp="getDisplayTimestamp"
					:should-suggest-delete="shouldSuggestDelete"
					@card-click="handleCardClick"
					@delete="removeEnlace"
					@cancel-delete="cancelDelete"
					@ensure-noembed="ensureNoembedFallback"
					@toggle-description="(item, expanded) => (item.showDescription = expanded)"
					@open-position-modal="openPositionModal"
					@context-menu="openContextMenu"
					@copy-url="copyUrl"
					@seek-timestamp="seekTimestamp"
					@update-thumb-state="
						(item, step, url) => {
							item.thumbStep = step;
							if (url) item.currentThumbnailUrl = url;
							if (step > 0 || (url && !url.includes('/image'))) {
								item.hasImage = false;
								item.localImageUrl = null;
							}
						}
					"
				/>

				<!-- Sección principal de videos y enlaces -->
				<section
					v-if="filteredRegularEnlaces.length > 0"
					aria-labelledby="regular-links-heading"
					class="flex flex-col gap-4"
				>
					<div
						v-if="filteredShorts.length > 0"
						class="flex items-center justify-between border-b border-stone-800 pb-2.5"
					>
						<h2
							id="regular-links-heading"
							class="flex items-center gap-2 text-sm font-bold text-stone-300 md:text-base"
						>
							<span aria-hidden="true">🎬</span>
							<span>Videos y enlaces</span>
							<span
								class="rounded-full border border-stone-700 bg-stone-800 px-2 py-0.5 font-mono text-xs font-semibold text-stone-400"
							>
								{{ filteredRegularEnlaces.length }}
							</span>
						</h2>
					</div>

					<LinksGrid
						:items="filteredRegularEnlaces"
						:max-cols="maxCols"
						:hide-empty-state="true"
						:is-completed="isCompleted"
						:get-progress="getProgress"
						:get-display-timestamp="getDisplayTimestamp"
						:should-suggest-delete="shouldSuggestDelete"
						@card-click="handleCardClick"
						@delete="removeEnlace"
						@cancel-delete="cancelDelete"
						@ensure-noembed="ensureNoembedFallback"
						@toggle-description="(item, expanded) => (item.showDescription = expanded)"
						@open-position-modal="openPositionModal"
						@context-menu="openContextMenu"
						@copy-url="copyUrl"
						@seek-timestamp="seekTimestamp"
						@update-thumb-state="
							(item, step, url) => {
								item.thumbStep = step;
								if (url) item.currentThumbnailUrl = url;
								if (step > 0 || (url && !url.includes('/image'))) {
									item.hasImage = false;
									item.localImageUrl = null;
								}
							}
						"
					/>
				</section>

				<!-- Estado vacío unificado -->
				<div
					v-if="filteredShorts.length === 0 && filteredRegularEnlaces.length === 0"
					class="py-16 text-center text-stone-500"
				>
					<span class="mb-2 block text-4xl">🦫</span>
					<p class="text-sm">No se encontraron enlaces con los filtros aplicados.</p>
				</div>
			</main>
		</template>

		<!-- Vista dedicada del reproductor iframe (cuando está activo, las tarjetas quedan desmontadas) -->
		<VideoPlayerModal
			v-else
			v-model:autoplay-next="autoplayNext"
			:active-embed="activeEmbed"
			:player-error="playerError"
			:is-switching-video="isSwitchingVideo"
			:countdown-state="countdownState"
			@register-container="setFullscreenContainer"
			@close="closeFullscreenEmbed"
			@close-and-delete="handleCloseAndDeleteActive"
			@play-next-immediately="playNextVideoImmediately"
			@cancel-countdown="cancelNextVideoCountdown"
		/>

		<!-- Modal de Posición / Marcador -->
		<PositionModal
			v-model:time-str="positionModal.timeStr"
			:modal-state="positionModal"
			@close="closePositionModal"
			@submit="submitPositionModal"
			@set-preset="(val) => (positionModal.timeStr = val)"
		/>

		<!-- Modal Estilizado para Reiniciar o Continuar Video Visto -->
		<ConfirmReplayModal
			:show="confirmReplayModal.show"
			:item="confirmReplayModal.item"
			:progress-percent="confirmReplayModal.percent"
			:resume-time-str="confirmReplayModal.resumeTimeStr"
			:countdown-seconds="confirmReplayModal.countdownSeconds"
			:teleport-target="activeEmbed ? fullscreenContainerRef : null"
			@choose="handleReplayChoice"
			@close="closeConfirmReplayModal"
		/>

		<!-- Modal para editar datos del video -->
		<EditLinkModal :show="editModal.show" :item="editModal.item" @save="handleSaveEdit" @close="closeEditModal" />

		<!-- Menú Contextual -->
		<ContextMenu
			:menu-state="contextMenu"
			:is-completed="isCompleted"
			@close="closeContextMenu"
			@action="handleContextAction"
		/>
	</div>
</template>
