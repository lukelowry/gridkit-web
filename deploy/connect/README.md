# Solvers

`docker compose up` starts GridKit as the only solver. To include ANDES, set `COMPOSE_PROFILES=andes` in the root `.env` file or run `docker compose --profile andes up --build`.
Run `docker compose --profile "*" down` before changing profiles.

**Run** starts the selected compatible solvers in **Validation**. Use a row to run one solver. Added solvers start unchecked for each case. Selecting a solver allows it to prepare the case and study files.

Compose runs [gconnect](../../apps/gconnect/README.md) in local mode for each solver. Caddy mounts each solver at `/api/solvers/{id}/` on the web origin.

## ANDES

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](../../packages/solver/test/python/TwoBus.case.json) and [solver file](../../packages/solver/test/python/TwoBus.solver.json) together.

## PowerWorld

Requires Windows, Go, uv and PowerWorld Simulator with Automation and Transient Stability.

Add `powerworld` to `COMPOSE_PROFILES`, then run `.\deploy\powerworld.ps1` from the repository root in place of `docker compose up`.

## Tests

Run the ANDES tests from the repository root.

```sh
for tests in packages/solver/test/python packages/solver/engines/andes/test; do
  docker compose run --rm --no-deps -v "$PWD:/repo:ro" -e PYTHONPATH=/repo/packages/solver/engines/python:/repo/packages/solver/engines/andes \
    --entrypoint python andes -W ignore -m unittest discover -s /repo/$tests
done
```
