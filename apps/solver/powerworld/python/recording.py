"""Plan only requested channels. Convert each time block directly to solver rows."""

from collections import defaultdict

import numpy as np
from case import BASE
from case_data import require
from esapp import grid as g
from esapp.ts import TS
from rows import columns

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
        self.header, groups = columns(case.monitors)
        self.width, watches = len(case.monitors) + 1, defaultdict(dict)
        groups = [(channel, positions, [g.Bus(key) if model == "Bus" else case.refs[key] for key in keys])
                  for (model, channel), (positions, keys) in groups.items()]
        for channel, _, refs in groups:
            for field in channels[channel]:
                watches[field].update(dict.fromkeys(refs))
        self.watches = [(list(refs), field) for field, refs in watches.items()]
        # esapp returns fields and their references in request order.
        pairs = ((ref, field) for refs, field in self.watches for ref in refs)
        offsets = {pair: i for i, pair in enumerate(pairs)}
        # Allow for time and the shared endpoint of two inclusive windows.
        self.capacity = max(1, MAX_CELLS // max(self.width, len(offsets) + 1) - 1)
        self.columns = [(channel, positions, [[offsets[ref, field] for ref in refs] for field in channels[channel]])
                        for channel, positions, refs in groups]
        self.last = None
        self.boundary_rows = 0

    def write(self, result, send):
        require(result.solved, "PowerWorld did not solve the contingency.")
        times = result.time
        delta = np.diff(times)
        require(
            len(times) and np.isfinite(times).all() and (delta >= 0).all(),
            "PowerWorld returned missing or invalid time samples.",
        )
        # Inclusive fetch windows overlap. Skip only the rows already sent, preserving
        # the ordered states before and after switching at the same instant.
        if self.last is not None:
            first = times.searchsorted(self.last)
            start = first + self.boundary_rows
            require(start <= len(times) and times[start - 1] == self.last, "PowerWorld skipped a transfer boundary.")
        else:
            start = 0
        require(start < len(times), "PowerWorld returned no new samples in the requested window.")
        self.boundary_rows = len(times) - times.searchsorted(times[-1])
        times, values = times[start:], result.values[start:]
        out = np.empty((len(times), self.width), dtype="<f8")
        out[:, 0] = times
        for name, positions, indices in self.columns:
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
                # Simulator counts power leaving the bus. GridKit counts power entering it.
                v /= -BASE
            out[:, positions] = v
        require(np.isfinite(out).all(), "PowerWorld returned non-finite samples.")
        if self.last is None:
            require(abs(times[0]) <= 1e-7, "PowerWorld omitted the initial sample.")
        self.last = times[-1]
        send(memoryview(out).cast("B"))

    def solve(self, pw, ctg, interval, send):
        self.last = None
        send(self.header)
        steps = round(ctg.stop / interval)
        period = round(interval * 1_000_000)
        pw.run("TSSolve", ctg.name)
        seconds = None
        for start in range(0, steps, self.capacity):
            end = min(steps, start + self.capacity)
            # Start between integration steps to preserve duplicated event boundaries.
            lo = start * period / 1_000_000 - ctg.step / 2 if start else 0
            result = pw.ts.fetch(
                ctg.name, record=self.watches, window=(lo, end * period / 1_000_000), dtype=np.float64
            )
            self.write(result, send)
            if start == 0:
                seconds = float(result.summary["TSTimeInSeconds"])
                require(np.isfinite(seconds) and seconds >= 0, "PowerWorld returned an invalid solution time.")
            del result
        require(abs(self.last - ctg.stop) <= interval / 2, "PowerWorld did not record the requested end time.")
        return seconds
