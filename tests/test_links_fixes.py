"""test_links_fixes.py — Pruebas para las mejoras de seguridad, cache y enriquecimiento de Links.

Verifica la protección contra SSRF en metadatos, la delegación asíncrona del parseo HTML,
los encabezados no-cache en rutas catch-all de index.html y el reintento periódico
de metadatos y carátulas faltantes.

Uso:
    $ pytest Tests/test_links_fixes.py
"""

import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db as links_db
import main as links_main


@pytest.fixture
def client():
	return TestClient(links_main.app)


def test_catchall_serves_index_with_no_cache_headers(client, tmp_path):
	"""Verifica que el catch-all /{filename:path} sirva index.html con encabezados no-cache."""
	dist_dir = tmp_path / "dist"
	dist_dir.mkdir(parents=True, exist_ok=True)
	index_file = dist_dir / "index.html"
	index_file.write_text("<!doctype html><html><body>Carpincho Client Route</body></html>", encoding="utf-8")

	with patch.object(links_main, "DIST_DIR", dist_dir), patch.object(links_main, "INDEX_HTML", index_file):
		# Ruta SPA típica sin extensión de archivo
		res = client.get("/enlaces-recientes")
		assert res.status_code == 200
		assert "Carpincho Client Route" in res.text
		cache_control = res.headers.get("cache-control", "").lower()
		assert "no-cache" in cache_control
		assert "no-store" in cache_control


@pytest.mark.anyio
async def test_get_url_metadata_blocks_ssrf_internal_ips():
	"""Verifica que get_url_metadata bloquee URLs que apunten a loopback, red local o IPs privadas."""
	# Intentos de SSRF a localhost y LAN
	ssrf_urls = [
		"http://127.0.0.1:8080/admin",
		"http://localhost:6379/keys",
		"http://192.168.1.1/router-login",
		"http://10.0.0.1/status",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::1]/secret",
	]

	with patch("httpx.AsyncClient.get") as mock_get:
		for target_url in ssrf_urls:
			meta = await links_main.get_url_metadata(target_url)
			assert meta["title"] is None
			assert meta["description"] is None
			assert meta["published_at"] is None
		# Ojo al piojo: no debe haberse disparado ninguna petición HTTP hacia la red interna
		mock_get.assert_not_called()


def test_get_links_needing_enrichment_retries_missing_metadata(tmp_path, monkeypatch):
	"""Verifica que get_links_needing_enrichment reintente enlaces con metadata o carátulas faltantes que lleven tiempo sin actualizar."""
	fake_db = tmp_path / "test_retry_enrichment.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	# 1. Enlace completamente nuevo (metadata_fetched = 0) -> Siempre necesita enriquecimiento
	item_new = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=nuevo123456",
		title="Video Nuevo",
	)
	assert item_new is not None

	# 2. Enlace enriquecido pero sin published_at ni imagen, actualizado HACE RATO (> 1 hora)
	item_stale_partial = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=stale123456",
		title="Video Antiguo Parcial",
	)
	assert item_stale_partial is not None
	# Marcamos como fetched pero sin published_at ni imagen, y fecha antigua
	with links_db.get_db_cursor() as cursor:
		cursor.execute(
			"""
			UPDATE links
			SET metadata_fetched = 1,
			    published_at = NULL,
			    image_blob = NULL,
			    updated_at = datetime('now', '-2 hours')
			WHERE id = ?
			""",
			(item_stale_partial["id"],),
		)

	# 3. Enlace enriquecido sin published_at, pero recién actualizado (NO debe spamear en bucle)
	item_recent_partial = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=recent12345",
		title="Video Reciente Parcial",
	)
	assert item_recent_partial is not None
	with links_db.get_db_cursor() as cursor:
		cursor.execute(
			"""
			UPDATE links
			SET metadata_fetched = 1,
			    published_at = NULL,
			    image_blob = NULL,
			    updated_at = CURRENT_TIMESTAMP
			WHERE id = ?
			""",
			(item_recent_partial["id"],),
		)

	# 4. Enlace completamente enriquecido (con published_at e imagen) -> NO necesita reintento
	item_complete = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=completo123",
		title="Video Completo",
	)
	assert item_complete is not None
	with links_db.get_db_cursor() as cursor:
		cursor.execute(
			"""
			UPDATE links
			SET metadata_fetched = 1,
			    published_at = '2026-11-10T12:00:00Z',
			    image_blob = X'89504E47',
			    updated_at = datetime('now', '-2 hours')
			WHERE id = ?
			""",
			(item_complete["id"],),
		)

	needing = links_db.get_links_needing_enrichment()
	needing_ids = [row["id"] for row in needing]

	# Debe incluir el nuevo y el parcial antiguo que no fue reintentado recientemente
	assert item_new["id"] in needing_ids
	assert item_stale_partial["id"] in needing_ids
	# No debe incluir el parcial recién tocado (evita bucle infinito) ni el completo
	assert item_recent_partial["id"] not in needing_ids
	assert item_complete["id"] not in needing_ids
