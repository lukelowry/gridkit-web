"""The requested channels, grouped so an engine reads each quantity once."""

from collections import defaultdict

import numpy as np
from case_data import recording_header, require


def columns(monitors):
    groups = defaultdict(list)
    for position, (model, idx, key, _) in enumerate(monitors, 1):
        groups[model, key].append((position, idx))
    header = recording_header(["t", *(name for *_, name in monitors)])
    return header, {group: tuple(map(list, zip(*entries))) for group, entries in groups.items()}


def recorder(monitors, reader, send):
    """`reader(model, key, ids)` returns a function giving the current values of one quantity."""
    header, groups = columns(monitors)
    reads = [(positions, reader(model, key, ids)) for (model, key), (positions, ids) in groups.items()]
    row, previous = np.empty(len(monitors) + 1, dtype="<f8"), None

    def record(time):
        nonlocal previous
        row[0] = time
        for positions, read in reads:
            row[positions] = read()
        require(np.isfinite(row).all(), "The solver returned non-finite samples.")
        if previous is None:
            send(header)
        # An engine can report an instant again. A change at the same time is a real
        # observation, including the far side of a fault.
        data = row.tobytes()
        if data != previous:
            send(data)
            previous = data

    return record
