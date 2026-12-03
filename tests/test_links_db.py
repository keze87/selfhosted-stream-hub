import sqlite3
import subprocess
import sys
from pathlib import Path

# Ensure repository root is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from datetime import UTC

import db as links_db


def test_backup_dir_is_subfolder_of_data_dir():
	assert links_db.BACKUP_DIR == links_db.DATA_DIR / "backups"
	assert links_db.BACKUP_DIR != links_db.DATA_DIR


def test_perform_weekly_backup_isolates_in_backups_dir(tmp_path, monkeypatch):
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	test_backup_dir = test_data_dir / "backups"
	test_db = test_data_dir / "links.db"

	# Initialize a test database
	conn = sqlite3.connect(test_db)
	conn.execute("CREATE TABLE test (id INT, val TEXT)")
	conn.execute("INSERT INTO test VALUES (1, 'hello')")
	conn.commit()
	conn.close()

	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	monkeypatch.setattr(links_db, "BACKUP_DIR", test_backup_dir)

	backup_path = links_db.perform_weekly_backup(force=True)
	assert backup_path is not None
	assert backup_path.exists()
	assert backup_path.parent == test_backup_dir
	assert backup_path.name.startswith("links_")

	# Verify root DB dir was not polluted
	assert len(list(test_data_dir.glob("links_*.db"))) == 0
	# Verify backup dir contains the snapshot
	assert len(list(test_backup_dir.glob("links_*.db"))) == 1


def test_cleanup_old_backups(tmp_path, monkeypatch):
	test_backup_dir = tmp_path / "backups"
	test_backup_dir.mkdir()

	# Create 5 dummy weekly backup files
	for week in range(10, 15):
		(test_backup_dir / f"links_2026_w{week}.db").write_text("test")

	monkeypatch.setattr(links_db, "BACKUP_DIR", test_backup_dir)

	# Keep only 2
	links_db.cleanup_old_backups(keep=2)

	remaining = sorted([p.name for p in test_backup_dir.glob("links_*.db")])
	assert remaining == ["links_2026_w13.db", "links_2026_w14.db"]


def test_init_db_does_not_trigger_backup(tmp_path, monkeypatch):
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	test_backup_dir = test_data_dir / "backups"
	test_db = test_data_dir / "links.db"

	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	monkeypatch.setattr(links_db, "BACKUP_DIR", test_backup_dir)

	links_db.init_db()
	assert test_db.exists()

	# Ensure no backups folder or files were created by init_db
	if test_backup_dir.exists():
		assert len(list(test_backup_dir.glob("links_*.db"))) == 0


def test_links_health_endpoint(tmp_path, monkeypatch):
	from fastapi.testclient import TestClient

	import main as links_main

	test_db = tmp_path / "links.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	client = TestClient(links_main.app)
	res = client.get("/api/health")
	assert res.status_code == 200
	data = res.json()
	assert data["status"] == "ok"
	assert data["service"] == "links"
	assert "count" in data
	assert "timestamp" in data

	res_root = client.get("/health")
	assert res_root.status_code == 200
	assert res_root.json()["status"] == "ok"


def test_links_image_caching_and_304(tmp_path, monkeypatch):
	from fastapi.testclient import TestClient

	import main as links_main

	test_db = tmp_path / "links_img.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	record = links_db.add_link_record("https://example.com/stream", "Test Stream")
	assert record is not None
	link_id = record["id"]
	dummy_blob = b"\xff\xd8\xff\xe0LINKS_TEST_IMAGE_BLOB"
	links_db.save_link_image(link_id, dummy_blob, "image/jpeg")

	client = TestClient(links_main.app)
	res = client.get(f"/api/links/{link_id}/image")
	assert res.status_code == 200
	assert res.content == dummy_blob
	assert "ETag" in res.headers
	assert "max-age" in res.headers["Cache-Control"]
	etag = res.headers["ETag"]

	# Conditional request with If-None-Match
	res_304 = client.get(f"/api/links/{link_id}/image", headers={"If-None-Match": etag})
	assert res_304.status_code == 304
	assert res_304.headers["ETag"] == etag
	assert res_304.content == b""


def test_db_metadata_tracks_last_modified(tmp_path, monkeypatch):
	test_db = tmp_path / "links_meta.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	initial_mod = links_db.get_db_last_modified()
	assert initial_mod is not None

	# Explicitly touch
	touched = links_db.touch_db_modified()
	assert touched is not None
	fetched = links_db.get_db_last_modified()
	assert fetched is not None
	assert abs((touched - fetched).total_seconds()) < 1.0


