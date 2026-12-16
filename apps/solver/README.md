# Solvers

**Run** starts every solver that supports the open case. Use a row in **Validation** to run one solver.

## ANDES

Open a GridKit case or an ANDES JSON export with its referenced CSV or XLSX files.
For a two-bus fault, open the [case](../../packages/solver/test/python/TwoBus.case.json) and [solver file](../../packages/solver/test/python/TwoBus.solver.json) together.

## DPsim

Runs phasor studies in the SP domain with unsaturated machines. Open the IEEE39 case and state from the library.

## PowerWorld

Requires Windows, Go, uv and PowerWorld Simulator with Automation and Transient Stability.

Add this at the top level of [compose.yaml](../../compose.yaml).

```yaml
x-host-solvers:
  PowerWorld: host.docker.internal:8090
```

Run `.\deploy\powerworld.ps1` from the repository root.
