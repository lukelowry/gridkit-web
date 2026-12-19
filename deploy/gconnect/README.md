# Solvers

Start GridKit with `docker compose up --build`. Compose mounts one registration per solver in the web container. Each line gives the route ID, name and upstream address.
Stop the stack with `docker compose down --remove-orphans` before changing solvers.

**Run** starts the compatible solvers checked in **Case → Solvers** or **Validation**. Use a Validation row to run one solver. Added solvers start unchecked for each case. Selecting a solver allows it to prepare the case and study files.

Compose runs [gconnect](../../apps/gconnect/README.md) in local mode for each solver. Caddy mounts each solver at `/api/solvers/{id}/` on the web origin.

## ANDES

Run `docker compose -f compose.yaml -f deploy/andes.yaml up --build`.

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](../../packages/solver/test/python/TwoBus.case.json) and [solver file](../../packages/solver/test/python/TwoBus.solver.json) together.

## PowerWorld

Requires Windows, uv and PowerWorld Simulator with Automation and Transient Stability.

Run `gconnect --local powerworld` on Windows. In another terminal, run `docker compose -f compose.yaml -f deploy/powerworld.yaml up --build`. The overlay only registers the Windows listener. Both overlays can be included in the same Compose command. Stop the listener separately with Ctrl+C.

## Releases

`pnpm build:connect` packages Windows, Linux and macOS for amd64 and arm64 in `deploy/gconnect/dist`. Use `gconnect --version` to check the packaged version and revision. For production, wait for **Check** on `main`, [stage any changed library](../../library/README.md#publishing), then tag that commit `v<version>` from `apps/web/package.json`. Rerun **Check** first if its artifacts expired.

The tag verifies the checked artifacts and R2 contents before uploading Worker versions. It switches traffic to Connect, the library and then the web app, checking each before continuing. GitHub publishes the static ZIP, six CLI archives, `release.json` and `SHA256SUMS` after all checks pass.

The production environment needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` with Workers Scripts edit and R2 read access. Routes, domains and the Session Durable Object must already exist. Keep the previous library bucket for rollback.

If GridKit changes its state fields, run `pnpm build:web` then `pnpm sync:state-fields`. Review and commit the generated JSON. `pnpm smoke:wasm` checks it against the packaged component manifest.

### Connect relay

Run `pnpm build:web` and `pnpm connect:local --assets static/dist` from the repository root. In another terminal run:

```sh
pnpm verify:connect -site http://127.0.0.1:8787
gconnect --site http://127.0.0.1:8787 gridkit /opt/gridkit
```

Open a case at `http://127.0.0.1:8787/` and paste the private solver URL into **Case → Solvers → Add solver**. Approve the browser at the terminal. CI runs `bash deploy/gconnect/smoke.sh` with the packaged Linux CLI and local relay. For a manual check, set `GRIDKIT_SMOKE_SOLVER` to a fresh local solver URL and run `pnpm smoke:connect`.

The [Worker](../cloudflare/connect/wrangler.json) owns `https://app.gridkit.us/api/connect/*` and its session storage. It forwards solver requests without reading GridKit models. The release check uses a temporary session without an engine or case files.

## ANDES tests

Run the ANDES tests from the repository root.

```sh
for tests in packages/solver/test/python packages/solver/engines/andes/test; do
  docker compose -f compose.yaml -f deploy/andes.yaml run --rm --no-deps -v "$PWD:/repo:ro" -e PYTHONPATH=/repo/packages/solver/engines/python:/repo/packages/solver/engines/andes \
    --entrypoint python andes -W ignore -m unittest discover -s /repo/$tests
done
```
