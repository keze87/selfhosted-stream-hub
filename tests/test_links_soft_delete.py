"""test_links_soft_delete.py — Pruebas de borrado lógico y restauración para Los Links del Carpincho.

Verifica que la eliminación de enlaces utilice borrado lógico (`deleted_at`) en lugar de
borrado físico, manteniendo el historial en SQLite, excluyendo los borrados de las consultas
activas, permitiendo consultar la papelera, restaurar enlaces y reactivarlos al volver a agregarlos.

Uso:
    $ pytest Tests/test_links_soft_delete.py
"""

import sqlite3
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


def test_init_db_adds_deleted_at_column_on_new_and_legacy_db(tmp_path, monkeypatch):
	"""Verifica que init_db cree la columna deleted_at en bases nuevas y la migre en bases legacy."""
	# Base nueva
	new_db = tmp_path / "new_links.db"
	monkeypatch.setattr(links_db, "DB_FILE", new_db)
	links_db.init_db()

	with sqlite3.connect(new_db) as conn:
		cols = {row[1] for row in conn.execute("PRAGMA table_info(links)").fetchall()}
		indexes = {row[1] for row in conn.execute("PRAGMA index_list(links)").fetchall()}
	assert "deleted_at" in cols
	assert "idx_links_deleted_at" in indexes

	# Base legacy sin columna deleted_at
	legacy_db = tmp_path / "legacy_links.db"
	with sqlite3.connect(legacy_db) as conn:
		conn.execute("""
			CREATE TABLE links (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				url TEXT UNIQUE NOT NULL,
				title TEXT,
				author TEXT,
				author_url TEXT,
				thumbnail_url TEXT,
				is_youtube BOOLEAN DEFAULT 0,
				youtube_id TEXT,
				playlist_id TEXT,
				is_playlist BOOLEAN DEFAULT 0,
				timestamp_sec INTEGER DEFAULT 0,
				position INTEGER DEFAULT 0,
				created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
				updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
			)
		""")
		conn.execute("INSERT INTO links (url, title) VALUES ('https://example.com/legacy', 'Legacy')")
		conn.commit()

	monkeypatch.setattr(links_db, "DB_FILE", legacy_db)
	links_db.init_db()

	with sqlite3.connect(legacy_db) as conn:
		legacy_cols = {row[1] for row in conn.execute("PRAGMA table_info(links)").fetchall()}
		row = conn.execute("SELECT url, deleted_at FROM links WHERE url = 'https://example.com/legacy'").fetchone()
	assert "deleted_at" in legacy_cols
	assert row is not None
	assert row[1] is None


def test_delete_link_is_soft_delete_by_id_and_url(tmp_path, monkeypatch):
	"""Verifica que borrar por ID o URL marque deleted_at sin eliminar físicamente la fila de SQLite."""
	fake_db = tmp_path / "soft_delete.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	l1 = links_db.add_link_record("https://www.youtube.com/watch?v=softid00001", "Video 1")
	l2 = links_db.add_link_record("https://example.com/soft-url", "Enlace 2")
	assert l1 is not None and l2 is not None

	before_mod = links_db.get_db_last_modified()

	# Borrado por ID
	assert links_db.delete_link_by_id_or_url(l1["id"]) is True
	# Borrado por URL
	assert links_db.delete_link_by_id_or_url(l2["url"]) is True

	after_mod = links_db.get_db_last_modified()
	assert after_mod is not None and before_mod is not None
	assert after_mod >= before_mod

	# Confirmar que las filas siguen existiendo físicamente con deleted_at no nulo
	with sqlite3.connect(fake_db) as conn:
		conn.row_factory = sqlite3.Row
		rows = conn.execute("SELECT id, url, deleted_at, updated_at FROM links ORDER BY id ASC").fetchall()
	assert len(rows) == 2
	for row in rows:
		assert row["deleted_at"] is not None
		assert row["updated_at"] is not None


def test_deleting_already_soft_deleted_link_returns_false_and_404(client, tmp_path, monkeypatch):
	"""Verifica que reintentar borrar un enlace ya borrado devuelva False y HTTP 404."""
	fake_db = tmp_path / "soft_delete_twice.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	item = links_db.add_link_record("https://www.youtube.com/watch?v=twice000001", "Video Repetido")
	assert item is not None

	res1 = client.delete(f"/api/links/{item['id']}")
	assert res1.status_code == 200
	assert res1.json()["success"] is True

	# Segundo borrado debe fallar con False en DB y 404 en API
	assert links_db.delete_link_by_id_or_url(item["id"]) is False
	res2 = client.delete(f"/api/links/{item['id']}")
	assert res2.status_code == 404

	res3 = client.delete("/api/links", params={"url": item["url"]})
	assert res3.status_code == 404


