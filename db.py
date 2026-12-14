"""db.py — Capa de persistencia SQLite para Los Links del Carpincho.

Centraliza la gestión de base de datos SQLite en `DB/links.db`, proporcionando
operaciones CRUD sobre enlaces, sanitización de URLs, marcas de tiempo,
miniaturas, y sincronización/autofetch con repositorios de backup encriptados.

Uso:
    from Links import db

    db.init_db()
    enlace = db.add_link(url="https://youtube.com/watch?v=...", title="Mi Video")
"""

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from collections.abc import Generator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

BASE_DIR = Path(__file__).resolve().parent


def get_carpincho_config_dir() -> Path:
	"""Devuelve el directorio de configuración unificado (~/.config/carpincho o equivalente)."""
	env_cfg = os.getenv("CARPINCHO_CONFIG_DIR", "").strip()
	if env_cfg:
		cfg_dir = Path(env_cfg).expanduser().resolve()
	elif sys.platform == "win32":
		cfg_dir = Path(os.getenv("APPDATA", str(Path.home() / "AppData" / "Roaming"))) / "carpincho"
	elif sys.platform == "darwin":
		cfg_dir = Path.home() / "Library" / "Application Support" / "carpincho"
	else:
		cfg_dir = Path(os.getenv("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "carpincho"
	cfg_dir.mkdir(parents=True, exist_ok=True)
	return cfg_dir


def get_carpincho_data_dir() -> Path:
	"""Devuelve el directorio de datos unificado (~/.local/share/carpincho o equivalente)."""
	env_data = os.getenv("CARPINCHO_DATA_DIR", "").strip()
	if env_data:
		db_dir = Path(env_data).expanduser().resolve()
	elif sys.platform == "win32":
		db_dir = Path(os.getenv("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "carpincho"
	elif sys.platform == "darwin":
		db_dir = Path.home() / "Library" / "Application Support" / "carpincho"
	else:
		db_dir = Path(os.getenv("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / "carpincho"
	db_dir.mkdir(parents=True, exist_ok=True)
	return db_dir


def load_links_config() -> dict[str, Any]:
	"""Carga links.json desde el directorio de configuración si existe."""
	cfg_file = get_carpincho_config_dir() / "links.json"
	if cfg_file.is_file():
		try:
			data = json.loads(cfg_file.read_text(encoding="utf-8"))
			if isinstance(data, dict):
				return data
		except (OSError, ValueError):
			pass
	return {}


DATA_DIR = get_carpincho_data_dir()
_ENV_DB_PATH = os.getenv("LINKS_DB_PATH", "").strip()
DB_FILE = Path(_ENV_DB_PATH) if _ENV_DB_PATH else (DATA_DIR / "links.db")
BACKUP_DIR = DATA_DIR / "backups"
SEED_M3U_FILE = Path(os.getenv("LINKS_SEED_M3U", str(DATA_DIR / "links.m3u")))

# Migración heredada desde Links/links.db (omitida cuando se usa base temporal por entorno)
_LEGACY_DB_FILE = BASE_DIR / "links.db"
if not _ENV_DB_PATH and _LEGACY_DB_FILE.exists() and not DB_FILE.exists():
	try:
		shutil.copy2(_LEGACY_DB_FILE, DB_FILE)
	except (OSError, shutil.Error):
		pass

# Prefijos de textos genéricos que YouTube inyecta cuando un video no tiene descripción propia
YOUTUBE_PLACEHOLDER_PREFIXES: tuple[str, ...] = (
	"disfruta los videos y la música",
	"disfruta de los videos y la música",
	"enjoy the videos and music you love",
	"share your videos with friends, family, and the world",
	"profitez des vidéos et de la musique",
	"aproveite vídeos e música",
	"auf youtube findest du die angesagtesten videos",
)


def is_youtube_placeholder_description(desc: str | None) -> bool:
	"""Verifica si la descripción comienza con un placeholder genérico de YouTube."""
	if not desc:
		return False
	lower = desc.strip().lower()
	if not lower:
		return False
	return any(lower.startswith(prefix) for prefix in YOUTUBE_PLACEHOLDER_PREFIXES)


def normalize_published_at(raw_date: str | None) -> str | None:
	"""Normaliza una fecha de publicación a formato ISO UTC estricto (YYYY-MM-DDTHH:MM:SSZ)."""
	if not raw_date or not isinstance(raw_date, str):
		return None
	cleaned = raw_date.strip()
	if not cleaned:
		return None

	# Caso fecha simple YYYY-MM-DD
	if re.match(r"^\d{4}-\d{2}-\d{2}$", cleaned):
		try:
			dt = datetime.strptime(cleaned, "%Y-%m-%d").replace(tzinfo=UTC)
			return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
		except ValueError:
			return cleaned

	# Caso ISO con o sin zona horaria
	try:
		iso_candidate = cleaned.replace("Z", "+00:00") if cleaned.endswith("Z") else cleaned
		dt = datetime.fromisoformat(iso_candidate)
		if dt.tzinfo is None:
			dt = dt.replace(tzinfo=UTC)
		else:
			dt = dt.astimezone(UTC)
		return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
	except ValueError:
		return cleaned


@contextmanager
def get_db_cursor() -> Generator[sqlite3.Cursor, None, None]:
	"""Administrador de contexto que provee un cursor SQLite con commit/rollback automático."""
	DB_FILE.parent.mkdir(parents=True, exist_ok=True)
	conn = sqlite3.connect(DB_FILE, timeout=10.0)
	conn.row_factory = sqlite3.Row
	cursor = conn.cursor()
	try:
		yield cursor
		conn.commit()
	except Exception:
		conn.rollback()
		raise
	finally:
		conn.close()


def parse_timestamp_to_seconds(raw: Any) -> int:
	"""Convierte cadenas de tiempo como '0:34', '1:15:30', '16303s', '1h20m', '556' a segundos enteros."""
	if not raw:
		return 0
	val_str = str(raw).strip().lower()
	if re.match(r"^\d+s?$", val_str):
		return int(val_str.rstrip("s"))
	if ":" in val_str:
		parts = val_str.split(":")
		try:
			nums = [int(p) for p in parts]
			if len(nums) == 2:
				return nums[0] * 60 + nums[1]
			if len(nums) == 3:
				return nums[0] * 3600 + nums[1] * 60 + nums[2]
		except ValueError:
			pass
	total = 0
	matched = False
	h_match = re.search(r"(\d+)\s*h", val_str)
	if h_match:
		total += int(h_match.group(1)) * 3600
		matched = True
	m_match = re.search(r"(\d+)\s*m", val_str)
	if m_match:
		total += int(m_match.group(1)) * 60
		matched = True
	s_match = re.search(r"(\d+)\s*s", val_str)
	if s_match:
		total += int(s_match.group(1))
		matched = True
	return total if matched else 0


def validate_input_url(raw_url: str) -> tuple[str, str | None]:
	"""Valida y normaliza una URL entrante devolviendo (url_normalizada, motivo_error)."""
	raw = raw_url.strip()
	if not raw:
		return "", "La URL está vacía"
	if any(ch.isspace() for ch in raw):
		return "", "La URL contiene espacios en blanco"

	scheme_match = re.match(r"^([a-zA-Z][a-zA-Z\d+\-.]*):", raw)
	if scheme_match and "://" not in raw:
		scheme_name = scheme_match.group(1).lower()
		# Distinguir esquemas sin barras (mailto:, javascript:, data:) de host:puerto
		if scheme_name in {"javascript", "data", "vbscript", "file", "mailto", "tel"}:
			return "", f"Protocolo no soportado ({scheme_name}); solo se admiten HTTP y HTTPS"

	url = normalize_input_url(raw)
	try:
		parsed = urlparse(url)
		_ = parsed.port
	except ValueError:
		return "", "La URL tiene un puerto o formato inválido"

	scheme = (parsed.scheme or "").lower()
	if scheme not in {"http", "https"}:
		return "", f"Protocolo no soportado ({scheme or 'desconocido'}); solo se admiten HTTP y HTTPS"

	host = (parsed.hostname or "").strip()
	if not host:
		return "", "La URL no tiene un dominio o host válido"

	if "." not in host and host.lower() != "localhost" and ":" not in host:
		return "", f"Dominio inválido ('{host}'): falta extensión (ej. .com)"

	return url, None


def _format_seconds_label(seconds: int) -> str:
	"""Formatea segundos como m:ss o h:mm:ss para describir cambios de timestamp."""
	sec = max(0, int(seconds))
	hours, rem = divmod(sec, 3600)
	mins, secs = divmod(rem, 60)
	if hours > 0:
		return f"{hours}:{mins:02d}:{secs:02d}"
	return f"{mins}:{secs:02d}"


def describe_link_changes(
	before: dict[str, Any],
	after: dict[str, Any],
	was_reactivated: bool = False,
) -> list[str]:
	"""Compara dos snapshots de un enlace y enumera explícitamente qué campos cambiaron."""
	changes: list[str] = []
	if was_reactivated:
		changes.append("reactivado desde papelera")

	old_ts = int(before.get("timestamp_sec") or 0)
	new_ts = int(after.get("timestamp_sec") or 0)
	if old_ts != new_ts:
		changes.append(f"timestamp ({_format_seconds_label(old_ts)} → {_format_seconds_label(new_ts)})")

	if (before.get("title") or "") != (after.get("title") or ""):
		changes.append("título")
	if (before.get("author") or "") != (after.get("author") or ""):
		changes.append("autor")
	if (before.get("thumbnail_url") or "") != (after.get("thumbnail_url") or ""):
		changes.append("carátula")
	if (before.get("description") or "") != (after.get("description") or ""):
		changes.append("descripción")
	if (before.get("published_at") or "") != (after.get("published_at") or ""):
		changes.append("fecha de publicación")
	if bool(before.get("is_short")) != bool(after.get("is_short")):
		changes.append("tipo (Short)")

	return changes or ["ya existía sin cambios"]


def normalize_input_url(raw_url: str) -> str:
	"""Asegura el formato estándar de URL con protocolo y limpia parámetros de rastreo."""
	url = raw_url.strip()
	if not url:
		return ""
	if not re.match(r"^[a-zA-Z][a-zA-Z\d+\-.]*://", url):
		url = f"https://{url}"

	try:
		parsed = urlparse(url)
		if parsed.query:
			qs = parse_qs(parsed.query, keep_blank_values=True)
			# Limpiar parámetros de seguimiento sin tocar parámetros funcionales como 'ref'
			tracking_keys = {"si", "feature", "fbclid", "gclid", "igshid", "_ga"}
			filtered = {k: v for k, v in qs.items() if k.lower() not in tracking_keys}
			new_query = urlencode(filtered, doseq=True)
			url = parsed._replace(query=new_query).geturl()
	except (ValueError, TypeError, AttributeError):
		pass

	return url


def parse_youtube_info(url_str: str) -> dict[str, Any]:
	"""Extract YouTube video ID, playlist ID, short flag, timestamp, and clean URL."""
	try:
		parsed = urlparse(url_str)
		host = (parsed.hostname or "").lower()
		is_yt = host in {"youtu.be", "youtube.com", "youtube-nocookie.com"} or host.endswith(
			(".youtube.com", ".youtube-nocookie.com")
		)
		if not is_yt:
			return {"is_youtube": False, "is_short": False}

		qs = parse_qs(parsed.query)
		youtube_id = None
		playlist_id = qs.get("list", [None])[0]
		is_short = False

		if host == "youtu.be":
			path_parts = parsed.path.lstrip("/").split("/")
			if path_parts and path_parts[0]:
				youtube_id = path_parts[0]
		else:
			v = qs.get("v", [None])[0]
			path_parts = [p for p in parsed.path.split("/") if p]
			if v:
				youtube_id = v
			elif len(path_parts) >= 2 and path_parts[0].lower() in {"embed", "shorts", "live", "v"}:
				youtube_id = path_parts[1]
			if len(path_parts) >= 2 and path_parts[0].lower() == "shorts" and youtube_id:
				is_short = True

		if not playlist_id and parsed.path.startswith("/playlist"):
			playlist_id = qs.get("list", [None])[0]

		raw_t = qs.get("t", [None])[0] or qs.get("start", [None])[0]
		if not raw_t and "t=" in parsed.fragment:
			raw_t = parsed.fragment.split("t=")[1].split("&")[0]

		timestamp_sec = parse_timestamp_to_seconds(raw_t)
		is_playlist = bool(playlist_id and not youtube_id)

		thumbnail_url = f"https://i.ytimg.com/vi/{youtube_id}/maxresdefault.jpg" if youtube_id else None

		return {
			"is_youtube": True,
			"youtube_id": youtube_id,
			"playlist_id": playlist_id,
			"is_playlist": is_playlist,
			"is_short": is_short,
			"timestamp_sec": timestamp_sec,
			"thumbnail_url": thumbnail_url,
		}
	except (ValueError, KeyError, IndexError, TypeError, AttributeError):
		return {"is_youtube": False, "is_short": False}


def get_db_last_modified() -> datetime | None:
	"""Return the last modified datetime of the database in UTC timezone.

	Queries `db_metadata` table for 'last_modified'. If table or key does not exist,
	falls back to MAX(updated_at) across links and progress tables, or DB file mtime.
	"""
	if not DB_FILE.exists():
		return None

	try:
		src_uri = f"file:{DB_FILE.resolve().as_posix()}?mode=ro"
		with sqlite3.connect(src_uri, uri=True, timeout=5.0) as conn:
			conn.row_factory = sqlite3.Row
			has_meta = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='db_metadata'").fetchone()
			if has_meta:
				row = conn.execute("SELECT value FROM db_metadata WHERE key = 'last_modified'").fetchone()
				if row and row["value"]:
					val = str(row["value"]).strip()
					try:
						dt = datetime.fromisoformat(val)
						if dt.tzinfo is None:
							dt = dt.replace(tzinfo=UTC)
						return dt.astimezone(UTC)
					except (ValueError, TypeError):
						try:
							return datetime.fromtimestamp(float(val), tz=UTC)
						except (ValueError, OSError):
							pass

			# Fallback: inspect links and progress updated_at
			candidates: list[datetime] = []
			has_links = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='links'").fetchone()
			if has_links:
				row = conn.execute("SELECT MAX(updated_at) AS m FROM links").fetchone()
				if row and row["m"]:
					try:
						dt = datetime.fromisoformat(str(row["m"]))
						if dt.tzinfo is None:
							dt = dt.replace(tzinfo=UTC)
						candidates.append(dt)
					except (ValueError, TypeError):
						pass

			has_prog = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='progress'").fetchone()
			if has_prog:
				row = conn.execute("SELECT MAX(updated_at) AS m FROM progress").fetchone()
				if row and row["m"]:
					try:
						dt = datetime.fromisoformat(str(row["m"]))
						if dt.tzinfo is None:
							dt = dt.replace(tzinfo=UTC)
						candidates.append(dt)
					except (ValueError, TypeError):
						pass

			if candidates:
				return max(candidates)

			return datetime.fromtimestamp(DB_FILE.stat().st_mtime, tz=UTC)
	except (sqlite3.Error, OSError):
		try:
			return datetime.fromtimestamp(DB_FILE.stat().st_mtime, tz=UTC)
		except OSError:
			return None


def set_db_last_modified(
	timestamp: datetime | str | float | None = None,
	cursor: sqlite3.Cursor | None = None,
) -> datetime:
	"""Set or update the 'last_modified' timestamp in db_metadata."""
	if timestamp is None:
		dt = datetime.now(UTC)
	elif isinstance(timestamp, datetime):
		if timestamp.tzinfo is None:
			dt = timestamp.replace(tzinfo=UTC)
		else:
			dt = timestamp.astimezone(UTC)
	elif isinstance(timestamp, (int, float)):
		dt = datetime.fromtimestamp(float(timestamp), tz=UTC)
	elif isinstance(timestamp, str):
		try:
			dt = datetime.fromisoformat(timestamp)
			if dt.tzinfo is None:
				dt = dt.replace(tzinfo=UTC)
			dt = dt.astimezone(UTC)
		except ValueError:
			dt = datetime.now(UTC)
	else:
		dt = datetime.now(UTC)

	iso_str = dt.isoformat()

	if cursor is not None:
		cursor.execute("""
			CREATE TABLE IF NOT EXISTS db_metadata (
				key TEXT PRIMARY KEY,
				value TEXT
			)
		""")
		cursor.execute(
			"""
			INSERT INTO db_metadata (key, value) VALUES ('last_modified', ?)
			ON CONFLICT(key) DO UPDATE SET value = excluded.value
			""",
			(iso_str,),
		)
	else:
		with get_db_cursor() as cur:
			cur.execute("""
				CREATE TABLE IF NOT EXISTS db_metadata (
					key TEXT PRIMARY KEY,
					value TEXT
				)
			""")
			cur.execute(
				"""
				INSERT INTO db_metadata (key, value) VALUES ('last_modified', ?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value
				""",
				(iso_str,),
			)

	return dt


def touch_db_modified(cursor: sqlite3.Cursor | None = None) -> datetime:
	"""Record current UTC timestamp as database last modified."""
	return set_db_last_modified(timestamp=None, cursor=cursor)


def init_db():
	"""Initialize database tables, indexes, and populate initial data if empty."""
	with get_db_cursor() as cursor:
		cursor.execute("PRAGMA journal_mode=WAL")
		cursor.execute("PRAGMA synchronous=NORMAL")

		# Metadata table for database state and last modified tracking
		cursor.execute("""
			CREATE TABLE IF NOT EXISTS db_metadata (
				key TEXT PRIMARY KEY,
				value TEXT
			)
		""")

		# Links table
		cursor.execute("""
			CREATE TABLE IF NOT EXISTS links (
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
				is_short BOOLEAN DEFAULT 0,
				timestamp_sec INTEGER DEFAULT 0,
				position INTEGER DEFAULT 0,
				published_at TEXT,
				user_overrides TEXT DEFAULT '[]',
				is_hidden BOOLEAN DEFAULT 0,
				deleted_at TIMESTAMP DEFAULT NULL,
				created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
				updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
			)
		""")

		# Drop old progress table if schema needs migration
		cursor.execute("""
			CREATE TABLE IF NOT EXISTS progress (
				item_key TEXT PRIMARY KEY,
				current_sec REAL NOT NULL DEFAULT 0,
				max_watched_sec REAL NOT NULL DEFAULT 0,
				duration_sec REAL NOT NULL DEFAULT 0,
				percent INTEGER NOT NULL DEFAULT 0,
				completed BOOLEAN NOT NULL DEFAULT 0,
				updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
			)
		""")

		cursor.execute("CREATE INDEX IF NOT EXISTS idx_links_position ON links(position ASC, id ASC)")
		cursor.execute("CREATE INDEX IF NOT EXISTS idx_links_youtube_id ON links(youtube_id)")

		# Ensure columns for image blob, mime, metadata_fetched, and soft delete exist
		cursor.execute("PRAGMA table_info(links)")
		existing_cols = {row["name"] for row in cursor.fetchall()}
		if "image_blob" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN image_blob BLOB")
		if "image_mime" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN image_mime TEXT DEFAULT 'image/jpeg'")
		if "metadata_fetched" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN metadata_fetched BOOLEAN DEFAULT 0")
		if "description" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN description TEXT")
		if "published_at" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN published_at TEXT")
		if "user_overrides" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN user_overrides TEXT DEFAULT '[]'")
		if "deleted_at" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN deleted_at TIMESTAMP DEFAULT NULL")
		if "is_short" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN is_short BOOLEAN DEFAULT 0")
		if "is_hidden" not in existing_cols:
			cursor.execute("ALTER TABLE links ADD COLUMN is_hidden BOOLEAN DEFAULT 0")

		cursor.execute("CREATE INDEX IF NOT EXISTS idx_links_deleted_at ON links(deleted_at)")

		# Backfill para marcar YouTube Shorts existentes según su URL
		cursor.execute("SELECT id, url FROM links WHERE is_youtube = 1 AND (is_short IS NULL OR is_short = 0)")
		for r in cursor.fetchall():
			if parse_youtube_info(r["url"]).get("is_short"):
				cursor.execute("UPDATE links SET is_short = 1 WHERE id = ?", (r["id"],))

		# Sanitize any legacy progress records marked completed when duration is unknown
		cursor.execute("UPDATE progress SET completed = 0, percent = 0 WHERE duration_sec <= 0 AND completed = 1")

		# Normalizar fechas de links existentes a UTC ISO
		cursor.execute("SELECT id, published_at FROM links WHERE published_at IS NOT NULL")
		for r in cursor.fetchall():
			norm_p = normalize_published_at(r["published_at"])
			if norm_p != r["published_at"]:
				cursor.execute("UPDATE links SET published_at = ? WHERE id = ?", (norm_p, r["id"]))

		# Limpiar descripciones que contengan placeholders genericos de YouTube
		sanitize_placeholder_descriptions(cursor)

		# Merge any existing duplicate YouTube links
		merge_duplicate_youtube_links(cursor)

		# Check if database is empty to populate from seed file
		cursor.execute("SELECT COUNT(*) AS count FROM links")
		count = cursor.fetchone()["count"]
		if count == 0 and os.getenv("LINKS_DISABLE_SEED") != "1" and SEED_M3U_FILE.exists():
			populate_from_m3u(cursor, SEED_M3U_FILE)

		# Ensure last_modified is recorded
		cursor.execute("SELECT value FROM db_metadata WHERE key = 'last_modified'")
		if not cursor.fetchone():
			set_db_last_modified(cursor=cursor)


def sanitize_placeholder_descriptions(cursor: sqlite3.Cursor | None = None) -> int:
	"""Limpia descripciones que contengan placeholders genericos de YouTube dejandolas en NULL."""

	def _sanitize(cur: sqlite3.Cursor) -> int:
		cur.execute("SELECT id, description FROM links WHERE description IS NOT NULL")
		rows = cur.fetchall()
		cleared = 0
		for row in rows:
			if is_youtube_placeholder_description(row["description"]):
				cur.execute("UPDATE links SET description = NULL WHERE id = ?", (row["id"],))
				cleared += 1
		return cleared

	if cursor is not None:
		return _sanitize(cursor)
	with get_db_cursor() as cur:
		count = _sanitize(cur)
		if count > 0:
			touch_db_modified(cur)
		return count


def merge_duplicate_youtube_links(cursor: sqlite3.Cursor) -> int:
	"""Merge duplicate YouTube entries, keeping the best record (timestamp/image) and soft-deleting duplicates."""
	cursor.execute("""
		SELECT youtube_id, COUNT(*) as cnt
		FROM links
		WHERE is_youtube = 1 AND youtube_id IS NOT NULL AND is_playlist = 0 AND deleted_at IS NULL
		GROUP BY youtube_id
		HAVING cnt > 1
	""")
	duplicates = cursor.fetchall()
	total_merged = 0

	for dup in duplicates:
		yt_id = dup["youtube_id"]
		cursor.execute(
			"""
			SELECT id, url, title, author, author_url, thumbnail_url,
			       timestamp_sec, position, (image_blob IS NOT NULL) AS has_image,
			       image_mime, metadata_fetched, updated_at
			FROM links
			WHERE is_youtube = 1 AND youtube_id = ? AND is_playlist = 0 AND deleted_at IS NULL
			ORDER BY
				timestamp_sec DESC,
				(image_blob IS NOT NULL) DESC,
				metadata_fetched DESC,
				id ASC
			""",
			(yt_id,),
		)
		rows = cursor.fetchall()
		if len(rows) <= 1:
			continue

		best_row = rows[0]
		other_rows = rows[1:]
		other_ids = [r["id"] for r in other_rows]

		# Collect best metadata from any of the duplicates
		best_ts = best_row["timestamp_sec"] or 0
		best_url = best_row["url"]
		best_title = best_row["title"]
		best_author = best_row["author"]
		best_author_url = best_row["author_url"]
		best_thumb = best_row["thumbnail_url"]

		for other in other_rows:
			if (not best_ts or best_ts == 0) and (other["timestamp_sec"] and other["timestamp_sec"] > 0):
				best_ts = other["timestamp_sec"]
				best_url = other["url"]
			if (not best_title or best_title == best_url) and other["title"] and other["title"] != other["url"]:
				best_title = other["title"]
			if not best_author and other["author"]:
				best_author = other["author"]
			if not best_author_url and other["author_url"]:
				best_author_url = other["author_url"]
			if not best_thumb and other["thumbnail_url"]:
				best_thumb = other["thumbnail_url"]

		# Update the best row
		cursor.execute(
			"""
			UPDATE links SET
				url = ?,
				timestamp_sec = ?,
				title = ?,
				author = ?,
				author_url = ?,
				thumbnail_url = ?,
				updated_at = CURRENT_TIMESTAMP
			WHERE id = ?
			""",
			(best_url, best_ts, best_title, best_author, best_author_url, best_thumb, best_row["id"]),
		)

		# Borrado lógico de filas duplicadas para conservar el historial sin romper unicidad
		placeholders = ",".join("?" for _ in other_ids)
		cursor.execute(
			f"UPDATE links SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id IN ({placeholders})",
			other_ids,
		)
		total_merged += len(other_ids)
		print(
			f"🦫 [Links DB] Unificando {len(other_ids)} duplicado(s) para YouTube ID {yt_id} (conservado ID {best_row['id']}). Joyita."
		)

	if total_merged > 0:
		touch_db_modified(cursor)

	return total_merged


def populate_from_m3u(cursor: sqlite3.Cursor, m3u_path: Path):
	"""Populate links table from existing .m3u file if database is empty."""
	try:
		content = m3u_path.read_text(encoding="utf-8")
		lines = [line.strip() for line in content.splitlines() if line.strip() and not line.startswith("#")]
		seen_urls = set()
		for pos, raw_line in enumerate(lines):
			url = normalize_input_url(raw_line)
			if not url or url in seen_urls:
				continue
			seen_urls.add(url)
			yt = parse_youtube_info(url)
			cursor.execute(
				"""
				INSERT OR IGNORE INTO links (
					url, title, author, author_url, thumbnail_url,
					is_youtube, youtube_id, playlist_id, is_playlist, is_short,
					timestamp_sec, position
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				""",
				(
					url,
					url,
					None,
					None,
					yt.get("thumbnail_url"),
					1 if yt.get("is_youtube") else 0,
					yt.get("youtube_id"),
					yt.get("playlist_id"),
					1 if yt.get("is_playlist") else 0,
					1 if yt.get("is_short") else 0,
					yt.get("timestamp_sec", 0),
					pos,
				),
			)
		touch_db_modified(cursor)
	except (OSError, sqlite3.Error, ValueError) as e:
		print(f"Warning: Failed to seed links from {m3u_path}: {e}")


def format_link_record(row: sqlite3.Row | dict[str, Any] | None) -> dict[str, Any] | None:
	"""Formatea una fila de enlace asegurando que user_overrides se entregue como lista de strings."""
	if not row:
		return None
	d = dict(row)
	raw_ov = d.get("user_overrides")
	if raw_ov and isinstance(raw_ov, str):
		try:
			parsed = json.loads(raw_ov)
			d["user_overrides"] = parsed if isinstance(parsed, list) else []
		except Exception:  # noqa: BLE001
			d["user_overrides"] = []
	elif not isinstance(d.get("user_overrides"), list):
		d["user_overrides"] = []
	d["is_hidden"] = bool(d.get("is_hidden"))
	return d


_LINK_SELECT_COLUMNS = """
	id, url, title, author, author_url, thumbnail_url,
	description, published_at,
	is_youtube, youtube_id, playlist_id, is_playlist, is_short, is_hidden,
	timestamp_sec, position, deleted_at, created_at, updated_at,
	(image_blob IS NOT NULL) AS has_image,
	image_mime, metadata_fetched, user_overrides
"""


def get_links(include_deleted: bool = False) -> list[dict[str, Any]]:
	"""Devuelve los enlaces ordenados por posición/creación, excluyendo los borrados salvo que se indique lo contrario."""
	where_clause = "" if include_deleted else "WHERE deleted_at IS NULL"
	with get_db_cursor() as cursor:
		cursor.execute(f"""
			SELECT {_LINK_SELECT_COLUMNS}
			FROM links
			{where_clause}
			ORDER BY position ASC, id ASC
		""")
		rows = cursor.fetchall()
		return [format_link_record(row) for row in rows]


def get_deleted_links() -> list[dict[str, Any]]:
	"""Devuelve los enlaces borrados lógicamente ordenados del más reciente al más antiguo."""
	with get_db_cursor() as cursor:
		cursor.execute(f"""
			SELECT {_LINK_SELECT_COLUMNS}
			FROM links
			WHERE deleted_at IS NOT NULL
			ORDER BY deleted_at DESC, id DESC
		""")
		rows = cursor.fetchall()
		return [format_link_record(row) for row in rows]


def add_link_record_detailed(
	url_raw: str,
	title: str | None = None,
	author: str | None = None,
	author_url: str | None = None,
	thumbnail_url: str | None = None,
	description: str | None = None,
	published_at: str | None = None,
) -> tuple[dict[str, Any] | None, str, list[str], str | None]:
	"""Agrega, actualiza o reactiva un enlace devolviendo (registro, estado, cambios, error).

	Estados posibles: 'created', 'updated', 'reactivated' o 'failed'.
	"""
	url, validation_error = validate_input_url(url_raw)
	if validation_error or not url:
		return None, "failed", [], validation_error or "URL inválida"

	yt = parse_youtube_info(url)
	final_thumb = thumbnail_url or yt.get("thumbnail_url")
	final_title = title or url
	final_published_at = normalize_published_at(published_at)
	is_yt = 1 if yt.get("is_youtube") else 0
	yt_id = yt.get("youtube_id")
	pl_id = yt.get("playlist_id")
	is_pl = 1 if yt.get("is_playlist") else 0
	is_short = 1 if yt.get("is_short") else 0
	ts_sec = yt.get("timestamp_sec", 0)

	with get_db_cursor() as cursor:
		# Buscar enlace existente (priorizando registros activos si hubiera un duplicado previo)
		existing = None
		if is_yt and yt_id and not is_pl:
			cursor.execute(
				"""
				SELECT id, url, title, author, author_url, thumbnail_url, description,
				       published_at, is_short, timestamp_sec, position, deleted_at
				FROM links
				WHERE youtube_id = ? AND is_playlist = 0
				ORDER BY (deleted_at IS NOT NULL) ASC, id ASC
				LIMIT 1
				""",
				(yt_id,),
			)
			existing = cursor.fetchone()

		if not existing:
			cursor.execute(
				"""
				SELECT id, url, title, author, author_url, thumbnail_url, description,
				       published_at, is_short, timestamp_sec, position, deleted_at
				FROM links
				WHERE url = ?
				LIMIT 1
				""",
				(url,),
			)
			existing = cursor.fetchone()

		if existing:
			before_snapshot = dict(existing)
			existing_id = existing["id"]
			is_reactivating = existing["deleted_at"] is not None
			new_ts = ts_sec if ts_sec > 0 else (existing["timestamp_sec"] or 0)
			new_url = url if ts_sec > 0 else existing["url"]

			# Evitar colisión de unicidad con otra fila al cambiar la URL
			if new_url != existing["url"]:
				cursor.execute("SELECT id FROM links WHERE url = ? AND id != ?", (new_url, existing_id))
				if cursor.fetchone():
					new_url = existing["url"]

			clean_title = title if (title and title != url) else None
			new_position = existing["position"]
			if is_reactivating:
				cursor.execute("SELECT MIN(position) as min_pos FROM links WHERE deleted_at IS NULL")
				pos_row = cursor.fetchone()
				new_position = (pos_row["min_pos"] if pos_row and pos_row["min_pos"] is not None else 0) - 1

			cursor.execute(
				f"""
				UPDATE links SET
					url = ?,
					timestamp_sec = ?,
					position = ?,
					deleted_at = NULL,
					is_short = CASE WHEN ? = 1 THEN 1 ELSE is_short END,
					title = COALESCE(?, title),
					author = COALESCE(?, author),
					author_url = COALESCE(?, author_url),
					thumbnail_url = COALESCE(?, thumbnail_url),
					description = COALESCE(?, description),
					published_at = COALESCE(?, published_at),
					updated_at = CURRENT_TIMESTAMP
				WHERE id = ?
				RETURNING {_LINK_SELECT_COLUMNS}
				""",
				(
					new_url,
					new_ts,
					new_position,
					is_short,
					clean_title,
					author,
					author_url,
					final_thumb,
					description,
					final_published_at,
					existing_id,
				),
			)
			row = cursor.fetchone()
			touch_db_modified(cursor)
			after_record = format_link_record(row)
			assert after_record is not None
			status = "reactivated" if is_reactivating else "updated"
			changes = describe_link_changes(before_snapshot, after_record, was_reactivated=is_reactivating)
			return after_record, status, changes, None

		# Ubicar el enlace nuevo arriba de todo entre los activos
		cursor.execute("SELECT MIN(position) as min_pos FROM links WHERE deleted_at IS NULL")
		row = cursor.fetchone()
		min_pos = (row["min_pos"] if row and row["min_pos"] is not None else 0) - 1

		cursor.execute(
			f"""
			INSERT INTO links (
				url, title, author, author_url, thumbnail_url, description, published_at,
				is_youtube, youtube_id, playlist_id, is_playlist, is_short,
				timestamp_sec, position, deleted_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, CURRENT_TIMESTAMP)
			ON CONFLICT(url) DO UPDATE SET
				deleted_at = NULL,
				position = CASE WHEN links.deleted_at IS NOT NULL THEN excluded.position ELSE links.position END,
				is_short = CASE WHEN excluded.is_short = 1 THEN 1 ELSE links.is_short END,
				timestamp_sec = CASE WHEN excluded.timestamp_sec > 0 THEN excluded.timestamp_sec ELSE links.timestamp_sec END,
				title = COALESCE(excluded.title, links.title),
				author = COALESCE(excluded.author, links.author),
				author_url = COALESCE(excluded.author_url, links.author_url),
				thumbnail_url = COALESCE(excluded.thumbnail_url, links.thumbnail_url),
				description = COALESCE(excluded.description, links.description),
				published_at = COALESCE(excluded.published_at, links.published_at),
				updated_at = CURRENT_TIMESTAMP
			RETURNING {_LINK_SELECT_COLUMNS}
			""",
			(
				url,
				final_title,
				author,
				author_url,
				final_thumb,
				description,
				final_published_at,
				is_yt,
				yt_id,
				pl_id,
				is_pl,
				is_short,
				ts_sec,
				min_pos,
			),
		)
		inserted = cursor.fetchone()
		touch_db_modified(cursor)
		return format_link_record(inserted), "created", [], None


def add_link_record(
	url_raw: str,
	title: str | None = None,
	author: str | None = None,
	author_url: str | None = None,
	thumbnail_url: str | None = None,
	description: str | None = None,
	published_at: str | None = None,
) -> dict[str, Any] | None:
	"""Add a new link into the database or update/reactivate timestamp and metadata if already present."""
	record, _status, _changes, _err = add_link_record_detailed(
		url_raw=url_raw,
		title=title,
		author=author,
		author_url=author_url,
		thumbnail_url=thumbnail_url,
		description=description,
		published_at=published_at,
	)
	return record


def get_link_by_id(link_id: int, include_deleted: bool = False) -> dict[str, Any] | None:
	"""Devuelve un enlace por ID sin cargar el BLOB pesado, excluyendo borrados salvo que include_deleted=True."""
	deleted_filter = "" if include_deleted else "AND deleted_at IS NULL"
	with get_db_cursor() as cursor:
		cursor.execute(
			f"""
			SELECT {_LINK_SELECT_COLUMNS}
			FROM links
			WHERE id = ? {deleted_filter}
			""",
			(link_id,),
		)
		row = cursor.fetchone()
		return format_link_record(row)


def get_link_image(link_id: int) -> tuple[bytes | None, str | None]:
	"""Return raw binary image blob and MIME type for an active link."""
	with get_db_cursor() as cursor:
		cursor.execute("SELECT image_blob, image_mime FROM links WHERE id = ? AND deleted_at IS NULL", (link_id,))
		row = cursor.fetchone()
		if row and row["image_blob"]:
			return bytes(row["image_blob"]), row["image_mime"] or "image/jpeg"
		return None, None


def save_link_image(link_id: int, image_blob: bytes, image_mime: str = "image/jpeg") -> None:
	"""Save or update binary image blob for a link."""
	with get_db_cursor() as cursor:
		cursor.execute(
			"""
			UPDATE links SET
				image_blob = ?,
				image_mime = ?,
				updated_at = CURRENT_TIMESTAMP
			WHERE id = ?
			""",
			(image_blob, image_mime, link_id),
		)
		touch_db_modified(cursor)


def update_link_metadata(
	link_id: int,
	title: str | None = None,
	author: str | None = None,
	author_url: str | None = None,
	thumbnail_url: str | None = None,
	description: str | None = None,
	published_at: str | None = None,
	image_blob: bytes | None = None,
	image_mime: str | None = None,
	metadata_fetched: bool = True,
	is_user_override: bool = False,
	user_overridden_fields: list[str] | set[str] | None = None,
	is_hidden: bool | None = None,
) -> None:
	"""Actualiza metadatos, visibilidad e imagen local de un enlace, protegiendo campos sobrecargados por el usuario."""
	final_published_at = normalize_published_at(published_at) if published_at else None
	final_is_hidden = (1 if is_hidden else 0) if is_hidden is not None else None
	with get_db_cursor() as cursor:
		cursor.execute("SELECT user_overrides FROM links WHERE id = ? AND deleted_at IS NULL", (link_id,))
		row = cursor.fetchone()
		if not row:
			return

		raw_ov = row["user_overrides"] if row else None
		overrides_set: set[str] = set()
		if raw_ov:
			try:
				parsed_ov = json.loads(raw_ov)
				if isinstance(parsed_ov, list):
					overrides_set = set(parsed_ov)
			except Exception:  # noqa: BLE001, S110
				pass

		clear_blob = False
		if is_user_override:
			# El usuario editó deliberadamente estos datos: los incorporamos al conjunto de sobrecargas
			if user_overridden_fields is not None:
				for f in user_overridden_fields:
					if f:
						overrides_set.add(f)
			else:
				if title is not None:
					overrides_set.add("title")
				if author is not None:
					overrides_set.add("author")
				if author_url is not None:
					overrides_set.add("author_url")
				if thumbnail_url is not None:
					overrides_set.add("thumbnail_url")
				if description is not None:
					overrides_set.add("description")
				if published_at is not None:
					overrides_set.add("published_at")
				if is_hidden is not None:
					overrides_set.add("is_hidden")

			# Si el usuario definió una miniatura personalizada remota, limpiamos blob viejo
			clear_blob = bool(thumbnail_url is not None and not thumbnail_url.startswith("/links/"))
		else:
			# Enriquecimiento automático: NO sobreescribir datos personalizados por el usuario
			if "title" in overrides_set:
				title = None
			if "author" in overrides_set:
				author = None
			if "author_url" in overrides_set:
				author_url = None
			if "thumbnail_url" in overrides_set:
				thumbnail_url = None
				image_blob = None
				image_mime = None
			if "description" in overrides_set:
				description = None
			if "published_at" in overrides_set:
				final_published_at = None
			if "is_hidden" in overrides_set:
				final_is_hidden = None

		new_overrides_json = json.dumps(sorted(overrides_set))

		if is_user_override and clear_blob:
			cursor.execute(
				"""
				UPDATE links SET
					title = COALESCE(?, title),
					author = COALESCE(?, author),
					author_url = COALESCE(?, author_url),
					thumbnail_url = COALESCE(?, thumbnail_url),
					description = COALESCE(?, description),
					published_at = COALESCE(?, published_at),
					is_hidden = COALESCE(?, is_hidden),
					image_blob = NULL,
					image_mime = NULL,
					metadata_fetched = CASE WHEN ? THEN 1 ELSE metadata_fetched END,
					user_overrides = ?,
					updated_at = CURRENT_TIMESTAMP
				WHERE id = ? AND deleted_at IS NULL
				""",
				(
					title,
					author,
					author_url,
					thumbnail_url,
					description,
					final_published_at,
					final_is_hidden,
					1 if metadata_fetched else 0,
					new_overrides_json,
					link_id,
				),
			)
		else:
			cursor.execute(
				"""
				UPDATE links SET
					title = COALESCE(?, title),
					author = COALESCE(?, author),
					author_url = COALESCE(?, author_url),
					thumbnail_url = COALESCE(?, thumbnail_url),
					description = COALESCE(?, description),
					published_at = COALESCE(?, published_at),
					is_hidden = COALESCE(?, is_hidden),
					image_blob = COALESCE(?, image_blob),
					image_mime = COALESCE(?, image_mime),
					metadata_fetched = CASE WHEN ? THEN 1 ELSE metadata_fetched END,
					user_overrides = ?,
					updated_at = CURRENT_TIMESTAMP
				WHERE id = ? AND deleted_at IS NULL
				""",
				(
					title,
					author,
					author_url,
					thumbnail_url,
					description,
					final_published_at,
					final_is_hidden,
					image_blob,
					image_mime,
					1 if metadata_fetched else 0,
					new_overrides_json,
					link_id,
				),
			)
		touch_db_modified(cursor)


def get_links_needing_enrichment(limit: int = 50) -> list[dict[str, Any]]:
	"""Devuelve enlaces activos pendientes de enriquecer (metadata_fetched = 0) o que carezcan de fecha

	de publicación o imagen y lleven más de 1 hora sin reintentar, evitando bucles infinitos.
	"""
	with get_db_cursor() as cursor:
		cursor.execute(
			"""
			SELECT id, url, title, author, author_url, thumbnail_url,
			       description, published_at,
			       is_youtube, youtube_id, playlist_id, is_playlist, is_short,
			       timestamp_sec, position, created_at, updated_at,
			       (image_blob IS NOT NULL) AS has_image,
			       image_mime, metadata_fetched
			FROM links
			WHERE deleted_at IS NULL
			  AND (
			      metadata_fetched = 0
			      OR (
			          (published_at IS NULL OR image_blob IS NULL)
			          AND (updated_at IS NULL OR updated_at <= datetime('now', '-1 hour'))
			      )
			  )
			ORDER BY
			    CASE WHEN metadata_fetched = 0 THEN 0 ELSE 1 END,
			    position ASC, id ASC
			LIMIT ?
		""",
			(limit,),
		)
		rows = cursor.fetchall()
		return [dict(row) for row in rows]


def get_links_health_summary() -> dict[str, Any]:
	"""Obtiene un resumen ligero de salud de la base de datos usando agregación SQL."""
	with get_db_cursor() as cursor:
		cursor.execute("PRAGMA table_info(links)")
		cols = {row["name"] for row in cursor.fetchall()}
		if "deleted_at" in cols:
			cursor.execute("""
				SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS total_count,
				       MAX(COALESCE(deleted_at, updated_at, created_at)) AS max_link_mod
				FROM links
			""")
		else:
			cursor.execute("""
				SELECT COUNT(*) AS total_count,
				       MAX(COALESCE(updated_at, created_at)) AS max_link_mod
				FROM links
			""")
		row = cursor.fetchone()
		total_count = row["total_count"] if row else 0
		max_link_mod = row["max_link_mod"] if row and row["max_link_mod"] else ""

	db_mod = get_db_last_modified()
	last_modified = max_link_mod or (db_mod.isoformat() if db_mod else "")
	return {
		"count": total_count,
		"last_modified": last_modified,
	}


def delete_link_by_id_or_url(identifier: str | int) -> bool:
	"""Realiza un borrado lógico del enlace marcando deleted_at por ID entero o URL."""
	with get_db_cursor() as cursor:
		if isinstance(identifier, int) or (isinstance(identifier, str) and identifier.isdigit()):
			cursor.execute(
				"""
				UPDATE links
				SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
				WHERE id = ? AND deleted_at IS NULL
				""",
				(int(identifier),),
			)
		else:
			cursor.execute(
				"""
				UPDATE links
				SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
				WHERE url = ? AND deleted_at IS NULL
				""",
				(str(identifier),),
			)
		if cursor.rowcount > 0:
			touch_db_modified(cursor)
			return True
		return False


def restore_link_by_id_or_url(identifier: str | int) -> dict[str, Any] | None:
	"""Restaura un enlace previamente borrado lógicamente y lo coloca al inicio de la grilla."""
	with get_db_cursor() as cursor:
		cursor.execute("SELECT MIN(position) AS min_pos FROM links WHERE deleted_at IS NULL")
		pos_row = cursor.fetchone()
		new_pos = (pos_row["min_pos"] if pos_row and pos_row["min_pos"] is not None else 0) - 1

		if isinstance(identifier, int) or (isinstance(identifier, str) and identifier.isdigit()):
			cursor.execute(
				f"""
				UPDATE links
				SET deleted_at = NULL, position = ?, updated_at = CURRENT_TIMESTAMP
				WHERE id = ? AND deleted_at IS NOT NULL
				RETURNING {_LINK_SELECT_COLUMNS}
				""",
				(new_pos, int(identifier)),
			)
		else:
			cursor.execute(
				f"""
				UPDATE links
				SET deleted_at = NULL, position = ?, updated_at = CURRENT_TIMESTAMP
				WHERE url = ? AND deleted_at IS NOT NULL
				RETURNING {_LINK_SELECT_COLUMNS}
				""",
				(new_pos, str(identifier)),
			)
		row = cursor.fetchone()
		if row:
			touch_db_modified(cursor)
			return format_link_record(row)
		return None


def reset_all_tables() -> None:
	"""Vacía las tablas links y progress únicamente para entornos aislados de prueba."""
	with get_db_cursor() as cursor:
		cursor.execute("DELETE FROM links")
		cursor.execute("DELETE FROM progress")
		touch_db_modified(cursor)


def get_progress_map() -> dict[str, dict[str, Any]]:
	"""Return playback progress mapping keyed by item_key (e.g. youtube_id)."""
	with get_db_cursor() as cursor:
		cursor.execute("""
			SELECT item_key, current_sec, max_watched_sec, duration_sec, percent, completed, updated_at
			FROM progress
		""")
		rows = cursor.fetchall()
		result = {}
		for row in rows:
			result[row["item_key"]] = {
				"currentTime": float(row["current_sec"]),
				"maxWatchedTime": float(row["max_watched_sec"]),
				"duration": float(row["duration_sec"]),
				"percent": int(row["percent"]),
				"completed": bool(row["completed"]),
				"updatedAt": str(row["updated_at"]),
			}
		return result


def save_progress_record(
	item_key: str, current_time: float, duration: float, force_completed: bool = False, reset: bool = False
) -> dict[str, Any]:
	"""Upsert video playback progress."""
	current_time_floor = max(0.0, float(current_time))
	duration_floor = max(0.0, float(duration))
	percent = 0
	if duration_floor > 0:
		percent = int(min(100.0, max(0.0, (current_time_floor / duration_floor) * 100.0)))

	remaining = (duration_floor - current_time_floor) if duration_floor > 0 else 999999.0

	with get_db_cursor() as cursor:
		if reset:
			completed = 1 if force_completed else 0
			max_watched = current_time_floor
			final_completed = completed
		else:
			auto_completed = duration_floor > 0 and (remaining <= 15.0 or percent >= 95)
			completed = 1 if (force_completed or auto_completed) else 0
			# Chequear max_watched_sec previo en la base de datos
			cursor.execute("SELECT max_watched_sec, completed FROM progress WHERE item_key = ?", (item_key,))
			prev = cursor.fetchone()
			prev_max = prev["max_watched_sec"] if prev else 0.0
			prev_completed = prev["completed"] if prev else 0
			# Si se vuelve a ver el video desde el principio o una posicion menor que la previa completada
			is_replaying = current_time_floor < prev_max and prev_completed and not force_completed
			max_watched = current_time_floor if is_replaying else max(prev_max, current_time_floor)
			final_completed = 1 if (completed or (prev_completed and not is_replaying and duration_floor > 0)) else 0

		cursor.execute(
			"""
			INSERT INTO progress (
				item_key, current_sec, max_watched_sec, duration_sec, percent, completed, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
			ON CONFLICT(item_key) DO UPDATE SET
				current_sec = excluded.current_sec,
				max_watched_sec = excluded.max_watched_sec,
				duration_sec = excluded.duration_sec,
				percent = excluded.percent,
				completed = excluded.completed,
				updated_at = CURRENT_TIMESTAMP
			RETURNING item_key, current_sec, max_watched_sec, duration_sec, percent, completed, updated_at
			""",
			(item_key, current_time_floor, max_watched, duration_floor, percent, final_completed),
		)
		row = cursor.fetchone()
		touch_db_modified(cursor)
		return {
			"currentTime": float(row["current_sec"]),
			"maxWatchedTime": float(row["max_watched_sec"]),
			"duration": float(row["duration_sec"]),
			"percent": int(row["percent"]),
			"completed": bool(row["completed"]),
			"updatedAt": str(row["updated_at"]),
		}


def perform_weekly_backup(force: bool = False) -> Path | None:
	"""Perform an atomic, non-blocking weekly backup of SQLite database into hidden .backups directory."""
	if not DB_FILE.exists():
		return None

	BACKUP_DIR.mkdir(parents=True, exist_ok=True)
	now = datetime.now(UTC)
	year, week, _ = now.isocalendar()
	backup_filename = f"links_{year}_w{week:02d}.db"
	backup_path = BACKUP_DIR / backup_filename

	if backup_path.exists() and not force:
		return backup_path

	temp_backup = BACKUP_DIR / f".tmp_{backup_filename}"
	try:
		src_uri = f"file:{DB_FILE.resolve().as_posix()}?mode=ro"
		src_conn = sqlite3.connect(src_uri, uri=True, timeout=10.0)
		dst_conn = sqlite3.connect(temp_backup)
		try:
			with dst_conn:
				src_conn.backup(dst_conn, pages=100)
		finally:
			dst_conn.close()
			src_conn.close()

		temp_backup.replace(backup_path)
		cleanup_old_backups(keep=8)
		print(f"🔒 [Backup] Weekly hidden database backup created: {backup_path.name}")
		return backup_path
	except (OSError, sqlite3.Error) as e:
		if temp_backup.exists():
			temp_backup.unlink(missing_ok=True)
		print(f"⚠️ [Backup] Error creating weekly backup: {e}")
		return None


def cleanup_old_backups(keep: int = 8) -> None:
	"""Keep the most recent `keep` weekly backups in .backups directory."""
	if not BACKUP_DIR.exists():
		return
	backups = sorted(BACKUP_DIR.glob("links_*.db"), key=lambda p: p.name, reverse=True)
	for old_file in backups[keep:]:
		try:
			old_file.unlink(missing_ok=True)
		except OSError as e:
			print(f"⚠️ [Backup] Failed to remove old backup {old_file}: {e}")


def autofetch_github_backup(
	force: bool = False,
	timeout_sec: float = 8.0,
) -> dict[str, Any]:
	"""Check if a newer encrypted backup exists on GitHub and restore it.

	Returns a dict with execution details and status:
	- 'status': 'restored' | 'up_to_date' | 'no_git_repo' | 'fetch_failed' | 'no_remote_backup' | 'error' | 'skipped'
	"""
	env_autofetch = os.getenv("LINKS_AUTOFETCH", "").strip().lower()
	cfg = load_links_config()
	if env_autofetch not in ("1", "true", "yes") and not cfg.get("autofetch", False):
		return {"status": "skipped", "reason": "autofetch_disabled"}

	git_bin = shutil.which("git")
	if not git_bin:
		return {"status": "skipped", "reason": "git_not_found"}

	repo_dir = DATA_DIR
	if not (repo_dir / ".git").exists():
		return {"status": "no_git_repo", "reason": "not_a_git_repository"}

	# Fetch origin main to inspect latest remote backup
	try:
		fetch_res = subprocess.run(
			[git_bin, "-C", str(repo_dir), "fetch", "--quiet", "origin", "main"],
			capture_output=True,
			text=True,
			timeout=timeout_sec,
			check=False,
		)
		if fetch_res.returncode != 0:
			print(
				f"⚠️ [Autofetch] No se pudo obtener actualizaciones de GitHub (código {fetch_res.returncode}). Se continúa con la base local.",
				flush=True,
			)
			return {"status": "fetch_failed", "reason": fetch_res.stderr.strip() or "fetch_error"}
	except (subprocess.TimeoutExpired, OSError) as e:
		print(
			f"⏳ [Autofetch] Tiempo de espera agotado al conectar con GitHub ({e}). Se continúa con la base local.",
			flush=True,
		)
		return {"status": "fetch_failed", "reason": str(e)}

	# Get commit timestamp of links.sql.enc on origin/main
	try:
		log_res = subprocess.run(
			[git_bin, "-C", str(repo_dir), "log", "-1", "--format=%ct", "origin/main", "--", "links.sql.enc"],
			capture_output=True,
			text=True,
			check=False,
		)
		if log_res.returncode != 0 or not log_res.stdout.strip().isdigit():
			return {"status": "no_remote_backup", "reason": "links.sql.enc not found on origin/main"}
		remote_ts = int(log_res.stdout.strip())
	except (subprocess.SubprocessError, OSError) as e:
		return {"status": "error", "reason": f"git log error: {e}"}

	remote_dt = datetime.fromtimestamp(remote_ts, tz=UTC)

	# Check local DB
	needs_restore = False
	local_dt = None

	if not DB_FILE.exists() or DB_FILE.stat().st_size == 0:
		needs_restore = True
		print(
			"📦 [Autofetch] La base de datos local 'links.db' no existe. Descargando backup desde GitHub...", flush=True
		)
	else:
		local_dt = get_db_last_modified()
		if local_dt is None:
			needs_restore = True
		else:
			local_ts = local_dt.timestamp()
			if remote_ts > local_ts:
				needs_restore = True
				print(
					f"🔄 [Autofetch] Se detectó un backup más reciente en GitHub "
					f"(remoto: {remote_dt.isoformat()}, local: {local_dt.isoformat()}). Restaurando...",
					flush=True,
				)
			elif force:
				needs_restore = True
				print(f"⚡ [Autofetch] Restauración forzada solicitada (remoto: {remote_dt.isoformat()}).", flush=True)
			else:
				print(
					f"✅ [Autofetch] La base local está al día con GitHub (local: {local_dt.isoformat()}, remoto: {remote_dt.isoformat()}).",
					flush=True,
				)
				return {
					"status": "up_to_date",
					"local_timestamp": local_dt.isoformat(),
					"remote_timestamp": remote_dt.isoformat(),
				}

	if not needs_restore:
		return {"status": "up_to_date"}

	# Checkout latest links.sql.enc from origin/main
	checkout_res = subprocess.run(
		[git_bin, "-C", str(repo_dir), "checkout", "origin/main", "--", "links.sql.enc"],
		capture_output=True,
		text=True,
		check=False,
	)
	if checkout_res.returncode != 0:
		print(f"❌ [Autofetch] Error al extraer 'links.sql.enc': {checkout_res.stderr.strip()}", flush=True)
		return {"status": "error", "reason": checkout_res.stderr.strip()}

	# Import carpincho_backup and restore
	try:
		scripts_dir = Path(__file__).resolve().parents[1]
		if str(scripts_dir) not in sys.path:
			sys.path.insert(0, str(scripts_dir))
		import carpincho_backup

		pw_file = DATA_DIR / "password.txt"
		pw = carpincho_backup.get_or_create_password(pw_file)
		key = carpincho_backup.derive_key_from_password(pw)

		success = carpincho_backup.restore_database(
			"links",
			DATA_DIR,
			DATA_DIR,
			key,
			auto_restore_covers=True,
			exit_on_error=False,
		)
		if success:
			# Ensure db_metadata reflects the remote timestamp
			set_db_last_modified(remote_dt)
			print("🦫 [Autofetch] Base de datos 'links.db' restaurada exitosamente desde GitHub. Joyita.", flush=True)
			return {
				"status": "restored",
				"remote_timestamp": remote_dt.isoformat(),
				"local_timestamp": local_dt.isoformat() if local_dt else None,
			}
		else:
			return {"status": "error", "reason": "restore_failed"}
	except Exception as err:  # noqa: BLE001
		print(f"❌ [Autofetch] Error inesperado restaurando base: {err}", flush=True)
		return {"status": "error", "reason": str(err)}
