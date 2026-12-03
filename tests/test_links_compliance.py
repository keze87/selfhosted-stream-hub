import sys
from pathlib import Path
from unittest.mock import patch

# Ensure repository root is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

import db as links_db
import main as links_main


def test_links_db_has_module_docstring():
	"""Verifica que db.py cumpla con la regla de documentar qué hace y cómo usarlo al inicio del archivo."""
	doc = links_db.__doc__
	assert doc is not None, "Links/db.py debe tener un docstring de módulo al inicio"
	assert "Uso:" in doc or "Uso" in doc, "El docstring de Links/db.py debe explicar cómo usarlo"
	assert "links.db" in doc, "El docstring debe mencionar la base de datos links.db"


@pytest.mark.anyio
async def test_links_main_worker_argentine_tone():
	"""Verifica que los logs del worker de fondo usen la impronta carpincha con tono argentino."""
	mock_links = [{"id": 1, "url": "https://youtu.be/test", "thumbnail_url": None}]
	with (
		patch.object(links_db, "get_links_needing_enrichment", return_value=mock_links),
		patch("main.enrich_link_metadata_and_image", side_effect=Exception("boom")),
		patch("builtins.print") as mock_print,
	):
		await links_main.background_enrichment_worker()

		# Verify carpincho and argentine tone in prints
		printed_messages = " ".join([call.args[0] for call in mock_print.call_args_list if call.args])
		assert "🦫" in printed_messages
		assert "Joyita" in printed_messages or "joyita" in printed_messages
		assert "Ojo al piojo" in printed_messages or "ojo al piojo" in printed_messages


def test_links_main_startup_argentine_tone():
	"""Verifica que el log de inicio de main() use el tono carpincho amigable."""
	with (
		patch("uvicorn.run"),
		patch("builtins.print") as mock_print,
	):
		links_main.main()
		printed_messages = " ".join([call.args[0] for call in mock_print.call_args_list if call.args])
		assert "🦫" in printed_messages
		assert "Joyita" in printed_messages or "joyita" in printed_messages
		assert "Arrancando" in printed_messages
