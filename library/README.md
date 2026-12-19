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

R2 holds the published cases. Git tracks the approved paths, sizes and SHA-256 hashes in [catalog.json](../deploy/cloudflare/library/catalog.json), plus the IEEE39 and WECC240 test cases.

From the repository root, pull a case before editing it. Pull checks each hash and preserves local changes. Put new cases in `library/cases/`.

```sh
node deploy/library.ts pull ACTIVSg2000
node deploy/library.ts plan ACTIVSg2000
```

Plan updates only named cases. Use `plan` alone for `library.yml` edits. Missing files stay published. Use `plan --remove Folder` for a whole case or `plan --remove cases/Folder/states/Folder.peak.state.json` for one input. Review the catalog and Worker binding together.

Sign in once with `pnpm -F deploy exec wrangler login`. From the checkout with your changes, run `node deploy/library.ts stage`. It uploads the approved files to a fresh private R2 bucket, fetching missing inputs from the public library. Rerun to resume.

After **Check** passes on `main`, run [Publish library](../.github/workflows/library.yml). It checks every file and runs each case with the released GridKit engine before switching the library Worker. Delete the old bucket once the live checks pass and no Worker uses it.
