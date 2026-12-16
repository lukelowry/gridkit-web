"""Resolve requested column indices once and gather samples by variable."""
from collections import defaultdict

import numpy as np


def recorder(system, monitors, send, gridkit):
    groups = defaultdict(list)
    names = ["t"]
    for model, idx, key, name in monitors:
        groups[model, key].append((len(names), idx))
        names.append(name)
    if len(names) == 1 or len(names) != len(set(names)) or any(
            "," in name or "\n" in name or "\r" in name for name in names):
        raise ValueError("Invalid recording columns")

    row = np.empty(len(names), dtype="<f8")
    reads = []
    for (model, key), entries in groups.items():
        target, ids = zip(*entries)
        device = system.models[model]
        indices = device.idx2uid(list(ids))
        if model == "Bus":
            def read(ids=indices, key=key):
                bus = system.Bus
                if key == "Va":
                    return bus.a.v[ids]
                voltage = bus.v.v[ids]
                if key == "Vm":
                    return voltage
                trig = np.cos if key == "Vr" else np.sin
                return voltage * trig(bus.a.v[ids])
        elif model == "Line" and gridkit:
            # The four terminal injections are ANDES's line equation contributions.
            variable = device.algebs_ext[{"p1": "a1", "p2": "a2", "q1": "v1", "q2": "v2"}[key]]
            def read(var=variable, ids=indices):
                return var.e[ids]
        else:
            variable = device.states.get(key) or device.algebs[key]
            offset = 1 if gridkit and model == "GENROU" and key == "omega" else 0
            def read(var=variable, ids=indices, offset=offset):
                return var.v[ids] - offset
        reads.append((np.asarray(target), read))

    header = (",".join(names) + "\n").encode("utf-8")
    previous = -1

    def record():
        nonlocal previous
        row[0] = system.dae.t
        if row[0] <= previous:
            return
        for target, read in reads:
            row[target] = read()
        if not np.isfinite(row).all():
            raise ValueError("Invalid samples")
        send(row.tobytes())
        previous = row[0]

    return header, record
