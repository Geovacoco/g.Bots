# g.Bots — GeoBots Survey Lake Workspace

Interfaz web y Workspace de análisis para la plataforma de armonización de encuestas de hogares sobre [`survey-lake`](https://github.com/Geovacoco/survey-lake) (Parquet + DuckDB + capa semántica multi-encuesta).

## Arquitectura

El sistema separa el descubrimiento de metadatos del cómputo analítico para mantener una navegación instantánea:

```text
Navegador (index.html, engine/, components/, styles/)
   │
   ├── GET /                    ──► FastAPI sirve el frontend estático
   └── /api/*                   ──► Backend FastAPI (backend/main.py)
                                       ├── Plano de Metadatos (0 DuckDB)
                                       │     • MetadataService ──► manifest.json, surveys.yaml, variables.yaml, definitions.yaml
                                       │     • WorkspaceStore  ──► C:\datos\workspace (.gbnb, .sql, .py, .table, .xlsx, .docx)
                                       └── Plano de Cómputo (on-demand)
                                             • LakeService     ──► survey-lake (LakeEngine + DuckDB + Parquet en solo lectura)
```

## Funcionalidades principales

- **Survey Lake & Catálogo (0 DuckDB):** exploración perezosa de encuestas, tablas, esquemas, indicadores verificados y dimensiones del crosswalk leyendo únicamente metadatos (`manifest.json` y YAML).
- **Workspace en disco:** creación, renombrado, favoritos, descarga y eliminación de carpetas y archivos reales (`.gbnb`, `.sql`, `.py`, `.table`, `.xlsx`, `.docx`) almacenados fuera del repositorio.
- **Query Notebook minimalista (`.gbnb`):**
  - `Variables` → selecciona columnas de la encuesta y ejecuta `LakeEngine.select()` con auto-JOIN entre tablas.
  - `Filtros` → mini-widgets compactos sobre tus variables seleccionadas (`=`, `IN`, `!=`, `>`, `>=`, `<`, `<=`, `contiene`) con carga bajo demanda de valores distintos.
  - `Tabulate` → `Filas`, `Columnas`, `Estadística` (`Total`, `Mean`, `Count`, `Rate`) + `Var` y ventana de periodo (`Mensual`, `Trimestre móvil`, `Trimestre`, `Semestre`, `Anual`, `Año móvil`) ejecutado directamente por `LakeEngine.tabulate()`.
  - `Peso` → aplica automáticamente el factor de expansión configurado para cada encuesta en `surveys.yaml`, con opción de cambiar a *Sin ponderar* o a una *columna personalizada*.
  - `SQL` → inspección del SQL real generado por `survey-lake` y exportación directa a **Tabla**, **Excel** o **Word**.

## Estructura del repositorio

```text
├── index.html                   # Punto de entrada (Landing + Workspace)
├── engine/
│   ├── apiClient.js             # Cliente HTTP hacia FastAPI
│   ├── renderer.js              # Renderizador de capas y vistas
│   └── validator.js             # Validación de esquemas de página
├── components/
│   ├── workspaceShell.js        # Navegación Workspace / Survey Lake / Documentos / Favoritos
│   └── queryNotebook.js         # Notebook minimalista estilo Databricks
├── styles/                      # Hojas de estilo (tokens + workspace)
├── backend/
│   ├── main.py                  # API FastAPI + StaticFiles
│   ├── config.py                # Configuración de rutas y límites
│   ├── metadata_service.py      # Plano de metadatos sin DuckDB
│   ├── lake_service.py          # Fachada sobre survey-lake (LakeEngine + IndicatorService)
│   ├── workspace_store.py       # Persistencia del Workspace en disco
│   ├── file_generators.py       # Generación e inspección de .sql, .py, .table, .xlsx, .docx
│   └── tests/test_api.py        # Pruebas de integración end-to-end
└── start.ps1                    # Script de arranque local (Windows PowerShell)
```

## Requisitos y arranque local

1. Tener instalado Python `>= 3.10`, el motor [`survey-lake`](https://github.com/Geovacoco/survey-lake) y un data lake en Parquet (por defecto en `C:\datos\lake`).
2. Crear el entorno virtual en `backend\.venv` e instalar dependencias:

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
backend\.venv\Scripts\pip.exe install -e C:\dev\survey-lake
```

3. Iniciar la aplicación:

```powershell
.\start.ps1
# O especificando puerto y rutas:
.\start.ps1 -Port 8080 -LakeRoot "C:\datos\lake" -WorkspaceRoot "C:\datos\workspace"
```

### Variables de entorno soportadas
- `SURVEY_LAKE_ROOT`: ruta al data lake en Parquet (por defecto `C:\datos\lake`).
- `SURVEY_LAKE_SRC`: ruta al código fuente de `survey-lake` si no está instalado en el venv (por defecto `C:\dev\survey-lake`).
- `WORKSPACE_STORAGE_ROOT`: directorio donde se guardan carpetas y archivos del Workspace (por defecto `C:\datos\workspace`).
- `MAX_QUERY_ROWS`: límite máximo de filas por consulta (por defecto `500`).

### URLs locales
- Landing: `http://127.0.0.1:8000/`
- Workspace: `http://127.0.0.1:8000/#/workspace`
- Documentación OpenAPI (Swagger): `http://127.0.0.1:8000/docs`

## Pruebas

```powershell
backend\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py -v
```
