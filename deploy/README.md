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

- **Hosted** — Run [gconnect](../apps/gconnect/README.md) on the machine with GridKit, ANDES or PowerWorld installed. It connects to `app.gridkit.us/api/connect/`. Paste its private URL into **Case → Solvers → Add solver** and approve in the terminal.
- **Self-hosted** — Extract the ZIP and serve it over HTTP or HTTPS. Set `library` in `config.json` to any [library URL](../library/README.md) or `null`.
- **Docker** — Run `docker compose up --build` and open [gridkit.localhost:8080](http://gridkit.localhost:8080/). `/api/library/` reads `library/`. `/api/solvers/` routes to GridKit and optionally [ANDES or PowerWorld](gconnect/README.md).

## Publishing

After **Check** passes on `main`, tag that commit with `v` followed by the [app version](../apps/web/package.json). [Release](../.github/workflows/release.yml) deploys the tested Connect and web builds, then publishes the static ZIP, gconnect downloads and checksums. Manage library content separately.

### GitHub settings

Allow `v*` tags in `production`. Set the variable `CLOUDFLARE_ACCOUNT_ID` and the secret `CLOUDFLARE_API_TOKEN` with Workers Scripts edit access.

Create the domains, Connect route and Session Durable Object before the first deployment.
