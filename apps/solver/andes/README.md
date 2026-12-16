# ANDES

Set `SOLVER=andes` in the root `.env` and run `docker compose up --build`.
Open both [test files](testdata/) together to simulate a fault on the south bus.

This solver accepts 60 Hz, 100 MVA GridKit cases with one infinite bus, ordinary buses,
equal-voltage branches and constant-impedance loads. It records bus voltages and supports
paired bus faults for studies up to 20 seconds. Other models, state files and partition
inputs remain available for inspection. Use GridKit to simulate them.
