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

Run `node deploy/library.ts stage` from the checkout containing the changed files. This needs `CLOUDFLARE_ACCOUNT_ID`, a Workers read token in `CLOUDFLARE_API_TOKEN` and R2 S3 credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) with bucket creation and object access. Stage copies unchanged objects in R2, uploads changed inputs and verifies the new bucket. Rerun to resume.

After **Check** passes on `main`, run [Publish library](../.github/workflows/library.yml). It checks every file and runs each case with the released GridKit engine before switching the library Worker. If the live check fails, the Worker rolls back.

After a successful switch, keep the live bucket and its immediate predecessor for rollback. Delete older library buckets after confirming neither deployment uses them.
