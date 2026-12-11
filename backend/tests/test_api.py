"""End-to-end tests for GeoBots FastAPI backend + Survey Lake Query Engine + Workspace files."""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import LAKE_ROOT, WORKSPACE_TEMPLATE_PATH
from backend.lake_service import LakeService
from backend.main import create_app
from backend.workspace_store import WorkspaceStore


@pytest.fixture()
def client(tmp_path: Path):
    storage_root = tmp_path / "workspace_files"
    meta_path = storage_root / "_workspace_meta.json"
    lake = LakeService(LAKE_ROOT)
    store = WorkspaceStore(
        storage_root=storage_root,
        meta_path=meta_path,
        template_path=WORKSPACE_TEMPLATE_PATH,
    )
    app = create_app(lake_service=lake, workspace_store=store)
    return TestClient(app), storage_root


def test_health_and_static_frontend(client):
    tc, _ = client
    resp = tc.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["lake_available"] is True
    assert "GEIH" in data["surveys"]

    html = tc.get("/")
    assert html.status_code == 200
    assert "GeoBots" in html.text


def test_workspace_returns_default_surveys_and_catalog(client):
    tc, _ = client
    resp = tc.get("/api/workspace")
    assert resp.status_code == 200
    page = resp.json()
    assert page["meta"]["layer"] == "workspace"
    assert page["themeRef"] == "./data/theme.tokens.json"
    folders = page["sections"][0]["props"]["folders"]
    folder_ids = [f["id"] for f in folders]
    assert "folder-survey-GEIH" in folder_ids
    assert "folder-lake-catalog" in folder_ids

    geih_folder = next(f for f in folders if f["id"] == "folder-survey-GEIH")
    table_names = [c["name"] for c in geih_folder["children"]]
    assert "caracteristicas_generales.table" in table_names
    assert "ocupados.table" in table_names

    cat_folder = next(f for f in folders if f["id"] == "folder-lake-catalog")
    cat_names = [c["name"] for c in cat_folder["children"]]
    assert "catalogo_manifest.table" in cat_names
    assert "indicadores_verificados.table" in cat_names


def test_lake_discovery_and_query_engine(client):
    tc, _ = client

    # Preview table
    prev = tc.get("/api/lake/surveys/GEIH/tables/ocupados/preview?limit=5")
    assert prev.status_code == 200
    pdata = prev.json()
    assert pdata["row_count"] == 5
    assert len(pdata["columns"]) > 5

    # SQL query over DuckDB view
    sql_res = tc.post(
        "/api/query/sql",
        json={
            "sql": "SELECT year, mes, COUNT(*) AS n FROM geih_caracteristicas_generales GROUP BY year, mes ORDER BY year DESC, mes DESC LIMIT 3"
        },
    )
    assert sql_res.status_code == 200, sql_res.text
    sdata = sql_res.json()
    assert sdata["row_count"] == 3
    assert [c.lower() for c in sdata["columns"]] == ["year", "mes", "n"]

    # Semantic select
    sel_res = tc.post(
        "/api/query/select",
        json={"survey": "GEIH", "columns": ["sex", "age"], "year": 2025, "mes": 1, "limit": 5},
    )
    assert sel_res.status_code == 200, sel_res.text
    assert sel_res.json()["row_count"] == 5

    # Semantic tabulate
    tab_res = tc.post(
        "/api/query/tabulate",
        json={
            "survey": "GEIH",
            "rows": ["time"],
            "stats": ["tasa_desempleo"],
            "year": 2025,
            "mes": 1,
            "totals": False,
        },
    )
    assert tab_res.status_code == 200, tab_res.text
    assert tab_res.json()["row_count"] >= 1

    # Verified indicators
    ind_res = tc.post(
        "/api/query/indicators",
        json={"survey": "GEIH", "indicators": ["tasa_desempleo"], "start": "2025-01", "end": "2025-02"},
    )
    assert ind_res.status_code == 200, ind_res.text
    assert ind_res.json()["row_count"] == 2


