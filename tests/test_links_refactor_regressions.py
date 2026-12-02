"""test_links_refactor_regressions.py — Pruebas de integración y verificación de regresiones del refactor de Links.

Verifica la recuperación y persistencia de carátulas progresivas, descripciones,
imágenes locales y metadatos de enlaces en el backend y bundle compilado.

Uso:
    $ pytest Tests/test_links_refactor_regressions.py
"""

import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db as links_db
import main as links_main


@pytest.fixture
def client():
	return TestClient(links_main.app)


def test_links_bundle_contains_thumbnail_and_description_features():
	"""Verifica que el bundle compilado y fuentes contengan la lógica de fallback progresivo y expansión de descripciones."""
	links_dir = Path(__file__).resolve().parents[1]
	src_dir = links_dir / "src"
	dist_dir = links_dir / "dist"

	content_parts = []
	for p in [src_dir, dist_dir]:
		if p.exists():
			for f in p.rglob("*"):
				if f.is_file() and f.suffix in (".ts", ".vue", ".js", ".html"):
					content_parts.append(f.read_text(encoding="utf-8"))
	all_content = "\n".join(content_parts)

	# 1. Fallback progresivo y detección de placeholders
	assert "maxresdefault.jpg" in all_content, "Debe soportar maxresdefault.jpg"
	assert "hqdefault.jpg" in all_content, "Debe soportar fallback hqdefault.jpg"
	assert "isPlaceholderThumbnail" in all_content, "Debe verificar placeholder de 120px de YouTube"
	assert "getNextThumbnailFallback" in all_content or "thumbStep" in all_content, "Debe manejar pasos de thumbnail"

	# 2. Descripciones completas y expansibles
	assert "showDescription" in all_content, "Debe permitir expandir/colapsar descripciones"
	assert "tokenizeDescription" in all_content, "Debe tokenizar de forma segura las descripciones"
	assert "timestamp-btn" in all_content, "Debe generar botones para timestamps en descripciones"

	# 3. Context menu completo
	assert "refresh_metadata" in all_content or "refreshMetadata" in all_content, "Debe permitir actualizar metadatos"
	assert "toggle_watched" in all_content or "toggleWatched" in all_content, "Debe permitir alternar estado de visto"

	# 4. Ordenamiento por fecha de publicación
	assert "published" in all_content, "Debe soportar ordenamiento por fecha de publicación"

	# 5. Ocultamiento de controles por inactividad y auto-ocultamiento de cabecera
	assert "isControlsVisible" in all_content or "hideTimer" in all_content, (
		"Debe soportar ocultar controles en visor por inactividad"
	)
	assert "isHeaderHidden" in all_content or "handleScroll" in all_content, (
		"Debe soportar auto-ocultamiento de cabecera al scrollear"
	)
	assert "isYouTubePlaceholderDescription" in all_content, (
		"Debe detectar y filtrar placeholders de descripcion de YouTube"
	)


def test_update_metadata_does_not_overwrite_with_null(tmp_path, monkeypatch):
	"""Verifica que un PATCH parcial o actualización no destruya descripción ni carátula existente."""
	fake_db = tmp_path / "test_regressions.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()
	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		title="Original Title",
		author="Original Author",
		author_url="https://youtube.com/@OriginalAuthor",
		thumbnail_url="https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
		description="Important original description with details",
	)
	assert created is not None
	link_id = created["id"]

	# Actualización parcial sólo del título
	links_db.update_link_metadata(link_id=link_id, title="New Title Only")

	links = links_db.get_links()
	target = next(l for l in links if l["id"] == link_id)

	assert target["title"] == "New Title Only"
	assert target["author"] == "Original Author"
	assert target["author_url"] == "https://youtube.com/@OriginalAuthor"
	assert target["description"] == "Important original description with details"
	assert target["thumbnail_url"] == "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"


@pytest.mark.anyio
async def test_refresh_endpoint_returns_updated_link(client, tmp_path, monkeypatch):
	"""Verifica que POST /links/{id}/refresh devuelva el link actualizado con sus campos intactos."""
	fake_db = tmp_path / "test_refresh.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()
	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		title="Pre-refresh Title",
		author="Pre-refresh Author",
		description="Keep this description",
	)
	assert created is not None
	link_id = created["id"]

	mock_enriched = {
		"id": link_id,
		"title": "Post-refresh Title Joyita",
		"author": "Post-refresh Author",
		"description": "Keep this description",
		"has_image": False,
	}

	with patch("main.enrich_link_metadata_and_image", new=AsyncMock(return_value=mock_enriched)):
		res = client.post(f"/api/links/{link_id}/refresh")
		assert res.status_code == 200
		body = res.json()
		assert body["success"] is True
		assert "link" in body
		assert body["link"]["id"] == link_id
		assert body["link"]["description"] == "Keep this description"


