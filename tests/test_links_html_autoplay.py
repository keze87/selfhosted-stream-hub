"""Test suite para verificar la funcionalidad de reproducción continua, countdown y calidad 2160p en los fuentes y bundle compilado de Links.

Uso:
    pytest Tests/test_links_html_autoplay.py
"""

from pathlib import Path


def get_source_and_bundle_content() -> str:
	links_dir = Path(__file__).resolve().parents[1]
	src_dir = links_dir / "src"

	# Concatenate relevant source files and compiled dist assets if present
	parts: list[str] = []
	if src_dir.exists():
		for f in src_dir.rglob("*"):
			if f.is_file() and f.suffix in (".vue", ".ts", ".html"):
				parts.append(f.read_text(encoding="utf-8"))

	dist_dir = links_dir / "dist"
	if dist_dir.exists():
		for f in dist_dir.rglob("*"):
			if f.is_file() and f.suffix in (".js", ".html", ".css"):
				parts.append(f.read_text(encoding="utf-8"))

	return "\n".join(parts)


def test_autoplay_countdown_ten_seconds_defined():
	"""Verifica que el estado reactivo defina un countdown de 10 segundos."""
	content = get_source_and_bundle_content()
	assert "countdownState" in content, "Debe definirse countdownState en los componentes/composables"
	assert "seconds: 10" in content or "totalSeconds: 10" in content, (
		"El countdown debe estar configurado en 10 segundos"
	)


def test_autoplay_state_and_localstorage():
	"""Verifica que autoplayNext esté presente y se sincronice con localStorage."""
	content = get_source_and_bundle_content()
	assert "autoplayNext" in content, "Debe definirse la variable reactiva autoplayNext"
	assert "carpincho_links_autoplay" in content, "Debe persistir en localStorage bajo carpincho_links_autoplay"


def test_quality_2160p_hint():
	"""Verifica que se configure la calidad hd2160 (2160p) como sugerencia al cargar y reproducir."""
	content = get_source_and_bundle_content()
	assert "hd2160" in content, "Debe configurarse la calidad hd2160 (2160p) como sugerencia"


def test_switching_video_animation_classes():
	"""Verifica la presencia de la animación y estado para la transición suave al cambiar de video."""
	content = get_source_and_bundle_content()
	assert "isSwitchingVideo" in content, "Debe definirse el estado reactivo isSwitchingVideo"


def test_countdown_overlay_ui_and_accessibility():
	"""Verifica la interfaz del overlay de cuenta regresiva y atributos de accesibilidad."""
	content = get_source_and_bundle_content()
	assert 'role="status"' in content or 'aria-live="polite"' in content, (
		"El overlay de cuenta regresiva debe contar con atributos de accesibilidad"
	)
	assert "Reproducir ahora" in content or "Reproducir ya" in content, (
		"Debe incluir botón para reproducir inmediatamente el siguiente video"
	)
	assert "cancelNextVideoCountdown" in content or "cancelCountdown" in content or "Cancelar" in content, (
		"Debe incluir opción para cancelar la cuenta regresiva"
	)


def test_countdown_overlay_includes_close_and_delete_option():
	"""Verifica que el overlay de autoplay incluya el botón para cerrar y borrar el enlace actual."""
	links_dir = Path(__file__).resolve().parents[1]
	modal_src = (links_dir / "src" / "components" / "VideoPlayerModal.vue").read_text(encoding="utf-8")
	app_src = (links_dir / "src" / "App.vue").read_text(encoding="utf-8")
	assert "Cerrar y borrar link" in modal_src, "El overlay de autoplay debe incluir la opción 'Cerrar y borrar link'"
	assert "closeAndDelete" in modal_src, "VideoPlayerModal.vue debe emitir el evento closeAndDelete"
	assert "close-and-delete" in app_src or "closeAndDelete" in app_src, (
		"App.vue debe escuchar el evento close-and-delete del reproductor"
	)
