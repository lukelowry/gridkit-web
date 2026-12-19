# gconnect

[Download gconnect](https://github.com/lukelowry/gridkit-web/releases/latest), check the archive against `SHA256SUMS` and extract it. On Windows, double-click `gconnect.exe` and choose a solver. From a terminal, put the executable on PATH and run one command.

```sh
gconnect powerworld
gconnect gridkit
gconnect andes
```

Open a case in [GridKit Web](https://app.gridkit.us/). Choose **Case → Solvers → Add solver**, paste the private URL and click **Add**. Type `y` and press Enter in the terminal to approve your browser. Approve only requests you initiated. Press Ctrl+C to disconnect.

## Engines

- **PowerWorld** uses registered SimAuto on Windows with Transient Stability. Install uv for the first launch. Each session runs independently and reuses the installed Python dependencies.
- **GridKit** looks for `DynamicSimulation` on PATH and reads `share/gridkit` from the same installation.
- **ANDES** looks for `andes` on PATH. Use an environment with ANDES 2.

To select an installation explicitly, run `gconnect gridkit /opt/gridkit` or `gconnect andes /path/to/venv`. A PowerWorld path checks which Simulator is registered.

## Local deployment

`gconnect --local powerworld` serves at `127.0.0.1:8090` without a relay or approval prompt. The same option works with any engine. Keep the listener private.

See [Docker solvers](../../deploy/docker/README.md) and [local builds](../../deploy/README.md#local-builds).

When GridKit changes its state fields, run `pnpm sync:state-fields <path/to/component-manifest.json>` from the repository root. Review the generated [adapter fields](../../packages/solver/engines/python/state-fields.json) and check them with `pnpm build:web` and `pnpm smoke:wasm`.