@pytest.mark.anyio
async def test_extract_url_metadata_full_description_with_quotes():
	"""Verifica que get_url_metadata extraiga descripciones completas con comillas y saltos sin truncar."""
	full_desc = 'Capítulo 1: Introducción\nCapítulo 2: El "Carpincho" en acción\n0:30 Timestamp clave'
	fake_html = f"""
	<html>
	<head>
		<meta property="og:title" content="Video de Prueba" />
		<meta name="description" content="Descripción corta cortada..." />
	</head>
	<body>
		<script>
			var ytInitialPlayerResponse = {{"videoDetails":{{"title":"Video de Prueba","shortDescription":{json.dumps(full_desc)}}}}};
		</script>
	</body>
	</html>
	"""

	mock_response = AsyncMock()
	mock_response.status_code = 200
	mock_response.text = fake_html

	with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=mock_response)):
		meta = await links_main.get_url_metadata("https://www.youtube.com/watch?v=xyz999")
		assert meta["description"] == full_desc
		assert 'El "Carpincho" en acción' in meta["description"]
		assert "cortada" not in meta["description"]


def test_published_at_schema_and_crud(tmp_path, monkeypatch):
	"""Verifica que la base de datos soporte la columna published_at y persista la fecha de publicación."""
	fake_db = tmp_path / "test_published.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=testpub1",
		title="Video con fecha",
		published_at="2024-03-15T12:00:00Z",
	)
	assert created is not None
	assert created["published_at"] == "2024-03-15T12:00:00Z"

	link_id = created["id"]
	fetched = links_db.get_link_by_id(link_id)
	assert fetched is not None
	assert fetched["published_at"] == "2024-03-15T12:00:00Z"

	links_db.update_link_metadata(link_id=link_id, published_at="2024-04-01")
	updated = links_db.get_link_by_id(link_id)
	assert updated["published_at"] == "2024-04-01T00:00:00Z"
	assert links_db.normalize_published_at("2026-11-05T23:19:19-08:00") == "2026-11-06T07:19:19Z"


@pytest.mark.anyio
async def test_extract_url_metadata_published_at():
	"""Verifica que get_url_metadata extraiga correctamente la fecha de publicación de YouTube."""
	fake_html = """
	<html>
	<head>
		<meta itemprop="datePublished" content="2024-05-20">
		<title>Video con fecha - YouTube</title>
	</head>
	<body>
		<script>
			var ytInitialPlayerResponse = {"videoDetails":{"title":"Video con fecha"}};
		</script>
	</body>
	</html>
	"""
	mock_response = AsyncMock()
	mock_response.status_code = 200
	mock_response.text = fake_html

	with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=mock_response)):
		meta = await links_main.get_url_metadata("https://www.youtube.com/watch?v=testpubdate")
		assert meta["published_at"] == "2024-05-20T00:00:00Z"


@pytest.mark.anyio
async def test_refresh_all_endpoint_updates_all_links(client, tmp_path, monkeypatch):
	"""Verifica que POST /links/refresh-all actualice masivamente todos los enlaces registrados."""
	fake_db = tmp_path / "test_refresh_all.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	# Insertamos un par de enlaces para refrescar en lote
	l1 = links_db.add_link_record(url_raw="https://www.youtube.com/watch?v=video1", title="Titulo viejo 1")
	l2 = links_db.add_link_record(url_raw="https://www.youtube.com/watch?v=video2", title="Titulo viejo 2")
	assert l1 is not None and l2 is not None

	mock_refresh = AsyncMock(return_value=None)
	with patch("main.enrich_link_metadata_and_image", new=mock_refresh):
		res = client.post("/api/links/refresh-all")
		assert res.status_code == 200
		body = res.json()
		assert body["success"] is True
		assert body["count"] == 2
		assert mock_refresh.call_count == 2


def test_youtube_placeholder_description_detection_and_cleaning(tmp_path, monkeypatch):
	"""Verifica que el backend descarte los placeholders genericos de YouTube como descripcion."""
	# Placeholder tipico en español que devuelve YouTube cuando el video no tiene descripcion
	yt_placeholder = (
		"Disfruta los videos y la música que te encantan, sube contenido original y compártelo con tus amigos..."
	)
	assert links_main.is_youtube_placeholder_description(yt_placeholder) is True

	# Descripcion legitima no debe ser descartada
	real_desc = "Este es un video copado con descripcion posta."
	assert links_main.is_youtube_placeholder_description(real_desc) is False

	# Limpieza en base de datos al inicializar
	fake_db = tmp_path / "test_clean_placeholders.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=MMG8xtxGtw0",
		title="The Irony in Elitism",
		description=yt_placeholder,
		published_at="2026-11-05T23:19:19-08:00",
	)
	assert created is not None
	link_id = created["id"]

	# Ejecutamos la sanitizacion de la base de datos
	links_db.sanitize_placeholder_descriptions()
	cleaned = links_db.get_link_by_id(link_id)
	assert cleaned is not None
	assert cleaned["description"] is None, "El placeholder generico de YouTube debe ser limpiado a NULL"


