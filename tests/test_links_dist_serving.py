"""Test suite para verificar que main.py sirva estrictamente la versión compilada desde dist/ con allowlist segura.

Uso:
    pytest Tests/test_links_dist_serving.py
"""

# Ensure repository root is in sys.path
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main as links_main


@pytest.fixture
def client():
	return TestClient(links_main.app)


def test_main_defines_dist_dir():
	"""Verifica que main.py defina DIST_DIR y no dependa de url.html."""
	assert hasattr(links_main, "DIST_DIR"), "Links/main.py debe definir DIST_DIR"
	assert hasattr(links_main, "INDEX_HTML"), "Links/main.py debe definir INDEX_HTML"
	assert not hasattr(links_main, "HTML_FILE"), "Links/main.py ya no debe depender de HTML_FILE (url.html)"


def test_serve_compiled_missing_dist_shows_argentine_error(client, tmp_path):
	"""Verifica que si no existe dist/index.html se responda con error amigable en tono argentino."""
	fake_index = tmp_path / "non_existent_dist" / "index.html"
	with patch.object(links_main, "INDEX_HTML", fake_index):
		res = client.get("/")
		assert res.status_code in (404, 503)
		assert "dist/index.html" in res.text
		assert "npm run build" in res.text
		assert "joyita" in res.text.lower() or "ojo al piojo" in res.text.lower()


def test_serve_compiled_success(client, tmp_path):
	"""Verifica que cuando dist/index.html existe, se sirva correctamente."""
	dist_dir = tmp_path / "dist"
	dist_dir.mkdir(parents=True, exist_ok=True)
	index_file = dist_dir / "index.html"
	index_file.write_text("<!doctype html><html><body>Carpincho Compiled</body></html>", encoding="utf-8")

	with patch.object(links_main, "INDEX_HTML", index_file):
		res = client.get("/")
		assert res.status_code == 200
		assert "Carpincho Compiled" in res.text
		assert "text/html" in res.headers["content-type"]
		assert "no-cache" in res.headers.get("cache-control", "").lower()


def test_static_serving_allowlist_blocks_sensitive_files_and_path_traversal(client, tmp_path):
	"""Verifica que solo se sirvan archivos compilados dentro de DIST_DIR bajo allowlist explícita."""
	dist_dir = tmp_path / "dist"
	assets_dir = dist_dir / "assets"
	assets_dir.mkdir(parents=True, exist_ok=True)

	# Valid asset inside dist/assets
	valid_js = assets_dir / "app.js"
	valid_js.write_text("console.log('carpincho');", encoding="utf-8")

	# Valid static root file inside dist/
	valid_ico = dist_dir / "favicon.svg"
	valid_ico.write_text("<svg></svg>", encoding="utf-8")

	# Sensitive files accidentally placed in dist or parent dir
	dot_env = dist_dir / ".env"
	dot_env.write_text("SECRET=123", encoding="utf-8")
	py_source = dist_dir / "main.py"
	py_source.write_text("print('secret')", encoding="utf-8")
	parent_secret = tmp_path / "secret.txt"
	parent_secret.write_text("TOP_SECRET", encoding="utf-8")

	with patch.object(links_main, "DIST_DIR", dist_dir):
		# Allowed compiled assets work
		res_js = client.get("/assets/app.js")
		assert res_js.status_code == 200
		assert "carpincho" in res_js.text

		res_ico = client.get("/favicon.svg")
		assert res_ico.status_code == 200

		# Disallowed dotfiles, source files, config files, and traversal are blocked with 404
		assert client.get("/.env").status_code == 404
		assert client.get("/main.py").status_code == 404
		assert client.get("/package.json").status_code == 404
		assert client.get("/README.md").status_code == 404
		assert client.get("/assets/%2e%2e/.env").status_code == 404
		assert client.get("/assets/%2e%2e/%2e%2e/secret.txt").status_code == 404
		assert client.get("/%2e%2e/secret.txt").status_code == 404


def test_health_endpoint_includes_last_modified(client, tmp_path, monkeypatch):
	"""Verifica que /api/health exponga count y last_modified para sincronización entre dispositivos."""
	import db as links_db

	test_db = tmp_path / "links_health.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	res = client.get("/api/health")
	assert res.status_code == 200
	data = res.json()
	assert data["status"] == "ok"
	assert "count" in data
	assert "last_modified" in data
