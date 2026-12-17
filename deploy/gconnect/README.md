# Solvers

`docker compose up` starts GridKit as the only solver. To include ANDES, set `COMPOSE_PROFILES=andes` in the root `.env` file or run `docker compose --profile andes up --build`.
Run `docker compose --profile "*" down` before changing profiles.

**Run** starts the compatible solvers checked in **Case → Solvers** or **Validation**. Use a Validation row to run one solver. Added solvers start unchecked for each case. Selecting a solver allows it to prepare the case and study files.

Compose runs [gconnect](../../apps/gconnect/README.md) in local mode for each solver. Caddy mounts each solver at `/api/solvers/{id}/` on the web origin.

## ANDES

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](../../packages/solver/test/python/TwoBus.case.json) and [solver file](../../packages/solver/test/python/TwoBus.solver.json) together.

## PowerWorld

Requires Windows, Go, uv and PowerWorld Simulator with Automation and Transient Stability.

Add `powerworld` to `COMPOSE_PROFILES`, then run `.\deploy\powerworld.ps1` from the repository root in place of `docker compose up`.

## Releases

`pnpm build:connect` packages Windows, Linux and macOS for amd64 and arm64 in `deploy/gconnect/dist`. A release tag publishes those six archives and `SHA256SUMS` alongside GridKit Web.

If GridKit changes its state fields, run `pnpm build:web` then `pnpm sync:state-fields`. Review and commit the generated JSON. `pnpm smoke:wasm` checks it against the packaged component manifest.

### Connect relay

Run `pnpm build:web` and `pnpm connect:local` from the repository root. In another terminal run:

```sh
pnpm verify:connect -site http://127.0.0.1:8787
gconnect --site http://127.0.0.1:8787 gridkit /opt/gridkit
```

Open the private link, add the solver and approve it at the terminal. For the automated native GridKit tests, use a fresh link as `GRIDKIT_SMOKE_ORIGIN`, including the fragment, and run `pnpm smoke:connect`.

The [Worker](../cloudflare/connect/wrangler.json) owns `app.gridkit.us/api/connect/*` and its session storage. It forwards solver requests without reading GridKit models. Deploy it separately before the first release and when the relay changes. Check the intended account with `pnpm -F deploy exec wrangler whoami`, then run `pnpm deploy:connect`. This publishes the route and verifies it. Release tags run `pnpm verify:connect` against the live relay before publishing the web app and CLI. The check uses a temporary session without an engine or case files.

## ANDES tests

Run the ANDES tests from the repository root.

```sh
for tests in packages/solver/test/python packages/solver/engines/andes/test; do
  docker compose run --rm --no-deps -v "$PWD:/repo:ro" -e PYTHONPATH=/repo/packages/solver/engines/python:/repo/packages/solver/engines/andes \
    --entrypoint python andes -W ignore -m unittest discover -s /repo/$tests
done
```
