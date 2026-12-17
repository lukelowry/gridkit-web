"""Read each requested quantity from the live ANDES arrays."""
import numpy as np


def reader(system, gridkit):
    def read(model, key, ids):
        device = system.models[model]
        ids = device.idx2uid(ids)
        if model == "Bus":
            v, a = device.v, device.a
            return {"Vm": lambda: v.v[ids], "Va": lambda: a.v[ids],
                    "Vr": lambda: v.v[ids] * np.cos(a.v[ids]), "Vi": lambda: v.v[ids] * np.sin(a.v[ids])}[key]
        if model == "Line" and gridkit:
            # ANDES adds what leaves each bus. GridKit reports what enters it.
            variable = device.algebs_ext[{"p1": "a1", "p2": "a2", "q1": "v1", "q2": "v2"}[key]]
            return lambda: -variable.e[ids]
        variable = device.states.get(key) or device.algebs[key]
        offset = 1 if gridkit and model == "GENROU" and key == "omega" else 0
        return lambda: variable.v[ids] - offset

    return read
