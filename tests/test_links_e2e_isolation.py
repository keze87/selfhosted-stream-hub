"""test_links_e2e_isolation.py — Pruebas de aislamiento E2E para el servidor y DB de Links.

Verifica que las variables de entorno de pruebas (`LINKS_ENABLE_TEST_ROUTES`,
`LINKS_DISABLE_EXTERNAL_FETCH`, `LINKS_DISABLE_SEED`) protejan el entorno local,
eviten tráfico saliente y habiliten el reinicio controlado de tablas en E2E.

Uso:
    $ pytest Tests/test_links_e2e_isolation.py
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


def test_reset_route_returns_404_when_test_routes_disabled(client, tmp_path, monkeypatch):
	"""Verifica que POST /api/test/reset devuelva 404 cuando LINKS_ENABLE_TEST_ROUTES no vale 1."""
	fake_db = tmp_path / "reset_disabled.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.delenv("LINKS_ENABLE_TEST_ROUTES", raising=False)
	links_db.init_db()

	links_db.add_link_record("https://www.youtube.com/watch?v=keep0000001", "Enlace protegido")

	res = client.post("/api/test/reset")
	assert res.status_code == 404
	assert len(links_db.get_links()) == 1


def test_reset_route_clears_links_and_progress_when_enabled(client, tmp_path, monkeypatch):
	"""Verifica que POST /api/test/reset vacíe links y progress cuando LINKS_ENABLE_TEST_ROUTES=1."""
	fake_db = tmp_path / "reset_enabled.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.setenv("LINKS_ENABLE_TEST_ROUTES", "1")
	links_db.init_db()

	links_db.add_link_record("https://www.youtube.com/watch?v=temp0000001", "Enlace temporal")
	links_db.save_progress_record("temp0000001", 42.0, 120.0)
	assert len(links_db.get_links()) == 1
	assert "temp0000001" in links_db.get_progress_map()

	res = client.post("/api/test/reset")
	assert res.status_code == 200
	assert res.json() == {"reset": True}
	assert links_db.get_links(include_deleted=True) == []
	assert links_db.get_progress_map() == {}


def test_create_link_skips_external_enrichment_when_disabled(client, tmp_path, monkeypatch):
	"""Verifica que POST /api/links omita enrich_link_metadata_and_image si LINKS_DISABLE_EXTERNAL_FETCH=1."""
	fake_db = tmp_path / "no_fetch.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.setenv("LINKS_DISABLE_EXTERNAL_FETCH", "1")
	links_db.init_db()

	mock_enrich = AsyncMock(side_effect=AssertionError("No debe enriquecer afuera cuando está deshabilitado"))
	with patch("main.enrich_link_metadata_and_image", new=mock_enrich):
		res = client.post(
			"/api/links",
			json={
				"url": "https://www.youtube.com/watch?v=offline0001",
				"title": "Video Offline",
				"author": "Canal Test",
			},
		)

	assert res.status_code == 200
	body = res.json()
	assert body["success"] is True
	assert body["count"] == 1
	assert body["added"][0]["title"] == "Video Offline"
	assert mock_enrich.call_count == 0


def test_init_db_skips_seed_m3u_when_disabled(tmp_path, monkeypatch):
	"""Verifica que init_db omita el sembrado desde SEED_M3U_FILE si LINKS_DISABLE_SEED=1."""
	fake_db = tmp_path / "no_seed.db"
	seed_file = tmp_path / "links.m3u"
	seed_file.write_text("https://www.youtube.com/watch?v=seeded00001\n", encoding="utf-8")

	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.setattr(links_db, "SEED_M3U_FILE", seed_file)
	monkeypatch.setenv("LINKS_DISABLE_SEED", "1")

	links_db.init_db()
	assert links_db.get_links() == []
