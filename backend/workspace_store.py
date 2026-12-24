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
from backend.metadata_service import MetadataService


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

    def _folder_rel_segments(self, folder_id: str) -> list[str]:
        """Return nested slug segments from storage_root down to folder_id."""
        by_id = {f["id"]: f for f in self._meta.get("folders", [])}
        segments: list[str] = []
        visited: set[str] = set()
        curr = folder_id
        while curr and curr in by_id and curr not in visited:
            visited.add(curr)
            rec = by_id[curr]
            segments.append(rec.get("slug") or sanitize_slug(rec["name"]))
            curr = rec.get("parent_id")
        segments.reverse()
        return segments

    def _folder_dir(self, folder_id: str, folder_name: str) -> Path:
        if folder_id.startswith("folder-survey-"):
            survey = folder_id.removeprefix("folder-survey-")
            d = self.storage_root / f"survey_{sanitize_slug(survey)}"
        elif folder_id == "folder-lake-catalog":
            d = self.storage_root / "catalogo_lake"
        else:
            segments = self._folder_rel_segments(folder_id)
            d = self.storage_root.joinpath(*segments) if segments else (self.storage_root / sanitize_slug(folder_name))
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _serialize_user_folder(
        self,
        uf: dict[str, Any],
        favorites: set[str],
        children_count: int,
    ) -> dict[str, Any]:
        fid = uf["id"]
        return {
            "id": fid,
            "name": uf["name"],
            "type": "Folder",
            "owner": uf.get("owner", "geovacoco@gmail.com"),
            "roleLabel": "Owner",
            "relativeTime": _relative_time(uf.get("updated_at") or uf.get("created_at")),
            "favorite": fid in favorites,
            "source": "workspace",
            "parentId": uf.get("parent_id"),
            "loaded": False,
            "childrenCount": children_count,
            "description": uf.get("description", ""),
            "children": [],
        }

    def _build_file_preview(self, rec: dict[str, Any]) -> dict[str, Any]:
        fpath = self.storage_root / rec["rel_path"]
        ftype = rec["type"]
        if not fpath.exists():
            return rec.get("preview", {})
        try:
            if ftype == "Notebook":
                raw = json.loads(fpath.read_text(encoding="utf-8"))
                return {
                    "kind": "notebook",
                    "config": raw,
                }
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

    def _serialize_user_file(
        self,
        rec: dict[str, Any],
        favorites: set[str],
        include_preview: bool = False,
        parent_folder_name: Optional[str] = None,
    ) -> dict[str, Any]:
        item = {
            "id": rec["id"],
            "name": rec["name"],
            "type": rec["type"],
            "owner": rec.get("owner", "geovacoco@gmail.com"),
            "roleLabel": "Owner",
            "relativeTime": _relative_time(rec.get("updated_at") or rec.get("created_at")),
            "favorite": rec["id"] in favorites,
            "source": "workspace",
            "parentFolderId": rec.get("folder_id"),
            "diskPath": str((self.storage_root / rec["rel_path"]).resolve()),
            "downloadUrl": f"/api/workspace/files/{rec['id']}/download",
            "previewLoaded": include_preview,
            "preview": self._build_file_preview(rec) if include_preview else None,
        }
        if parent_folder_name:
            item["parentFolderName"] = parent_folder_name
        return item

    # ── Page Schema Builder (Layer 1: Fast Boot, Pure Metadata) ──

    def build_workspace_page(self, metadata_service: MetadataService) -> dict[str, Any]:
        """Fast initial payload: only top-level folders & counts (zero DuckDB/Parquet/file-body reads)."""
        base = json.loads(self.template_path.read_text(encoding="utf-8"))
        fast_lake = metadata_service.list_root_surveys()

        with self._lock:
            favorites = set(self._meta.get("favorites", []))
            user_folders = list(self._meta.get("folders", []))
            user_files = list(self._meta.get("files", []))

        file_counts_by_folder: dict[str, int] = {}
        doc_count = 0
        for f in user_files:
            fid = f["folder_id"]
            file_counts_by_folder[fid] = file_counts_by_folder.get(fid, 0) + 1
            if f.get("type") in ("Excel", "Word"):
                doc_count += 1

        folders: list[dict[str, Any]] = []
        lake_folder_count = 0
        total_lake_tables = 0

        # 1. Default Survey Lake folders (names & quick counts only — tables load on click)
        if fast_lake.get("available"):
            for survey in fast_lake.get("surveys", []):
                s_name = survey["name"]
                t_count = survey["tables_count"]
                total_lake_tables += t_count
                lake_folder_count += 1
                folder_id = f"folder-survey-{s_name}"
                folders.append(
                    {
                        "id": folder_id,
                        "name": s_name,
                        "type": "Folder",
                        "owner": f"datos/lake/{s_name}",
                        "roleLabel": "Survey",
                        "relativeTime": f"{t_count} tablas",
                        "favorite": folder_id in favorites,
                        "source": "lake",
                        "surveyName": s_name,
                        "loaded": False,
                        "childrenCount": t_count,
                        "description": f"Encuesta {s_name} en {fast_lake['lake_root']} ({t_count} tablas).",
                        "children": [],
                    }
                )

            if fast_lake.get("has_catalog"):
                lake_folder_count += 1
                folders.append(
                    {
                        "id": "folder-lake-catalog",
                        "name": "Catálogo",
                        "type": "Folder",
                        "owner": "datos/lake/catalog",
                        "roleLabel": "Catálogo",
                        "relativeTime": "manifest · variables",
                        "favorite": "folder-lake-catalog" in favorites,
                        "source": "catalog",
                        "loaded": False,
                        "childrenCount": 3,
                        "description": "Manifiesto del lake, indicadores verificados y dimensiones del crosswalk.",
                        "children": [],
                    }
                )

        # 2. User-created root Workspace folders (subfolders load inside their parent)
        child_folder_counts: dict[str, int] = {}
        for uf in user_folders:
            pid = uf.get("parent_id")
            if pid:
                child_folder_counts[pid] = child_folder_counts.get(pid, 0) + 1

        root_user_folders = [uf for uf in user_folders if not uf.get("parent_id")]
        for uf in root_user_folders:
            fid = uf["id"]
            c_count = file_counts_by_folder.get(fid, 0) + child_folder_counts.get(fid, 0)
            folders.append(self._serialize_user_folder(uf, favorites, c_count))

        ws_section = base["sections"][0]
        ws_section["props"]["folders"] = folders
        ws_section["props"]["navCounts"] = {
            "survey-lake": lake_folder_count,
            "workspace": len(root_user_folders),
            "documents": doc_count,
            "favorites": len(favorites),
        }
        ws_section["props"]["lakeStatus"] = {
            "connected": fast_lake.get("available", False),
            "lakeRoot": fast_lake.get("lake_root", ""),
            "surveys": [s["name"] for s in fast_lake.get("surveys", [])],
            "totalTables": total_lake_tables,
        }
        return base

    # ── On-Demand Lazy Loaders (100% Pure Metadata — Zero DuckDB) ─

    def get_folder_items(self, folder_id: str, metadata_service: MetadataService) -> dict[str, Any]:
        """Load the children of a single folder on demand using pure metadata."""
        with self._lock:
            favorites = set(self._meta.get("favorites", []))
            user_folders = list(self._meta.get("folders", []))
            user_files = list(self._meta.get("files", []))

        # Case 1: Survey folder in C:\datos\lake
        if folder_id.startswith("folder-survey-"):
            s_name = folder_id.removeprefix("folder-survey-")
            tables = metadata_service.list_survey_tables(s_name)
            items = []
            for tbl in tables:
                t_id = f"lake-{s_name}-{tbl['name']}"
                items.append(
                    {
                        "id": t_id,
                        "name": f"{tbl['name']}.table",
                        "type": "Table",
                        "owner": f"lake/{s_name}",
                        "roleLabel": "Lake",
                        "relativeTime": tbl["months_range"],
                        "favorite": t_id in favorites,
                        "source": "lake",
                        "parentFolderId": folder_id,
                        "parentFolderName": s_name,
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
                                ["Columnas", str(tbl["columns_count"])],
                                ["Particiones", str(tbl["partitions"])],
                                ["Filas totales", f"{tbl['total_rows']:,}"],
                                ["Cobertura", tbl["months_range"]],
                            ],
                        },
                    }
                )
            return {"folderId": folder_id, "items": items}

        # Case 2: Catálogo folder (manifest + indicadores + dimensiones — 0 DuckDB)
        if folder_id == "folder-lake-catalog":
            cat_meta = metadata_service.get_catalog_metadata_tables()
            items: list[dict[str, Any]] = []

            items.append(
                {
                    "id": "lake-catalog-manifest",
                    "name": "catalogo_manifest.table",
                    "type": "Table",
                    "owner": "datos/lake/catalog",
                    "roleLabel": "Catálogo",
                    "relativeTime": f"{cat_meta['manifest_entries']} particiones",
                    "favorite": "lake-catalog-manifest" in favorites,
                    "source": "catalog",
                    "parentFolderId": folder_id,
                    "parentFolderName": "Catálogo",
                    "preview": {
                        "kind": "table",
                        "columns": ["Encuesta", "Tabla", "Vista SQL", "Particiones", "Filas", "Cobertura"],
                        "rows": cat_meta["manifest_rows"],
                    },
                }
            )

            if cat_meta["indicator_rows"]:
                items.append(
                    {
                        "id": "lake-catalog-indicators",
                        "name": "indicadores_verificados.table",
                        "type": "Table",
                        "owner": "survey_lake/variables",
                        "roleLabel": "Catálogo",
                        "relativeTime": f"{len(cat_meta['indicator_rows'])} verificados",
                        "favorite": "lake-catalog-indicators" in favorites,
                        "source": "catalog",
                        "parentFolderId": folder_id,
                        "parentFolderName": "Catálogo",
                        "preview": {
                            "kind": "table",
                            "columns": ["Encuesta", "Indicador", "Agregación", "Unidad", "Descripción"],
                            "rows": cat_meta["indicator_rows"],
                        },
                    }
                )

            if cat_meta["dimension_rows"]:
                items.append(
                    {
                        "id": "lake-catalog-dimensions",
                        "name": "dimensiones_crosswalk.table",
                        "type": "Table",
                        "owner": "survey_lake/crosswalk",
                        "roleLabel": "Catálogo",
                        "relativeTime": f"{len(cat_meta['dimension_rows'])} dimensiones",
                        "favorite": "lake-catalog-dimensions" in favorites,
                        "source": "catalog",
                        "parentFolderId": folder_id,
                        "parentFolderName": "Catálogo",
                        "preview": {
                            "kind": "table",
                            "columns": ["Encuesta", "Dimensión", "Tipo", "Mapeo", "Valores"],
                            "rows": cat_meta["dimension_rows"],
                        },
                    }
                )

            return {"folderId": folder_id, "items": items}

        # Case 3: User-created Workspace folder (direct subfolders + files, previews load on click)
        folder_rec = next((f for f in user_folders if f["id"] == folder_id), None)
        if folder_rec is None:
            raise KeyError(f"Carpeta no encontrada: {folder_id}")

        subfolders = []
        for sf in user_folders:
            if sf.get("parent_id") != folder_id:
                continue
            sf_id = sf["id"]
            sf_count = sum(1 for f in user_files if f["folder_id"] == sf_id) + sum(
                1 for other in user_folders if other.get("parent_id") == sf_id
            )
            subfolders.append(self._serialize_user_folder(sf, favorites, sf_count))

        folder_files = [
            self._serialize_user_file(f, favorites, include_preview=False, parent_folder_name=folder_rec["name"])
            for f in user_files
            if f["folder_id"] == folder_id
        ]
        return {"folderId": folder_id, "items": [*subfolders, *folder_files]}

    def get_file_preview(self, file_id: str) -> dict[str, Any]:
        """Read and return the real preview for a single user file on demand."""
        rec, _ = self.get_file_record(file_id)
        return {
            "id": file_id,
            "preview": self._build_file_preview(rec),
        }

    def get_view_items(self, view_name: str, metadata_service: MetadataService) -> dict[str, Any]:
        """Load filtered views (documents / favorites) only when activated by the user."""
        if view_name not in ("documents", "favorites"):
            raise ValueError(f"Vista no soportada: {view_name}")

        with self._lock:
            favorites = set(self._meta.get("favorites", []))
            user_folders = list(self._meta.get("folders", []))
            user_files = list(self._meta.get("files", []))

        folder_names = {f["id"]: f["name"] for f in user_folders}

        if view_name == "documents":
            docs = [
                self._serialize_user_file(
                    f,
                    favorites,
                    include_preview=False,
                    parent_folder_name=folder_names.get(f["folder_id"], "Workspace"),
                )
                for f in user_files
                if f.get("type") in ("Excel", "Word")
            ]
            return {"view": "documents", "items": docs}

        # view_name == "favorites"
        items: list[dict[str, Any]] = []
        fast_lake = metadata_service.list_root_surveys()

        # Favorited lake folders
        if fast_lake.get("available"):
            for s in fast_lake.get("surveys", []):
                fid = f"folder-survey-{s['name']}"
                if fid in favorites:
                    items.append(
                        {
                            "id": fid,
                            "name": s["name"],
                            "type": "Folder",
                            "owner": f"datos/lake/{s['name']}",
                            "roleLabel": "Survey",
                            "relativeTime": f"{s['tables_count']} tablas",
                            "favorite": True,
                            "source": "lake",
                            "childrenCount": s["tables_count"],
                            "children": [],
                        }
                    )
            if fast_lake.get("has_catalog") and "folder-lake-catalog" in favorites:
                items.append(
                    {
                        "id": "folder-lake-catalog",
                        "name": "Catálogo",
                        "type": "Folder",
                        "owner": "datos/lake/catalog",
                        "roleLabel": "Catálogo",
                        "relativeTime": "manifest · variables",
                        "favorite": True,
                        "source": "catalog",
                        "childrenCount": 3,
                        "children": [],
                    }
                )

        # Favorited user folders
        file_counts: dict[str, int] = {}
        for f in user_files:
            file_counts[f["folder_id"]] = file_counts.get(f["folder_id"], 0) + 1

        for uf in user_folders:
            if uf["id"] in favorites:
                items.append(
                    {
                        "id": uf["id"],
                        "name": uf["name"],
                        "type": "Folder",
                        "owner": uf.get("owner", "geovacoco@gmail.com"),
                        "roleLabel": "Owner",
                        "relativeTime": _relative_time(uf.get("updated_at") or uf.get("created_at")),
                        "favorite": True,
                        "source": "workspace",
                        "childrenCount": file_counts.get(uf["id"], 0),
                        "children": [],
                    }
                )

        # Favorited user files
        for f in user_files:
            if f["id"] in favorites:
                items.append(
                    self._serialize_user_file(
                        f,
                        favorites,
                        include_preview=False,
                        parent_folder_name=folder_names.get(f["folder_id"], "Workspace"),
                    )
                )

        # Favorited lake tables (only scan survey tables if any lake-* id is favorited)
        lake_fav_ids = [fid for fid in favorites if fid.startswith("lake-")]
        if lake_fav_ids and fast_lake.get("available"):
            for s in fast_lake.get("surveys", []):
                prefix = f"lake-{s['name']}-"
                if any(fid.startswith(prefix) for fid in lake_fav_ids):
                    folder_data = self.get_folder_items(f"folder-survey-{s['name']}", metadata_service)
                    for tbl_item in folder_data["items"]:
                        if tbl_item["id"] in favorites:
                            items.append(tbl_item)
            if any(fid.startswith("lake-catalog-") for fid in lake_fav_ids):
                cat_data = self.get_folder_items("folder-lake-catalog", metadata_service)
                for cat_item in cat_data["items"]:
                    if cat_item["id"] in favorites:
                        items.append(cat_item)

        return {"view": "favorites", "items": items}

    # ── Mutations ────────────────────────────────────────────────

    def create_folder(
        self,
        name: str,
        owner: str = "geovacoco@gmail.com",
        description: Optional[str] = None,
        parent_id: Optional[str] = None,
    ) -> dict[str, Any]:
        clean_name = name.strip() or "Nueva_Carpeta"
        now = datetime.now().isoformat(timespec="seconds")
        folder_id = f"folder-{int(time.time() * 1000)}"
        slug = sanitize_slug(clean_name)

        with self._lock:
            if parent_id:
                if parent_id.startswith("folder-survey-") or parent_id == "folder-lake-catalog":
                    raise PermissionError("No se pueden crear subcarpetas dentro del Survey Lake o Catálogo.")
                parent_rec = next((f for f in self._meta["folders"] if f["id"] == parent_id), None)
                if parent_rec is None:
                    raise KeyError(f"Carpeta padre no encontrada: {parent_id}")
                parent_segments = self._folder_rel_segments(parent_id)
                parent_dir = self.storage_root.joinpath(*parent_segments)
            else:
                parent_dir = self.storage_root

            # Avoid slug collision among siblings
            target_dir = parent_dir / slug
            if target_dir.exists() and any(
                f.get("parent_id") == parent_id and (f.get("slug") or sanitize_slug(f["name"])) == slug
                for f in self._meta["folders"]
            ):
                slug = f"{slug}_{int(time.time()) % 10000}"
                target_dir = parent_dir / slug

            target_dir.mkdir(parents=True, exist_ok=True)
            rec = {
                "id": folder_id,
                "name": clean_name,
                "slug": slug,
                "parent_id": parent_id,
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
            "parentId": parent_id,
            "loaded": True,
            "childrenCount": 0,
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
        """Fetch real default data from manifest.json (zero DuckDB) when creating Table/Excel/Word without custom rows."""
        fast_root = lake_service.list_root_surveys_fast()
        if fast_root.get("available") and fast_root.get("surveys"):
            survey = survey_hint or fast_root["surveys"][0]["name"]
            tables = lake_service.list_survey_tables_fast(survey)
            cols = ["Encuesta", "Tabla", "Vista SQL", "Particiones", "Filas", "Cobertura"]
            rows = [
                [
                    survey,
                    t["name"],
                    t["view_name"],
                    t["partitions"],
                    t["total_rows"],
                    t["months_range"],
                ]
                for t in tables
            ]
            return cols, rows, f"Catálogo {survey} ({fast_root['lake_root']})"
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
        if file_type not in ("Notebook", "Query", "Script", "Table", "Excel", "Word"):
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
        if survey_hint:
            default_survey = survey_hint
        else:
            fast_root = lake_service.list_root_surveys_fast()
            fast_surveys = fast_root.get("surveys") or []
            default_survey = fast_surveys[0]["name"] if fast_surveys else "GEIH"

        # Generate the real file on disk
        if file_type == "Notebook":
            nb_text = content or json.dumps({"version": "2.0", "cells": []}, indent=2, ensure_ascii=False)
            target_path.write_text(nb_text, encoding="utf-8")
            try:
                nb_cfg = json.loads(nb_text)
            except Exception:
                nb_cfg = {"version": "2.0", "cells": []}
            preview = {"kind": "notebook", "config": nb_cfg}
            src = source_label or f"Notebook / {default_survey}"
        elif file_type == "Query":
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

        return self._serialize_user_file(rec, favorites, include_preview=True)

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
        if rec["type"] not in ("Notebook", "Query", "Script"):
            raise ValueError("Solo se puede editar texto en archivos Notebook (.gbnb), Query (.sql) o Script (.py).")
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
        return self._serialize_user_file(rec, favorites, include_preview=True)

    def rename_file(self, file_id: str, new_name: str) -> dict[str, Any]:
        cleaned_input = (new_name or "").strip()
        if not cleaned_input:
            raise ValueError("El nombre no puede estar vacío.")
        rec, fpath = self.get_file_record(file_id)
        safe_name = sanitize_filename(cleaned_input, rec["type"])
        new_path = fpath.parent / safe_name
        if new_path != fpath:
            if new_path.exists():
                new_path = fpath.parent / f"{new_path.stem}_{int(time.time()) % 10000}{new_path.suffix}"
                safe_name = new_path.name
            if fpath.exists():
                fpath.rename(new_path)
        new_rel = new_path.relative_to(self.storage_root).as_posix()
        with self._lock:
            for item in self._meta["files"]:
                if item["id"] == file_id:
                    item["name"] = safe_name
                    item["rel_path"] = new_rel
                    item["updated_at"] = datetime.now().isoformat(timespec="seconds")
                    rec = item
                    break
            self._save_meta()
            favorites = set(self._meta.get("favorites", []))
        return self._serialize_user_file(rec, favorites, include_preview=True)

    def rename_folder(self, folder_id: str, new_name: str) -> dict[str, Any]:
        if folder_id.startswith("folder-survey-") or folder_id == "folder-lake-catalog":
            raise PermissionError("Las carpetas del Survey Lake y del Catálogo son de solo lectura.")
        cleaned = (new_name or "").strip()
        if not cleaned:
            raise ValueError("El nombre de la carpeta no puede estar vacío.")
        with self._lock:
            folder_rec = next((f for f in self._meta["folders"] if f["id"] == folder_id), None)
            if folder_rec is None:
                raise KeyError(f"Carpeta no encontrada: {folder_id}")
            folder_rec["name"] = cleaned
            folder_rec["updated_at"] = datetime.now().isoformat(timespec="seconds")
            self._save_meta()
        return {"id": folder_id, "name": cleaned}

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
        """Delete a user-created folder, its descendant subfolders, and all files from disk and metadata."""
        if folder_id.startswith("folder-survey-") or folder_id == "folder-lake-catalog":
            raise PermissionError("Las carpetas del Survey Lake y del Catálogo son de solo lectura y no se pueden eliminar.")

        with self._lock:
            folder_rec = next((f for f in self._meta["folders"] if f["id"] == folder_id), None)
            if folder_rec is None:
                raise KeyError(f"Carpeta no encontrada: {folder_id}")

            # Collect folder_id and all descendant subfolder IDs
            removed_folder_ids: set[str] = {folder_id}
            changed = True
            while changed:
                changed = False
                for f in self._meta["folders"]:
                    if f.get("parent_id") in removed_folder_ids and f["id"] not in removed_folder_ids:
                        removed_folder_ids.add(f["id"])
                        changed = True

            child_files = [f for f in self._meta["files"] if f["folder_id"] in removed_folder_ids]
            removed_file_ids = {f["id"] for f in child_files}

            # Delete child files on disk
            storage_resolved = self.storage_root.resolve()
            for f in child_files:
                fpath = (self.storage_root / f["rel_path"]).resolve()
                if str(fpath).startswith(str(storage_resolved)) and fpath.exists():
                    fpath.unlink()

            # Delete the folder directory (and nested subdirs) on disk if inside storage_root
            segments = self._folder_rel_segments(folder_id)
            folder_dir = self.storage_root.joinpath(*segments).resolve() if segments else storage_resolved
            if (
                folder_dir != storage_resolved
                and str(folder_dir).startswith(str(storage_resolved))
                and folder_dir.exists()
                and folder_dir.is_dir()
            ):
                shutil.rmtree(folder_dir)

            # Clean metadata
            self._meta["folders"] = [f for f in self._meta["folders"] if f["id"] not in removed_folder_ids]
            self._meta["files"] = [f for f in self._meta["files"] if f["folder_id"] not in removed_folder_ids]
            self._meta["favorites"] = [
                fid for fid in self._meta.get("favorites", [])
                if fid not in removed_folder_ids and fid not in removed_file_ids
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