def test_mutating_actions_update_last_modified(tmp_path, monkeypatch):
	test_db = tmp_path / "links_mut.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	t0 = links_db.get_db_last_modified()

	import time

	time.sleep(0.01)
	record = links_db.add_link_record("https://example.com/item1", "Item 1")
	t1 = links_db.get_db_last_modified()
	assert t1 >= t0

	time.sleep(0.01)
	links_db.save_progress_record("item1", 50.0, 100.0)
	t2 = links_db.get_db_last_modified()
	assert t2 >= t1

	time.sleep(0.01)
	links_db.delete_link_by_id_or_url(record["id"])
	t3 = links_db.get_db_last_modified()
	assert t3 >= t2


def test_get_db_last_modified_fallback_on_legacy_db(tmp_path, monkeypatch):
	test_db = tmp_path / "legacy.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	with sqlite3.connect(test_db) as conn:
		conn.execute("""
			CREATE TABLE links (
				id INTEGER PRIMARY KEY,
				url TEXT UNIQUE,
				updated_at TIMESTAMP
			)
		""")
		conn.execute("""
			CREATE TABLE progress (
				item_key TEXT PRIMARY KEY,
				updated_at TIMESTAMP
			)
		""")
		conn.execute("INSERT INTO links VALUES (1, 'https://test.com', '2026-09-01 12:00:00')")
		conn.execute("INSERT INTO progress VALUES ('key1', '2026-09-05 18:30:00')")
		conn.commit()

	last_mod = links_db.get_db_last_modified()
	assert last_mod is not None
	assert last_mod.year == 2026
	assert last_mod.month == 9
	assert last_mod.day == 5
	assert last_mod.hour == 18
	assert last_mod.minute == 30


def test_autofetch_restores_when_db_missing(tmp_path, monkeypatch):
	monkeypatch.setenv("LINKS_AUTOFETCH", "1")
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	(test_data_dir / ".git").mkdir()
	test_db = test_data_dir / "links.db"
	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	# Mock git fetch and git log
	def mock_run(cmd, *args, **kwargs):
		if "fetch" in cmd:
			return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
		if "log" in cmd and any("%ct" in str(c) for c in cmd):
			return subprocess.CompletedProcess(cmd, 0, stdout="1791197835\n", stderr="")
		if "checkout" in cmd:
			return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
		return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

	restore_calls = []

	def mock_restore(target, db_dir, repo_dir, key=None, **kwargs):
		restore_calls.append((target, db_dir, repo_dir))
		with sqlite3.connect(test_db) as conn:
			conn.execute("CREATE TABLE t (id INT)")
		return True

	monkeypatch.setattr(subprocess, "run", mock_run)
	import sys

	sys.modules["carpincho_backup"] = type(sys)("carpincho_backup")
	sys.modules["carpincho_backup"].restore_database = mock_restore
	sys.modules["carpincho_backup"].get_or_create_password = lambda p: "pass"
	sys.modules["carpincho_backup"].derive_key_from_password = lambda p: b"0" * 64

	res = links_db.autofetch_github_backup()
	assert res["status"] == "restored"
	assert len(restore_calls) == 1
	assert restore_calls[0][0] == "links"


def test_autofetch_restores_when_remote_is_newer(tmp_path, monkeypatch):
	monkeypatch.setenv("LINKS_AUTOFETCH", "1")
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	(test_data_dir / ".git").mkdir()
	test_db = test_data_dir / "links.db"
	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	links_db.init_db()
	# Set local modified to epoch 1000
	from datetime import datetime

	t_old = datetime.fromtimestamp(1000, tz=UTC)
	links_db.set_db_last_modified(t_old)

	# Remote timestamp is epoch 2000
	def mock_run(cmd, *args, **kwargs):
		if "fetch" in cmd:
			return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
		if "log" in cmd and any("%ct" in str(c) for c in cmd):
			return subprocess.CompletedProcess(cmd, 0, stdout="2000\n", stderr="")
		return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

	restore_calls = []

	def mock_restore(target, db_dir, repo_dir, key=None, **kwargs):
		restore_calls.append(target)
		return True

	monkeypatch.setattr(subprocess, "run", mock_run)
	import sys

	sys.modules["carpincho_backup"] = type(sys)("carpincho_backup")
	sys.modules["carpincho_backup"].restore_database = mock_restore
	sys.modules["carpincho_backup"].get_or_create_password = lambda p: "pass"
	sys.modules["carpincho_backup"].derive_key_from_password = lambda p: b"0" * 64

	res = links_db.autofetch_github_backup()
	assert res["status"] == "restored"
	assert len(restore_calls) == 1


