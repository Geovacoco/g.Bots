param(
    [int]$Port = 8000,
    [string]$LakeRoot = "C:\datos\lake",
    [string]$WorkspaceRoot = "C:\datos\workspace"
)

$env:SURVEY_LAKE_ROOT = $LakeRoot
$env:WORKSPACE_STORAGE_ROOT = $WorkspaceRoot
$python = Join-Path $PSScriptRoot "backend\.venv\Scripts\python.exe"

if (-not (Test-Path $python)) {
    Write-Error "No se encontró el entorno virtual en $python. Ejecuta 'uv venv backend\.venv' primero."
    exit 1
}

Write-Host "Iniciando GeoBots Survey Lake + Workspace en http://127.0.0.1:$Port" -ForegroundColor Cyan
Write-Host "Lake Root:      $LakeRoot" -ForegroundColor DarkCyan
Write-Host "Workspace Root: $WorkspaceRoot" -ForegroundColor DarkCyan
& $python -m uvicorn backend.main:app --host 127.0.0.1 --port $Port --reload
