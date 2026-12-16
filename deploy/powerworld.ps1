# Simulator runs on Windows. Compose hosts the UI and library as usual.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 8090 is already in use. Stop the running solver before restarting.'
    }
    $compose = @('-f', 'compose.yaml', '-f', 'deploy/powerworld.yaml')
    docker compose @compose up --build --detach --wait --remove-orphans
    if ($LASTEXITCODE) { throw 'Could not start the web and library services.' }

    Write-Host 'Starting PowerWorld. Press Ctrl+C to stop.'
    try {
        # A native pipe closes when Compose stops or replaces the web container.
        cmd.exe /d /c 'docker compose wait web | uv run --python 3.14 --with-requirements apps/solver/powerworld/requirements.txt go run ./apps/solver/powerworld'
        if ($LASTEXITCODE) { throw 'PowerWorld stopped.' }
        $stopped = $true
    }
    finally {
        if (-not $stopped) { docker compose @compose down }
    }
}
finally {
    Pop-Location
}
