param([int]$Port = 8000)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Test-Path '.python-deps/fastapi')) {
    throw 'Dependensi Python belum tersedia. Jalankan: python -m pip install --target .python-deps -r backend/requirements.txt'
}
if (-not (Test-Path 'dist/index.html')) {
    throw 'Frontend belum dibuild. Jalankan: npm.cmd ci; npm.cmd run build'
}

$env:PYTHONPATH = "$(Join-Path $PSScriptRoot '.python-deps');$(Join-Path $PSScriptRoot 'backend')"
$env:SITARA_STAFF_USER = 'otom'
$env:SITARA_STAFF_PASSWORD = '111111'
python backend/seed_demo.py
Write-Host "SITARA berjalan di http://localhost:$Port/kiosk dan http://localhost:$Port/staff"
python -m uvicorn main:app --app-dir backend --host 0.0.0.0 --port $Port
