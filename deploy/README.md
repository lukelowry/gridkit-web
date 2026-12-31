# Deployment

```mermaid
flowchart TD
    App([GridKit Web])
    App --- Hosted["Hosted<br/>app.gridkit.us"]
    App --- Self["Self-hosted<br/>Static ZIP"]
    App --- Docker["Docker Compose<br/>gridkit.localhost:8080"]

    Hosted & Self & Docker --- Run["GridKit in the browser"]
    Hosted & Self & Docker --- Cases["Configured library"]
```

[Cloudflare](https://app.gridkit.us/) serves the same files as the [release ZIP](https://github.com/lukelowry/gridkit-web/releases/latest). Docker serves the same app. All include GridKit and the map and default to [library.gridkit.us](https://library.gridkit.us/index.json).

- **Self-hosted** — Extract the ZIP and serve it over HTTP or HTTPS. Set `library` in `config.json` to any [library URL](../library/README.md) or `null`.
- **Docker** — Run `docker compose up` and open [gridkit.localhost:8080](http://gridkit.localhost:8080/).

## Local builds

- `pnpm build:web` builds the static site in `app/dist/static`. Run `pnpm smoke:wasm` to check it.

## Publishing

After **Check** passes on `main`, tag that commit with `v` followed by the [release version](../app/VERSION). [Release](../.github/workflows/release.yml) deploys the tested web build, then publishes the static ZIP and checksums. Manage library content separately.

Check a published build with `pnpm verify:web <release.json> <extracted site>` from the matching checkout.

### GitHub settings

Allow `v*` tags in `production`. Set the variable `CLOUDFLARE_ACCOUNT_ID` and the secret `CLOUDFLARE_API_TOKEN` with Workers Scripts edit access.

Create the site domain before the first deployment.
