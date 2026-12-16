<p align="center">
  <a href="https://gridkit-web.lukel.workers.dev/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-dark.png">
      <img src="docs/media/banner-light.png" width="100%" alt="ACTIVSg2000, the synthetic Texas grid, during a fault at THOMPSONS 500 kV: the network rises with each bus's voltage sag, and the rotor speeds of its 334 machines swing and settle over ten seconds, warmest nearest the fault">
    </picture>
  </a>
</p>

# GridKit Web

[![Click me](https://img.shields.io/badge/click_me-7b2f6b)](https://gridkit-web.lukel.workers.dev/)
[![GridKit develop](https://img.shields.io/badge/GridKit-develop-brightgreen)](https://github.com/ORNL/GridKit/tree/develop)
[![BSD-3-Clause license](https://img.shields.io/badge/license-BSD--3--Clause-blue)](LICENSE)

Simulate [GridKit](https://github.com/ORNL/GridKit) power-system cases in the browser, with live plots and network
playback.

**[Open it in your browser](https://gridkit-web.lukel.workers.dev/)**, or run it locally:

```sh
docker compose up --build
```

Then open [gridkit.localhost:8080](http://gridkit.localhost:8080). Its library is the `library/` folder: add a folder per
case. Put `Hawaii.case.json` in `library/Hawaii/`, its default `Hawaii.state.json` and any additional
`.state.json` files in `states/`, and its GridKit `.partition.json` files in `partitions/`.
Choose **Partition** below **State** in the case menu to set the study's `partition_file`. **None** clears it.
The case colors buses by partition unless you mapped their color. Playback defaults to voltage magnitude.
Use **Mappings** for bus color, labels and visibility, and **Scales** for colors. Branches follow the bus
visibility filter unless mapped separately.

Put additional vector PMTiles in `library/geography/` to make them available under **Network options → Geography → Custom tiles**.

## Citation

If you use GridKit Web in your research, please cite the [GridKit paper](https://arxiv.org/abs/2612.04603).

```bibtex
@article{lowery2026gridkit,
  author  = {Lowery, Luke and Szymanowski, Bart and Baek, Jongoh and Koukpaizan, Nicholson
             and Brunhoeber, Kaleb and Fackler, Philip and Birchfield, Adam and Peles, Slaven},
  title   = {{GridKit}: Practical Modeling of Large Power Systems for Adaptive Time Step Integration},
  journal = {arXiv},
  year    = {2026},
  doi     = {10.48550/arXiv.2612.04603},
  url     = {https://arxiv.org/abs/2612.04603},
  note    = {To appear in the proceedings of the 60th Hawaii International Conference
             on System Sciences (HICSS-60), 2027.}
}
```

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
