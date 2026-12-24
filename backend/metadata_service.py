"""Pure Metadata / Control Plane for Survey Lake (zero DuckDB, zero Parquet scans).

Reads only:
  - Directory layout under C:\\datos\\lake
  - C:\\datos\\lake\\catalog\\manifest.json (Catalog)
  - survey_lake/variables.yaml (verified & draft variables)
  - survey_lake/crosswalk/definitions.yaml (semantic dimensions)
"""
from __future__ import annotations

import sys
import threading
from pathlib import Path
from typing import Any, Optional

from backend.config import LAKE_ROOT, SURVEY_LAKE_SRC

if SURVEY_LAKE_SRC.exists() and str(SURVEY_LAKE_SRC) not in sys.path:
    sys.path.insert(0, str(SURVEY_LAKE_SRC))

import survey_lake
import yaml
from survey_lake.catalog.manifest import Catalog
from survey_lake.crosswalk.registry import load_crosswalk
from survey_lake.query.engine import _month_ranges
from survey_lake.variables import load_variables


class MetadataService:
    """Fast, zero-compute metadata reader for Survey Lake & Catalog."""

    def __init__(self, lake_root: Path = LAKE_ROOT):
        self.lake_root = Path(lake_root)
        self._lock = threading.Lock()
        self._catalog: Optional[Catalog] = None
        self._manifest_mtime: Optional[float] = None
        self._variables = None
        self._crosswalk = None
        self._surveys_raw: Optional[dict[str, dict[str, Any]]] = None

    @property
    def available(self) -> bool:
        return self.lake_root.exists()

    def _get_catalog(self) -> Catalog:
        manifest_path = self.lake_root / "catalog" / "manifest.json"
        mtime = manifest_path.stat().st_mtime if manifest_path.exists() else None
        if self._catalog is None or mtime != self._manifest_mtime:
            self._catalog = Catalog(self.lake_root)
            self._manifest_mtime = mtime
        return self._catalog

    def _get_variables(self):
        if self._variables is None:
            self._variables = load_variables(allow_draft=False)
        return self._variables

    def _get_crosswalk(self):
        if self._crosswalk is None:
            self._crosswalk = load_crosswalk()
        return self._crosswalk

    def _get_surveys_raw(self) -> dict[str, dict[str, Any]]:
        if self._surveys_raw is not None:
            return self._surveys_raw
        candidates = [
            self.lake_root / "surveys.yaml",
            self.lake_root.parent / "crosswalk" / "surveys.yaml",
            Path(survey_lake.__file__).resolve().parent / "crosswalk" / "surveys.yaml",
        ]
        for path in candidates:
            if path.exists():
                with open(path, encoding="utf-8") as fh:
                    raw = yaml.safe_load(fh) or {}
                self._surveys_raw = dict(raw.get("surveys") or {})
                return self._surveys_raw
        self._surveys_raw = {}
        return self._surveys_raw

    def get_survey_weight(self, survey: str) -> dict[str, Any]:
        """Return default expansion factor column declared in surveys.yaml (0 DuckDB)."""
        with self._lock:
            cfg = self._get_surveys_raw().get(survey) or {}
        return {"survey": survey, "weight": cfg.get("weight")}

    def refresh(self) -> None:
        with self._lock:
            self._catalog = None
            self._manifest_mtime = None
            self._variables = None
            self._crosswalk = None
            self._surveys_raw = None

    # ── Layer 1: Instant Root Discovery (~1 ms) ──────────────────

    def list_root_surveys(self) -> dict[str, Any]:
        """List top-level surveys and table counts from directory structure only."""
        if not self.available:
            return {
                "available": False,
                "lake_root": str(self.lake_root),
                "surveys": [],
                "has_catalog": False,
            }

        surveys = []
        for d in sorted(self.lake_root.iterdir()):
            if not d.is_dir() or d.name.startswith(".") or d.name == "catalog":
                continue
            table_dirs = [sd for sd in d.iterdir() if sd.is_dir() and sd.name.startswith("table=")]
            if table_dirs:
                surveys.append({"name": d.name, "tables_count": len(table_dirs)})

        has_catalog = (self.lake_root / "catalog" / "manifest.json").exists()
        return {
            "available": True,
            "lake_root": str(self.lake_root),
            "surveys": surveys,
            "has_catalog": has_catalog,
        }

    # ── Layer 2: Survey Tables from manifest.json (0 DuckDB) ─────

    def list_survey_tables(self, survey: str) -> list[dict[str, Any]]:
        """List tables of a survey using directory layout + manifest.json metadata."""
        survey_dir = self.lake_root / survey
        if not survey_dir.exists() or not survey_dir.is_dir():
            raise FileNotFoundError(f"Encuesta '{survey}' no encontrada en {self.lake_root}")

        table_names = sorted(
            sd.name.removeprefix("table=")
            for sd in survey_dir.iterdir()
            if sd.is_dir() and sd.name.startswith("table=")
        )

        with self._lock:
            cat = self._get_catalog()
            entries = cat.search(survey=survey)

        entries_by_table: dict[str, list] = {}
        for e in entries:
            entries_by_table.setdefault(e.module, []).append(e)

        out = []
        for t in table_names:
            t_entries = entries_by_table.get(t, [])
            t_rows = sum(e.rows for e in t_entries)
            t_months = sorted({(e.year, e.month) for e in t_entries if e.month is not None})
            months_range = _month_ranges(t_months) if t_months else "disponible"
            # Collect union of schema_fields from latest partition (or all partitions)
            schema_fields: dict[str, str] = {}
            for e in t_entries:
                for col_name, col_type in (e.schema_fields or {}).items():
                    schema_fields[col_name] = col_type

            out.append(
                {
                    "name": t,
                    "view_name": f"{survey.lower()}_{t.lower()}",
                    "partitions": len(t_entries),
                    "total_rows": t_rows,
                    "months_range": months_range,
                    "columns_count": len(schema_fields),
                }
            )
        return out

    def get_table_metadata(self, survey: str, table: str) -> dict[str, Any]:
        """Return full table metadata & column schema from manifest.json (zero compute)."""
        survey_dir = self.lake_root / survey / f"table={table}"
        if not survey_dir.exists():
            raise FileNotFoundError(f"Tabla '{table}' no encontrada en encuesta '{survey}'.")

        with self._lock:
            cat = self._get_catalog()
            entries = cat.search(survey=survey, module=table)

        total_rows = sum(e.rows for e in entries)
        years = sorted({e.year for e in entries})
        months = sorted({(e.year, e.month) for e in entries if e.month is not None})
        months_range = _month_ranges(months) if months else "disponible"

        schema_fields: dict[str, str] = {}
        for e in entries:
            for col_name, col_type in (e.schema_fields or {}).items():
                schema_fields[col_name] = col_type

        schema_rows = [[col, dtype] for col, dtype in schema_fields.items()]
        return {
            "survey": survey,
            "table": table,
            "view_name": f"{survey.lower()}_{table.lower()}",
            "partitions": len(entries),
            "total_rows": total_rows,
            "years": years,
            "months_range": months_range,
            "columns_count": len(schema_rows),
            "columns": ["Columna", "Tipo (Parquet)"],
            "rows": schema_rows,
        }

    # ── Layer 2: Catalog Folder Metadata (0 DuckDB) ──────────────

    def get_catalog_metadata_tables(self) -> dict[str, Any]:
        """Build manifest, verified indicators, and crosswalk dimensions purely from JSON/YAML."""
        root = self.list_root_surveys()
        with self._lock:
            cat = self._get_catalog()
            variables = self._get_variables()
            crosswalk = self._get_crosswalk()

        manifest_rows = []
        ind_rows = []
        dim_rows = []

        for s in root.get("surveys", []):
            s_name = s["name"]
            for t in self.list_survey_tables(s_name):
                manifest_rows.append(
                    [
                        s_name,
                        t["name"],
                        t["view_name"],
                        str(t["partitions"]),
                        f"{t['total_rows']:,}",
                        t["months_range"],
                    ]
                )

            # Verified variables from variables.yaml
            sv = variables.for_survey(s_name)
            if sv is not None:
                for var in sv.variables.values():
                    if var.estado != "verified":
                        continue
                    ind_rows.append(
                        [
                            s_name,
                            var.name,
                            var.effective_agg,
                            var.unidad or "—",
                            var.descripcion or var.expr,
                        ]
                    )

            # Dimensions from crosswalk/definitions.yaml
            for cname in crosswalk.concepts_for_survey(s_name):
                concept = crosswalk.get(cname)
                if concept is None or concept.type not in ("categorical", "identifier"):
                    continue
                mapping = concept.for_survey(s_name)
                vals_str = (
                    ", ".join(f"{k}={v}" for k, v in concept.values.items())
                    if isinstance(concept.values, dict) and concept.values
                    else "—"
                )
                dim_rows.append(
                    [
                        s_name,
                        concept.concept,
                        concept.type,
                        f"{mapping.module}.{mapping.column}" if mapping else "—",
                        vals_str,
                    ]
                )

        return {
            "manifest_entries": len(cat.entries),
            "manifest_rows": manifest_rows,
            "indicator_rows": ind_rows,
            "dimension_rows": dim_rows,
        }
