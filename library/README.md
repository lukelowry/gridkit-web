# Library

GridKit sources, kept as JSON. A fresh clone includes IEEE39 and WECC240. Git ignores the other cases. [library.json](library.json) lists favorites and collections.

```text
library/
├── library.json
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

Match the case filename to its folder. Nested case folders are allowed. States and partitions are optional. Omit the qualifier for the default.

## HTTP library

`node library/build.ts <folder>` packs every file into a new folder, ready to serve. Each is the same document in MessagePack, which GridKit reads directly.

`index.json` holds the lists in `library.json` and each file's path and byte size before HTTP compression.

```json
{
  "files": [
    { "path": "cases/Example/Example.case.msgpack", "size": 12800 }
  ]
}
```

Set `library` in the site's `config.json` to where the folder is served: a site-relative directory, an HTTPS URL or `null` to disable the library. Serve the files as `application/msgpack`. Allow cross-origin reads when the app and library have different origins.
