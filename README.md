<p align="center">
  <a href="https://app.gridkit.us/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-dark.png">
      <img src="docs/media/banner-light.png" width="100%" alt="ACTIVSg2000, the synthetic Texas grid, during a fault at THOMPSONS 500 kV: the network rises with each bus's voltage sag, and the rotor speeds of its 334 machines swing and settle over ten seconds, warmest nearest the fault">
    </picture>
  </a>
</p>

# GridKit Web

[![Launch GridKit](https://img.shields.io/badge/Launch_GridKit-7b2f6b)](https://app.gridkit.us/)
[![GridKit develop](https://img.shields.io/badge/GridKit-develop-brightgreen)](https://github.com/ORNL/GridKit/tree/develop)
[![BSD-3-Clause license](https://img.shields.io/badge/license-BSD--3--Clause-blue)](LICENSE)

Run [GridKit](https://github.com/ORNL/GridKit) simulations [online](https://app.gridkit.us/), [host the static app](deploy/README.md) or run locally with Docker.

```sh
docker compose up --build
```

Open [gridkit.localhost:8080](http://gridkit.localhost:8080) to run IEEE39, WECC240 or your own [local cases](library/README.md).

For large cases, open **Monitors** in the dock and choose what to record. Enter bus numbers to limit voltage and angle recordings to those buses. The size estimate covers raw samples before plots and derived signals.

Use [gconnect](apps/gconnect/README.md) to compile your own case, state and partition files for the browser.

## Citation

If you use GridKit Web in your research, please [cite](CITATION.cff) the [GridKit paper](https://arxiv.org/abs/2612.04603).

## Author

[Luke Lowery](https://lukelowry.github.io/), PhD student in the
[Birchfield Research Group](https://birchfield.engr.tamu.edu/) at Texas A&M University:
[Google Scholar](https://scholar.google.com/citations?user=CTynuRMAAAAJ&hl=en),
[ORCID](https://orcid.org/0009-0000-0029-3403).

Also by the author: [gridkit-studio](https://github.com/lukelowry/gridkit-studio), GridKit in VS Code, and
[latkit](https://latkit.readthedocs.io), GPU visualization of large networks.

## License

[BSD-3-Clause](LICENSE).

Uses [GridKit](https://github.com/ORNL/GridKit) from Oak Ridge National Laboratory.
