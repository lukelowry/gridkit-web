"""A solver file checked against its case. Engines schedule only what this accepts."""

from collections import namedtuple
from math import isclose, isfinite
from operator import itemgetter

from case_data import EVENTS, require

Fault = namedtuple("Fault", "bus start end z")
Switching = namedtuple("Switching", "device time closed")


class Study:
    def __init__(self, settings, buses, branches, honors=()):
        """`branches` gives each switchable device its initial status. `honors` names the options the engine applies."""
        settings = {k: v for k, v in settings.items() if k not in ("system_model_file", "state_file", "monitored_variables")}
        require("partition_file" not in settings, "Clear the partition to use this solver.")
        self.duration, self.interval = settings.pop("tmax"), settings.pop("dt_monitor", 0.01)
        events, self.dt_fixed = settings.pop("events", []), settings.get("dt_fixed", 0)
        defaults = {"dt_fixed": 0, "rel_tol": 1e-3, "abs_tol": 1e-5, "max_order": 2 if self.dt_fixed else 5,
                    "max_steps": -1, "consistent_ic_type": "ya_ydp"}
        require(not settings.keys() - defaults.keys(), "Unsupported study settings.")
        for name, default in defaults.items():
            require(name in honors or settings.get(name, default) == default, f"This solver cannot set {name}.")
        self.rel_tol, self.abs_tol = (settings.get(name, defaults[name]) for name in ("rel_tol", "abs_tol"))
        values = self.duration, self.interval, self.rel_tol, self.abs_tol
        require(all(isfinite(v) and v > 0 for v in values) and isfinite(self.dt_fixed) and self.dt_fixed >= 0
                and self.interval <= self.duration <= 1e6 * self.interval, "Unsupported study settings.")
        self.faults, self.switching = [], []
        self.read_events(events, buses, dict(branches))

    def read_events(self, events, buses, online):
        active = {}
        for event in sorted(events, key=itemgetter("time")):
            kind, time = event["type"], event["time"]
            require(kind in EVENTS and event.keys() == EVENTS[kind] | {"type", "time"}, "Unsupported event.")
            require(0 < time <= self.duration, "Event outside the simulation.")
            if "device" in event:
                device, closed = event["device"], kind == "in_service"
                require(device in online, "Only branch switching is supported.")
                require(online[device] != closed, "Branch is already in that state.")
                online[device] = closed
                self.switching.append(Switching(device, time, closed))
            elif kind == "fault_on":
                bus, z = event["bus"], complex(event["R"], event["X"])
                require(bus in buses, "Unknown fault bus.")
                require(bus not in active and z and isfinite(abs(z)), "Invalid fault.")
                active[bus] = time, z
            else:
                bus = event["bus"]
                require(bus in active and active[bus][0] < time, "Invalid fault clearing event.")
                start, z = active.pop(bus)
                self.faults.append(Fault(bus, start, time, z))
        require(not active, "Missing fault clearing event.")

    def steps(self, default):
        """The step of a fixed-step engine and how many it takes between recorded rows."""
        # Whole microseconds keep the recording clock from drifting.
        period, step = round(self.interval * 1e6), round((self.dt_fixed or default) * 1e6)
        require(step and isclose(period / 1e6, self.interval) and (not self.dt_fixed or isclose(step / 1e6, self.dt_fixed)),
                "Use whole microseconds for output and integration intervals.")
        if not self.dt_fixed:
            step = next(n for n in range(min(step, period), 0, -1) if period % n == 0)
        require(period % step == 0, "The recording interval must be a multiple of the integration step.")
        rows = self.duration / self.interval
        require(isclose(rows, round(rows)) and rows * period / step <= 1e6,
                "Use a whole number of output intervals and at most one million steps.")
        return step / 1e6, period // step
