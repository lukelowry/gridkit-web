# gconnect

Download the `gconnect` archive for your OS and processor from [Releases](https://github.com/lukelowry/gridkit-web/releases). Check its SHA-256 against `SHA256SUMS`, extract it and put the executable on your PATH. Check the release and revision with `gconnect --version`.

Run one of these commands on the computer with the engine installed.

```sh
gconnect gridkit /opt/gridkit
gconnect andes /path/to/andes-venv
gconnect powerworld "C:\Program Files\PowerWorld\Simulator 24"
```

GridKit needs a matching `bin/DynamicSimulation` and `share/gridkit` installation. For ANDES use a Python environment with ANDES 2 installed, its Python interpreter or its ANDES command. PowerWorld requires Windows, registered SimAuto, Transient Stability and uv. The first launch downloads the Python adapter dependencies.

Open the private link printed by `gconnect`. In GridKit Web, name the solver and click **Add solver**. Return to the terminal and type `yes` within 90 seconds. Press Enter to decline.

Only approve a request you just initiated. The approved browser can submit studies and read results through the relay for up to eight hours. Press Ctrl+C to disconnect.

## Local deployment

`gconnect --local gridkit /opt/gridkit` serves the solver at `127.0.0.1:8090` without a relay or approval prompt. [Compose](../../deploy/gconnect/README.md) uses `--local=:8080` inside the private container network. Keep the listener behind the web proxy. On Windows, `gconnect --local powerworld` uses registered SimAuto.

See [packaging and relay deployment](../../deploy/gconnect/README.md#releases) to build the CLI or test against a local relay.
