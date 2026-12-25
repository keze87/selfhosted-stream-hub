# 🔗 Stream Links Hub

Servicio web liviano y autoalojado para centralizar enlaces de streaming, canales IPTV, videos y streams en vivo, con enriquecimiento automático de metadatos/carátulas, verificación de estado y exportación dinámica de listas `.m3u` para **MPV**, **VLC** y clientes móviles.

![Captura de Stream Links Hub](docs/screenshot.png)

## ✨ Características principales

- **Backend FastAPI + SQLite**: API REST rápida con almacenamiento persistente y migraciones automáticas.
- **Generador M3U dinámico**: exporta listas listas para abrir en reproductores externos o clientes como `android-media-remote`.
- **Enriquecimiento en segundo plano**: extrae títulos y miniaturas automáticamente y las cachea en SQLite.
- **Dashboard Vue 3 + TypeScript + Tailwind CSS**: búsqueda instantánea, categorías, ordenamiento, historial de reproducción y modo compacto.
- **Portable y listo para contenedores**: configuración por variables de entorno o archivo JSON en `~/.config/carpincho/links.json`.

## 🛠️ Stack tecnológico

- **Backend**: Python 3.11+, FastAPI, Uvicorn, SQLite, httpx, BeautifulSoup4
- **Frontend**: Vue 3 (Composition API), TypeScript, Vite, Tailwind CSS v4
- **Calidad y Testing**: `pytest`, `vitest`, `playwright`, `ruff`, `eslint`, `prettier`

## 🚀 Instalación y uso rápido

```bash
# 1. Instalar dependencias del backend
pip install -r requirements.txt

# 2. Compilar el frontend
npm install
npm run build

# 3. Iniciar el servidor (puerto por defecto: 17292)
python3 main.py
```

Abrí `http://127.0.0.1:17292` en tu navegador. En modo desarrollo con Vite (puerto `17293`):

```bash
npm run dev
```

## ⚙️ Configuración y almacenamiento portable

- **Archivo de configuración**: `~/.config/carpincho/links.json` en Linux (`%APPDATA%\carpincho\links.json` en Windows). Usá [`links.example.json`](links.example.json) como referencia.
- **Base de datos**: `~/.local/share/carpincho/links.db` en Linux (`%LOCALAPPDATA%\carpincho\links.db` en Windows).
- **Variables de entorno** (ver [`.env.example`](.env.example)):
    - `LINKS_PORT` / `PORT`: puerto HTTP (por defecto `17292`).
    - `LINKS_HOST` / `HOST`: interfaz de escucha (por defecto `0.0.0.0`).
    - `CARPINCHO_CONFIG_DIR`: carpeta de configuración (útil en Docker).
    - `CARPINCHO_DATA_DIR`: carpeta de datos/SQLite (útil en Docker).
    - `LINKS_DB_PATH`: ruta explícita al archivo `.db`.
    - `LINKS_AUTOFETCH`: desactivado por defecto (`false`). Si se habilita (`true`/`1`), intenta restaurar backups desde un repositorio Git en `CARPINCHO_DATA_DIR` mediante un módulo externo opcional (`carpincho_backup`, no incluido en este repositorio).

## 🧪 Pruebas y calidad

```bash
ruff format --check . && ruff check . && pytest
npm run format && npm run lint && npm test
```

---

## 🤖 Metodología de desarrollo

El código de este proyecto fue generado con asistencia de inteligencia artificial, bajo dirección humana continua en arquitectura, diseño de producto y revisión técnica. No se trata de generación sin control.

---

## 📜 Atribuciones y Licencias de Terceros

Este proyecto se distribuye bajo licencia [MIT](LICENSE).
