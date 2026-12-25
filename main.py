#!/usr/bin/env python3
"""
main.py — Servidor y Gestor de Marcadores y Listas M3U (Carpincho Links).

Servicio web en FastAPI para almacenar, categorizar y gestionar enlaces web, transmisiones
y listas de reproducción M3U para reproductores como MPV o IPTV, con persistencia en SQLite.

Uso:
  $ python3 Links/main.py                    # Inicia el servicio en http://0.0.0.0:8088
"""

import asyncio
import hashlib
import html
import ipaddress
import json
import os
import re
import socket
import time
import urllib.parse
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup
from fastapi.middleware.gzip import GZipMiddleware

try:
	import db
except ImportError:
	from Links import db
import httpx
import uvicorn
from fastapi import APIRouter, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
DIST_DIR = BASE_DIR / "dist"
INDEX_HTML = DIST_DIR / "index.html"
_LINKS_CFG = db.load_links_config()
STATIC_DIR = Path(os.getenv("STATIC_DIR", str(DIST_DIR)))
PORT = int(os.getenv("LINKS_PORT", os.getenv("PORT", str(_LINKS_CFG.get("port", 17292)))))
HOST = os.getenv("LINKS_HOST", os.getenv("HOST", str(_LINKS_CFG.get("host", "0.0.0.0"))))


