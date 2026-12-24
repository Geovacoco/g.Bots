"""FastAPI backend for GeoBots Workspace & Survey Lake Query Engine."""
from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.config import FRONTEND_ROOT, LAKE_ROOT, MAX_QUERY_ROWS
from backend.file_generators import run_python_script
from backend.lake_service import LAKE_ERRORS, LakeService
from backend.metadata_service import MetadataService
from backend.workspace_store import WorkspaceStore

# ── Pydantic Models ──────────────────────────────────────────────


class CreateFolderRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    owner: str = "geovacoco@gmail.com"
    description: Optional[str] = None
    parent_id: Optional[str] = None


class CreateFileRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    type: Literal["Notebook", "Query", "Script", "Table", "Excel", "Word"]
    owner: str = "geovacoco@gmail.com"
    content: Optional[str] = None
    sql: Optional[str] = None
    columns: Optional[list[str]] = None
    rows: Optional[list[list[Any]]] = None
    source_label: Optional[str] = None
    excerpt: Optional[str] = None


class UpdateFileRequest(BaseModel):
    content: str


class RenameRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=140)


class SqlQueryRequest(BaseModel):
    sql: str = Field(..., min_length=1)
    limit: int = Field(default=MAX_QUERY_ROWS, ge=1, le=MAX_QUERY_ROWS)


class SelectQueryRequest(BaseModel):
    survey: str
    columns: list[str] = Field(..., min_length=1)
    year: Optional[Any] = None
    mes: Optional[Any] = None
    where: Optional[str] = None
    limit: int = Field(default=100, ge=1, le=MAX_QUERY_ROWS)


class CustomStatSpec(BaseModel):
    label: Optional[str] = None
    fn: Literal["total", "mean", "count", "rate"] = "total"
    var: Optional[str] = None
    where: Optional[str] = None
    over: Optional[str] = None
    scale: Optional[float] = None


class TabulateQueryRequest(BaseModel):
    survey: str
    rows: list[str] = Field(default_factory=lambda: ["time"])
    cols: list[str] = Field(default_factory=list)
    stats: Optional[list[str]] = None
    custom_stats: Optional[list[CustomStatSpec]] = None
    year: Optional[Any] = None
    mes: Optional[Any] = None
    periodo: str = "mes"
    totals: bool = True
    format: Literal["wide", "long"] = "wide"
    weight_mode: Literal["default", "none", "custom"] = "default"
    weight_column: Optional[str] = None


class IndicatorsQueryRequest(BaseModel):
    indicators: list[str] = Field(..., min_length=1)
    survey: Optional[str] = None
    by: Optional[list[str]] = None
    start: Optional[str] = None
    end: Optional[str] = None
    periodo: str = "mes"


# ── App Factory ──────────────────────────────────────────────────


