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

Compose, tests and publishing use the repository's `library/` directory. Only the IEEE39 and WECC240 examples are checked in.

Run `node deploy/cloudflare/library/publish.ts --plan` from the repository root. Review the proposed SHA-256 checksums, including the generated index. The complete set must match `deploy/cloudflare/library/checksums.json` and its bucket name in `wrangler.json`.

After building the web app, use `node deploy/cloudflare/library/publish.ts --stage` to test all cases and upload a fresh bucket. It leaves the live library untouched. At cutover, `node deploy/cloudflare/library/publish.ts --activate` verifies the staged bytes before switching the Worker, then verifies the public library.
