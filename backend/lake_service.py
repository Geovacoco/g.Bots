"""Lake & Query Engine service wrapping survey_lake (LakeEngine, Catalog, IndicatorService)."""
from __future__ import annotations

import math
import sys
import threading
import time
import warnings
from pathlib import Path
from typing import Any, Optional

from backend.config import LAKE_ROOT, MAX_QUERY_ROWS, SURVEY_LAKE_SRC

if SURVEY_LAKE_SRC.exists() and str(SURVEY_LAKE_SRC) not in sys.path:
    sys.path.insert(0, str(SURVEY_LAKE_SRC))

from survey_lake.catalog.manifest import Catalog
from survey_lake.mcp_server import IndicatorService, ToolInputError
from survey_lake.query.engine import (
    ColumnNotAvailableError,
    ColumnNotFoundError,
    LakeEngine,
    SurveyNotFoundError,
    _month_ranges,
)
from survey_lake.query.tabulate import _DEFAULT_WEIGHT, Count, Mean, Rate, Total
from survey_lake.variables import VariableError


def _format_cell(val: Any) -> Any:
    """Convert numpy/pandas/NaN/NA/Timestamp values into clean JSON-serializable primitives."""
    import pandas as pd

    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(val, bool):
        return val
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return None
        return round(val, 4)
    if hasattr(val, "item"):
        try:
            item = val.item()
            if isinstance(item, float) and (math.isnan(item) or math.isinf(item)):
                return None
            return round(item, 4) if isinstance(item, float) else item
        except Exception:
            return str(val)
    if isinstance(val, (str,)):
        return val
    return str(val)


def _df_to_table_payload(df, max_rows: int = MAX_QUERY_ROWS) -> dict[str, Any]:
    total_rows = len(df)
    truncated = total_rows > max_rows
    sliced = df.head(max_rows)
    columns = [str(c) for c in sliced.columns]
    rows = [
        [_format_cell(v) for v in row]
        for row in sliced.itertuples(index=False, name=None)
    ]
    return {
        "columns": columns,
        "rows": rows,
        "row_count": len(rows),
        "total_rows": total_rows,
        "truncated": truncated,
    }


def _wide_df_to_table_payload(df, max_rows: int = MAX_QUERY_ROWS) -> dict[str, Any]:
    """Serialize a wide Tabulation.to_df() (potentially MultiIndex rows/cols) cleanly."""
    import pandas as pd

    reset = df.reset_index()
    if isinstance(reset.columns, pd.MultiIndex):
        flat_cols = []
        for col_tuple in reset.columns:
            parts = [str(p).strip() for p in col_tuple if str(p).strip() not in ("", "None")]
            flat_cols.append(" · ".join(parts) if parts else "col")
        reset.columns = flat_cols
    return _df_to_table_payload(reset, max_rows=max_rows)