def test_active_queries_and_endpoints_exclude_soft_deleted_links(client, tmp_path, monkeypatch):
	"""Verifica que todas las consultas y endpoints activos excluyan los enlaces borrados lógicamente."""
	fake_db = tmp_path / "soft_exclude.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	active = links_db.add_link_record("https://www.youtube.com/watch?v=active00001", "Activo")
	deleted = links_db.add_link_record("https://www.youtube.com/watch?v=deleted0001", "Borrado")
	assert active is not None and deleted is not None

	links_db.save_link_image(deleted["id"], b"\xff\xd8\xff\xe0FAKE", "image/jpeg")
	assert links_db.delete_link_by_id_or_url(deleted["id"]) is True

	# Consultas DB activas
	active_links = links_db.get_links()
	assert [x["id"] for x in active_links] == [active["id"]]
	assert links_db.get_link_by_id(deleted["id"]) is None
	assert links_db.get_link_image(deleted["id"]) == (None, None)

	needing_ids = [x["id"] for x in links_db.get_links_needing_enrichment()]
	assert deleted["id"] not in needing_ids
	assert active["id"] in needing_ids

	summary = links_db.get_links_health_summary()
	assert summary["count"] == 1

	# Endpoints activos
	res_links = client.get("/api/links")
	assert res_links.status_code == 200
	assert [x["id"] for x in res_links.json()] == [active["id"]]

	res_health = client.get("/api/health")
	assert res_health.status_code == 200
	assert res_health.json()["count"] == 1

	res_m3u = client.get("/api/m3u")
	assert res_m3u.status_code == 200
	assert active["url"] in res_m3u.text
	assert deleted["url"] not in res_m3u.text

	res_legacy_m3u = client.get("/links.m3u")
	assert res_legacy_m3u.status_code == 200
	assert active["url"] in res_legacy_m3u.text
	assert deleted["url"] not in res_legacy_m3u.text

	with patch("main.enrich_link_metadata_and_image", new=AsyncMock(return_value=None)) as mock_enrich:
		res_refresh_all = client.post("/api/links/refresh-all")
		assert res_refresh_all.status_code == 200
		assert res_refresh_all.json()["count"] == 1
		assert mock_enrich.call_count == 1
		assert mock_enrich.call_args[0][0] == active["id"]

	assert client.post(f"/api/links/{deleted['id']}/refresh").status_code == 404
	assert client.patch(f"/api/links/{deleted['id']}", json={"title": "No debería"}).status_code == 404
	assert client.get(f"/api/links/{deleted['id']}/image").status_code == 404


def test_explicit_deleted_queries_and_endpoints(client, tmp_path, monkeypatch):
	"""Verifica que include_deleted y /api/links/deleted expongan los enlaces borrados lógicamente."""
	fake_db = tmp_path / "soft_trash.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	l1 = links_db.add_link_record("https://www.youtube.com/watch?v=keep0000001", "Activo")
	l2 = links_db.add_link_record("https://www.youtube.com/watch?v=trash000001", "Papelera 1")
	assert l1 is not None and l2 is not None
	assert links_db.delete_link_by_id_or_url(l2["id"]) is True

	all_links = links_db.get_links(include_deleted=True)
	assert len(all_links) == 2
	by_id_deleted = links_db.get_link_by_id(l2["id"], include_deleted=True)
	assert by_id_deleted is not None
	assert by_id_deleted["deleted_at"] is not None

	trash = links_db.get_deleted_links()
	assert [x["id"] for x in trash] == [l2["id"]]

	res_all = client.get("/api/links", params={"include_deleted": "true"})
	assert res_all.status_code == 200
	assert len(res_all.json()) == 2

	res_trash = client.get("/api/links/deleted")
	assert res_trash.status_code == 200
	assert [x["id"] for x in res_trash.json()] == [l2["id"]]


