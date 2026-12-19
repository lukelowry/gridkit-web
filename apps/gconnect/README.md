# gconnect

[Download gconnect](https://github.com/lukelowry/gridkit-web/releases/latest), check the archive against `SHA256SUMS` and extract it. Run `gconnect` or double-click `gconnect.exe` on Windows.

GridKit’s `DynamicSimulation` must be on PATH. To use a specific installation, run `gconnect /opt/gridkit`.

Open a case in [GridKit Web](https://app.gridkit.us/). Choose **Case → Solvers → Add solver**, paste the private URL and click **Add**. Type `y` and press Enter in the terminal to approve your browser. Approve only requests you initiated. Press Ctrl+C to disconnect.

For a private local listener, run `gconnect --local`. It serves GridKit at `127.0.0.1:8090` without a relay or approval prompt.

See [deployment](../../deploy/README.md) for Docker and local builds.
