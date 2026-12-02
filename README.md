<p align="center">
  <a href="https://lukelowry.github.io/gridkit-web/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-dark.png">
      <img src="docs/media/banner-light.png" width="100%" alt="ACTIVSg2000, the synthetic Texas grid, during a fault at THOMPSONS 500 kV: the network rises with each bus's voltage sag, and the rotor speeds of its 334 machines swing and settle over ten seconds, warmest nearest the fault">
    </picture>
  </a>
</p>

# GridKit Web

[![Click me](https://img.shields.io/badge/click_me-7b2f6b)](https://lukelowry.github.io/gridkit-web/)
[![GridKit develop](https://img.shields.io/badge/GridKit-develop-brightgreen)](https://github.com/ORNL/GridKit/tree/develop)
[![BSD-3-Clause license](https://img.shields.io/badge/license-BSD--3--Clause-blue)](LICENSE)

Simulate [GridKit](https://github.com/ORNL/GridKit) power-system cases in the browser, with live plots and network
playback.

**[Open it in your browser](https://lukelowry.github.io/gridkit-web/)**, or run it locally:

```sh
docker compose up
```

Then open [gridkit.localhost:8080](http://gridkit.localhost:8080). Its library is the `library/` folder, kept as GridKit
keeps `cases/`: a folder for each case, holding `Name.case.json`, the `Name[.qualifier].state.json` it starts from, and any
`Name[.qualifier].solver.json` studies of it.

## Preview the Pages build

With Docker running, install the workspace dependencies with `pnpm install --frozen-lockfile`. Click **Preview Pages**
in the VS Code status bar (Task Buttons extension), or run `pnpm preview:pages`. Both build the static site with its
browser solver and open [the local preview](http://127.0.0.1:4174/gridkit-web/). Stop it with Ctrl+C in the task terminal.

## Renderer settings

The site reads `config.json` beside its index. The optional `renderer` object supplies deployment defaults.
For example, this configuration uses a 64 MiB tile cache and opens monitors with a ten-second trailing window.

```json
{
  "renderer": {
    "budget": { "tiles": 67108864, "uploadPerFrame": 8388608, "drawPerFrame": 1000000 },
    "deadlineMs": 30000,
    "results": { "retentionBytes": 268435456, "packetBytes": 2097152, "targetTileBytes": 1048576, "recentTileSets": 4 },
    "network": { "space": { "earth": { "grid": "dots" } }, "controls": { "pickRadius": 8 } },
    "plot": { "follow": "trail", "windowSeconds": 10, "fill": "band", "groupBy": "class", "x": { "unit": " s" } }
  }
}
```

Set `budget.bytes` to cap GPU data memory. Omitted budget fields use the device defaults. In **Settings → Performance**,
zero selects automatic GPU limits. Result limits take effect on the next run. Packet sizes range from 32 bytes
to 8 MiB. The worker reads additional rows and columns in separate packets when necessary.

**Settings → Network mappings** and **Monitor mappings** let you edit either browser defaults or the open view.
The advanced JSON editor accepts native grid, camera, layout, title, axis, gesture, theme and mark options for the
corresponding view. Ordered mark lists define draw order. Each mark inherits matching properties by ID and target.
Monitor bands show the least, greatest and mean of the transformed signals in each group at each sample time.
General preferences supply the starting style. Explicit view settings then apply in site, browser and case order.
Clearing an override restores the inherited value.
Browser renderer settings use `gridkit.renderer`. This release starts that store with fresh defaults.

Use **Case menu → Save case with view settings** to write the case overrides to `$ui.views.network` and
`$ui.views.plot`. **Download case** uses the settings in the opened file.

## Renderer benchmarks

Run `pnpm smoke:renderer` to open WECC240 and check network drawing, trailing playback, sampled colors, glow,
bands, resize and idle behavior with Chromium's software renderer. Install the browser once with
`pnpm -F @gridkit/ui exec playwright install chromium`. Run this check locally.

For GPU measurements, start `pnpm -F @gridkit/ui exec vite --host 127.0.0.1 --port 4185` and run
`pnpm bench:renderer http://127.0.0.1:4185/ --quick --opens 5` in another terminal. JSON reports go to
`output/playwright/`. Omit `--quick` to include the million-row workloads. Pass `--app URL` to time a
production preview of the same revision, `--case PATH` to select a case and `--report NAME.json` to name the report.
To compare releases, copy `packages/ui/tests/performance.ts` into the other checkout, start its servers on separate
ports, and run the same driver against each revision in sequence on the same GPU.

## Remote simulation

To run studies on a solver elsewhere (this repo's `solver` service, given a token), set it in a `.env` beside
`compose.yaml`:

```sh
GRIDKIT_SOLVER_URL=https://solver.example.com
GRIDKIT_SOLVER_TOKEN=your-token
```

Then start everything but the local solver:

```sh
docker compose up ui library
```

## Author

[Luke Lowery](https://lukelowry.github.io/), PhD student in the
[Birchfield Research Group](https://birchfield.engr.tamu.edu/) at Texas A&M University ·
[Google Scholar](https://scholar.google.com/citations?user=CTynuRMAAAAJ&hl=en) ·
[ORCID](https://orcid.org/0009-0000-0029-3403)

Also by the author: [gridkit-studio](https://github.com/lukelowry/gridkit-studio), GridKit in VS Code ·
[latkit](https://latkit.readthedocs.io), GPU visualization of large networks.

## License

[BSD-3-Clause](LICENSE).

Uses [GridKit](https://github.com/ORNL/GridKit) from Oak Ridge National Laboratory.