async def background_enrichment_worker():
	"""Background task to enrich any links that haven't fetched metadata or image BLOBs yet."""
	try:
		links_to_enrich = db.get_links_needing_enrichment()
		if links_to_enrich:
			print(
				f"🦫 Enriqueciendo {len(links_to_enrich)} enlace(s) con metadata y carátulas en segundo plano... Joyita."
			)
			for item in links_to_enrich:
				try:
					await enrich_link_metadata_and_image(item["id"], item["url"], item.get("thumbnail_url"))
				except Exception as err:  # noqa: BLE001
					print(f"⚠️ Ojo al piojo: error al enriquecer enlace {item['id']}: {err}")
	except Exception as e:  # noqa: BLE001
		print(f"⚠️ Ojo al piojo: error en worker de enriquecimiento en segundo plano: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
	if os.getenv("LINKS_DISABLE_AUTO_SYNC") != "1" and os.getenv("LINKS_ENABLE_TEST_ROUTES") != "1":
		try:
			db.autofetch_github_backup()
		except Exception as e:  # noqa: BLE001
			print(f"⚠️ [Autofetch] Startup error: {e}")
	db.init_db()
	if os.getenv("LINKS_DISABLE_EXTERNAL_FETCH") != "1":
		asyncio.create_task(background_enrichment_worker())
	yield


app = FastAPI(title="Carpincho Links Server", lifespan=lifespan)

# Compresión GZip para reducir consumo de ancho de banda en respuestas grandes
app.add_middleware(GZipMiddleware, minimum_size=500)

# Allow CORS for local network access
app.add_middleware(
	CORSMiddleware,
	allow_origins=["*"],
	allow_credentials=True,
	allow_methods=["*"],
	allow_headers=["*"],
)

api_router = APIRouter()

# Lista de prefijos de textos genericos que YouTube inyecta en etiquetas meta cuando el video no tiene descripcion
YOUTUBE_DESCRIPTION_PLACEHOLDERS = db.YOUTUBE_PLACEHOLDER_PREFIXES


def is_youtube_placeholder_description(desc: str | None) -> bool:
	"""Verifica si un texto de descripcion coincide con el placeholder generico de YouTube."""
	return db.is_youtube_placeholder_description(desc)


def is_safe_external_url(target_url: str) -> bool:
	"""Valida que la URL utilice HTTP/HTTPS y que el host no resuelva a localhost,

	redes locales (RFC 1918) ni IPs privadas/reservadas para evitar ataques de SSRF.
	"""
	if not target_url or not isinstance(target_url, str):
		return False
	try:
		parsed = urllib.parse.urlparse(target_url)
		if parsed.scheme.lower() not in ("http", "https"):
			return False
		hostname = parsed.hostname
		if not hostname:
			return False

		lower_host = hostname.lower().strip("[]")
		if lower_host == "localhost" or lower_host.endswith((".local", ".internal")):
			return False

		try:
			ip_obj = ipaddress.ip_address(lower_host)
			return not (
				ip_obj.is_private
				or ip_obj.is_loopback
				or ip_obj.is_link_local
				or ip_obj.is_reserved
				or ip_obj.is_multicast
				or ip_obj.is_unspecified
			)
		except ValueError:
			pass

		addr_info = socket.getaddrinfo(hostname, None)
		for entry in addr_info:
			ip_str = entry[4][0]
			ip_obj = ipaddress.ip_address(ip_str)
			if (
				ip_obj.is_private
				or ip_obj.is_loopback
				or ip_obj.is_link_local
				or ip_obj.is_reserved
				or ip_obj.is_multicast
				or ip_obj.is_unspecified
			):
				return False
		return True
	except Exception:  # noqa: BLE001
		return False


class AddLinkPayload(BaseModel):
	url: str | None = None
	urls: list[str] | None = None
	title: str | None = None
	author: str | None = None
	author_url: str | None = None
	thumbnail_url: str | None = None
	description: str | None = None
	published_at: str | None = None


class UpdateMetadataPayload(BaseModel):
	title: str | None = None
	author: str | None = None
	author_url: str | None = None
	thumbnail_url: str | None = None
	description: str | None = None
	published_at: str | None = None
	is_hidden: bool | None = None


class ProgressPayload(BaseModel):
	item_key: str
	current_time: float
	duration: float
	force_completed: bool = False
	reset: bool = False


class HealthResponse(BaseModel):
	status: str
	service: str
	count: int
	last_modified: str
	port: int
	timestamp: int


@api_router.get("/health", response_model=HealthResponse)
@app.get("/health", response_model=HealthResponse)
async def health_check():
	summary = db.get_links_health_summary()
	return {
		"status": "ok",
		"service": "links",
		"count": summary["count"],
		"last_modified": summary["last_modified"],
		"port": PORT,
		"timestamp": int(time.time() * 1000),
	}


@api_router.post("/backup/autofetch")
async def trigger_backup_autofetch(force: bool = False):
	"""Manually trigger check and autofetch of GitHub encrypted backup."""
	return db.autofetch_github_backup(force=force)


@api_router.get("/backup/status")
async def get_backup_status():
	"""Get current database status and last modified timestamp."""
	last_mod = db.get_db_last_modified()
	return {
		"db_exists": db.DB_FILE.exists(),
		"last_modified": last_mod.isoformat() if last_mod else None,
		"db_file": str(db.DB_FILE),
	}


@api_router.get("/metadata")
async def get_url_metadata(url: str = Query(..., description="Target URL to extract metadata for")):
	"""Fetch page metadata (title, author, author_url, thumbnail_url) as fallback when oEmbed is restricted or unavailable."""
	clean_url = url.strip()
	if not clean_url:
		raise HTTPException(status_code=400, detail="Missing URL")

	yt = db.parse_youtube_info(clean_url)
	yt_id = yt.get("youtube_id")
	target_fetch_url = f"https://www.youtube.com/watch?v={yt_id}" if (yt.get("is_youtube") and yt_id) else clean_url
	default_thumb = f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg" if yt_id else None

	# Protección contra SSRF: no realizar peticiones salientes a localhost, IPs privadas ni LAN
	if not is_safe_external_url(target_fetch_url):
		return {
			"title": None,
			"author": None,
			"author_url": None,
			"thumbnail_url": default_thumb,
			"description": None,
			"published_at": None,
		}

	headers = {
		"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
		"Accept-Language": "es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7",
	}

	try:
		async with httpx.AsyncClient(timeout=10.0, follow_redirects=True, headers=headers) as client:
			resp = await client.get(target_fetch_url)
			if resp.status_code >= 400:
				return {
					"title": None,
					"author": None,
					"author_url": None,
					"thumbnail_url": default_thumb,
					"description": None,
					"published_at": None,
				}
			text = resp.text

			# Parsear en hilo separado con asyncio.to_thread para no bloquear el event loop con el HTML pesado de YouTube
			def _parse_html_metadata(html_text: str, fallback_thumb: str | None) -> dict[str, Any]:
				soup = BeautifulSoup(html_text, "html.parser")

				# Title extraction
				og_title_tag = soup.find("meta", property="og:title") or soup.find("meta", attrs={"name": "title"})
				title_tag = soup.find("title")
				raw_title = (
					og_title_tag.get("content") if og_title_tag else (title_tag.get_text() if title_tag else None)
				)
				title = html.unescape(raw_title).removesuffix(" - YouTube").strip() if raw_title else None

				# Author / Channel extraction
				author_tag = soup.find("link", itemprop="name")
				author = None
				if author_tag and author_tag.get("content"):
					author = html.unescape(author_tag.get("content")).strip()
				if not author:
					m_author = re.search(r"\"ownerChannelName\":\"(.*?)\"", html_text) or re.search(
						r"\"author\":\"(.*?)\"", html_text
					)
					author = html.unescape(m_author.group(1)).strip() if m_author else None

				# Author URL extraction
				m_author_url = re.search(r"\"ownerProfileUrl\":\"(https://www.youtube.com/[^\"]+)\"", html_text)
				if not m_author_url:
					m_base_url = re.search(r"\"canonicalBaseUrl\":\"(/@[^\"]+)\"", html_text)
					author_url = f"https://www.youtube.com{m_base_url.group(1)}" if m_base_url else None
				else:
					author_url = m_author_url.group(1)

				# Thumbnail
				og_img_tag = soup.find("meta", property="og:image")
				thumb = og_img_tag.get("content") if og_img_tag else fallback_thumb

				# Published date extraction (YouTube datePublished / uploadDate / publishDate)
				raw_pub = None
				pub_meta = (
					soup.find("meta", itemprop="datePublished")
					or soup.find("meta", itemprop="uploadDate")
					or soup.find("meta", property="article:published_time")
					or soup.find("meta", property="og:video:release_date")
				)
				if pub_meta and pub_meta.get("content"):
					raw_pub = pub_meta.get("content").strip()
				if not raw_pub:
					m_pub = re.search(r"\"(?:publishDate|uploadDate)\":\"([^\"]+)\"", html_text)
					raw_pub = m_pub.group(1).strip() if m_pub else None
				published_at = db.normalize_published_at(raw_pub) if raw_pub else None

				# Description extraction (shortDescription from YouTube scoped strictly to videoDetails)
				desc = None
				m_vdetails = re.search(r"\"videoDetails\"\s*:\s*\{", html_text)
				if m_vdetails:
					v_start = m_vdetails.start()
					decoder = json.JSONDecoder(strict=False)
					m_short = re.search(r"\"shortDescription\"\s*:\s*\"", html_text[v_start : v_start + 8192])
					if m_short:
						val_start = v_start + m_short.end() - 1
						try:
							val, _ = decoder.raw_decode(html_text[val_start:])
							if val and val.strip():
								desc = val.strip()
						except Exception:  # noqa: BLE001, S110
							pass

				if not desc:
					desc_tag = soup.find("meta", property="og:description") or soup.find(
						"meta", attrs={"name": "description"}
					)
					if desc_tag and desc_tag.get("content"):
						candidate_desc = html.unescape(desc_tag.get("content")).strip()
						if not is_youtube_placeholder_description(candidate_desc):
							desc = candidate_desc
				elif is_youtube_placeholder_description(desc):
					desc = None

				return {
					"title": title,
					"author": author,
					"author_url": author_url,
					"thumbnail_url": thumb,
					"description": desc,
					"published_at": published_at,
				}

			meta_data = await asyncio.to_thread(_parse_html_metadata, text, default_thumb)

			# Optional Embed.ly fallback if an API key is configured
			embedly_key = os.getenv("EMBEDLY_KEY")
			if not meta_data.get("description") and embedly_key:
				try:
					embedly_url = (
						f"https://api.embedly.com/1/oembed?key={embedly_key}&url={urllib.parse.quote(clean_url)}"
					)
					em_resp = await client.get(embedly_url)
					if em_resp.status_code == 200:
						em_data = em_resp.json()
						meta_data["description"] = em_data.get("description") or meta_data.get("description")
						if not meta_data.get("title"):
							meta_data["title"] = em_data.get("title")
						if not meta_data.get("author"):
							meta_data["author"] = em_data.get("author_name")
				except Exception:  # noqa: BLE001, S110
					pass

			return meta_data
	except Exception as e:  # noqa: BLE001
		return {
			"title": None,
			"author": None,
			"author_url": None,
			"thumbnail_url": default_thumb,
			"description": None,
			"published_at": None,
			"error": str(e),
		}


async def fetch_image_blob(thumb_candidates: list[str]) -> tuple[bytes | None, str | None]:
	"""Download image binary bytes from list of candidate URLs."""
	headers = {
		"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	}
	async with httpx.AsyncClient(timeout=10.0, follow_redirects=True, headers=headers) as client:
		for url in thumb_candidates:
			if not url or not is_safe_external_url(url):
				continue
			try:
				resp = await client.get(url)
				is_yt = "ytimg.com" in url or "youtube.com" in url
				min_len = 1500 if is_yt else 100
				if resp.status_code == 200 and resp.content and len(resp.content) >= min_len:
					mime = resp.headers.get("content-type", "image/jpeg").split(";")[0].strip()
					return resp.content, mime
			except Exception:  # noqa: BLE001, S110
				pass
	return None, None


async def enrich_link_metadata_and_image(link_id: int, url: str, existing_thumb: str | None = None) -> dict[str, Any]:
	"""Fetch metadata and download image thumbnail to store directly as BLOB in SQLite."""
	yt = db.parse_youtube_info(url)
	yt_id = yt.get("youtube_id")
	title = None
	author = None
	author_url = None
	thumb_candidates = []

	headers = {
		"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
		"Accept-Language": "es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7",
	}

	async with httpx.AsyncClient(timeout=10.0, follow_redirects=True, headers=headers) as client:
		if yt.get("is_youtube") and yt_id:
			thumb_candidates.extend(
				[
					f"https://i.ytimg.com/vi/{yt_id}/maxresdefault.jpg",
					f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg",
					f"https://i.ytimg.com/vi/{yt_id}/mqdefault.jpg",
				]
			)
			try:
				oembed_url = f"https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{yt_id}&format=json"
				resp = await client.get(oembed_url)
				if resp.status_code == 200:
					data = resp.json()
					title = data.get("title")
					author = data.get("author_name")
					author_url = data.get("author_url")
					if data.get("thumbnail_url"):
						thumb_candidates.insert(0, data["thumbnail_url"])
			except Exception:  # noqa: BLE001, S110
				pass
		else:
			try:
				noembed_url = f"https://noembed.com/embed?url={urllib.parse.quote(url)}"
				resp = await client.get(noembed_url)
				if resp.status_code == 200:
					data = resp.json()
					if not data.get("error"):
						title = data.get("title")
						author = data.get("author_name")
						author_url = data.get("author_url")
						if data.get("thumbnail_url"):
							thumb_candidates.append(data["thumbnail_url"])
			except Exception:  # noqa: BLE001, S110
				pass

		meta_target_url = f"https://www.youtube.com/watch?v={yt_id}" if (yt.get("is_youtube") and yt_id) else url
		meta = await get_url_metadata(meta_target_url)
		if not title:
			title = meta.get("title")
		if not author:
			author = meta.get("author")
		if not author_url:
			author_url = meta.get("author_url")
		if meta.get("thumbnail_url"):
			thumb_candidates.append(meta["thumbnail_url"])
		description = meta.get("description")
		if description and is_youtube_placeholder_description(description):
			description = None
		published_at = meta.get("published_at")

	if existing_thumb:
		thumb_candidates.insert(0, existing_thumb)

	seen = set()
	unique_candidates = [c for c in thumb_candidates if c and not (c in seen or seen.add(c))]

	image_blob, image_mime = await fetch_image_blob(unique_candidates)
	final_thumb_url = unique_candidates[0] if unique_candidates else existing_thumb

	db.update_link_metadata(
		link_id=link_id,
		title=title,
		author=author,
		author_url=author_url,
		thumbnail_url=final_thumb_url,
		description=description,
		published_at=published_at,
		image_blob=image_blob,
		image_mime=image_mime,
		metadata_fetched=True,
	)

	return {
		"id": link_id,
		"title": title,
		"author": author,
		"description": description,
		"published_at": published_at,
		"has_image": image_blob is not None,
	}


@api_router.get("/links")
async def list_links(include_deleted: bool = False):
	return db.get_links(include_deleted=include_deleted)


@api_router.get("/links/deleted")
async def list_deleted_links():
	"""Lista los enlaces borrados lógicamente para consulta o recuperación."""
	return db.get_deleted_links()


@api_router.api_route("/links/{link_id}/image", methods=["GET", "HEAD"])
async def get_link_image(link_id: int, request: Request = None):
	"""Serve thumbnail image directly from SQLite BLOB with ETag and client caching."""
	blob, mime = db.get_link_image(link_id)
	if not blob:
		link = db.get_link_by_id(link_id)
		if link:
			await enrich_link_metadata_and_image(link["id"], link["url"], link.get("thumbnail_url"))
			blob, mime = db.get_link_image(link_id)
	if not blob:
		raise HTTPException(status_code=404, detail="Image not found")

	etag = f'"{hashlib.md5(blob).hexdigest()}"'
	cache_headers = {
		"ETag": etag,
		"Cache-Control": "public, max-age=2592000, stale-while-revalidate=86400",
	}

	if request:
		if_none_match = request.headers.get("if-none-match")
		if if_none_match and etag in if_none_match:
			return Response(status_code=304, headers=cache_headers)

	return Response(
		content=blob,
		media_type=mime or "image/jpeg",
		headers=cache_headers,
	)


@api_router.post("/links/refresh-all")
async def refresh_all_links():
	"""Actualiza en lote los metadatos y carátulas de todos los enlaces registrados."""
	links = db.get_links()
	sem = asyncio.Semaphore(5)

	async def _refresh_single(item: dict[str, Any]):
		async with sem:
			try:
				await enrich_link_metadata_and_image(item["id"], item["url"], item.get("thumbnail_url"))
			except Exception as e:  # noqa: BLE001
				print(f"⚠️ Ojo al piojo: error actualizando enlace {item.get('id')}: {e}")

	if links:
		await asyncio.gather(*[_refresh_single(item) for item in links])
	updated_items = db.get_links()
	return {"success": True, "count": len(updated_items), "items": updated_items}


@api_router.post("/links/{link_id}/refresh")
async def refresh_link(link_id: int):
	"""Explicitly re-fetch metadata and image for a link on demand."""
	link = db.get_link_by_id(link_id)
	if not link:
		raise HTTPException(status_code=404, detail="Link not found")
	await enrich_link_metadata_and_image(link["id"], link["url"], link.get("thumbnail_url"))
	updated = db.get_link_by_id(link_id)
	return {"success": True, "link": updated}


@api_router.post("/links/{link_id}/restore")
async def restore_link(link_id: int):
	"""Restaura un enlace previamente eliminado mediante borrado lógico."""
	restored = db.restore_link_by_id_or_url(link_id)
	if not restored:
		raise HTTPException(status_code=404, detail="Deleted link not found")
	return {"success": True, "link": restored}


@api_router.post("/links")
async def create_link(payload: AddLinkPayload):
	urls_to_add = []
	if payload.urls:
		urls_to_add.extend(payload.urls)
	elif payload.url:
		urls_to_add.append(payload.url)

	if not urls_to_add:
		raise HTTPException(status_code=400, detail="No URLs provided")

	added_items = []
	created_items = []
	updated_items = []
	failed_items = []

	for raw_u in urls_to_add:
		line = raw_u.strip()
		if not line:
			continue
		try:
			item, status, changes, err_reason = db.add_link_record_detailed(
				url_raw=line,
				title=payload.title,
				author=payload.author,
				author_url=payload.author_url,
				thumbnail_url=payload.thumbnail_url,
				description=payload.description,
				published_at=payload.published_at,
			)
		except Exception as err:  # noqa: BLE001
			failed_items.append({"url": line, "reason": f"Error al guardar en base de datos: {err}"})
			continue

		if status == "failed" or not item:
			failed_items.append({"url": line, "reason": err_reason or "URL inválida"})
			continue

		before_enrich = dict(item)
		final_item = item
		enrichment_warning = None

		if os.getenv("LINKS_DISABLE_EXTERNAL_FETCH") != "1":
			# Enriquecer metadatos y carátula inmediatamente
			try:
				await enrich_link_metadata_and_image(item["id"], item["url"], item.get("thumbnail_url"))
				enriched = db.get_link_by_id(item["id"])
				if enriched:
					final_item = enriched
			except Exception as e:  # noqa: BLE001
				enrichment_warning = str(e)
				print(f"⚠️ Ojo al piojo: error enriqueciendo nuevo enlace {item['id']}: {e}")

		if status == "created":
			enriched_item = dict(final_item)
			if enrichment_warning:
				enriched_item["enrichment_warning"] = enrichment_warning
			added_items.append(enriched_item)
			created_items.append(enriched_item)
		else:
			# Combinar cambios detectados en DB con posibles cambios traídos por el enriquecimiento
			enrich_changes = db.describe_link_changes(before_enrich, final_item)
			merged_changes = [c for c in changes if c != "ya existía sin cambios"]
			for ec in enrich_changes:
				if ec != "ya existía sin cambios" and ec not in merged_changes:
					merged_changes.append(ec)
			if not merged_changes:
				merged_changes = ["ya existía sin cambios"]

			updated_entry = {
				**final_item,
				"changes": merged_changes,
				"reactivated": status == "reactivated",
			}
			if enrichment_warning:
				updated_entry["enrichment_warning"] = enrichment_warning
			added_items.append(updated_entry)
			updated_items.append(updated_entry)

	if not added_items:
		detail_msg = (
			"No se pudo procesar ningún enlace válido."
			if not failed_items
			else f"Fallaron {len(failed_items)} enlace(s): "
			+ "; ".join(f"{f['url']} ({f['reason']})" for f in failed_items[:3])
		)
		return JSONResponse(
			status_code=400,
			content={
				"success": False,
				"detail": detail_msg,
				"added": [],
				"created": [],
				"updated": [],
				"failed": failed_items,
				"count": 0,
			},
		)

	return {
		"success": True,
		"added": added_items,
		"created": created_items,
		"updated": updated_items,
		"failed": failed_items,
		"count": len(added_items),
	}


@api_router.patch("/links/{link_id}")
async def update_link(link_id: int, payload: UpdateMetadataPayload):
	link = db.get_link_by_id(link_id)
	if not link:
		raise HTTPException(status_code=404, detail="Link not found")

	fields_set = set(payload.model_dump(exclude_unset=True).keys())
	db.update_link_metadata(
		link_id=link_id,
		title=payload.title,
		author=payload.author,
		author_url=payload.author_url,
		thumbnail_url=payload.thumbnail_url,
		description=payload.description,
		published_at=payload.published_at,
		is_hidden=payload.is_hidden,
		is_user_override=True,
		user_overridden_fields=list(fields_set),
	)
	updated = db.get_link_by_id(link_id)
	return {"success": True, "link": updated}


@api_router.delete("/links")
async def delete_link_query(url: str | None = None, id: int | None = None):
	target = id if id is not None else url
	if not target:
		raise HTTPException(status_code=400, detail="Missing id or url parameter")
	success = db.delete_link_by_id_or_url(target)
	if not success:
		raise HTTPException(status_code=404, detail="Link not found")
	return {"success": True}


@api_router.delete("/links/{identifier:path}")
async def delete_link_path(identifier: str):
	decoded = urllib.parse.unquote(identifier)
	success = db.delete_link_by_id_or_url(decoded)
	if not success:
		raise HTTPException(status_code=404, detail="Link not found")
	return {"success": True}


@api_router.get("/progress")
async def get_progress():
	return db.get_progress_map()


@api_router.post("/progress")
async def save_progress(payload: ProgressPayload):
	if not payload.item_key:
		raise HTTPException(status_code=400, detail="item_key is required")
	res = db.save_progress_record(
		item_key=payload.item_key,
		current_time=payload.current_time,
		duration=payload.duration,
		force_completed=payload.force_completed,
		reset=payload.reset,
	)
	return {"success": True, "progress": res}


@api_router.get("/m3u")
async def export_m3u():
	links = [item for item in db.get_links() if not item.get("is_hidden")]
	content = "\n".join(item["url"] for item in links) + "\n"
	return PlainTextResponse(content, media_type="audio/x-mpegurl")


@api_router.post("/test/reset")
async def reset_db_for_tests():
	"""Limpia la base de datos temporal únicamente cuando LINKS_ENABLE_TEST_ROUTES=1."""
	if os.getenv("LINKS_ENABLE_TEST_ROUTES") != "1":
		raise HTTPException(status_code=404, detail="Ruta no disponible")
	db.reset_all_tables()
	return {"reset": True}


# Mount API routes on both /api and /url/api for direct and reverse-proxy compatibility
app.include_router(api_router, prefix="/api")
app.include_router(api_router, prefix="/url/api")


@app.get("/links.m3u")
@app.get("/url/links.m3u")
async def export_m3u_legacy():
	links = [item for item in db.get_links() if not item.get("is_hidden")]
	content = "\n".join(item["url"] for item in links) + "\n"
	return PlainTextResponse(content, media_type="audio/x-mpegurl")


_ALLOWED_STATIC_EXTENSIONS = {
	".js",
	".mjs",
	".css",
	".html",
	".svg",
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".ico",
	".woff",
	".woff2",
	".ttf",
	".otf",
	".eot",
	".webmanifest",
	".map",
	".txt",
}

_BLOCKED_STATIC_FILENAMES = {
	"package.json",
	"package-lock.json",
	"tsconfig.json",
	"tsconfig.node.json",
	"vite.config.ts",
	"eslint.config.js",
	"readme.md",
}


def _resolve_safe_static_file(base_dir: Path, relative_path: str) -> Path | None:
	"""Resolve a static file path strictly inside base_dir using an explicit allowlist."""
	if not relative_path or "\\" in relative_path:
		return None
	parts = Path(relative_path).parts
	if not parts:
		return None
	for part in parts:
		if part in ("", ".", "..") or part.startswith("."):
			return None
	try:
		base_resolved = base_dir.resolve()
		candidate = (base_resolved / relative_path).resolve()
	except OSError:
		return None
	if not candidate.is_relative_to(base_resolved) or not candidate.is_file():
		return None
	if candidate.name.lower() in _BLOCKED_STATIC_FILENAMES:
		return None
	if candidate.suffix.lower() not in _ALLOWED_STATIC_EXTENSIONS:
		return None
	return candidate


# Serve compiled frontend (dist/index.html and assets)
@app.api_route("/", methods=["GET", "HEAD"])
@app.api_route("/url", methods=["GET", "HEAD"])
@app.api_route("/url/", methods=["GET", "HEAD"])
@app.api_route("/url.html", methods=["GET", "HEAD"])
async def serve_index():
	if INDEX_HTML.exists():
		return FileResponse(
			INDEX_HTML,
			media_type="text/html",
			headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
		)
	return PlainTextResponse(
		"🦫 ¡Ojo al piojo! No se encontró la versión compilada (dist/index.html no encontrado). "
		"Ejecutá 'npm run build' en la carpeta Links para compilar el frontend, joyita.",
		status_code=503,
	)


@app.api_route("/assets/{filename:path}", methods=["GET", "HEAD"])
@app.api_route("/url/assets/{filename:path}", methods=["GET", "HEAD"])
async def serve_assets(filename: str):
	asset_file = _resolve_safe_static_file(DIST_DIR / "assets", filename)
	if asset_file is not None:
		return FileResponse(asset_file)
	raise HTTPException(status_code=404, detail="Asset not found")


@app.api_route("/{filename:path}", methods=["GET", "HEAD"])
async def serve_static_root(filename: str):
	# Allow strictly validated static files inside DIST_DIR
	dist_file = _resolve_safe_static_file(DIST_DIR, filename)
	if dist_file is not None:
		return FileResponse(dist_file)

	# Allow exported M3U playlist from STATIC_DIR if explicitly requested
	if filename == "links.m3u":
		m3u_file = STATIC_DIR / "links.m3u"
		if m3u_file.exists() and m3u_file.is_file():
			return FileResponse(m3u_file, media_type="audio/x-mpegurl")

	# Never fallback to index.html for dotfiles, paths with traversal, or file extensions
	if filename.startswith(".") or ".." in filename or "/" in filename or Path(filename).suffix:
		raise HTTPException(status_code=404, detail="Not found")

	if INDEX_HTML.exists():
		return FileResponse(
			INDEX_HTML,
			media_type="text/html",
			headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
		)
	raise HTTPException(status_code=404, detail="Not found")


def _create_dual_stack_socket(port: int) -> socket.socket:
	sock = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
	sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
	sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
	sock.bind(("::", port))
	sock.listen(2048)
	sock.setblocking(False)
	return sock


def main():
	print(f"🦫 ¡Arrancando el servidor de Los Links del Carpincho en http://{HOST}:{PORT}! Joyita.")
	if HOST == "::":
		sock = _create_dual_stack_socket(PORT)
		config = uvicorn.Config(app, host=HOST, port=PORT, reload=False)
		uvicorn.Server(config).run(sockets=[sock])
	else:
		uvicorn.run(app, host=HOST, port=PORT, reload=False)


if __name__ == "__main__":
	main()
