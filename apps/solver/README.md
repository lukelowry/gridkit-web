# Solvers

`docker compose up` starts GridKit as the only solver. To include ANDES, set `COMPOSE_PROFILES=andes` in the root `.env` file or run `docker compose --profile andes up --build`.
Run `docker compose --profile "*" down` before changing profiles.

**Run** starts every solver that supports the open case. Use a row in **Validation** to run one solver.

## ANDES

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](../../packages/solver/test/python/TwoBus.case.json) and [solver file](../../packages/solver/test/python/TwoBus.solver.json) together.

## PowerWorld

Requires Windows, Go, uv and PowerWorld Simulator with Automation and Transient Stability.

Add `powerworld` to `COMPOSE_PROFILES`, then run `.\deploy\powerworld.ps1` from the repository root in place of `docker compose up`.

## Tests

Run the ANDES tests from the repository root.

```sh
for tests in packages/solver/test/python apps/solver/andes/test; do
  docker compose run --rm --no-deps -v "$PWD:/repo:ro" -e PYTHONPATH=/opt/solver:/opt/solver/app \
    --entrypoint python andes -W ignore -m unittest discover -s /repo/$tests
done
```
