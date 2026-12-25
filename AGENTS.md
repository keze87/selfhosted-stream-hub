# Development Guidelines — Stream Links Hub

## 🎯 Target Platforms & Distribution

- **First-Class Targets**: Linux (`x86_64`), cross-platform XDG/Windows data & config paths (`CARPINCHO_DATA_DIR`, `CARPINCHO_CONFIG_DIR`).

---

## 🧉 Identity & Tone

- User-facing logs, CLI messages, and UI copy embrace an authentic, friendly Argentine tone (_"ojo al piojo"_, _"joyita"_, _"cortala de una"_, _"más manija"_).
- Internal code remains clean, modular, and strongly typed.
- Every script must have a header comment/docstring explaining what it does and how to use it.
- Every comment must be in Argentine Spanish.
- Carpincho-inspired warm amber/stone colorscheme.
- Conventional commits with title AND body in Argentine Spanish (friendly Argentine tone); never add `Co-Authored-By` or AI attribution.

---

## 🏗️ Architecture & Technical Overview

Self-hosted streaming & IPTV link manager with dynamic M3U export and background metadata/thumbnail enrichment.

- **Backend** (`main.py`, `db.py`):
  - FastAPI + Uvicorn serving REST endpoints, M3U playlists, and static frontend (`dist/`).
  - Default port: `17292` (overridable via `LINKS_PORT` / `PORT` or `links.json`).
  - Config: `~/.config/carpincho/links.json` (Windows: `%APPDATA%\carpincho\links.json`), override via `CARPINCHO_CONFIG_DIR`.
  - Persistence: SQLite at `~/.local/share/carpincho/links.db` (Windows: `%LOCALAPPDATA%\carpincho\links.db`), override via `CARPINCHO_DATA_DIR` / `LINKS_DB_PATH`.
- **Frontend** (`src/`):
  - Vue 3 (Composition API) + TypeScript + Vite (dev port `17293`) + Tailwind CSS v4.
  - Composables (`useLinks.ts`, `usePlayer.ts`) managing link filtering, Shorts separation, YouTube player, and progress sync.

---

## ✅ Mandatory Verification & Quality Standards

Whenever changes are made to Python backend or frontend code, **always** execute the complete quality suite before finalizing:

1. **Formatting**:
   - Python: `ruff format .`
   - Frontend: `npm run format`
2. **Linting**:
   - Python: `ruff check .`
   - Frontend: `npm run lint`
3. **Compilation & Build**:
   - Python: `python3 -m compileall -q main.py db.py tests`
   - Frontend: `npm run build`
4. **Testing**:
   - Python: `pytest`
   - Frontend: `npm test`
5. **Commit**: After completing and verifying each change, create a conventional commit with both title and body in Argentine Spanish (friendly Argentine tone); never add `Co-Authored-By` or AI attribution.

### Force TDD

Whenever changes are about to be made, first create the tests, make sure they fail, and then start implementing the changes.
