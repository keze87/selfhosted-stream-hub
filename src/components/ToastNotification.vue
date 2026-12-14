<!--
  ToastNotification.vue — Notificación flotante temporal (toast) para feedback al usuario.
  Muestra mensajes breves de éxito, advertencia o error con animación suave y tono amigable.
-->
<script setup lang="ts">
	defineProps<{
		message: string;
		type?: 'success' | 'error' | 'warning' | 'info';
	}>();
</script>

<template>
	<transition
		enter-active-class="transition duration-200 ease-out"
		enter-from-class="opacity-0 -translate-y-2"
		enter-to-class="opacity-100 translate-y-0"
		leave-active-class="transition duration-150 ease-in"
		leave-from-class="opacity-100 translate-y-0"
		leave-to-class="opacity-0 -translate-y-2"
	>
		<div
			v-if="message"
			:class="
				type === 'success'
					? 'border-emerald-500/60 bg-emerald-900/90 text-emerald-200'
					: type === 'error'
						? 'border-rose-500/60 bg-rose-900/90 text-rose-200'
						: type === 'info'
							? 'border-sky-500/60 bg-sky-950/90 text-sky-200'
							: 'border-amber-500/60 bg-amber-900/90 text-amber-200'
			"
			class="fixed top-4 right-4 z-50 flex max-w-md items-start gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium shadow-2xl backdrop-blur-md select-none"
		>
			<span class="leading-snug whitespace-pre-line">{{ message }}</span>
		</div>
	</transition>
</template>
