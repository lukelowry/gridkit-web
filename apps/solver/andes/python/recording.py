"""Resolve requested column indices once and gather samples by variable."""
from collections import defaultdict

import numpy as np
from case_data import recording_header, require


def recorder(system, monitors, send, gridkit):
    groups = defaultdict(list)
    names = ["t"]
    for model, idx, key, name in monitors:
        groups[model, key].append((len(names), idx))
        names.append(name)
    header = recording_header(names)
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

    previous = None

    def record():
        nonlocal previous
        row[0] = system.dae.t
        for target, read in reads:
            row[target] = read()
        require(np.isfinite(row).all(), "ANDES returned non-finite samples.")
        # ANDES can call back again at initialization and completion. A change
        # at the same time is a real observation, including the far side of a fault.
        data = row.tobytes()
        if data != previous:
            send(data)
            previous = data

    return header, record
