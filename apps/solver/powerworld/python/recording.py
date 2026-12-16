"""Plan only requested channels. Convert each time block directly to solver rows."""

from collections import defaultdict

import numpy as np
from case import BASE
from case_data import recording_header, require
from esapp import grid as g
from esapp.ts import TS

# Match the per-transfer budget of esapp. Wider studies use multiple time windows.
MAX_CELLS = 1 << 20

channels = {
    "Vm": (TS.Bus.VPU,),
    "Va": (TS.Bus.Rad,),
    "Vr": (TS.Bus.VPU, TS.Bus.Rad),
    "Vi": (TS.Bus.VPU, TS.Bus.Rad),
    "delta": (TS.Gen.Delta,),
    "omega": (TS.Gen.W,),
    "p1": (TS.Branch.FromP,),
    "q1": (TS.Branch.FromQ,),
    "p2": (TS.Branch.ToP,),
    "q2": (TS.Branch.ToQ,),
}


class Recording:
    def __init__(self, case):
        names, groups, watches = ["t"], defaultdict(list), defaultdict(dict)
        for model, key, channel, name in case.monitors:
            ref = g.Bus(key) if model == "Bus" else case.refs[key]
            groups[channel].append((len(names), ref))
            names.append(name)
            for field in channels[channel]:
                watches[field][ref] = None
        self.header = recording_header(names)
        self.width = len(names)
        self.watches = [(list(refs), field) for field, refs in watches.items()]
        # esapp returns fields and their references in request order.
        pairs = ((ref, field) for refs, field in self.watches for ref in refs)
        offsets = {pair: i for i, pair in enumerate(pairs)}
        # Allow for time and the shared endpoint of two inclusive windows.
        self.capacity = max(1, MAX_CELLS // max(self.width, len(offsets) + 1) - 1)
        self.columns = {}
        for name, group in groups.items():
            positions, refs = zip(*group)
            indices = [[offsets[ref, field] for ref in refs] for field in channels[name]]
            self.columns[name] = positions, indices
        self.last = None

    def write(self, result, send):
        require(result.solved, "PowerWorld did not solve the contingency.")
        times = result.time
        delta = np.diff(times)
        require(
            len(times) and np.isfinite(times).all() and (delta >= 0).all(),
            "PowerWorld returned missing or invalid time samples.",
        )
        # Adjacent windows share a boundary. Keep only the last sample at an event.
        require(self.last is None or times[0] <= self.last, "PowerWorld skipped a transfer boundary.")
        start = 0 if self.last is None else times.searchsorted(self.last, side="right")
        require(start < len(times), "PowerWorld returned no new samples in the requested window.")
        times, values = times[start:], result.values[start:]
        if (delta[start:] == 0).any():
            take = np.r_[delta[start:] > 0, True]
            times, values = times[take], values[take]
        out = np.empty((len(times), self.width), dtype="<f8")
        out[:, 0] = times
        for name, (positions, indices) in self.columns.items():
            v = values[:, indices[0]]
            if name in ("Vr", "Vi"):
                angle = values[:, indices[1]]
                v *= np.cos(angle) if name == "Vr" else np.sin(angle)
            elif name == "omega":
                if self.last is None:
                    require(np.allclose(v[0], 1, atol=1e-4), "Unexpected initial rotor speed or speed units.")
                v -= 1.0
            elif name == "delta":
                np.deg2rad(v, out=v)
            elif name in ("p1", "p2", "q1", "q2"):
                v /= BASE
            out[:, positions] = v
        require(np.isfinite(out).all(), "PowerWorld returned non-finite samples.")
        if self.last is None:
            require(abs(times[0]) <= 1e-7, "PowerWorld omitted the initial sample.")
        self.last = times[-1]
        send(memoryview(out).cast("B"))

    def solve(self, pw, ctg, every, interval, send):
        self.last = None
        send(self.header)
        steps = round(ctg.stop / interval)
        period = round(interval * 1_000_000)
        # Solve once without pausing integration for transfers. Keep the results
        # in Simulator so wide recordings can be fetched in bounded windows.
        end = min(steps, self.capacity)
        result = pw.ts.solve(
            ctg.name, record=self.watches, every=every, keep=True, dtype=np.float64,
            window=(0, end * period / 1_000_000),
        )
        self.write(result, send)
        seconds = float(result.summary["TSTimeInSeconds"])
        del result
        require(np.isfinite(seconds) and seconds >= 0, "PowerWorld returned an invalid solution time.")
        while end < steps:
            start = end
            end = min(steps, start + self.capacity)
            # Simulator shifts values by one row when a read starts exactly
            # on a duplicated event time. Start between integration steps.
            window = (start * period / 1_000_000 - ctg.step / 2, end * period / 1_000_000)
            self.write(pw.ts.fetch(ctg.name, record=self.watches, window=window, dtype=np.float64), send)
        require(abs(self.last - ctg.stop) <= interval / 2, "PowerWorld did not record the requested end time.")
        return seconds