def test_restore_soft_deleted_link(client, tmp_path, monkeypatch):
	"""Verifica la restauración desde DB y vía POST /api/links/{link_id}/restore."""
	fake_db = tmp_path / "soft_restore.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	l1 = links_db.add_link_record("https://www.youtube.com/watch?v=rest0000001", "Primero")
	l2 = links_db.add_link_record("https://www.youtube.com/watch?v=rest0000002", "Segundo")
	assert l1 is not None and l2 is not None

	# No se puede restaurar un enlace activo o inexistente
	assert links_db.restore_link_by_id_or_url(l1["id"]) is None
	assert links_db.restore_link_by_id_or_url(999999) is None
	assert client.post(f"/api/links/{l1['id']}/restore").status_code == 404
	assert client.post("/api/links/999999/restore").status_code == 404

	# Borramos l1 y lo restauramos vía endpoint
	assert links_db.delete_link_by_id_or_url(l1["id"]) is True
	res = client.post(f"/api/links/{l1['id']}/restore")
	assert res.status_code == 200
	body = res.json()
	assert body["success"] is True
	assert body["link"]["id"] == l1["id"]
	assert body["link"]["deleted_at"] is None

	# Al restaurarse queda arriba de la lista (position menor que l2)
	active = links_db.get_links()
	assert [x["id"] for x in active] == [l1["id"], l2["id"]]
	assert links_db.get_deleted_links() == []


def test_readding_soft_deleted_link_reactivates_without_duplicate(tmp_path, monkeypatch):
	"""Verifica que volver a agregar una URL o YouTube ID borrado lo reactive sin crear duplicados."""
	fake_db = tmp_path / "soft_reactivate.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	other = links_db.add_link_record("https://www.youtube.com/watch?v=other000001", "Otro")
	original = links_db.add_link_record("https://www.youtube.com/watch?v=react000001", "Original")
	assert other is not None and original is not None

	assert links_db.delete_link_by_id_or_url(original["id"]) is True

	# 1. Re-agregar con URL equivalente de YouTube (youtu.be)
	reactivated = links_db.add_link_record("https://youtu.be/react000001?t=30")
	assert reactivated is not None
	assert reactivated["id"] == original["id"]
	assert reactivated["deleted_at"] is None
	assert reactivated["timestamp_sec"] == 30
	assert reactivated["position"] < other["position"]

	# 2. Volver a borrar y re-agregar exactamente la misma URL (cubre ON CONFLICT(url))
	assert links_db.delete_link_by_id_or_url(original["id"]) is True
	reactivated_exact = links_db.add_link_record(reactivated["url"], "Título Reactivado")
	assert reactivated_exact is not None
	assert reactivated_exact["id"] == original["id"]
	assert reactivated_exact["deleted_at"] is None

	with sqlite3.connect(fake_db) as conn:
		total_rows = conn.execute("SELECT COUNT(*) FROM links").fetchone()[0]
	assert total_rows == 2


def test_merge_duplicate_youtube_links_ignores_and_soft_deletes(tmp_path, monkeypatch):
	"""Verifica que merge_duplicate_youtube_links ignore borrados y haga borrado lógico de duplicados."""
	fake_db = tmp_path / "soft_merge.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	with links_db.get_db_cursor() as cursor:
		# Dos duplicados activos y uno ya borrado lógicamente
		cursor.execute(
			"""
			INSERT INTO links (url, title, is_youtube, youtube_id, is_playlist, timestamp_sec, deleted_at)
			VALUES
				('https://www.youtube.com/watch?v=dup12345678', 'Dup 1', 1, 'dup12345678', 0, 50, NULL),
				('https://youtu.be/dup12345678', 'Dup 2', 1, 'dup12345678', 0, 10, NULL),
				('https://m.youtube.com/watch?v=dup12345678', 'Dup Borrado', 1, 'dup12345678', 0, 999, '2026-01-01 00:00:00')
			"""
		)
		merged = links_db.merge_duplicate_youtube_links(cursor)

	assert merged == 1
	active = links_db.get_links()
	assert len(active) == 1
	# Conservó el activo con mayor timestamp (50), sin tocar el borrado (999)
	assert active[0]["timestamp_sec"] == 50

	with sqlite3.connect(fake_db) as conn:
		rows = conn.execute("SELECT id, deleted_at FROM links").fetchall()
	assert len(rows) == 3
	assert sum(1 for _, d in rows if d is not None) == 2


def test_health_summary_works_on_unmigrated_legacy_table(tmp_path, monkeypatch):
	"""Verifica que get_links_health_summary no falle en tablas legacy sin columna deleted_at."""
	legacy_db = tmp_path / "legacy_health.db"
	monkeypatch.setattr(links_db, "DB_FILE", legacy_db)

	with sqlite3.connect(legacy_db) as conn:
		conn.execute("""
			CREATE TABLE links (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				url TEXT UNIQUE NOT NULL,
				created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
				updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
			)
		""")
		conn.execute("INSERT INTO links (url, updated_at) VALUES ('https://example.com/a', '2026-10-01 10:00:00')")
		conn.commit()

	summary = links_db.get_links_health_summary()
	assert summary["count"] == 1
	assert summary["last_modified"] == "2026-10-01 10:00:00"