def create_app(
    lake_service: Optional[LakeService] = None,
    workspace_store: Optional[WorkspaceStore] = None,
    metadata_service: Optional[MetadataService] = None,
) -> FastAPI:
    lake = lake_service or LakeService(LAKE_ROOT)
    metadata = metadata_service or MetadataService(lake.lake_root)
    store = workspace_store or WorkspaceStore()

    app = FastAPI(
        title="GeoBots Survey Lake API",
        version="1.0.0",
        description="Backend FastAPI para GeoBots Workspace + Survey Lake Query Engine (DuckDB/Parquet).",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def disable_static_dev_cache(request, call_next):
        response = await call_next(request)
        path = request.url.path.lower()
        if path == "/" or path.endswith((".js", ".css", ".html")):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        return response

    # ── Health & Metadata Plane (Zero DuckDB) ────────────────────

    @app.get("/api/health")
    def health():
        root = metadata.list_root_surveys()
        return {
            "status": "ok",
            "lake_available": root["available"],
            "lake_root": root["lake_root"],
            "surveys": [s["name"] for s in root["surveys"]],
            "has_catalog": root["has_catalog"],
        }

    @app.get("/api/workspace")
    def get_workspace():
        return store.build_workspace_page(metadata)

    @app.get("/api/workspace/folders/{folder_id}/items")
    def get_folder_items(folder_id: str):
        try:
            return store.get_folder_items(folder_id, metadata)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/workspace/views/{view_name}")
    def get_view_items(view_name: str):
        try:
            return store.get_view_items(view_name, metadata)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/metadata/surveys/{survey}/tables/{table}")
    def get_table_metadata(survey: str, table: str):
        try:
            return metadata.get_table_metadata(survey=survey, table=table)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/metadata/surveys/{survey}/weight")
    def get_survey_weight(survey: str):
        return metadata.get_survey_weight(survey=survey)

    @app.get("/api/workspace/files/{file_id}/preview")
    def get_file_preview(file_id: str):
        try:
            return store.get_file_preview(file_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/workspace/folders", status_code=201)
    def create_folder(req: CreateFolderRequest):
        try:
            return store.create_folder(
                name=req.name,
                owner=req.owner,
                description=req.description,
                parent_id=req.parent_id,
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.patch("/api/workspace/folders/{folder_id}/rename")
    def rename_folder(folder_id: str, req: RenameRequest):
        try:
            return store.rename_folder(folder_id, req.name)
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/workspace/folders/{folder_id}")
    def delete_folder(folder_id: str):
        try:
            return store.delete_folder(folder_id)
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/workspace/folders/{folder_id}/files", status_code=201)
    def create_file(folder_id: str, req: CreateFileRequest):
        try:
            return store.create_file(
                folder_id=folder_id,
                name=req.name,
                file_type=req.type,
                lake_service=lake,
                owner=req.owner,
                content=req.content,
                sql=req.sql,
                columns=req.columns,
                rows=req.rows,
                source_label=req.source_label,
                excerpt=req.excerpt,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    @app.patch("/api/workspace/files/{file_id}/rename")
    def rename_file(file_id: str, req: RenameRequest):
        try:
            return store.rename_file(file_id, req.name)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.put("/api/workspace/files/{file_id}")
    def update_file(file_id: str, req: UpdateFileRequest):
        try:
            return store.update_file_content(file_id, req.content)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/workspace/files/{file_id}/run")
    def run_file(file_id: str, req: Optional[UpdateFileRequest] = None):
        try:
            rec, fpath = store.get_file_record(file_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if req is not None and req.content is not None:
            store.update_file_content(file_id, req.content)

        ftype = rec["type"]
        if ftype == "Query":
            sql_text = fpath.read_text(encoding="utf-8")
            try:
                result = lake.execute_sql(sql_text)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Error SQL: {exc}") from exc
            summary = f"{result['row_count']} filas · {result['elapsed_ms']} ms"
            store.update_file_content(file_id, sql_text, run_summary=summary)
            return {"kind": "query", "summary": summary, "result": result}

        if ftype == "Script":
            script_text = fpath.read_text(encoding="utf-8")
            exec_res = run_python_script(fpath)
            status_lbl = "OK" if exec_res["returncode"] == 0 else f"Error (exit {exec_res['returncode']})"
            summary = f"Última ejecución: {status_lbl} ({exec_res['elapsed_ms']} ms)"
            store.update_file_content(file_id, script_text, run_summary=summary)
            return {"kind": "script", "summary": summary, "result": exec_res}

        raise HTTPException(status_code=400, detail=f"Los archivos tipo {ftype} no son ejecutables.")

    @app.delete("/api/workspace/files/{file_id}")
    def delete_file(file_id: str):
        try:
            store.delete_file(file_id)
            return {"deleted": True, "id": file_id}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/workspace/files/{file_id}/download")
    def download_file(file_id: str):
        try:
            rec, fpath = store.get_file_record(file_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        if not fpath.exists():
            raise HTTPException(status_code=404, detail="El archivo no existe en disco.")
        return FileResponse(path=fpath, filename=rec["name"])

    @app.patch("/api/workspace/items/{item_id}/favorite")
    def toggle_favorite(item_id: str):
        is_fav = store.toggle_favorite(item_id)
        return {"id": item_id, "favorite": is_fav}

    # ── Lake Discovery & Catalog ─────────────────────────────────

    @app.get("/api/lake/catalog")
    def get_catalog():
        return lake.get_catalog_overview()

    @app.post("/api/lake/refresh")
    def refresh_lake():
        lake.refresh()
        return lake.get_catalog_overview()

    @app.get("/api/lake/surveys/{survey}/indicators")
    def get_indicators(survey: str):
        try:
            return lake.get_indicators(survey)
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/lake/surveys/{survey}/dimensions")
    def get_dimensions(survey: str):
        try:
            return lake.get_dimensions(survey)
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/lake/surveys/{survey}/tables/{table}/preview")
    def preview_table(
        survey: str,
        table: str,
        limit: int = Query(default=25, ge=1, le=200),
        year: Optional[int] = None,
        mes: Optional[int] = None,
    ):
        try:
            return lake.preview_table(survey=survey, table=table, limit=limit, year=year, mes=mes)
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    # ── Query Engine Endpoints ───────────────────────────────────

    @app.post("/api/query/sql")
    def query_sql(req: SqlQueryRequest):
        try:
            return lake.execute_sql(req.sql, limit=req.limit)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/query/select")
    def query_select(req: SelectQueryRequest):
        try:
            return lake.execute_select(
                survey=req.survey,
                columns=req.columns,
                year=req.year,
                mes=req.mes,
                where=req.where,
                limit=req.limit,
            )
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/query/tabulate")
    def query_tabulate(req: TabulateQueryRequest):
        try:
            return lake.execute_tabulate(
                survey=req.survey,
                rows=req.rows,
                cols=req.cols,
                stats=req.stats,
                custom_stats=[cs.model_dump() for cs in req.custom_stats] if req.custom_stats else None,
                year=req.year,
                mes=req.mes,
                periodo=req.periodo,
                totals=req.totals,
                output_format=req.format,
                weight_mode=req.weight_mode,
                weight_column=req.weight_column,
            )
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/query/indicators")
    def query_indicators(req: IndicatorsQueryRequest):
        try:
            return lake.execute_indicators(
                indicators=req.indicators,
                survey=req.survey,
                by=req.by,
                start=req.start,
                end=req.end,
                periodo=req.periodo,
            )
        except LAKE_ERRORS as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # ── Serve Frontend SPA & Static Files ────────────────────────
    @app.get("/workspace")
    @app.get("/workspace/{full_path:path}")
    def serve_workspace_spa(full_path: str = ""):
        return FileResponse(path=FRONTEND_ROOT / "index.html")

    app.mount("/", StaticFiles(directory=str(FRONTEND_ROOT), html=True), name="frontend")
    return app


app = create_app()