class LakeService:
    """Thread-safe facade over C:\\datos\\lake using survey_lake + DuckDB."""

    def __init__(self, lake_root: Path = LAKE_ROOT):
        self.lake_root = Path(lake_root)
        self._lock = threading.Lock()
        self._engine: Optional[LakeEngine] = None
        self._catalog: Optional[Catalog] = None
        self._indicator_service: Optional[IndicatorService] = None
        self._views_registered = False

    @property
    def available(self) -> bool:
        return self.lake_root.exists()

    def _ensure_loaded(self) -> None:
        if self._engine is not None:
            return
        if not self.lake_root.exists():
            raise FileNotFoundError(f"Lake root not found: {self.lake_root}")
        self._catalog = Catalog(self.lake_root)
        self._engine = LakeEngine(self.lake_root)
        self._indicator_service = IndicatorService(self._engine)
        self._register_views()

    def _register_views(self) -> None:
        """Create lazy DuckDB views like `geih_ocupados` for SQL Workspace queries."""
        if self._views_registered or self._engine is None:
            return
        conn = self._engine._conn
        for survey in self._engine.list_surveys():
            for table in self._engine.list_tables(survey):
                table_dir = self.lake_root / survey / f"table={table}"
                glob_pattern = (table_dir / "**" / "*.parquet").as_posix()
                view_name = f"{survey.lower()}_{table.lower()}"
                try:
                    conn.execute(
                        f"CREATE OR REPLACE VIEW {view_name} AS "
                        f"SELECT * FROM read_parquet('{glob_pattern}', "
                        f"hive_partitioning=true, union_by_name=true)"
                    )
                except Exception:
                    # Fallback without union_by_name if needed
                    pass
        self._views_registered = True

    def refresh(self) -> None:
        with self._lock:
            self._engine = None
            self._catalog = None
            self._indicator_service = None
            self._views_registered = False
            self._ensure_loaded()

    # ── Fast Filesystem Discovery (Zero DuckDB / Zero Parquet Scan) ──

    def list_root_surveys_fast(self) -> dict[str, Any]:
        """Instant discovery of surveys and table counts using directory listing only (~1ms)."""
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
                surveys.append(
                    {
                        "name": d.name,
                        "tables_count": len(table_dirs),
                    }
                )

        has_catalog = (self.lake_root / "catalog" / "manifest.json").exists()
        return {
            "available": True,
            "lake_root": str(self.lake_root),
            "surveys": surveys,
            "has_catalog": has_catalog,
        }

    def list_survey_tables_fast(self, survey: str) -> list[dict[str, Any]]:
        """Fast listing of a survey's tables from directory layout + manifest.json (no parquet scan)."""
        survey_dir = self.lake_root / survey
        if not survey_dir.exists() or not survey_dir.is_dir():
            raise SurveyNotFoundError(f"Encuesta '{survey}' no encontrada en {self.lake_root}")

        table_names = sorted(
            sd.name.removeprefix("table=")
            for sd in survey_dir.iterdir()
            if sd.is_dir() and sd.name.startswith("table=")
        )

        # Read manifest.json lightly if available (avoid initializing DuckDB/LakeEngine)
        entries_by_table: dict[str, list] = {}
        manifest_path = self.lake_root / "catalog" / "manifest.json"
        if manifest_path.exists():
            cat = self._catalog or Catalog(self.lake_root)
            self._catalog = cat
            for e in cat.search(survey=survey):
                entries_by_table.setdefault(e.module, []).append(e)

        out = []
        for t in table_names:
            t_entries = entries_by_table.get(t, [])
            t_rows = sum(e.rows for e in t_entries)
            t_months = sorted({(e.year, e.month) for e in t_entries if e.month is not None})
            months_range = _month_ranges(t_months) if t_months else "disponible"
            out.append(
                {
                    "name": t,
                    "view_name": f"{survey.lower()}_{t.lower()}",
                    "partitions": len(t_entries),
                    "total_rows": t_rows,
                    "months_range": months_range,
                }
            )
        return out

    # ── Discovery & Catalog ──────────────────────────────────────

    def list_surveys(self) -> list[str]:
        with self._lock:
            self._ensure_loaded()
            return self._engine.list_surveys()

    def get_catalog_overview(self) -> dict[str, Any]:
        with self._lock:
            if not self.available:
                return {
                    "available": False,
                    "lake_root": str(self.lake_root),
                    "surveys": [],
                    "manifest_entries": 0,
                }
            self._ensure_loaded()
            assert self._engine is not None and self._catalog is not None

            surveys_out = []
            for survey in self._engine.list_surveys():
                tables = self._engine.list_tables(survey)
                months = self._engine.months(survey)
                months_range = _month_ranges(months) if months else "—"
                entries = self._catalog.search(survey=survey)
                country = entries[0].country if entries else "CO"

                entries_by_table: dict[str, list] = {}
                for e in entries:
                    entries_by_table.setdefault(e.module, []).append(e)

                tables_out = []
                total_rows_survey = 0
                for t in tables:
                    t_entries = entries_by_table.get(t, [])
                    t_rows = sum(e.rows for e in t_entries)
                    total_rows_survey += t_rows
                    t_years = sorted({e.year for e in t_entries})
                    t_months = sorted(
                        {(e.year, e.month) for e in t_entries if e.month is not None}
                    )
                    cols = self._engine.list_columns(survey, t)
                    tables_out.append(
                        {
                            "name": t,
                            "view_name": f"{survey.lower()}_{t.lower()}",
                            "columns_count": len(cols),
                            "columns": cols,
                            "partitions": len(t_entries),
                            "years": t_years,
                            "months_range": _month_ranges(t_months) if t_months else months_range,
                            "total_rows": t_rows,
                        }
                    )

                ind_count = 0
                dim_count = 0
                try:
                    ind_data = self._indicator_service.list_indicators(survey)
                    ind_count = len(ind_data.get("indicators", []))
                except Exception:
                    pass
                try:
                    dim_data = self._indicator_service.list_dimensions(survey)
                    dim_count = len(dim_data.get("dimensions", []))
                except Exception:
                    pass

                surveys_out.append(
                    {
                        "name": survey,
                        "country": country,
                        "months_range": months_range,
                        "months_count": len(months),
                        "latest_period": f"{months[-1][0]}-{months[-1][1]:02d}" if months else None,
                        "latest_year": months[-1][0] if months else None,
                        "latest_month": months[-1][1] if months else None,
                        "total_partitions": len(entries),
                        "total_rows": total_rows_survey,
                        "indicators_count": ind_count,
                        "dimensions_count": dim_count,
                        "tables": tables_out,
                    }
                )

            return {
                "available": True,
                "lake_root": str(self.lake_root),
                "manifest_entries": len(self._catalog.entries),
                "surveys": surveys_out,
            }

    def get_indicators(self, survey: Optional[str] = None) -> dict[str, Any]:
        with self._lock:
            self._ensure_loaded()
            assert self._indicator_service is not None
            return self._indicator_service.list_indicators(survey=survey)

    def get_dimensions(self, survey: Optional[str] = None) -> dict[str, Any]:
        with self._lock:
            self._ensure_loaded()
            assert self._indicator_service is not None
            return self._indicator_service.list_dimensions(survey=survey)

    def preview_table(
        self,
        survey: str,
        table: str,
        limit: int = 25,
        year: Optional[int] = None,
        mes: Optional[int] = None,
    ) -> dict[str, Any]:
        """Fast preview of a survey table from its latest (or requested) parquet partition."""
        with self._lock:
            self._ensure_loaded()
            assert self._engine is not None

            table_dir = self.lake_root / survey / f"table={table}"
            if not table_dir.exists():
                raise FileNotFoundError(f"Tabla '{table}' no encontrada en encuesta '{survey}'.")

            t0 = time.perf_counter()
            if year is not None and mes is not None:
                target = table_dir / f"year={year}" / f"mes={mes:02d}" / "data.parquet"
                if not target.exists():
                    raise FileNotFoundError(
                        f"Partición {year}-{mes:02d} no encontrada para {survey}.{table}."
                    )
                parquet_path = target
                partition_label = f"{year}-{mes:02d}"
            else:
                # Pick latest partition for fast preview
                parquets = sorted(table_dir.glob("year=*/mes=*/data.parquet"))
                if not parquets:
                    parquets = sorted(table_dir.glob("**/*.parquet"))
                if not parquets:
                    raise FileNotFoundError(f"Sin archivos parquet en {table_dir}")
                parquet_path = parquets[-1]
                rel = parquet_path.relative_to(table_dir).as_posix()
                partition_label = rel.replace("/data.parquet", "")

            safe_limit = max(1, min(limit, MAX_QUERY_ROWS))
            path_posix = parquet_path.as_posix()
            df = self._engine._conn.sql(
                f"SELECT * FROM read_parquet('{path_posix}') LIMIT {safe_limit}"
            ).df()
            total_in_partition = int(
                self._engine._conn.sql(
                    f"SELECT COUNT(*) FROM read_parquet('{path_posix}')"
                ).fetchall()[0][0]
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

            # Cap displayed columns for compact preview if very wide, while reporting all columns
            all_cols = [str(c) for c in df.columns]
            payload = _df_to_table_payload(df, max_rows=safe_limit)
            payload.update(
                {
                    "survey": survey,
                    "table": table,
                    "view_name": f"{survey.lower()}_{table.lower()}",
                    "partition": partition_label,
                    "partition_rows": total_in_partition,
                    "total_columns": len(all_cols),
                    "elapsed_ms": elapsed_ms,
                }
            )
            return payload

    # ── Query Engine Execution ───────────────────────────────────

    def execute_sql(self, sql: str, limit: int = MAX_QUERY_ROWS) -> dict[str, Any]:
        """Run DuckDB SQL against registered lake views and parquet files."""
        cleaned = sql.strip().rstrip(";")
        if not cleaned:
            raise ValueError("La consulta SQL está vacía.")

        with self._lock:
            self._ensure_loaded()
            assert self._engine is not None

            t0 = time.perf_counter()
            rel = self._engine._conn.sql(cleaned)
            if rel is None:
                elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
                return {
                    "columns": ["status"],
                    "rows": [["OK"]],
                    "row_count": 1,
                    "total_rows": 1,
                    "truncated": False,
                    "elapsed_ms": elapsed_ms,
                    "sql": cleaned,
                }
            df = rel.df()
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            payload = _df_to_table_payload(df, max_rows=max(1, min(limit, MAX_QUERY_ROWS)))
            payload["elapsed_ms"] = elapsed_ms
            payload["sql"] = cleaned
            return payload

    def execute_select(
        self,
        survey: str,
        columns: list[str],
        year: Optional[Any] = None,
        mes: Optional[Any] = None,
        where: Optional[str] = None,
        limit: int = 100,
    ) -> dict[str, Any]:
        """Execute a semantic microdata select() via LakeEngine (with optional post-WHERE filter)."""
        if not columns:
            raise ValueError("Indica al menos una columna para select().")

        with self._lock, warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            self._ensure_loaded()
            assert self._engine is not None

            t0 = time.perf_counter()
            q = self._engine.select(*columns).survey(survey)
            filter_kwargs = {}
            if year is not None:
                filter_kwargs["year"] = year
            if mes is not None:
                filter_kwargs["mes"] = mes
            if filter_kwargs:
                q = q.filter(**filter_kwargs)

            safe_limit = max(1, min(limit, MAX_QUERY_ROWS))
            cleaned_where = (where or "").strip()
            if cleaned_where:
                base_sql = q.sql
                sql = f"SELECT * FROM ({base_sql}) AS _q WHERE {cleaned_where} LIMIT {safe_limit}"
                df = self._engine._conn.sql(sql).df()
            else:
                q = q.limit(safe_limit)
                sql = q.sql
                df = q.to_df()
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

            payload = _df_to_table_payload(df, max_rows=MAX_QUERY_ROWS)
            payload.update(
                {
                    "sql": sql,
                    "elapsed_ms": elapsed_ms,
                    "warnings": sorted({str(w.message) for w in caught}),
                }
            )
            return payload

    def execute_tabulate(
        self,
        survey: str,
        rows: Optional[list[str]] = None,
        cols: Optional[list[str]] = None,
        stats: Optional[list[str]] = None,
        custom_stats: Optional[list[dict[str, Any]]] = None,
        year: Optional[Any] = None,
        mes: Optional[Any] = None,
        periodo: str = "mes",
        totals: bool = True,
        output_format: str = "wide",
        weight_mode: str = "default",
        weight_column: Optional[str] = None,
    ) -> dict[str, Any]:
        """Execute a weighted tabulation via LakeEngine.tabulate()."""
        with self._lock, warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            self._ensure_loaded()
            assert self._engine is not None

            if weight_mode == "none":
                weight_arg: Any = None
                weight_used: Optional[str] = None
            elif weight_mode == "custom":
                if not weight_column or not str(weight_column).strip():
                    raise ValueError("Indica una columna de ponderación para weight_mode='custom'.")
                weight_arg = str(weight_column).strip()
                weight_used = weight_arg
            else:
                weight_arg = _DEFAULT_WEIGHT
                cfg = self._engine._get_survey_config(survey)
                weight_used = cfg.weight

            stats_arg: Any = stats
            if custom_stats:
                built: dict[str, Any] = {}
                for s_name in (stats or []):
                    built[s_name] = s_name
                for spec in custom_stats:
                    fn = str(spec.get("fn") or "total").lower()
                    var = (spec.get("var") or "").strip() or None
                    where = (spec.get("where") or "").strip() or None
                    over = (spec.get("over") or "").strip() or None
                    scale = float(
                        spec.get("scale")
                        if spec.get("scale") is not None
                        else (100.0 if fn == "rate" else 1.0)
                    )
                    label = (spec.get("label") or "").strip()
                    if fn == "mean":
                        if not var:
                            raise ValueError("Mean requiere elegir una variable numérica.")
                        built[label or f"Media {var}"] = Mean(var=var, where=where, scale=scale)
                    elif fn == "count":
                        built[label or "Muestra (n)"] = Count(where=where)
                    elif fn == "rate":
                        if not where:
                            raise ValueError("Rate requiere una condición en Filtros.")
                        built[label or "Tasa (%)"] = Rate(where=where, over=over, scale=scale)
                    else:
                        default_lbl = (
                            f"Total {var}"
                            if var
                            else ("Registros" if weight_mode == "none" else "Población")
                        )
                        built[label or default_lbl] = Total(where=where, var=var, scale=scale)
                stats_arg = built

            t0 = time.perf_counter()
            t = self._engine.tabulate(
                rows=rows or ["time"],
                cols=cols or [],
                stats=stats_arg,
                weight=weight_arg,
                unweighted=(weight_mode == "none"),
                totals=totals,
                periodo=periodo,
            ).survey(survey)
            filter_kwargs = {}
            if year is not None:
                filter_kwargs["year"] = year
            if mes is not None:
                filter_kwargs["mes"] = mes
            if filter_kwargs:
                t = t.filter(**filter_kwargs)

            sql = t.sql
            if output_format == "wide":
                df = t.to_df()
                payload = _wide_df_to_table_payload(df, max_rows=MAX_QUERY_ROWS)
            else:
                df = t.to_long()
                payload = _df_to_table_payload(df, max_rows=MAX_QUERY_ROWS)

            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            payload.update(
                {
                    "weight_used": weight_used,
                    "sql": sql,
                    "elapsed_ms": elapsed_ms,
                    "warnings": sorted({str(w.message) for w in caught}),
                }
            )
            return payload

    def execute_indicators(
        self,
        indicators: list[str],
        survey: Optional[str] = None,
        by: Optional[list[str]] = None,
        start: Optional[str] = None,
        end: Optional[str] = None,
        periodo: str = "mes",
    ) -> dict[str, Any]:
        """Query verified indicators via IndicatorService (same logic as MCP server)."""
        with self._lock:
            self._ensure_loaded()
            assert self._indicator_service is not None

            t0 = time.perf_counter()
            res = self._indicator_service.query(
                indicators=indicators,
                by=by,
                start=start,
                end=end,
                periodo=periodo,
                survey=survey,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

            raw_rows = res.get("rows", [])
            by_cols = res.get("by", [])
            columns = ["time", *by_cols, "indicator", "value", "n"]
            table_rows = [
                [r.get(c) for c in columns]
                for r in raw_rows
            ]
            return {
                "survey": res["survey"],
                "periodo": res["periodo"],
                "columns": columns,
                "rows": table_rows,
                "row_count": len(table_rows),
                "total_rows": len(table_rows),
                "truncated": False,
                "warnings": res.get("warnings", []),
                "indicators": res.get("indicators", {}),
                "elapsed_ms": elapsed_ms,
            }


# Re-export domain errors for clean HTTP mapping
LAKE_ERRORS = (
    ToolInputError,
    VariableError,
    ColumnNotFoundError,
    ColumnNotAvailableError,
    SurveyNotFoundError,
    FileNotFoundError,
    ValueError,
)
