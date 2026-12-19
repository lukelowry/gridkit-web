# Library

## Cases

```text
library/
├── library.yml
└── cases/
    └── Example/
        ├── Example.case.json
        ├── states/
        │   ├── Example.state.json
        │   └── Example.peak.state.json
        └── partitions/
            ├── Example.partition.json
            └── Example.regions.partition.json
```

Match the case filename to its folder. States and partitions are optional. Omit the qualifier for the default.

## Config

In [library.yml](library.yml), use folder names relative to `cases/` for favorites and collections.

## Publishing

Compose, tests and publishing use the repository's `library/` directory. Only the IEEE39 and WECC240 examples are checked in.

Run `node deploy/cloudflare/library/publish.ts --plan` from the repository root. Review the proposed SHA-256 checksums, including the generated index. The complete set must match `deploy/cloudflare/library/checksums.json` and its bucket name in `wrangler.json`.

When the library changes, extract `gridkit-web.zip` from the successful main build's `release-web` artifact into an empty `deploy/static/dist/`. Run `node deploy/cloudflare/library/publish.ts --stage` to test all cases with that build, upload a fresh bucket and verify every object. The [release tag](../deploy/gconnect/README.md#releases) rechecks the bucket before switching traffic.
