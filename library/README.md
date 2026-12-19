# Library

Keep GridKit sources here as JSON. Docker compiles them during the build and serves the result at `/api/library/`. For individual browser files, use [gconnect compile](../apps/gconnect/README.md#compile-files). Solver settings use `.solver.json`.

A fresh clone includes IEEE39 and WECC240. Add cases here and edit [library.yml](library.yml) for favorites and collections. Run `docker compose up --build` after changes.

The local web image includes all matching cases, even those ignored by Git. Keep this image private if your cases are private. The static ZIP contains no cases.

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

Match the case filename to its folder. Nested case folders are allowed. States and partitions are optional. Omit the qualifier for the default.

## HTTP library

```sh
gconnect compile -o dist/library library
```

Choose a new output directory. Serve its contents under the `library` URL in the site's `config.json`. Use a site-relative directory, an HTTPS URL or `null` to disable the library. Allow cross-origin reads when the app and library have different origins.

`index.json` lists paths and byte sizes before HTTP compression. The compiler copies favorites and collections from `library.yml`.

```json
{
  "files": [
    { "path": "cases/Example/Example.case.msgpack", "size": 12800, "indexSize": 2030 }
  ]
}
```

Each case, state and partition has two files. Serve both as `application/msgpack`.

- `Example.case.msgpack` holds the native GridKit input.
- `Example.case.index.msgpack` holds its digest and precomputed data for the browser.

Publish the entire output together. The browser combines each pair into the same portable file that `gconnect compile` produces for individual inputs. Only the native bytes go to the solver.
