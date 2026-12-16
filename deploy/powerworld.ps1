# Simulator runs on Windows alongside the Compose services.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$solver = $null
try {
    $compose = docker compose config --format json | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Could not read compose.yaml.' }
    if ($compose.services.web.environment.COMPOSE_PROFILES -split ',' -notcontains 'powerworld') {
        throw 'Add powerworld to COMPOSE_PROFILES in .env first. See apps/solver/README.md.'
    }
    if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 8090 is already in use. Stop the running solver before restarting.'
    }
    # Hold stdin open for the lifetime of the web container.
    $start = [Diagnostics.ProcessStartInfo]::new('uv', 'run --python 3.14 --with-requirements apps/solver/powerworld/requirements.txt go run ./apps/solver/powerworld')
    $start.WorkingDirectory = $PWD.Path
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $solver = [Diagnostics.Process]::Start($start)
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    while ($true) {
        if ($solver.WaitForExit(250)) { throw 'PowerWorld failed to start.' }
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Timed out starting PowerWorld.' }
        curl.exe --silent --fail --max-time 1 --output NUL http://127.0.0.1:8090/health
        if ($LASTEXITCODE -eq 0) { break }
    }

    docker compose up --build --detach --wait
    if ($LASTEXITCODE) { throw 'Could not start the Compose services.' }
    Write-Host 'PowerWorld is ready. Press Ctrl+C to stop the solver.'
    docker compose wait web | Out-Null
}
finally {
    if ($solver) {
        $solver.StandardInput.Close()
        $solver.WaitForExit()
        $solver.Dispose()
    }
    Pop-Location
}
