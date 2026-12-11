"""Backend configuration for GeoBots Survey Lake Workspace."""
from __future__ import annotations

import os
from pathlib import Path

FRONTEND_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ROOT = Path(__file__).resolve().parent

# Default data lake path (override with SURVEY_LAKE_ROOT env var)
LAKE_ROOT = Path(os.environ.get("SURVEY_LAKE_ROOT", r"C:\datos\lake"))

# Optional survey-lake source path (used if not installed in venv)
SURVEY_LAKE_SRC = Path(os.environ.get("SURVEY_LAKE_SRC", r"C:\dev\survey-lake"))

# Directory on disk where Workspace folders & created files live (stateful data outside the repo)
WORKSPACE_STORAGE_ROOT = Path(
    os.environ.get("WORKSPACE_STORAGE_ROOT", r"C:\datos\workspace")
)

# Metadata index for user folders, files, favorites, and lineage
WORKSPACE_META_PATH = WORKSPACE_STORAGE_ROOT / "_workspace_meta.json"

# Template JSON used as base schema for /api/workspace
WORKSPACE_TEMPLATE_PATH = FRONTEND_ROOT / "data" / "workspace.data.json"

# Safety limits
MAX_QUERY_ROWS = int(os.environ.get("MAX_QUERY_ROWS", "500"))
SCRIPT_TIMEOUT_SECONDS = int(os.environ.get("SCRIPT_TIMEOUT_SECONDS", "30"))
