"""test_links_shorts.py — Pruebas de detección, migración y API de YouTube Shorts para Los Links del Carpincho.

Verifica el parseo de URLs de Shorts, la migración e inicialización de la columna `is_short`
con backfill sobre enlaces previos y la exposición de `is_short` en el backend y endpoints.

Uso:
    $ pytest Tests/test_links_shorts.py
"""

import sqlite3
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


def test_parse_youtube_info_detects_shorts_variants():
	"""Verifica que parse_youtube_info distinga Shorts de videos comunes, playlists y sitios externos."""
	short_urls = [
		"https://www.youtube.com/shorts/vowZqd7kbcM",
		"https://m.youtube.com/shorts/RUhSTIV8OPM?feature=share",
		"https://youtube.com/shorts/2QTweNIinQQ?t=12",
		"https://www.youtube.com/Shorts/Qfc9JrwowG0",
	]
	for url in short_urls:
		info = links_db.parse_youtube_info(url)
		assert info["is_youtube"] is True
		assert info["is_short"] is True
		assert info["youtube_id"] is not None
		assert info["is_playlist"] is False

	regular_urls = [
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ",
		"https://www.youtube.com/live/abc12345678",
		"https://www.youtube.com/playlist?list=PL1234567890",
	]
	for url in regular_urls:
		info = links_db.parse_youtube_info(url)
		assert info["is_youtube"] is True
		assert info["is_short"] is False

	external = links_db.parse_youtube_info("https://example.com/shorts/no-es-youtube")
	assert external["is_youtube"] is False
	assert external["is_short"] is False


def test_init_db_adds_is_short_column_and_backfills_legacy_rows(tmp_path, monkeypatch):
	"""Verifica que init_db agregue is_short y marque los Shorts existentes sin alterar videos largos."""
	legacy_db = tmp_path / "legacy_shorts.db"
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
		conn.execute(
			"""
			INSERT INTO links (url, title, is_youtube, youtube_id, is_playlist)
			VALUES
				('https://www.youtube.com/shorts/shortLegacy1', 'Short Legacy', 1, 'shortLegacy1', 0),
				('https://m.youtube.com/Shorts/shortLegacy2?si=abc', 'Short Mobile', 1, 'shortLegacy2', 0),
				('https://www.youtube.com/watch?v=longLegacy01', 'Video Largo', 1, 'longLegacy01', 0),
				('https://example.com/post', 'Otro Sitio', 0, NULL, 0)
			"""
		)
		conn.commit()

	monkeypatch.setattr(links_db, "DB_FILE", legacy_db)
	links_db.init_db()

	with sqlite3.connect(legacy_db) as conn:
		conn.row_factory = sqlite3.Row
		cols = {row["name"] for row in conn.execute("PRAGMA table_info(links)").fetchall()}
		rows = conn.execute("SELECT url, is_short FROM links ORDER BY id ASC").fetchall()

	assert "is_short" in cols
	by_url = {r["url"]: r["is_short"] for r in rows}
	assert by_url["https://www.youtube.com/shorts/shortLegacy1"] == 1
	assert by_url["https://m.youtube.com/Shorts/shortLegacy2?si=abc"] == 1
	assert by_url["https://www.youtube.com/watch?v=longLegacy01"] == 0
	assert by_url["https://example.com/post"] == 0


def test_add_and_list_links_persist_and_expose_is_short(client, tmp_path, monkeypatch):
	"""Verifica que add_link_record, get_links y GET /api/links persistan y devuelvan is_short."""
	fake_db = tmp_path / "shorts_api.db"
	monkeypatch.setattr(links_db, "DB_FILE", fake_db)
	links_db.init_db()

	short_rec = links_db.add_link_record("https://www.youtube.com/shorts/shortApi001", "Un Short Joyita")
	long_rec = links_db.add_link_record("https://www.youtube.com/watch?v=longApi0001", "Un Video Largo")
	assert short_rec is not None and long_rec is not None
	assert short_rec["is_short"] == 1
	assert long_rec["is_short"] == 0

	all_db = links_db.get_links()
	assert len(all_db) == 2
	by_id = {item["id"]: item for item in all_db}
	assert by_id[short_rec["id"]]["is_short"] == 1
	assert by_id[long_rec["id"]]["is_short"] == 0

	res = client.get("/api/links")
	assert res.status_code == 200
	api_by_id = {item["id"]: item for item in res.json()}
	assert api_by_id[short_rec["id"]]["is_short"] == 1
	assert api_by_id[long_rec["id"]]["is_short"] == 0
