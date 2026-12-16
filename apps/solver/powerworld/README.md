# PowerWorld

Install Docker Desktop, Go, uv and PowerWorld Simulator with automation and Transient Stability on Windows.

Add PowerWorld to `web.command` in [compose.yaml](../../../compose.yaml).

```yaml
command: [GridKit, ANDES, PowerWorld=host.docker.internal:8090]
```

Start Compose and the native solver together from the repository root.

```powershell
.\deploy\powerworld.ps1
```

Open http://localhost:8080 and choose **Solver → PowerWorld** in the case menu. Stop with Ctrl+C.

## Tests

```powershell
$env:PYTHONPATH = "packages/solver/python;apps/solver/powerworld"
uv run --python 3.14 --with-requirements apps/solver/powerworld/requirements.txt --with pytest python -m pytest apps/solver/powerworld/test
```

Set `$env:POWERWORLD_LIVE = "1"` to run the library in a private Simulator session.
