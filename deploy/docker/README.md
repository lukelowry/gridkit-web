# Local solvers

Run `docker compose up --build` and open [GridKit Web](http://gridkit.localhost:8080/). GridKit runs through [gconnect](../../apps/gconnect/README.md). The web image includes the [local cases](../../library/README.md). Rebuild it after changing them.

Each Compose file declares the route ID, display name and upstream together. The web container generates its Caddy routes and `config.json` from those entries. Stop the stack with `docker compose down --remove-orphans` before changing solvers.

## ANDES

```sh
docker compose -f compose.yaml -f deploy/andes.yaml up --build
```

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.

## PowerWorld

On Windows with uv and PowerWorld Simulator with Automation and Transient Stability, run `gconnect --local powerworld`. In another terminal run

```sh
docker compose -f compose.yaml -f deploy/powerworld.yaml up --build
```

The overlay routes requests to the Windows listener. Stop it separately with Ctrl+C. Include both overlays to run all three solvers.

## ANDES tests

Run from the repository root.

```sh
for tests in packages/solver/test/python packages/solver/engines/andes/test; do
  docker compose -f compose.yaml -f deploy/andes.yaml run --rm --no-deps -v "$PWD:/repo:ro" -e PYTHONPATH=/repo/packages/solver/engines/python:/repo/packages/solver/engines/andes \
    --entrypoint python andes -W ignore -m unittest discover -s /repo/$tests
done
```
