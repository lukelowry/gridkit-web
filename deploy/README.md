# Deployment

```mermaid
flowchart TD
    App([GridKit Web])
    App --- Hosted["Hosted<br/>app.gridkit.us"]
    App --- Self["Self-hosted<br/>Static ZIP"]
    App --- Docker["Docker Compose<br/>gridkit.localhost:8080"]

    Hosted --- HRun["GridKit in the browser<br/>or Connect"]
    Hosted --- HCases["Public cases<br/>from R2"]
    Self --- SRun["GridKit in<br/>the browser"]
    Self --- SCases["Public cases<br/>from R2"]
    Docker --- DRun["Local solvers<br/>via gconnect"]
    Docker --- DCases["Local cases<br/>from library/"]
```

[Cloudflare](https://app.gridkit.us/) serves the same files as the [release ZIP](https://github.com/lukelowry/gridkit-web/releases/latest). Both include GridKit and the map. They load public cases from [library.gridkit.us](https://library.gridkit.us/index.json).

- **Hosted** — Run [gconnect](../apps/gconnect/README.md) on the machine with GridKit, ANDES or PowerWorld installed. It connects to `app.gridkit.us/api/connect/`. Paste its private URL into **Case → Solvers → Add solver** and approve in the terminal.
- **Self-hosted** — Extract the ZIP and serve it over HTTP or HTTPS.
- **Docker** — Run `docker compose up --build` and open [gridkit.localhost:8080](http://gridkit.localhost:8080/). `/api/library/` reads `library/`. `/api/solvers/` routes to GridKit and optionally [ANDES or PowerWorld](gconnect/README.md).

## Publishing

Wait for **Check** to pass on the latest commit on `main`. Publish cases first if the app needs a new library format.

**Cases** — [Stage the approved files](../library/README.md#publishing) in a fresh R2 bucket. Run [Publish library](../.github/workflows/library.yml) on `main` to test the cases and switch the library.

**App and solvers** — Tag the checked commit with `v` followed by the [app version](../apps/web/package.json). [Release](../.github/workflows/release.yml) checks the live library, deploys Connect and the app, then publishes the static ZIP, gconnect downloads and checksums.

### GitHub settings

Allow the branch `main` and tags matching `v*` in `production`. Set the variable `CLOUDFLARE_ACCOUNT_ID` and two secrets.

| Secret | Cloudflare access |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Workers Scripts edit for deployments |
| `CLOUDFLARE_R2_READ_TOKEN` | Workers R2 Storage read for staged cases |

Create the domains, Connect route and Session Durable Object before the first deployment. Keep bucket creation and write access on the machine that stages cases.
