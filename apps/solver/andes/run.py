import json
import os
import sys

import andes
import numpy as np


def run(job):
    system = andes.System(no_output=True)
    for model in job["Models"]:
        system.add(model["Name"], **model["Params"])
    if not system.setup() or not system.PFlow.run():
        raise RuntimeError("Power flow failed")

    bus, tds = system.Bus, system.TDS
    tds.config.tf = job["Duration"]
    tds.config.tstep = job["Step"]
    tds.config.reltol = job["RelTol"]
    tds.config.abstol = job["AbsTol"]
    tds.config.save_every = 0
    tds.config.no_tqdm = 1
    names = ["t"]
    columns = {}
    for field, numbers in job["Columns"].items():
        start = len(names)
        names.extend(f"Bus_{n}_{field}" for n in numbers)
        columns[field] = (slice(start, len(names)), bus.idx2uid(numbers))

    row = np.empty(len(names), dtype="<f8")
    with os.fdopen(3, "wb") as stream:
        stream.write((",".join(names) + "\n").encode("ascii"))

        # ANDES calls streaming_step after each converged step, before switching.
        def record():
            row[0] = system.dae.t
            for field, (target, indices) in columns.items():
                if field == "Vm":
                    row[target] = bus.v.v[indices]
                elif field == "Va":
                    row[target] = bus.a.v[indices]
                else:
                    trig = np.cos if field == "Vr" else np.sin
                    row[target] = bus.v.v[indices] * trig(bus.a.v[indices])
            if not np.isfinite(row).all():
                raise ValueError("Invalid bus samples")
            stream.write(row)
            if row[0] == 0:
                stream.flush()

        tds.streaming_step = record
        if not tds.run(no_summary=True):
            raise RuntimeError("Time-domain simulation failed")


with open(sys.argv[1], encoding="utf-8") as source:
    run(json.load(source))