def test_autofetch_skips_when_local_is_newer_or_equal(tmp_path, monkeypatch):
	monkeypatch.setenv("LINKS_AUTOFETCH", "1")
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	(test_data_dir / ".git").mkdir()
	test_db = test_data_dir / "links.db"
	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	links_db.init_db()
	from datetime import datetime

	t_new = datetime.fromtimestamp(5000, tz=UTC)
	links_db.set_db_last_modified(t_new)

	# Remote timestamp is epoch 2000
	def mock_run(cmd, *args, **kwargs):
		if "fetch" in cmd:
			return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
		if "log" in cmd and any("%ct" in str(c) for c in cmd):
			return subprocess.CompletedProcess(cmd, 0, stdout="2000\n", stderr="")
		return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

	restore_calls = []

	def mock_restore(target, db_dir, repo_dir, key=None, **kwargs):
		restore_calls.append(target)
		return True

	monkeypatch.setattr(subprocess, "run", mock_run)
	import sys

	sys.modules["carpincho_backup"] = type(sys)("carpincho_backup")
	sys.modules["carpincho_backup"].restore_database = mock_restore
	sys.modules["carpincho_backup"].get_or_create_password = lambda p: "pass"
	sys.modules["carpincho_backup"].derive_key_from_password = lambda p: b"0" * 64

	res = links_db.autofetch_github_backup()
	assert res["status"] == "up_to_date"
	assert len(restore_calls) == 0


def test_autofetch_handles_network_timeout(tmp_path, monkeypatch):
	monkeypatch.setenv("LINKS_AUTOFETCH", "1")
	test_data_dir = tmp_path / "DB"
	test_data_dir.mkdir()
	(test_data_dir / ".git").mkdir()
	test_db = test_data_dir / "links.db"
	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	def mock_run(cmd, *args, **kwargs):
		raise subprocess.TimeoutExpired(cmd, timeout=5.0)

	monkeypatch.setattr(subprocess, "run", mock_run)

	res = links_db.autofetch_github_backup()
	assert res["status"] == "fetch_failed"


def test_autofetch_handles_missing_git_repo(tmp_path, monkeypatch):
	monkeypatch.setenv("LINKS_AUTOFETCH", "1")
	test_data_dir = tmp_path / "DB_NO_GIT"
	test_data_dir.mkdir()
	test_db = test_data_dir / "links.db"
	monkeypatch.setattr(links_db, "DATA_DIR", test_data_dir)
	monkeypatch.setattr(links_db, "DB_FILE", test_db)

	res = links_db.autofetch_github_backup()
	assert res["status"] == "no_git_repo"


def test_links_backup_api_endpoints(tmp_path, monkeypatch):
	from fastapi.testclient import TestClient

	import main as links_main

	test_db = tmp_path / "links_api.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	monkeypatch.setattr(
		links_db,
		"autofetch_github_backup",
		lambda **kwargs: {"status": "up_to_date", "checked": True},
	)

	client = TestClient(links_main.app)
	res_post = client.post("/api/backup/autofetch")
	assert res_post.status_code == 200
	assert res_post.json()["status"] == "up_to_date"

	res_status = client.get("/api/backup/status")
	assert res_status.status_code == 200
	data = res_status.json()
	assert "last_modified" in data
	assert "db_exists" in data


def test_save_progress_reset(tmp_path, monkeypatch):
	test_db = tmp_path / "links_progress.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	# Mark as completed
	res1 = links_db.save_progress_record("vid_1", 100.0, 100.0, force_completed=True)
	assert res1["completed"] is True
	assert res1["maxWatchedTime"] == 100.0

	# Reset progress back to 0
	res2 = links_db.save_progress_record("vid_1", 0.0, 100.0, reset=True)
	assert res2["completed"] is False
	assert res2["currentTime"] == 0.0
	assert res2["maxWatchedTime"] == 0.0
	assert res2["percent"] == 0


def test_api_progress_reset(tmp_path, monkeypatch):
	from fastapi.testclient import TestClient

	import main as links_main

	test_db = tmp_path / "links_api_prog.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	client = TestClient(links_main.app)
	# Complete video
	r1 = client.post(
		"/api/progress", json={"item_key": "vid_api", "current_time": 120.0, "duration": 120.0, "force_completed": True}
	)
	assert r1.status_code == 200
	assert r1.json()["progress"]["completed"] is True

	# Reset via API
	r2 = client.post(
		"/api/progress", json={"item_key": "vid_api", "current_time": 0.0, "duration": 120.0, "reset": True}
	)
	assert r2.status_code == 200
	assert r2.json()["progress"]["completed"] is False
	assert r2.json()["progress"]["currentTime"] == 0.0


