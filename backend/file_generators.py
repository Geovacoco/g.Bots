"""Real file generators & inspectors for Workspace artifacts (Query, Script, Table, Excel, Word)."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from docx import Document
from docx.shared import Pt
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from backend.config import LAKE_ROOT, SCRIPT_TIMEOUT_SECONDS, SURVEY_LAKE_SRC

EXTENSIONS = {
    "Notebook": ".gbnb",
    "Query": ".sql",
    "Script": ".py",
    "Table": ".table",
    "Excel": ".xlsx",
    "Word": ".docx",
}


def sanitize_filename(name: str, file_type: str) -> str:
    """Clean filename and ensure it has the expected extension for its type."""
    cleaned = re.sub(r'[<>:"/\\|?*]+', "_", name.strip())
    cleaned = cleaned.strip(". ")
    if not cleaned:
        cleaned = f"nuevo_{file_type.lower()}"
    expected_ext = EXTENSIONS.get(file_type, "")
    if expected_ext and not cleaned.lower().endswith(expected_ext):
        # Replace wrong extension only if none exists; otherwise append
        if "." not in cleaned:
            cleaned += expected_ext
        elif file_type in ("Notebook", "Excel", "Word", "Query", "Script"):
            cleaned = f"{Path(cleaned).stem}{expected_ext}"
    return cleaned


def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_\- ]+", "", name.strip()).strip().replace(" ", "_")
    return slug or f"folder_{int(time.time())}"


def default_sql_for_survey(survey: str = "GEIH", default_view: Optional[str] = None) -> str:
    view = default_view or f"{survey.lower()}_caracteristicas_generales"
    return (
        f"-- Consulta SQL en GeoBots Survey Lake ({survey})\n"
        f"-- Vistas disponibles: {view}, {survey.lower()}_ocupados, {survey.lower()}_fuerza_trabajo, etc.\n"
        f"SELECT year, mes, COUNT(*) AS registros\n"
        f"FROM {view}\n"
        f"GROUP BY year, mes\n"
        f"ORDER BY year DESC, mes DESC\n"
        f"LIMIT 12;\n"
    )


def default_script_for_survey(survey: str = "GEIH") -> str:
    lake_str = str(LAKE_ROOT)
    return (
        f'"""Script de análisis conectado a GeoBots Survey Lake ({survey})."""\n'
        f"from survey_lake import LakeEngine\n\n"
        f'lake = LakeEngine(r"{lake_str}")\n'
        f'print("Encuestas disponibles:", lake.list_surveys())\n'
        f'print("Tablas en {survey}:", lake.list_tables("{survey}"))\n\n'
        f"# Ejemplo de tabulación ponderada con indicadores verificados:\n"
        f"df = (\n"
        f'    lake.tabulate(rows=["time"], stats=["tasa_desempleo", "ocupados"], totals=False)\n'
        f'    .survey("{survey}")\n'
        f"    .filter(year=2025, mes=[1, 2, 3])\n"
        f"    .to_long()\n"
        f")\n"
        f"print(df.to_string(index=False))\n"
    )


def write_query_file(path: Path, sql_code: str) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(sql_code, encoding="utf-8")
    return {
        "kind": "query",
        "language": "SQL",
        "code": sql_code,
        "rowsReturned": "Listo para ejecutar en DuckDB",
    }


def write_script_file(path: Path, script_code: str) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(script_code, encoding="utf-8")
    return {
        "kind": "query",
        "language": "Python Script",
        "code": script_code,
        "rowsReturned": "Script listo para ejecutar",
    }


def write_table_file(
    path: Path,
    columns: list[str],
    rows: list[list[Any]],
    source: str = "Survey Lake",
) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "source": source,
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "columns": columns,
        "rows": rows,
    }
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return {
        "kind": "table",
        "columns": columns,
        "rows": rows[:25],
        "totalRows": len(rows),
        "source": source,
    }


def write_excel_file(
    path: Path,
    title: str,
    columns: list[str],
    rows: list[list[Any]],
    source: str = "Survey Lake",
    folder_name: str = "Workspace",
) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()

    # Sheet 1: Datos
    ws_data = wb.active
    ws_data.title = "Datos"

    header_fill = PatternFill(start_color="0B1F3B", end_color="0B1F3B", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

    ws_data.append(columns)
    for col_idx in range(1, len(columns) + 1):
        cell = ws_data.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="left", vertical="center")

    for r in rows:
        ws_data.append(["" if v is None else v for v in r])

    # Auto-fit column widths (bounded)
    for col_idx, col_name in enumerate(columns, start=1):
        max_len = len(str(col_name))
        for r in rows[:50]:
            if col_idx - 1 < len(r) and r[col_idx - 1] is not None:
                max_len = max(max_len, len(str(r[col_idx - 1])))
        col_letter = ws_data.cell(row=1, column=col_idx).column_letter
        ws_data.column_dimensions[col_letter].width = min(max(max_len + 4, 12), 42)

    # Sheet 2: Resumen
    ws_meta = wb.create_sheet(title="Resumen")
    meta_rows = [
        ["Campo", "Valor"],
        ["Archivo", title],
        ["Carpeta", folder_name],
        ["Origen", source],
        ["Lake Root", str(LAKE_ROOT)],
        ["Filas exportadas", len(rows)],
        ["Columnas", len(columns)],
        ["Generado", datetime.now().strftime("%Y-%m-%d %H:%M:%S")],
    ]
    for idx, mr in enumerate(meta_rows, start=1):
        ws_meta.append(mr)
        if idx == 1:
            for c in range(1, 3):
                ws_meta.cell(row=1, column=c).fill = header_fill
                ws_meta.cell(row=1, column=c).font = header_font
    ws_meta.column_dimensions["A"].width = 22
    ws_meta.column_dimensions["B"].width = 48

    wb.save(path)
    return inspect_excel_file(path)


def inspect_excel_file(path: Path) -> dict[str, Any]:
    wb = load_workbook(path, read_only=True, data_only=True)
    summary_rows = []
    sample_columns: list[str] = []
    sample_rows: list[list[Any]] = []
    try:
        for idx, sheet_name in enumerate(wb.sheetnames):
            ws = wb[sheet_name]
            row_count = 0
            col_count = 0
            for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
                row_count += 1
                if r_idx == 0:
                    col_count = len(row)
                    if idx == 0:
                        sample_columns = [str(c) if c is not None else "" for c in row]
                elif idx == 0 and len(sample_rows) < 15:
                    sample_rows.append(["" if v is None else str(v) for v in row])
            summary_rows.append([sheet_name, str(max(0, row_count - 1)), str(col_count), "Generado"])
    finally:
        wb.close()

    return {
        "kind": "table",
        "columns": sample_columns or ["Hoja", "Filas", "Columnas", "Estado"],
        "rows": sample_rows if sample_rows else summary_rows,
        "sheets": summary_rows,
    }


def write_word_file(
    path: Path,
    title: str,
    columns: list[str],
    rows: list[list[Any]],
    source: str = "Survey Lake",
    excerpt: Optional[str] = None,
) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()

    doc.add_heading(title, level=1)

    meta_p = doc.add_paragraph()
    meta_run = meta_p.add_run(
        f"Origen: {source}  |  Generado: {datetime.now().strftime('%Y-%m-%d %H:%M')}"
    )
    meta_run.italic = True
    meta_run.font.size = Pt(9.5)

    body_text = (
        excerpt
        or f"Informe generado automáticamente desde GeoBots Survey Lake ({LAKE_ROOT}). "
        f"Incluye {len(rows)} registros y {len(columns)} columnas provenientes de {source}."
    )
    doc.add_paragraph(body_text)

    if columns:
        doc.add_heading("Tabla de Resultados", level=2)
        display_rows = rows[:30]
        table = doc.add_table(rows=1, cols=len(columns))
        table.style = "Table Grid"
        hdr_cells = table.rows[0].cells
        for i, col in enumerate(columns):
            hdr_cells[i].text = str(col)
        for r in display_rows:
            row_cells = table.add_row().cells
            for i in range(len(columns)):
                val = r[i] if i < len(r) else ""
                row_cells[i].text = "" if val is None else str(val)
        if len(rows) > len(display_rows):
            doc.add_paragraph(
                f"Nota: se muestran las primeras {len(display_rows)} de {len(rows)} filas."
            )

    doc.save(path)
    return inspect_word_file(path, fallback_source=source)


def inspect_word_file(path: Path, fallback_source: str = "Survey Lake") -> dict[str, Any]:
    doc = Document(path)
    paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
    doc_title = paragraphs[0] if paragraphs else path.stem
    source_line = fallback_source
    excerpt_parts = []
    for p in paragraphs[1:]:
        if p.startswith("Origen:"):
            source_line = p
        else:
            excerpt_parts.append(p)
    excerpt = " ".join(excerpt_parts)[:600] or "Documento Word generado desde Survey Lake."
    table_count = len(doc.tables)
    return {
        "kind": "document",
        "docTitle": doc_title,
        "sourceQuery": source_line,
        "excerpt": excerpt,
        "tableCount": table_count,
    }


def run_python_script(path: Path) -> dict[str, Any]:
    """Execute a workspace Python script using the backend venv interpreter."""
    env = os.environ.copy()
    existing_pp = env.get("PYTHONPATH", "")
    extra_paths = [str(SURVEY_LAKE_SRC)]
    if existing_pp:
        extra_paths.append(existing_pp)
    env["PYTHONPATH"] = os.pathsep.join(extra_paths)
    env["SURVEY_LAKE_ROOT"] = str(LAKE_ROOT)

    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            [sys.executable, str(path)],
            capture_output=True,
            text=True,
            timeout=SCRIPT_TIMEOUT_SECONDS,
            env=env,
            cwd=str(path.parent),
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "returncode": proc.returncode,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
            "elapsed_ms": elapsed_ms,
        }
    except subprocess.TimeoutExpired as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "returncode": -1,
            "stdout": exc.stdout or "",
            "stderr": f"Tiempo límite excedido ({SCRIPT_TIMEOUT_SECONDS}s).",
            "elapsed_ms": elapsed_ms,
        }
