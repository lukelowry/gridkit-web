# PowerWorld

Install Docker Desktop, Go, uv and PowerWorld Simulator with automation and Transient Stability. Run from the repository root on Windows.

```powershell
.\deploy\powerworld.ps1
```

Open http://localhost:8080 and select a case and state. PowerWorld runs on Windows and replaces the solver container. Stop with Ctrl+C or `docker compose down`.

## Tests

```powershell
$env:PYTHONPATH = "packages/solver/python;apps/solver/powerworld"
uv run --python 3.14 --with-requirements apps/solver/powerworld/requirements.txt --with pytest python -m pytest apps/solver/powerworld/test
```

Set `$env:POWERWORLD_LIVE = "1"` to run the library in a private Simulator session.
