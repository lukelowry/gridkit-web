# gconnect

[Download gconnect](https://github.com/lukelowry/gridkit-web/releases/latest), check the archive against `SHA256SUMS` and extract it. Run `gconnect` or double-click `gconnect.exe` on Windows.

## Connect a solver

GridKit’s `DynamicSimulation` must be on PATH. To use a specific installation, run `gconnect /opt/gridkit`.

Open a case in [GridKit Web](https://app.gridkit.us/). Choose **Case → Solvers → Add solver**, paste the private URL and click **Add**. Type `y` and press Enter in the terminal to approve your browser. Approve only requests you initiated. Press Ctrl+C to disconnect.

For a private local listener, run `gconnect --local`. It serves GridKit at `127.0.0.1:8090` without a relay or approval prompt.

## Compile files

```sh
gconnect compile Example.case.json Example.state.json Example.partition.json
```

Put the case first. States and partitions are optional. Open the resulting `.msgpack` files together in the browser. Recompile the inputs when their case changes. Use `-o directory` before the filenames to put all outputs in one folder.

Compilation runs locally without a GridKit installation or a solver connection. To build a [library](../../library/README.md), run `gconnect compile -o dist/library library`.

See [deployment](../../deploy/README.md) for Docker and local builds.