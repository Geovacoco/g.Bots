"""Persistent Workspace folder/file store merged with live Survey Lake folders & catalog."""
from __future__ import annotations

import json
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from backend.config import (
    WORKSPACE_META_PATH,
    WORKSPACE_STORAGE_ROOT,
    WORKSPACE_TEMPLATE_PATH,
)
from backend.file_generators import (
    default_script_for_survey,
    default_sql_for_survey,
    inspect_excel_file,
    inspect_word_file,
    sanitize_filename,
    sanitize_slug,
    write_excel_file,
    write_query_file,
    write_script_file,
    write_table_file,
    write_word_file,
)
from backend.lake_service import LakeService


def _relative_time(iso_str: Optional[str]) -> str:
    if not iso_str:
        return "actualizado"
    try:
        dt = datetime.fromisoformat(iso_str)
    except ValueError:
        return iso_str
    delta = datetime.now() - dt
    secs = int(delta.total_seconds())
    if secs < 60:
        return "just now"
    if secs < 3600:
        return f"hace {secs // 60} min"
    if secs < 86400:
        return f"hace {secs // 3600} h"
    days = secs // 86400
    if days == 1:
        return "ayer"
    return f"hace {days} días"


class WorkspaceStore:
    """Manages real directories & files on disk + _workspace_meta.json."""

    def __init__(
        self,
        storage_root: Path = WORKSPACE_STORAGE_ROOT,
        meta_path: Path = WORKSPACE_META_PATH,
        template_path: Path = WORKSPACE_TEMPLATE_PATH,
    ):
        self.storage_root = Path(storage_root)
        self.meta_path = Path(meta_path)
        self.template_path = Path(template_path)
        self._lock = threading.Lock()
        self.storage_root.mkdir(parents=True, exist_ok=True)
        self._meta = self._load_meta()

    # ── Meta Persistence ─────────────────────────────────────────

    def _load_meta(self) -> dict[str, Any]:
        if not self.meta_path.exists():
            return {"folders": [], "files": [], "favorites": ["folder-lake-catalog"]}
        try:
            data = json.loads(self.meta_path.read_text(encoding="utf-8"))
            data.setdefault("folders", [])
            data.setdefault("files", [])
            data.setdefault("favorites", [])
            return data
        except Exception:
            return {"folders": [], "files": [], "favorites": []}

    def _save_meta(self) -> None:
        self.storage_root.mkdir(parents=True, exist_ok=True)
        self.meta_path.write_text(
            json.dumps(self._meta, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def _folder_dir(self, folder_id: str, folder_name: str) -> Path:
        if folder_id.startswith("folder-survey-"):
            survey = folder_id.removeprefix("folder-survey-")
            d = self.storage_root / f"survey_{sanitize_slug(survey)}"
        elif folder_id == "folder-lake-catalog":
            d = self.storage_root / "catalogo_lake"
        else:
            d = self.storage_root / sanitize_slug(folder_name)
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _build_file_preview(self, rec: dict[str, Any]) -> dict[str, Any]:
        fpath = self.storage_root / rec["rel_path"]
        ftype = rec["type"]
        if not fpath.exists():
            return rec.get("preview", {})
        try:
            if ftype == "Query":
                code = fpath.read_text(encoding="utf-8")
                return {
                    "kind": "query",
                    "language": "SQL",
                    "code": code,
                    "rowsReturned": rec.get("last_run_summary") or "Listo para ejecutar en DuckDB",
                }
            if ftype == "Script":
                code = fpath.read_text(encoding="utf-8")
                return {
                    "kind": "query",
                    "language": "Python Script",
                    "code": code,
                    "rowsReturned": rec.get("last_run_summary") or "Script listo para ejecutar",
                }
            if ftype == "Table":
                raw = json.loads(fpath.read_text(encoding="utf-8"))
                return {
                    "kind": "table",
                    "columns": raw.get("columns", []),
                    "rows": raw.get("rows", [])[:25],
                    "totalRows": len(raw.get("rows", [])),
                    "source": raw.get("source", rec.get("source_label", "Survey Lake")),
                }
            if ftype == "Excel":
                return inspect_excel_file(fpath)
            if ftype == "Word":
                return inspect_word_file(fpath, fallback_source=rec.get("source_label", "Survey Lake"))
        except Exception:
            return rec.get("preview", {})
        return rec.get("preview", {})

    def _serialize_user_file(self, rec: dict[str, Any], favorites: set[str]) -> dict[str, Any]:
        return {
            "id": rec["id"],
            "name": rec["name"],
            "type": rec["type"],
            "owner": rec.get("owner", "geovacoco@gmail.com"),
            "roleLabel": "Owner",
            "relativeTime": _relative_time(rec.get("updated_at") or rec.get("created_at")),
            "favorite": rec["id"] in favorites,
            "source": "workspace",
            "diskPath": str((self.storage_root / rec["rel_path"]).resolve()),
            "downloadUrl": f"/api/workspace/files/{rec['id']}/download",
            "preview": self._build_file_preview(rec),
        }

    # ── Page Schema Builder ──────────────────────────────────────

    def build_workspace_page(self, lake_service: LakeService) -> dict[str, Any]:
        """Build full PageSchema JSON combining C:\\datos\\lake + persisted Workspace folders."""
        base = json.loads(self.template_path.read_text(encoding="utf-8"))
        overview = lake_service.get_catalog_overview()

        with self._lock:
            favorites = set(self._meta.get("favorites", []))
            user_folders = list(self._meta.get("folders", []))
            user_files = list(self._meta.get("files", []))

        files_by_folder: dict[str, list[dict[str, Any]]] = {}
        for f in user_files:
            files_by_folder.setdefault(f["folder_id"], []).append(
                self._serialize_user_file(f, favorites)
            )

        folders: list[dict[str, Any]] = []

        # 1. Default Survey folders discovered in C:\datos\lake
        if overview.get("available"):
            for survey in overview.get("surveys", []):
                s_name = survey["name"]
                folder_id = f"folder-survey-{s_name}"
                # Default favorite for surveys if never explicitly unfavorited
                is_fav = folder_id in favorites

                children: list[dict[str, Any]] = []
                # User-created files inside this survey folder come first
                children.extend(files_by_folder.get(folder_id, []))

                # Real tables from the lake
                for tbl in survey.get("tables", []):
                    t_id = f"lake-{s_name}-{tbl['name']}"
                    sample_cols = tbl["columns"][:8]
                    extra_cols = max(0, tbl["columns_count"] - len(sample_cols))
                    cols_str = ", ".join(sample_cols) + (f" (+{extra_cols})" if extra_cols else "")
                    children.append(
                        {
                            "id": t_id,
                            "name": f"{tbl['name']}.table",
                            "type": "Table",
                            "owner": f"lake/{s_name}",
                            "roleLabel": "Lake",
                            "relativeTime": tbl["months_range"],
                            "favorite": t_id in favorites,
                            "source": "lake",
                            "lakeRef": {
                                "survey": s_name,
                                "table": tbl["name"],
                                "viewName": tbl["view_name"],
                                "columnsCount": tbl["columns_count"],
                                "partitions": tbl["partitions"],
                                "totalRows": tbl["total_rows"],
                                "monthsRange": tbl["months_range"],
                            },
                            "preview": {
                                "kind": "table",
                                "columns": ["Propiedad", "Valor"],
                                "rows": [
                                    ["Encuesta", s_name],
                                    ["Vista SQL", tbl["view_name"]],
                                    ["Particiones", str(tbl["partitions"])],
                                    ["Filas totales", f"{tbl['total_rows']:,}"],
                                    ["Cobertura", tbl["months_range"]],
                                    ["Columnas", f"{tbl['columns_count']} ({cols_str})"],
                                ],
                            },
                        }
                    )

                folders.append(
                    {
                        "id": folder_id,
                        "name": s_name,
                        "type": "Folder",
                        "owner": f"datos/lake/{s_name}",
                        "roleLabel": "Survey",
                        "relativeTime": survey["months_range"],
                        "favorite": is_fav,
                        "source": "lake",
                        "surveyName": s_name,
                        "description": (
                            f"Encuesta {s_name} ({survey['country']}) · "
                            f"{len(survey['tables'])} tablas · {survey['total_partitions']} particiones · "
                            f"{survey['total_rows']:,} filas."
                        ),
                        "children": children,
                    }
                )

            # 2. Catálogo del Lake folder (manifest + indicadores + dimensiones)
            catalog_children: list[dict[str, Any]] = []
            catalog_children.extend(files_by_folder.get("folder-lake-catalog", []))

            manifest_rows = []
            for s in overview.get("surveys", []):
                for t in s.get("tables", []):
                    manifest_rows.append(
                        [
                            s["name"],
                            t["name"],
                            t["view_name"],
                            str(t["partitions"]),
                            f"{t['total_rows']:,}",
                            t["months_range"],
                        ]
                    )

            catalog_children.append(
                {
                    "id": "lake-catalog-manifest",
                    "name": "catalogo_manifest.table",
                    "type": "Table",
                    "owner": "datos/lake/catalog",
                    "roleLabel": "Catálogo",
                    "relativeTime": f"{overview['manifest_entries']} particiones",
                    "favorite": "lake-catalog-manifest" in favorites,
                    "source": "catalog",
                    "preview": {
                        "kind": "table",
                        "columns": ["Encuesta", "Tabla", "Vista SQL", "Particiones", "Filas", "Cobertura"],
                        "rows": manifest_rows,
                    },
                }
            )

            # Verified indicators table
            ind_rows = []
            dim_rows = []
            for s in overview.get("surveys", []):
                try:
                    inds = lake_service.get_indicators(s["name"]).get("indicators", [])
                    for ind in inds:
                        ind_rows.append(
                            [
                                s["name"],
                                ind.get("name", ""),
                                ind.get("agg", ""),
                                ind.get("unidad", ""),
                                ind.get("description", ""),
                            ]
                        )
                except Exception:
                    pass
                try:
                    dims = lake_service.get_dimensions(s["name"]).get("dimensions", [])
                    for d in dims:
                        vals = d.get("values")
                        vals_str = (
                            ", ".join(f"{k}={v}" for k, v in vals.items())
                            if isinstance(vals, dict)
                            else "—"
                        )
                        dim_rows.append(
                            [
                                s["name"],
                                d.get("name", ""),
                                d.get("type", "temporal"),
                                d.get("months", "siempre"),
                                vals_str,
                            ]
                        )
                except Exception:
                    pass

            if ind_rows:
                catalog_children.append(
                    {
                        "id": "lake-catalog-indicators",
                        "name": "indicadores_verificados.table",
                        "type": "Table",
                        "owner": "survey_lake/variables",
                        "roleLabel": "Catálogo",
                        "relativeTime": f"{len(ind_rows)} verificados",
                        "favorite": "lake-catalog-indicators" in favorites,
                        "source": "catalog",
                        "preview": {
                            "kind": "table",
                            "columns": ["Encuesta", "Indicador", "Agregación", "Unidad", "Descripción"],
                            "rows": ind_rows,
                        },
                    }
                )

            if dim_rows:
                catalog_children.append(
                    {
                        "id": "lake-catalog-dimensions",
                        "name": "dimensiones_crosswalk.table",
                        "type": "Table",
                        "owner": "survey_lake/crosswalk",
                        "roleLabel": "Catálogo",
                        "relativeTime": f"{len(dim_rows)} dimensiones",
                        "favorite": "lake-catalog-dimensions" in favorites,
                        "source": "catalog",
                        "preview": {
                            "kind": "table",
                            "columns": ["Encuesta", "Dimensión", "Tipo", "Cobertura", "Valores"],
                            "rows": dim_rows,
                        },
                    }
                )

            folders.append(
                {
                    "id": "folder-lake-catalog",
                    "name": "Catálogo",
                    "type": "Folder",
                    "owner": "datos/lake/catalog",
                    "roleLabel": "Catálogo",
                    "relativeTime": f"{overview['manifest_entries']} entradas",
                    "favorite": "folder-lake-catalog" in favorites,
                    "source": "catalog",
                    "description": (
                        f"Manifiesto del lake ({overview['lake_root']}), "
                        f"indicadores verificados y dimensiones del crosswalk."
                    ),
                    "children": catalog_children,
                }
            )

        # 3. User-created Workspace folders (persisted on disk)
        for uf in user_folders:
            fid = uf["id"]
            folders.append(
                {
                    "id": fid,
                    "name": uf["name"],
                    "type": "Folder",
                    "owner": uf.get("owner", "geovacoco@gmail.com"),
                    "roleLabel": "Owner",
                    "relativeTime": _relative_time(uf.get("updated_at") or uf.get("created_at")),
                    "favorite": fid in favorites,
                    "source": "workspace",
                    "description": uf.get("description", ""),
                    "children": files_by_folder.get(fid, []),
                }
            )

        # Inject dynamic folders & lake status into the PageSchema props
        ws_section = base["sections"][0]
        ws_section["props"]["folders"] = folders
        ws_section["props"]["lakeStatus"] = {
            "connected": overview.get("available", False),
            "lakeRoot": overview.get("lake_root", ""),
            "surveys": [s["name"] for s in overview.get("surveys", [])],
            "manifestEntries": overview.get("manifest_entries", 0),
        }
        return base

    # ── Mutations ────────────────────────────────────────────────

    def create_folder(
        self,
        name: str,
        owner: str = "geovacoco@gmail.com",
        description: Optional[str] = None,
    ) -> dict[str, Any]:
        clean_name = name.strip() or "Nueva_Carpeta"
        now = datetime.now().isoformat(timespec="seconds")
        folder_id = f"folder-{int(time.time() * 1000)}"
        slug = sanitize_slug(clean_name)

        with self._lock:
            target_dir = self.storage_root / slug
            target_dir.mkdir(parents=True, exist_ok=True)
            rec = {
                "id": folder_id,
                "name": clean_name,
                "slug": slug,
                "owner": owner,
                "description": description or f'Carpeta de proyecto "{clean_name}" en GeoBots Survey Lake.',
                "created_at": now,
                "updated_at": now,
            }
            self._meta["folders"].insert(0, rec)
            self._save_meta()

        return {
            "id": folder_id,
            "name": clean_name,
            "type": "Folder",
            "owner": owner,
            "roleLabel": "Owner",
            "relativeTime": "just now",
            "favorite": False,
            "source": "workspace",
            "description": rec["description"],
            "children": [],
        }

    def _resolve_folder_info(self, folder_id: str) -> tuple[str, Optional[str]]:
        """Returns (folder_name, survey_name_if_applicable)."""
        if folder_id.startswith("folder-survey-"):
            survey = folder_id.removeprefix("folder-survey-")
            return survey, survey
        if folder_id == "folder-lake-catalog":
            return "Catálogo", None
        for uf in self._meta.get("folders", []):
            if uf["id"] == folder_id:
                return uf["name"], None
        raise KeyError(f"Carpeta no encontrada: {folder_id}")

    def _default_tabular_data(
        self,
        lake_service: LakeService,
        survey_hint: Optional[str],
    ) -> tuple[list[str], list[list[Any]], str]:
        """Fetch real default data from C:\\datos\\lake when creating Table/Excel/Word without custom rows."""
        overview = lake_service.get_catalog_overview()
        if overview.get("available") and overview.get("surveys"):
            survey = survey_hint or overview["surveys"][0]["name"]
            # Try a fast summary from manifest / survey tables
            s_obj = next((s for s in overview["surveys"] if s["name"] == survey), overview["surveys"][0])
            cols = ["Encuesta", "Tabla", "Vista SQL", "Particiones", "Filas", "Cobertura"]
            rows = [
                [
                    s_obj["name"],
                    t["name"],
                    t["view_name"],
                    t["partitions"],
                    t["total_rows"],
                    t["months_range"],
                ]
                for t in s_obj.get("tables", [])
            ]
            return cols, rows, f"Catálogo {s_obj['name']} ({overview['lake_root']})"
        return (
            ["id", "encuesta", "periodo", "estado"],
            [["001", "GEIH", "2026-01", "Sin conexión al lake"]],
            "Plantilla Workspace",
        )

    def create_file(
        self,
        folder_id: str,
        name: str,
        file_type: str,
        lake_service: LakeService,
        owner: str = "geovacoco@gmail.com",
        content: Optional[str] = None,
        sql: Optional[str] = None,
        columns: Optional[list[str]] = None,
        rows: Optional[list[list[Any]]] = None,
        source_label: Optional[str] = None,
        excerpt: Optional[str] = None,
    ) -> dict[str, Any]:
        if file_type not in ("Query", "Script", "Table", "Excel", "Word"):
            raise ValueError(f"Tipo de archivo no soportado: {file_type}")

        with self._lock:
            folder_name, survey_hint = self._resolve_folder_info(folder_id)
            folder_dir = self._folder_dir(folder_id, folder_name)

        safe_name = sanitize_filename(name, file_type)
        target_path = folder_dir / safe_name
        # Avoid silent overwrite by appending timestamp if file already exists
        if target_path.exists():
            target_path = folder_dir / f"{target_path.stem}_{int(time.time()) % 10000}{target_path.suffix}"
            safe_name = target_path.name

        rel_path = target_path.relative_to(self.storage_root).as_posix()
        default_survey = survey_hint or (
            lake_service.list_surveys()[0] if lake_service.available and lake_service.list_surveys() else "GEIH"
        )

        # Generate the real file on disk
        if file_type == "Query":
            sql_code = content or sql or default_sql_for_survey(default_survey)
            preview = write_query_file(target_path, sql_code)
            src = source_label or f"DuckDB / {default_survey}"
        elif file_type == "Script":
            py_code = content or default_script_for_survey(default_survey)
            preview = write_script_file(target_path, py_code)
            src = source_label or f"Python / {default_survey}"
        else:
            # Table, Excel, Word: use provided rows, or run SQL, or use default real lake catalog data
            if columns is not None and rows is not None:
                tbl_cols, tbl_rows = columns, rows
                src = source_label or f"Query / {default_survey}"
            elif sql:
                qres = lake_service.execute_sql(sql)
                tbl_cols, tbl_rows = qres["columns"], qres["rows"]
                src = source_label or f"SQL ({qres['row_count']} filas)"
            else:
                tbl_cols, tbl_rows, src = self._default_tabular_data(lake_service, survey_hint)

            if file_type == "Table":
                preview = write_table_file(target_path, tbl_cols, tbl_rows, source=src)
            elif file_type == "Excel":
                preview = write_excel_file(
                    target_path,
                    title=safe_name,
                    columns=tbl_cols,
                    rows=tbl_rows,
                    source=src,
                    folder_name=folder_name,
                )
            else:  # Word
                preview = write_word_file(
                    target_path,
                    title=Path(safe_name).stem.replace("_", " "),
                    columns=tbl_cols,
                    rows=tbl_rows,
                    source=src,
                    excerpt=excerpt,
                )

        now = datetime.now().isoformat(timespec="seconds")
        file_id = f"file-{int(time.time() * 1000)}"
        rec = {
            "id": file_id,
            "folder_id": folder_id,
            "name": safe_name,
            "type": file_type,
            "rel_path": rel_path,
            "owner": owner,
            "source_label": src,
            "created_at": now,
            "updated_at": now,
            "preview": preview,
        }

        with self._lock:
            self._meta["files"].insert(0, rec)
            self._save_meta()
            favorites = set(self._meta.get("favorites", []))

        return self._serialize_user_file(rec, favorites)

    def get_file_record(self, file_id: str) -> tuple[dict[str, Any], Path]:
        with self._lock:
            rec = next((f for f in self._meta["files"] if f["id"] == file_id), None)
        if rec is None:
            raise KeyError(f"Archivo no encontrado: {file_id}")
        fpath = (self.storage_root / rec["rel_path"]).resolve()
        if not str(fpath).startswith(str(self.storage_root.resolve())):
            raise PermissionError("Ruta fuera del directorio del Workspace.")
        return rec, fpath

    def update_file_content(self, file_id: str, content: str, run_summary: Optional[str] = None) -> dict[str, Any]:
        rec, fpath = self.get_file_record(file_id)
        if rec["type"] not in ("Query", "Script"):
            raise ValueError("Solo se puede editar texto en archivos Query (.sql) o Script (.py).")
        fpath.write_text(content, encoding="utf-8")
        with self._lock:
            for item in self._meta["files"]:
                if item["id"] == file_id:
                    item["updated_at"] = datetime.now().isoformat(timespec="seconds")
                    if run_summary is not None:
                        item["last_run_summary"] = run_summary
                    rec = item
                    break
            self._save_meta()
            favorites = set(self._meta.get("favorites", []))
        return self._serialize_user_file(rec, favorites)

    def delete_file(self, file_id: str) -> bool:
        rec, fpath = self.get_file_record(file_id)
        if fpath.exists():
            fpath.unlink()
        with self._lock:
            self._meta["files"] = [f for f in self._meta["files"] if f["id"] != file_id]
            self._meta["favorites"] = [fid for fid in self._meta.get("favorites", []) if fid != file_id]
            self._save_meta()
        return True

    def delete_folder(self, folder_id: str) -> dict[str, Any]:
        """Delete a user-created folder and all its files from disk and metadata."""
        if folder_id.startswith("folder-survey-") or folder_id == "folder-lake-catalog":
            raise PermissionError("Las carpetas del Survey Lake y del Catálogo son de solo lectura y no se pueden eliminar.")

        with self._lock:
            folder_rec = next((f for f in self._meta["folders"] if f["id"] == folder_id), None)
            if folder_rec is None:
                raise KeyError(f"Carpeta no encontrada: {folder_id}")

            child_files = [f for f in self._meta["files"] if f["folder_id"] == folder_id]
            removed_file_ids = {f["id"] for f in child_files}

            # Delete child files on disk
            storage_resolved = self.storage_root.resolve()
            for f in child_files:
                fpath = (self.storage_root / f["rel_path"]).resolve()
                if str(fpath).startswith(str(storage_resolved)) and fpath.exists():
                    fpath.unlink()

            # Delete the folder directory on disk if inside storage_root
            slug = folder_rec.get("slug") or sanitize_slug(folder_rec["name"])
            folder_dir = (self.storage_root / slug).resolve()
            if (
                folder_dir != storage_resolved
                and str(folder_dir).startswith(str(storage_resolved))
                and folder_dir.exists()
                and folder_dir.is_dir()
            ):
                shutil.rmtree(folder_dir)

            # Clean metadata
            self._meta["folders"] = [f for f in self._meta["folders"] if f["id"] != folder_id]
            self._meta["files"] = [f for f in self._meta["files"] if f["folder_id"] != folder_id]
            self._meta["favorites"] = [
                fid for fid in self._meta.get("favorites", [])
                if fid != folder_id and fid not in removed_file_ids
            ]
            self._save_meta()

        return {
            "deleted": True,
            "id": folder_id,
            "name": folder_rec["name"],
            "removed_files": len(removed_file_ids),
        }

    def toggle_favorite(self, item_id: str) -> bool:
        with self._lock:
            favs = set(self._meta.get("favorites", []))
            if item_id in favs:
                favs.remove(item_id)
                is_fav = False
            else:
                favs.add(item_id)
                is_fav = True
            self._meta["favorites"] = sorted(favs)
            self._save_meta()
            return is_fav
