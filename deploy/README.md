# Deployment

```mermaid
flowchart TD
    App([GridKit Web])
    App --- Hosted["Hosted<br/>app.gridkit.us"]
    App --- Self["Self-hosted<br/>Static ZIP"]
    App --- Docker["Docker Compose<br/>gridkit.localhost:8080"]

    Hosted --- HRun["GridKit in the browser<br/>or Connect"]
    Hosted --- HCases["Public library"]
    Self --- SRun["GridKit in<br/>the browser"]
    Self --- SCases["Configured library"]
    Docker --- DRun["Local solvers<br/>via gconnect"]
    Docker --- DCases["Local cases<br/>from library/"]
```

[Cloudflare](https://app.gridkit.us/) serves the same files as the [release ZIP](https://github.com/lukelowry/gridkit-web/releases/latest). Both include GridKit and the map and default to [library.gridkit.us](https://library.gridkit.us/index.json).

- **Hosted** — Run [gconnect](../apps/gconnect/README.md) on the solver machine. Paste its private URL into **Case → Solvers → Add solver** and approve in the terminal.
- **Self-hosted** — Extract the ZIP and serve it over HTTP or HTTPS. Set `library` in `config.json` to any [library URL](../library/README.md) or `null`.
- **Docker** — Run `docker compose up --build` and open [gridkit.localhost:8080](http://gridkit.localhost:8080/). The web image serves a snapshot of [`library/`](../library/README.md) at `/api/library/`. `/api/solvers/` routes to GridKit and optionally [ANDES or PowerWorld](docker/README.md).

## Local builds

- `pnpm build:web` builds the static site in `apps/web/dist/static`. Run `pnpm smoke:wasm` to check it.
- With Compose running and the static site built, `pnpm smoke:parity` compares native and WASM fault traces.
- `go run ./deploy/release` packages [gconnect](../apps/gconnect/README.md) in `deploy/release/dist/gconnect`. Append a [target](release/targets.json) to build one archive.
- `pnpm relay:local --assets ../web/dist/static` serves the site and [relay](../apps/relay/src/worker.ts) together at [localhost](http://127.0.0.1:8787/). Run `pnpm verify:relay -site http://127.0.0.1:8787` in another terminal.

## Publishing

After **Check** passes on `main`, tag that commit with `v` followed by the [release version](../apps/VERSION). [Release](../.github/workflows/release.yml) deploys the tested Connect and web builds, then publishes the static ZIP, gconnect downloads and checksums. Manage library content separately.

Check a published build with `pnpm verify:web <release.json> <extracted site>` from the matching checkout. `pnpm verify:relay` checks the hosted relay with a temporary session.

### GitHub settings

Allow `v*` tags in `production`. Set the variable `CLOUDFLARE_ACCOUNT_ID` and the secret `CLOUDFLARE_API_TOKEN` with Workers Scripts edit access.

Create the domains, Connect route and Session Durable Object before the first deployment.
