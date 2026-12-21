# gconnect

[Download gconnect](https://github.com/lukelowry/gridkit-web/releases/latest), check the archive against `SHA256SUMS` and extract it.

To serve a native GridKit installation behind a local same-origin proxy, run `gconnect --local` with `DynamicSimulation` on PATH or use `gconnect --local /opt/gridkit`. The listener binds to `127.0.0.1:8090` by default.

## Compile files

```sh
gconnect compile Example.case.json Example.state.json Example.partition.json
```

Put the case first. States and partitions are optional. Open the resulting `.msgpack` files together in the browser. Recompile the inputs when their case changes. Use `-o directory` before the filenames to put all outputs in one folder.

Compilation runs locally without a GridKit installation or a solver connection. To build a [library](../../library/README.md), run `gconnect compile -o dist/library library`.

See [deployment](../../deploy/README.md) for Docker and local builds.
