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
    return TestClient(app), storage_root, lake


def test_health_and_static_frontend(client):
    tc, _, lake = client
    resp = tc.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["lake_available"] is True
    assert "GEIH" in data["surveys"]
    assert lake._engine is None

    html = tc.get("/")
    assert html.status_code == 200
    assert "G.bots" in html.text

    ws_html = tc.get("/workspace")
    assert ws_html.status_code == 200
    assert "G.bots" in ws_html.text


def test_workspace_returns_default_surveys_and_catalog(client):
    tc, _, lake = client
    resp = tc.get("/api/workspace")
    assert resp.status_code == 200
    page = resp.json()
    assert page["meta"]["layer"] == "workspace"
    assert page["themeRef"] == "./data/theme.tokens.json"
    props = page["sections"][0]["props"]
    folders = props["folders"]
    folder_ids = [f["id"] for f in folders]
    assert "folder-survey-GEIH" in folder_ids
    assert "folder-lake-catalog" in folder_ids
    assert "navCounts" in props

    # Initial payload is lazy: top-level folders have empty children until opened
    geih_folder = next(f for f in folders if f["id"] == "folder-survey-GEIH")
    assert geih_folder["loaded"] is False
    assert geih_folder["children"] == []
    assert geih_folder["childrenCount"] > 0

    # On-demand folder items for GEIH (pure metadata)
    geih_items_resp = tc.get("/api/workspace/folders/folder-survey-GEIH/items")
    assert geih_items_resp.status_code == 200
    table_names = [c["name"] for c in geih_items_resp.json()["items"]]
    assert "caracteristicas_generales.table" in table_names
    assert "ocupados.table" in table_names

    # On-demand table schema metadata from manifest.json + dictionary.json (pure metadata)
    tbl_meta = tc.get("/api/metadata/surveys/GEIH/tables/ocupados")
    assert tbl_meta.status_code == 200
    tjson = tbl_meta.json()
    assert tjson["columns_count"] > 10
    assert tjson["has_dictionary"] is True
    assert tjson["columns"] == ["Columna", "Descripción / Pregunta", "Valores", "Tipo (Parquet)"]
    assert len(tjson["column_meta"]) > 0

    # On-demand folder items for Catálogo (pure metadata)
    cat_items_resp = tc.get("/api/workspace/folders/folder-lake-catalog/items")
    assert cat_items_resp.status_code == 200
    cat_names = [c["name"] for c in cat_items_resp.json()["items"]]
    assert "catalogo_manifest.table" in cat_names
    assert "indicadores_verificados.table" in cat_names

    # On-demand views (documents & favorites)
    assert tc.get("/api/workspace/views/documents").status_code == 200
    fav_view = tc.get("/api/workspace/views/favorites")
    assert fav_view.status_code == 200
    assert any(it["id"] == "folder-lake-catalog" for it in fav_view.json()["items"])

    # Browsing the entire catalog, schemas, and views NEVER initializes DuckDB!
    assert lake._engine is None


def test_lake_discovery_and_query_engine(client):
    tc, _, _ = client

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
    tc, storage_root, _ = client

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

    # 4. Lazy folder items & on-demand file preview
    folder_items = tc.get(f"/api/workspace/folders/{folder_id}/items")
    assert folder_items.status_code == 200
    listed_q = next(it for it in folder_items.json()["items"] if it["id"] == q_file["id"])
    assert listed_q["previewLoaded"] is False
    assert listed_q["preview"] is None

    prev_q = tc.get(f"/api/workspace/files/{q_file['id']}/preview")
    assert prev_q.status_code == 200
    assert prev_q.json()["preview"]["kind"] == "query"

    # 4b. Create Table (.table) from query result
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


def test_creating_folder_and_notebook_is_zero_duckdb(client):
    tc, _, lake = client

    f_resp = tc.post("/api/workspace/folders", json={"name": "Rapida"})
    assert f_resp.status_code == 201
    folder_id = f_resp.json()["id"]

    nb_resp = tc.post(
        f"/api/workspace/folders/{folder_id}/files",
        json={"name": "nb_rapido.gbnb", "type": "Notebook"},
    )
    assert nb_resp.status_code == 201
    assert nb_resp.json()["preview"]["kind"] == "notebook"

    # Creating folders and notebooks must NEVER initialize DuckDB / LakeEngine
    assert lake._engine is None


def test_nested_subfolders_create_list_and_recursive_delete(client):
    tc, _, lake = client

    # Create parent folder
    parent_resp = tc.post("/api/workspace/folders", json={"name": "Proyecto_A"})
    assert parent_resp.status_code == 201
    parent_id = parent_resp.json()["id"]

    # Create nested subfolder inside Proyecto_A
    child_resp = tc.post(
        "/api/workspace/folders",
        json={"name": "Sub_B", "parent_id": parent_id},
    )
    assert child_resp.status_code == 201
    child = child_resp.json()
    assert child["parentId"] == parent_id

    # Root workspace must show Proyecto_A, NOT Sub_B
    ws = tc.get("/api/workspace").json()
    root_ids = [f["id"] for f in ws["sections"][0]["props"]["folders"]]
    assert parent_id in root_ids
    assert child["id"] not in root_ids

    # Opening Proyecto_A must list Sub_B as a Folder item
    parent_items = tc.get(f"/api/workspace/folders/{parent_id}/items").json()["items"]
    assert any(it["id"] == child["id"] and it["type"] == "Folder" for it in parent_items)

    # Creating a Notebook inside Sub_B writes it into Proyecto_A/Sub_B on disk
    nb_resp = tc.post(
        f"/api/workspace/folders/{child['id']}/files",
        json={"name": "nb_sub.gbnb", "type": "Notebook"},
    )
    assert nb_resp.status_code == 201
    disk_path = Path(nb_resp.json()["diskPath"])
    assert disk_path.exists()
    assert disk_path.parent.name == "Sub_B"
    assert disk_path.parent.parent.name == "Proyecto_A"

    # Deleting Proyecto_A recursively removes Sub_B and its notebook
    del_resp = tc.delete(f"/api/workspace/folders/{parent_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["removed_files"] == 1
    assert not disk_path.exists()
    assert lake._engine is None


def test_tabulate_weighted_vs_unweighted_differ(client):
    tc, _, _ = client
    base = {
        "survey": "GEIH",
        "rows": ["CLASE"],
        "cols": ["time"],
        "custom_stats": [{"fn": "total"}],
        "year": 2025,
        "mes": 1,
        "format": "wide",
    }
    w_res = tc.post("/api/query/tabulate", json={**base, "weight_mode": "default"})
    u_res = tc.post("/api/query/tabulate", json={**base, "weight_mode": "none"})
    assert w_res.status_code == 200, w_res.text
    assert u_res.status_code == 200, u_res.text
    w_data = w_res.json()
    u_data = u_res.json()
    assert w_data["weight_used"] == "FEX_C18"
    assert u_data["weight_used"] is None
    # Weighted population (~50M) must be strictly larger than unweighted sample (~68k)
    w_total = w_data["rows"][-1][1]
    u_total = u_data["rows"][-1][1]
    assert w_total > u_total * 10
