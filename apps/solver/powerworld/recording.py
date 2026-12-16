"""Plan only requested channels. Convert each time block directly to solver rows."""

from collections import defaultdict
from time import perf_counter

import numpy as np
from case import BASE
from case_data import recording_header, require
from esapp import grid as g
from esapp.commands import TSInitialize, TSRunUntilSpecifiedTime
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
        self.columns = {}
        for name, group in groups.items():
            positions, refs = zip(*group)
            indices = [[offsets[ref, field] for ref in refs] for field in channels[name]]
            self.columns[name] = positions, indices
        self.last = None

    def write(self, result, send, *, before=None):
        if not result.solved:
            reason = str(result.summary.get("ReasonNotSolved", ""))
            require(
                before is not None and reason.startswith("Paused at "), "PowerWorld did not solve the contingency."
            )
        times = result.time
        # At a pause only the pre-event row may be present. Let the next
        # inclusive read supply the post-event value at the boundary.
        delta = np.diff(times)
        require(
            len(times) and np.isfinite(times).all() and (delta >= 0).all(),
            "PowerWorld returned missing or invalid time samples.",
        )
        end = len(times) if before is None else times.searchsorted(before)
        times = times[:end]
        delta = delta[: max(0, end - 1)]
        # Adjacent windows share a boundary. Keep only the last sample at an event.
        start = 0 if self.last is None else times.searchsorted(self.last, side="right")
        require(start < len(times), "PowerWorld returned no new samples in the requested window.")
        times, values = times[start:], result.values[start:end]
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
        capacity = max(1, MAX_CELLS // max(self.width, sum(len(refs) for refs, _ in self.watches)))
        # Target about four updates per wall-clock second. Keep a window's
        # numeric transfer bounded even for very wide or very fast studies.
        size = min(4, capacity)
        events = {round(event.at * 1_000_000) for event in ctg.events}
        with pw.ts.recording(self.watches, every=every):
            pw.run(TSInitialize())
            first = 0
            while first < steps:
                started = perf_counter()
                end = min(first + size, steps)
                # Avoid interrupting integration at a scheduled discontinuity.
                while end < steps and end * period in events and end - first < capacity:
                    end += 1
                start, stop = first * period / 1_000_000, end * period / 1_000_000
                args = [stop] if first else [stop, ctg.step, False, True]
                pw.run(TSRunUntilSpecifiedTime(ctg.name, args))
                result = pw.ts.fetch(ctg.name, record=self.watches, window=(start, stop), dtype=np.float64)
                self.write(result, send, before=stop if end < steps else None)
                elapsed = max(0.001, perf_counter() - started)
                size = min(capacity, 4 * size, max(1, round((end - first) * 0.25 / elapsed)))
                first = end
        require(abs(self.last - ctg.stop) <= interval / 2, "PowerWorld did not record the requested end time.")
