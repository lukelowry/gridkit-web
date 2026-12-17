# Library

## Cases

```text
library/
├── library.yml
├── cases/
│   └── Example/
│       ├── Example.case.json
│       ├── states/
│       │   ├── Example.state.json
│       │   └── Example.peak.state.json
│       └── partitions/
│           ├── Example.partition.json
│           └── Example.regions.partition.json
└── geography/
    └── map.pmtiles
```

Match the case filename to its folder. States and partitions are optional. Omit the qualifier for the default.

## Config

In [library.yml](library.yml), use folder names relative to `cases/` for favorites and collections. Map views select layers by source. Each source names a file in `geography/` or a public HTTPS tile URL.

## Publishing

Set `LIBRARY_ROOT` to the full library. Run `pnpm deploy:library --plan` to review changes to the [public library](https://library.gridkit.us/index.json), then `pnpm deploy:library` to publish. Removing a file requires `--prune` with its exact path.
