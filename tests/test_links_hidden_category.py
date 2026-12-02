"""test_links_hidden_category.py — Pruebas para la categoría oculta de enlaces.

Verifica que los enlaces puedan marcarse como ocultos (is_hidden), que el estado
se persista correctamente vía PATCH /api/links/{id}, que no se pierda ante
enriquecimientos automáticos y que se excluyan de la exportación M3U pública.

Uso:
    $ pytest Tests/test_links_hidden_category.py
"""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db as links_db
import main as links_main


@pytest.fixture
def client():
	return TestClient(links_main.app)


def test_hidden_category_patch_and_m3u_exclusion(client, tmp_path, monkeypatch):
	"""Verifica que un enlace oculto persista is_hidden y quede excluido de las listas M3U."""
	fake_db = tmp_path / "test_hidden_cat.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	visible = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		title="Video Visible",
	)
	hidden_target = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=oHg5SJYRHA0",
		title="Video Secreto del Carpincho",
	)
	assert visible is not None and hidden_target is not None
	assert visible.get("is_hidden") is False
	assert hidden_target.get("is_hidden") is False

	# Ocultamos el segundo enlace vía PATCH
	res = client.patch(f"/api/links/{hidden_target['id']}", json={"is_hidden": True})
	assert res.status_code == 200
	data = res.json()
	assert data["success"] is True
	assert data["link"]["is_hidden"] is True

	# GET /api/links devuelve el campo is_hidden actualizado
	all_links = client.get("/api/links").json()
	by_id = {item["id"]: item for item in all_links}
	assert by_id[visible["id"]]["is_hidden"] is False
	assert by_id[hidden_target["id"]]["is_hidden"] is True

	# Las playlists M3U públicas excluyen los enlaces ocultos
	m3u_res = client.get("/api/m3u")
	assert m3u_res.status_code == 200
	assert visible["url"] in m3u_res.text
	assert hidden_target["url"] not in m3u_res.text

	legacy_m3u_res = client.get("/links.m3u")
	assert legacy_m3u_res.status_code == 200
	assert visible["url"] in legacy_m3u_res.text
	assert hidden_target["url"] not in legacy_m3u_res.text

	# Volvemos a mostrar el enlace
	res_unhide = client.patch(f"/api/links/{hidden_target['id']}", json={"is_hidden": False})
	assert res_unhide.status_code == 200
	assert res_unhide.json()["link"]["is_hidden"] is False
	assert hidden_target["url"] in client.get("/api/m3u").text


def test_enrichment_preserves_hidden_flag(tmp_path, monkeypatch):
	"""Verifica que el enriquecimiento automático no deshaga el estado oculto del enlace."""
	fake_db = tmp_path / "test_hidden_preserve.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	created = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=9bZkp7q19f0",
		title="Título Original",
	)
	assert created is not None

	links_db.update_link_metadata(
		link_id=created["id"],
		is_hidden=True,
		is_user_override=True,
		user_overridden_fields=["is_hidden"],
	)

	# Simulamos un enriquecimiento automático posterior
	links_db.update_link_metadata(
		link_id=created["id"],
		title="Título Actualizado",
		author="Canal Actualizado",
		is_user_override=False,
	)

	final_link = links_db.get_link_by_id(created["id"])
	assert final_link is not None
	assert final_link["title"] == "Título Actualizado"
	assert final_link["is_hidden"] is True
