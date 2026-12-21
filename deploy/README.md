# Deployment

```mermaid
flowchart TD
    App([GridKit Web])
    App --- Hosted["Hosted<br/>app.gridkit.us"]
    App --- Self["Self-hosted<br/>Static ZIP"]
    App --- Docker["Docker Compose<br/>gridkit.localhost:8080"]

    Hosted --- HRun["GridKit in the browser"]
    Hosted --- HCases["Public library"]
    Self --- SRun["GridKit in<br/>the browser"]
    Self --- SCases["Configured library"]
    Docker --- DRun["GridKit container"]
    Docker --- DCases["Local cases<br/>from library/"]
```

[Cloudflare](https://app.gridkit.us/) serves the same files as the [release ZIP](https://github.com/lukelowry/gridkit-web/releases/latest). Both include GridKit and the map and default to [library.gridkit.us](https://library.gridkit.us/index.json).

- **Self-hosted** — Extract the ZIP and serve it over HTTP or HTTPS. Set `library` in `config.json` to any [library URL](../library/README.md) or `null`.
- **Docker** — Run `docker compose up --build` and open [gridkit.localhost:8080](http://gridkit.localhost:8080/). The web image compiles and serves [`library/`](../library/README.md) at `/api/library/`. GridKit runs at `/api/solvers/gridkit/`.

## Local builds

- `pnpm build:web` builds the static site in `apps/web/dist/static`. Run `pnpm smoke:wasm` to check it.
- `go run ./deploy/release` packages [gconnect](../apps/gconnect/README.md) in `deploy/release/dist/gconnect`. Append a [target](release/targets.json) to build one archive.

## Publishing

After **Check** passes on `main`, tag that commit with `v` followed by the [release version](../apps/VERSION). [Release](../.github/workflows/release.yml) deploys the tested web build, then publishes the static ZIP, gconnect downloads and checksums. Manage library content separately.

Check a published build with `pnpm verify:web <release.json> <extracted site>` from the matching checkout.

### GitHub settings

Allow `v*` tags in `production`. Set the variable `CLOUDFLARE_ACCOUNT_ID` and the secret `CLOUDFLARE_API_TOKEN` with Workers Scripts edit access.

Create the site domain before the first deployment.
