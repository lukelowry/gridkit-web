# ANDES

Run `docker compose up --build` and choose **Solver → ANDES** in the case menu.

- **GridKit** — Select the default state for TwoArea, IEEE39, ACTIVSg200, ACTIVSg500, Hawaii or WECC240. Cases with `Gensal` require GridKit. For a two-bus fault, open both [example files](testdata/) together.
- **ANDES** — Open a native JSON export as `name.json` or `name.andes.json`. Select any referenced CSV or XLSX files with it. Use plain filenames and exact-time samples.

Studies support up to 20 seconds, bus faults and line switching. Clear any partition before running. Native machine speeds are per unit. GridKit speeds are deviations from nominal.