@pytest.mark.anyio
async def test_add_link_immediately_enriches_published_at(client, tmp_path, monkeypatch):
	"""Verifica que al agregar un video nuevo se extraiga y persista inmediatamente published_at."""
	fake_db = tmp_path / "test_add_published.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	mock_meta = {
		"title": "Video Nuevo Recien Agregado",
		"author": "Canal de Prueba",
		"author_url": "https://www.youtube.com/@CanalPrueba",
		"thumbnail_url": "https://i.ytimg.com/vi/abc123test/hqdefault.jpg",
		"description": "Una descripcion valida del video.",
		"published_at": "2026-11-10T14:30:00Z",
	}

	with patch("main.get_url_metadata", new=AsyncMock(return_value=mock_meta)):
		res = client.post("/api/links", json={"url": "https://www.youtube.com/watch?v=abc123test"})
		assert res.status_code == 200
		body = res.json()
		assert body["success"] is True
		assert len(body["added"]) == 1
		added = body["added"][0]
		assert added["published_at"] == "2026-11-10T14:30:00Z"

		# Verificamos persistencia en base de datos
		in_db = links_db.get_link_by_id(added["id"])
		assert in_db is not None
		assert in_db["published_at"] == "2026-11-10T14:30:00Z"


def test_placeholder_only_matches_start_and_no_infinite_enrichment(tmp_path, monkeypatch):
	"""Verifica que descripciones con subcadenas validas no se borren y metadata_fetched=1 corte el bucle infinito."""
	fake_db = tmp_path / "test_no_infinite.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	# Descripcion que menciona la frase en el medio no es placeholder
	legit_quote = "Analisis del slogan: Disfruta los videos y la música que te encantan en YouTube."
	assert links_main.is_youtube_placeholder_description(legit_quote) is False

	c1 = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=quote123456",
		title="Video con cita",
		description=legit_quote,
	)
	assert c1 is not None
	links_db.sanitize_placeholder_descriptions()
	after_sanitize = links_db.get_link_by_id(c1["id"])
	assert after_sanitize is not None
	assert after_sanitize["description"] == legit_quote

	# Video ya enriquecido (metadata_fetched=1) pero sin descripcion ni published_at NO debe reintentarse infinitamente
	c2 = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=nodesc12345",
		title="Video sin descripcion",
	)
	assert c2 is not None
	links_db.update_link_metadata(link_id=c2["id"], title="Video sin descripcion", metadata_fetched=True)
	pending = links_db.get_links_needing_enrichment()
	pending_ids = [item["id"] for item in pending]
	assert c2["id"] not in pending_ids, "Un enlace con metadata_fetched=1 no debe reintentarse infinitamente"


@pytest.mark.anyio
async def test_metadata_ignores_related_video_simple_text_outside_video_details():
	"""Verifica que get_url_metadata no tome description.simpleText de videos recomendados cuando shortDescription es vacio."""
	fake_html = """
	<html>
	<head>
		<meta property="og:title" content="Video Sin Descripcion" />
	</head>
	<body>
		<script>
			var ytInitialPlayerResponse = {"videoDetails":{"title":"Video Sin Descripcion","shortDescription":""}};
			var ytInitialData = {"compactVideoRenderer":{"description":{"simpleText":"Descripcion de otro video recomendado"}}};
		</script>
	</body>
	</html>
	"""
	mock_response = AsyncMock()
	mock_response.status_code = 200
	mock_response.text = fake_html

	with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=mock_response)):
		meta = await links_main.get_url_metadata("https://www.youtube.com/watch?v=MMG8xtxGtw0")
		assert meta["description"] is None


def test_health_uses_lightweight_summary_not_get_links(client, tmp_path, monkeypatch):
	"""Verifica que /api/health consulte el resumen ligero de SQLite en vez de cargar toda la tabla con get_links()."""
	fake_db = tmp_path / "test_health_summary.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()
	links_db.add_link_record(url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ", title="Test")

	with patch.object(links_db, "get_links", side_effect=AssertionError("get_links no debe llamarse en /health")):
		res = client.get("/api/health")
		assert res.status_code == 200
		data = res.json()
		assert data["count"] == 1
		assert data["status"] == "ok"
