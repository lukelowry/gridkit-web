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
