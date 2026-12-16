# Solvers

**Run** starts all solvers. Use a row in **Validation** to run one solver.

## ANDES

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](andes/test/TwoBus.case.json) and [solver file](andes/test/TwoBus.solver.json) together.

## PowerWorld

Requires Windows, Go, uv and PowerWorld Simulator with Automation and Transient Stability.

Add this at the top level of [compose.yaml](../../compose.yaml).

```yaml
x-host-solvers:
  PowerWorld: host.docker.internal:8090
```

Run `.\deploy\powerworld.ps1` from the repository root.
