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

Set `LIBRARY_ROOT` to the full library and `LIBRARY_URL` to its public URL. Run `pnpm deploy:library --plan` to review changes, then `pnpm deploy:library`. Removing a file requires `--prune` with its exact path.