def test_create_folder_and_all_five_file_types(client):
    tc, storage_root = client

    # 1. Create custom folder
    f_resp = tc.post("/api/workspace/folders", json={"name": "Analisis GEIH 2025"})
    assert f_resp.status_code == 201
    folder = f_resp.json()
    folder_id = folder["id"]

    # 2. Create Query (.sql) and run it
    q_resp = tc.post(
        f"/api/workspace/folders/{folder_id}/files",
        json={
            "name": "conteo_mensual.sql",
            "type": "Query",
            "content": "SELECT year, mes, COUNT(*) AS personas FROM geih_caracteristicas_generales WHERE year = 2025 AND mes = 1 GROUP BY year, mes;",
        },
    )
    assert q_resp.status_code == 201
    q_file = q_resp.json()
    assert Path(q_file["diskPath"]).exists()

    run_q = tc.post(f"/api/workspace/files/{q_file['id']}/run")
    assert run_q.status_code == 200
    run_q_data = run_q.json()
    assert run_q_data["kind"] == "query"
    assert run_q_data["result"]["row_count"] == 1

    # 3. Create Script (.py) and run it
    s_resp = tc.post(
        f"/api/workspace/folders/{folder_id}/files",
        json={
            "name": "hola_lake.py",
            "type": "Script",
            "content": "print('Hola GeoBots Lake')",
        },
    )
    assert s_resp.status_code == 201
    s_file = s_resp.json()
    assert Path(s_file["diskPath"]).exists()

    run_s = tc.post(f"/api/workspace/files/{s_file['id']}/run")
    assert run_s.status_code == 200
    assert run_s.json()["result"]["returncode"] == 0
    assert "Hola GeoBots Lake" in run_s.json()["result"]["stdout"]

    # 4. Create Table (.table) from query result
    t_resp = tc.post(
        f"/api/workspace/folders/{folder_id}/files",
        json={
            "name": "resumen_enero.table",
            "type": "Table",
            "columns": run_q_data["result"]["columns"],
            "rows": run_q_data["result"]["rows"],
            "source_label": "conteo_mensual.sql",
        },
    )
    assert t_resp.status_code == 201
    t_file = t_resp.json()
    assert Path(t_file["diskPath"]).exists()
    assert t_file["preview"]["kind"] == "table"

    # 5. Create Excel (.xlsx) and download it
    x_resp = tc.post(
        f"/api/workspace/folders/{folder_id}/files",
        json={
            "name": "Cuadro_GEIH.xlsx",
            "type": "Excel",
            "columns": run_q_data["result"]["columns"],
            "rows": run_q_data["result"]["rows"],
            "source_label": "conteo_mensual.sql",
        },
    )
    assert x_resp.status_code == 201
    x_file = x_resp.json()
    assert Path(x_file["diskPath"]).exists()
    dl_x = tc.get(x_file["downloadUrl"])
    assert dl_x.status_code == 200
    assert dl_x.content[:2] == b"PK"  # valid zip/xlsx

    # 6. Create Word (.docx) inside default GEIH folder and download it
    w_resp = tc.post(
        "/api/workspace/folders/folder-survey-GEIH/files",
        json={
            "name": "Informe_GEIH.docx",
            "type": "Word",
            "columns": run_q_data["result"]["columns"],
            "rows": run_q_data["result"]["rows"],
            "source_label": "conteo_mensual.sql",
        },
    )
    assert w_resp.status_code == 201
    w_file = w_resp.json()
    assert Path(w_file["diskPath"]).exists()
    dl_w = tc.get(w_file["downloadUrl"])
    assert dl_w.status_code == 200
    assert dl_w.content[:2] == b"PK"  # valid zip/docx

    # 7. Favorite toggle & delete
    fav = tc.patch(f"/api/workspace/items/{w_file['id']}/favorite")
    assert fav.status_code == 200
    assert fav.json()["favorite"] is True

    del_resp = tc.delete(f"/api/workspace/files/{s_file['id']}")
    assert del_resp.status_code == 200
    assert not Path(s_file["diskPath"]).exists()

    # 8. Delete custom folder (and remaining files inside it)
    folder_dir = Path(q_file["diskPath"]).parent
    assert folder_dir.exists()
    del_folder = tc.delete(f"/api/workspace/folders/{folder_id}")
    assert del_folder.status_code == 200
    assert del_folder.json()["deleted"] is True
    assert del_folder.json()["removed_files"] >= 1
    assert not folder_dir.exists()

    # 9. Default lake & catalog folders cannot be deleted
    assert tc.delete("/api/workspace/folders/folder-survey-GEIH").status_code == 403
    assert tc.delete("/api/workspace/folders/folder-lake-catalog").status_code == 403
    assert tc.delete("/api/workspace/folders/folder-does-not-exist").status_code == 404
