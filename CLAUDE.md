# CLAUDE.md — GeoBots Frontend + Survey Lake Backend

## Objetivo

Aplicación web de dos capas (Capa 1: Landing, Capa 2: Workspace jerárquico por carpetas) conectada en vivo al data lake local `C:\datos\lake` mediante un backend en **Python (FastAPI)** sobre `C:\dev\survey-lake`.

## Para retomar

- **Repo:** `C:\dev\frontend` (rama actual: `feat/fastapi-lake-backend`; `main` mantiene el frontend estático previo).
- **Dependencias locales fuera del repo:**
  - Data lake Parquet + catálogo: `C:\datos\lake` (`GEIH` 2021–2026 + `catalog\manifest.json`).
  - Librería del motor semántico: `C:\dev\survey-lake` (instalada en editable dentro de `backend\.venv`).
- **Archivos creados por el usuario en el Workspace:** se guardan en `C:\dev\frontend\workspace_files\` (ignorado en `.gitignore`) + índice `_workspace_meta.json`. El lake `C:\datos\lake` se usa en **solo lectura**.
- **Verificado:** 4/4 pruebas de integración en `backend/tests/test_api.py` pasando contra `C:\datos\lake`.

## Arquitectura

```text
Navegador (index.html, engine/, components/, styles/)
   │
   ├── GET /                    ──► FastAPI sirve archivos estáticos del frontend
   └── fetch('/api/...')        ──► FastAPI (backend/main.py, puerto 8000)
                                       ├── LakeService (DuckDB + survey_lake) ──► C:\datos\lake (solo lectura)
                                       └── WorkspaceStore + FileGenerators    ──► workspace_files/ (en disco)
```

### Módulos principales

- `backend/config.py`: rutas (`SURVEY_LAKE_ROOT`, `WORKSPACE_STORAGE_ROOT`) y límites (`MAX_QUERY_ROWS`, `SCRIPT_TIMEOUT_SECONDS`).
- `backend/lake_service.py`: fachada thread-safe sobre `LakeEngine`, `Catalog` e `IndicatorService`. Registra vistas lazy en DuckDB (`geih_caracteristicas_generales`, `geih_ocupados`, etc.) y expone `preview_table`, `execute_sql`, `execute_select`, `execute_tabulate`, `execute_indicators`.
- `backend/file_generators.py`: crea e inspecciona archivos reales en disco:
  - `Query` (`.sql`), `Script` (`.py`, ejecutable con `backend\.venv`), `Table` (`.table` JSON), `Excel` (`.xlsx` con `openpyxl`), `Word` (`.docx` con `python-docx`).
- `backend/workspace_store.py`: construye el JSON de `/api/workspace` (compatible con `data/workspace.data.json` y `engine/validator.js`) combinando carpetas automáticas de encuestas (`GEIH`), `Catálogo` (`catalogo_manifest.table`, `indicadores_verificados.table`, `dimensiones_crosswalk.table`) y carpetas/archivos del usuario.
- `backend/main.py`: aplicación FastAPI (`/api/health`, `/api/workspace/*`, `/api/lake/*`, `/api/query/*`) + `StaticFiles` en `/`.
- `engine/apiClient.js`, `engine/renderer.js`, `components/workspaceShell.js`: el frontend consume `/api/workspace` (con fallback automático a `./data/workspace.data.json` si el backend no está activo).

## Comandos

```powershell
# Arrancar backend + frontend (puerto 8000 por defecto)
cd c:\dev\frontend
.\start.ps1
# O en otro puerto:
.\start.ps1 -Port 8080

# Correr pruebas de integración contra C:\datos\lake
backend\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py -v
```

### URLs locales
- Landing: `http://127.0.0.1:8000/`
- Workspace: `http://127.0.0.1:8000/#/workspace`
- Swagger API docs: `http://127.0.0.1:8000/docs`

## Siguientes pasos sugeridos

1. Probar el flujo completo en el navegador (`GEIH`, `Catálogo`, creación y ejecución de `.sql`/`.py`, exportación/descarga de `.xlsx`/`.docx`) y, una vez validado, hacer merge de `feat/fastapi-lake-backend` a `main`.
2. Agregar interfaz visual en el Workspace para el constructor semántico de `tabulate` e `indicators` (`/api/query/tabulate` y `/api/query/indicators` ya existen en el backend).
3. Agregar filtros rápidos de `year`/`mes` en la vista previa de tablas del lake y renombrado/eliminación de carpetas.
