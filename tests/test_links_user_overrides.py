"""test_links_user_overrides.py — Pruebas para edición de enlaces y preservación de sobrecargas de usuario.

Verifica que las modificaciones manuales realizadas por el usuario sobre título,
autor, descripción, carátula o fecha de publicación no sean sobreescritas por
las tareas automáticas de enriquecimiento de metadatos (background worker o refresh).

Uso:
    $ pytest Tests/test_links_user_overrides.py
"""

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


def test_manual_patch_registers_user_overrides(client, tmp_path, monkeypatch):
	"""Verifica que al editar manualmente un enlace vía PATCH /links/{id} se registren los campos sobrecargados."""
	fake_db = tmp_path / "test_overrides.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		title="Título Original de YouTube",
		author="Canal Original",
		description="Descripción original",
	)
	assert created is not None
	link_id = created["id"]

	# El usuario sobrecarga título y autor manualmente
	payload = {
		"title": "Mi Título Personalizado Joyita",
		"author": "El Carpincho Editor",
	}
	res = client.patch(f"/api/links/{link_id}", json=payload)
	assert res.status_code == 200
	assert res.json()["success"] is True

	# Consultamos la base de datos para verificar valores y campos sobrecargados
	updated = links_db.get_link_by_id(link_id)
	assert updated is not None
	assert updated["title"] == "Mi Título Personalizado Joyita"
	assert updated["author"] == "El Carpincho Editor"
	assert "user_overrides" in updated
	assert "title" in updated["user_overrides"]
	assert "author" in updated["user_overrides"]


@pytest.mark.anyio
async def test_auto_enrichment_preserves_user_overridden_fields(tmp_path, monkeypatch):
	"""Verifica que el enriquecimiento automático NO pise los campos sobrecargados por el usuario."""
	fake_db = tmp_path / "test_preserve_overrides.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		title="Título Inicial",
		author="Autor Inicial",
		description="Descripción inicial",
	)
	assert created is not None
	link_id = created["id"]

	# El usuario edita manualmente el título y la carátula
	custom_title = "Título que NO debe tocarse nunca más"
	custom_thumb = "https://misitio.local/mi-caratula-custom.jpg"
	links_db.update_link_metadata(
		link_id=link_id,
		title=custom_title,
		thumbnail_url=custom_thumb,
		is_user_override=True,
		user_overridden_fields=["title", "thumbnail_url"],
	)

	# Simulamos enriquecimiento automático (oEmbed / YouTube scraper) con nuevos datos
	mock_meta = {
		"title": "Título Nuevo Scrapeado de YouTube",
		"author": "Autor Nuevo Detectado",
		"author_url": "https://www.youtube.com/@NuevoAutor",
		"thumbnail_url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
		"description": "Nueva descripción extraída con éxito",
		"published_at": "2026-11-11T12:00:00Z",
	}

	mock_oembed_resp = AsyncMock()
	mock_oembed_resp.status_code = 200
	mock_oembed_resp.json = lambda: {
		"title": "Título Nuevo Scrapeado de YouTube",
		"author_name": "Autor Nuevo Detectado",
		"author_url": "https://www.youtube.com/@NuevoAutor",
		"thumbnail_url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
	}

	with (
		patch("httpx.AsyncClient.get", new=AsyncMock(return_value=mock_oembed_resp)),
		patch("main.get_url_metadata", new=AsyncMock(return_value=mock_meta)),
		patch("main.fetch_image_blob", new=AsyncMock(return_value=(b"fake_image_bytes", "image/jpeg"))),
	):
		await links_main.enrich_link_metadata_and_image(
			link_id=link_id,
			url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
			existing_thumb=custom_thumb,
		)

	# Verificamos estado en DB: título y carátula deben permanecer intactos
	final_link = links_db.get_link_by_id(link_id)
	assert final_link is not None
	assert final_link["title"] == custom_title, "El título sobrecargado por el usuario no debe sobreescribirse"
	assert final_link["thumbnail_url"] == custom_thumb, "La carátula personalizada no debe sobreescribirse"
	# Los campos que NO estaban sobrecargados sí debieron enriquecerse
	assert final_link["author"] == "Autor Nuevo Detectado"
	assert final_link["description"] == "Nueva descripción extraída con éxito"
	assert final_link["published_at"] == "2026-11-11T12:00:00Z"
