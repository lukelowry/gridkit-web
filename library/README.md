# Library

Set `library` in the site's `config.json` to a base URL relative to the site, an absolute HTTPS URL or `null` to disable the library. Use a directory URL without credentials, a query or a fragment.

## HTTP contract

When you open the library, the app requests `index.json` under that URL. The index lists unique relative paths and sizes in bytes. An empty library returns `{"files":[]}`.

```json
{
  "files": [
    { "path": "cases/Example/Example.case.json", "size": 12800 },
    { "path": "cases/Example/states/Example.state.json", "size": 6400 }
  ],
  "cases": {
    "favorites": ["Example"],
    "collections": { "Studies": ["Example"] }
  }
}
```

Serve each listed file with `GET` under the same base URL. The client encodes each path segment. Allow cross-origin reads when the app and library have different origins.

`cases`, `favorites` and `collections` are optional. Entries name case folders relative to `cases/` in display order. See the [index schema](../packages/library/src/catalog.ts) and [path rules](../packages/library/src/paths.ts).

## Docker Compose

A fresh clone includes IEEE39 and WECC240. Add cases here and edit [library.yml](library.yml) for favorites and collections. Run `docker compose up --build` after changes.

The local web image includes all matching cases, even those ignored by Git. Caddy serves the generated index and files at `/api/library/`. Keep this image private if your cases are private. The static ZIP contains no cases.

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

Match the case filename to its folder. Nested case folders are allowed. List the case alongside any of its inputs in the index. States and partitions are optional. Omit the qualifier for the default.