def test_save_progress_replaying_smaller_position_than_db(tmp_path, monkeypatch):
	test_db = tmp_path / "links_replaying.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	# El video estaba completado en 1000s
	res1 = links_db.save_progress_record("vid_replay", 1000.0, 1000.0, force_completed=True)
	assert res1["completed"] is True
	assert res1["maxWatchedTime"] == 1000.0

	# El usuario vuelve a ver el video desde el principio (ej: 15s) sin reset explícito
	res2 = links_db.save_progress_record("vid_replay", 15.0, 1000.0, force_completed=False)
	assert res2["completed"] is False
	assert res2["currentTime"] == 15.0
	assert res2["maxWatchedTime"] == 15.0
	assert res2["percent"] == 1


def test_save_progress_95_percent_completed(tmp_path, monkeypatch):
	test_db = tmp_path / "links_progress_95.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	# Duration 1000s, 950s watched (95%, remaining 50s > 15s) -> completed
	res = links_db.save_progress_record("vid_95", 950.0, 1000.0)
	assert res["percent"] == 95
	assert res["completed"] is True

	# Duration 1000s, 940s watched (94%, remaining 60s > 15s) -> not completed
	res_94 = links_db.save_progress_record("vid_94", 940.0, 1000.0)
	assert res_94["percent"] == 94
	assert res_94["completed"] is False


def test_links_db_description_field(tmp_path, monkeypatch):
	test_db = tmp_path / "links_desc.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	# Create a link with description
	link = links_db.add_link_record(
		url_raw="https://www.youtube.com/watch?v=desc123",
		title="Video con descripcion",
		description="Esta es una descripcion con https://example.com y saltos de linea",
	)
	assert link is not None
	assert "description" in link
	assert link["description"] == "Esta es una descripcion con https://example.com y saltos de linea"

	# Fetch via get_links
	links = links_db.get_links()
	assert len(links) == 1
	assert links[0]["description"] == "Esta es una descripcion con https://example.com y saltos de linea"

	# Update metadata with new description
	links_db.update_link_metadata(
		link_id=link["id"],
		description="Descripcion actualizada",
	)
	updated = links_db.get_link_by_id(link["id"])
	assert updated is not None
	assert updated["description"] == "Descripcion actualizada"


def test_get_url_metadata_extracts_youtube_description(monkeypatch):
	import httpx

	import main as links_main

	mock_html = """
	<html>
	<head>
		<meta property="og:title" content="Test Video" />
		<meta property="og:description" content="Meta fallback description" />
	</head>
	<body>
		<script>
		var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"Full description with\\nnewline and https://example.com link"}};
		</script>
	</body>
	</html>
	"""

	class MockResponse:
		status_code = 200
		text = mock_html

	class MockClient:
		def __init__(self, *args, **kwargs):
			pass

		async def __aenter__(self):
			return self

		async def __aexit__(self, *args):
			pass

		async def get(self, url, *args, **kwargs):
			return MockResponse()

	monkeypatch.setattr(httpx, "AsyncClient", MockClient)

	import asyncio

	meta = asyncio.run(links_main.get_url_metadata("https://www.youtube.com/watch?v=testvid"))
	assert meta.get("description") == "Full description with\nnewline and https://example.com link"


def test_parse_timestamp_formats():
	assert links_db.parse_timestamp_to_seconds("0:00") == 0
	assert links_db.parse_timestamp_to_seconds("0:34") == 34
	assert links_db.parse_timestamp_to_seconds("2:09") == 129
	assert links_db.parse_timestamp_to_seconds("3:44") == 224
	assert links_db.parse_timestamp_to_seconds("5:43") == 343
	assert links_db.parse_timestamp_to_seconds("1:15:30") == 4530


def test_save_progress_zero_duration_not_completed(tmp_path, monkeypatch):
	test_db = tmp_path / "links_progress_zero_dur.db"
	monkeypatch.setattr(links_db, "DB_FILE", test_db)
	links_db.init_db()

	# Saving progress when duration is unknown (0.0) should NOT complete the video
	res = links_db.save_progress_record("vid_nodur", 500.0, 0.0)
	assert res["duration"] == 0.0
	assert res["percent"] == 0
	assert res["completed"] is False

	# Explicit force_completed should still mark it as completed
	res_forced = links_db.save_progress_record("vid_nodur_forced", 500.0, 0.0, force_completed=True)
	assert res_forced["completed"] is True
