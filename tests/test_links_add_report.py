"""Pruebas TDD para el reporte explícito al agregar, actualizar o fallar enlaces.

Verifica que `db.add_link_record_detailed` y `POST /api/links` informen con precisión
qué enlaces fueron agregados, cuáles fueron actualizados (y qué cambió), y cuáles fallaron
con su motivo explícito.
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
	"""Devuelve un TestClient aislado de FastAPI."""
	return TestClient(links_main.app)


def test_add_link_record_detailed_distinguishes_created_updated_reactivated_and_failed(tmp_path, monkeypatch):
	"""Verifica los estados y cambios detallados devueltos por add_link_record_detailed."""
	fake_db = tmp_path / "add_report.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	# 1. Enlace nuevo -> status == "created"
	rec1, status1, changes1, err1 = links_db.add_link_record_detailed(
		"https://www.youtube.com/watch?v=newvid00001",
		title="Video Nuevo",
	)
	assert rec1 is not None
	assert status1 == "created"
	assert changes1 == []
	assert err1 is None

	# 2. Enlace duplicado con nuevo timestamp y título -> status == "updated" con detalle de cambios
	rec2, status2, changes2, err2 = links_db.add_link_record_detailed(
		"https://youtu.be/newvid00001?t=45",
		title="Video Nuevo Editado",
	)
	assert rec2 is not None
	assert rec2["id"] == rec1["id"]
	assert status2 == "updated"
	assert any("timestamp" in c.lower() for c in changes2)
	assert any("título" in c.lower() for c in changes2)
	assert err2 is None

	# 3. Enlace duplicado exacto sin cambios -> status == "updated" indicando que no hubo cambios nuevos
	rec3, status3, changes3, err3 = links_db.add_link_record_detailed(
		"https://youtu.be/newvid00001?t=45",
		title="Video Nuevo Editado",
	)
	assert rec3 is not None
	assert status3 == "updated"
	assert any("sin cambios" in c.lower() for c in changes3)
	assert err3 is None

	# 4. Enlace con borrado lógico reactivado -> status == "reactivated"
	assert links_db.delete_link_by_id_or_url(rec1["id"]) is True
	rec4, status4, changes4, err4 = links_db.add_link_record_detailed("https://www.youtube.com/watch?v=newvid00001")
	assert rec4 is not None
	assert status4 == "reactivated"
	assert any("reactivado" in c.lower() for c in changes4)
	assert err4 is None

	# 5. URLs inválidas -> devuelven None, status == "failed" y motivo explícito
	for bad_url in ("", "ftp://example.com/video.mp4", "esto no es url", "https://", "solotexto"):
		rec_bad, status_bad, changes_bad, err_bad = links_db.add_link_record_detailed(bad_url)
		assert rec_bad is None
		assert status_bad == "failed"
		assert changes_bad == []
		assert isinstance(err_bad, str) and len(err_bad) > 5


def test_post_api_links_returns_explicit_created_updated_and_failed(client, tmp_path, monkeypatch):
	"""Verifica que POST /api/links devuelva listas separadas de created, updated y failed."""
	fake_db = tmp_path / "api_report.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.setenv("LINKS_DISABLE_EXTERNAL_FETCH", "1")
	links_db.init_db()

	# Pre-cargar un enlace existente
	links_db.add_link_record("https://www.youtube.com/watch?v=exist000001", title="Video Existente")

	with patch("main.enrich_link_metadata_and_image"):
		res = client.post(
			"/api/links",
			json={
				"urls": [
					"https://www.youtube.com/watch?v=brandnew001",
					"https://youtu.be/exist000001?t=90",
					"ftp://bad-scheme.example/stream",
					"no es una url valida",
				]
			},
		)

	assert res.status_code == 200
	body = res.json()
	assert body["success"] is True
	assert body["count"] == 2
	assert len(body["added"]) == 2

	# Desglose explícito
	assert len(body["created"]) == 1
	assert body["created"][0]["url"] == "https://www.youtube.com/watch?v=brandnew001"

	assert len(body["updated"]) == 1
	assert body["updated"][0]["youtube_id"] == "exist000001"
	assert any("timestamp" in c.lower() for c in body["updated"][0]["changes"])

	assert len(body["failed"]) == 2
	failed_urls = [f["url"] for f in body["failed"]]
	assert "ftp://bad-scheme.example/stream" in failed_urls
	assert "no es una url valida" in failed_urls
	for fail in body["failed"]:
		assert fail["reason"]


def test_post_api_links_all_invalid_returns_400_with_failed_details(client, tmp_path, monkeypatch):
	"""Verifica que si fallan todos los enlaces, el 400 incluya la lista explícita de fallos."""
	fake_db = tmp_path / "api_all_fail.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	monkeypatch.setenv("LINKS_DISABLE_EXTERNAL_FETCH", "1")
	links_db.init_db()

	res = client.post(
		"/api/links",
		json={"urls": ["ftp://archivo.local/1", "texto invalido"]},
	)

	assert res.status_code == 400
	body = res.json()
	assert body["success"] is False
	assert len(body["failed"]) == 2
	assert body["failed"][0]["url"] == "ftp://archivo.local/1"
	assert body["failed"][0]["reason"]
	assert body["failed"][1]["url"] == "texto invalido"
	assert body["failed"][1]["reason"]
