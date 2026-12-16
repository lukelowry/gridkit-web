# Library

## Cases

Name each folder after its case. Only the `.case.json` file is required locally.
For additional states and partitions, add a label such as `peak` or `regions` after the case name.

```text
library/
├── library.yml
├── IEEE39/
│   └── IEEE39.case.json
└── WECC240/
    ├── WECC240.case.json
    ├── states/
    │   ├── WECC240.state.json
    │   ├── WECC240.peak.state.json
    │   └── WECC240.off-peak.state.json
    └── partitions/
        ├── WECC240.partition.json
        ├── WECC240.regions.partition.json
        └── WECC240.zones.partition.json
```

## Config

In [library.yml](library.yml), list case folders in display order. Both sections are optional.

```yaml
favorites:
  - WECC240
  - IEEE39

collections:
  IEEE:
    - IEEE39
```
