"""One exclusive esapp session. Only the worker's main thread uses PowerWorld."""

import math
import os
import warnings
from contextlib import ExitStack, contextmanager
from functools import partial

import pandas as pd
from case import PowerWorldCase
from case_data import StudyError, load, require
from esapp import NotConverged, PowerWorld, SchemaWarning
from esapp import grid as g
from esapp.commands import NewCase, TSValidate
from esapp.ts import Contingency, clear_fault, close, fault, trip
from models import describe
from recording import Recording


@contextmanager
def session():
    with PowerWorld() as pw, ExitStack() as recording_scope:
        pw.run(NewCase())
        version = pw[g.PowerWorldSession, [g.PowerWorldSession.Version]].iloc[0]["Version"]
        if pd.isna(version) or not str(version).strip():
            raise RuntimeError("PowerWorld did not report a version.")
        model = Session(pw, recording_scope)
        yield describe(str(version)), model.prepare, model


def events(case, items, stop):
    faults, opened = {}, set()
    for e in sorted(items, key=lambda e: e["time"]):
        kind, t = e["type"], e["time"]
        require(0 < t <= stop, "Event outside the simulation.")
        if kind in ("out_of_service", "in_service"):
            key = e["device"]
            require(
                e.keys() == {"device", "type", "time"} and isinstance(case.refs.get(key), g.Branch),
                "Only branch switching is supported.",
            )
            if kind == "out_of_service":
                require(key not in opened, "Branch is already open.")
                opened.add(key)
                yield trip(case.refs[key], at=t)
            else:
                require(key in opened, "Branch is already closed.")
                opened.remove(key)
                yield close(case.refs[key], at=t)
        else:
            bus = e["bus"]
            require(bus in case.buses, "Unknown fault bus.")
            if kind == "fault_on":
                require(e.keys() == {"bus", "time", "type", "R", "X"} and bus not in faults, "Invalid fault.")
                z = complex(e["R"], e["X"])
                require(math.isfinite(abs(z)), "Invalid fault impedance.")
                faults[bus] = t
                yield fault(g.Bus(bus), at=t, z=z or None)
            elif kind == "fault_off":
                require(
                    e.keys() == {"bus", "time", "type"} and bus in faults and faults.pop(bus) < t,
                    "Invalid fault clearing event.",
                )
                yield clear_fault(g.Bus(bus), at=t)
            else:
                raise StudyError("Unknown study event.")
    require(not faults, "Missing fault clearing event.")


def schedule(case, settings):
    duration, interval = settings.pop("tmax"), settings.pop("dt_monitor", 0.01)
    fixed = settings.pop("dt_fixed", 0)
    items = settings.pop("events", [])
    for name, default in (
        ("rel_tol", 1e-3),
        ("abs_tol", 1e-5),
        ("max_order", 2 if fixed else 5),
        ("max_steps", -1),
        ("consistent_ic_type", "ya_ydp"),
    ):
        require(settings.pop(name, default) == default, f"PowerWorld cannot set {name}.")
    require(
        not settings
        and all(map(math.isfinite, (interval, fixed, duration)))
        and 0 < interval <= duration
        and fixed >= 0,
        "Unsupported study settings.",
    )
    # Simulator rounds time steps to microseconds. Pick an exact divisor so
    # the recording clock cannot drift past a window boundary.
    period = round(interval * 1_000_000)
    step = round((fixed or 0.002) * 1_000_000)
    require(
        period > 0
        and math.isclose(period / 1_000_000, interval)
        and (not fixed or math.isclose(step / 1_000_000, fixed)),
        "PowerWorld requires whole microseconds for output and integration intervals.",
    )
    if not fixed:
        step = min(step, period)
        while period % step:
            step -= 1
    require(period % step == 0, "The recording interval must be a multiple of the integration step.")
    stride = period // step
    n = duration / interval
    require(
        math.isclose(n, round(n)) and n * stride <= 1000000,
        "Use a whole number of output intervals and at most one million steps.",
    )
    ctg = Contingency("Study", *events(case, items, duration), stop=duration, step=step / 1_000_000)
    return ctg, stride, interval


def write(pw, tables, *, create):
    with pw.edit_mode(), warnings.catch_warnings():
        # esapp 1.0.0 marks LineTap read-only. Simulator accepts it in edit mode.
        warnings.filterwarnings("ignore", r"Branch field\(s\) \['LineTap'\] are read-only", SchemaWarning)
        for kind, rows in tables.items():
            # Omitted fields are Simulator defaults. Never send NaN as a value.
            batches = {}
            for row in rows:
                batches.setdefault(frozenset(row), []).append(row)
            for batch in batches.values():
                frame = pd.DataFrame(batch)
                require(not frame.isna().any().any(), "Missing model parameter.")
                if create:
                    pw.create(kind, frame)
                else:
                    pw[kind] = frame


def operating_point(pw, case):
    try:
        pw.pf.solve()
    except NotConverged as error:
        raise StudyError("PowerWorld could not solve the supplied operating point.") from error
    case.verify(pw)


def validate(pw, ctg):
    pw.ts.define(ctg)
    pw.run(TSValidate())
    issues = pw[g.TSValidation, [g.TSValidation.Category, g.TSValidation.TSValidationString]]
    errors = issues[issues["Category"] == "Error"]
    if not errors.empty:
        raise StudyError("PowerWorld model validation failed. " + str(errors.iloc[0]["TSValidationString"])[:200])


def revision(path):
    # Inputs are held during preparation. Uploads replace the file atomically.
    info = os.stat(path)
    return path, info.st_ino, info.st_mtime_ns, info.st_size


class Session:
    """One resident model per exclusive Simulator process."""

    def __init__(self, pw, recording_scope):
        self.pw = pw
        self.recording_scope = recording_scope
        self.invalidate()

    def load_case(self, path):
        key = revision(path)
        if key == self.model_key:
            return
        data = load(path)
        if self.case is not None and self.case.matches(data):
            previous = self.case.monitors
            self.case.read_monitors(data)
            if self.case.monitors != previous:
                self.release_recording()
                self.recording = None
        else:
            case = PowerWorldCase(data, {})
            self.invalidate()
            self.pw.run(NewCase())
            # Make the operating point repeatable across state changes.
            self.pw[g.Sim_Solution_Options.ConvergenceTol] = 1e-5
            write(self.pw, case.network, create=True)
            write(self.pw, case.dynamics, create=True)
            options = g.Transient_Options
            self.pw[options.TSODefaultLoadModel] = "ZIP"
            self.pw[options.TSOAngleReferenceOption] = "Synchronous"
            self.case = case
        self.model_key = key

    def load_state(self, path):
        require(self.case is not None, "Load a case before selecting a state.")
        key = revision(path)
        if key == self.state_key:
            return
        try:
            changes = self.case.changes(load(path))
            if changes or self.state_key is None:
                self.validated = None
                self.release_recording()
                if changes:
                    write(self.pw, changes, create=False)
                operating_point(self.pw, self.case)
            self.state_key = key
        except Exception:
            # Never reuse a partially applied edit.
            self.invalidate()
            raise

    def release_recording(self):
        self.every = None
        self.recording_scope.close()

    def invalidate(self):
        self.case = self.model_key = self.state_key = self.recording = self.validated = None
        self.release_recording()

    def select(self, settings):
        if settings.keys() <= {"system_model_file", "state_file"}:
            self.load_case(settings["system_model_file"])
            if "state_file" in settings:
                self.load_state(settings["state_file"])
        else:
            self.configure(settings)

    def prepare(self, settings, send):
        ctg, interval = self.configure(settings)
        return partial(self.run, ctg, interval, send)

    def configure(self, settings):
        settings = settings.copy()
        require("state_file" in settings, "PowerWorld needs a GridKit operating state.")
        require("partition_file" not in settings, "Clear the partition to simulate with PowerWorld.")
        self.load_case(settings.pop("system_model_file"))
        self.load_state(settings.pop("state_file"))
        ctg, every, interval = schedule(self.case, settings)
        if self.recording is None:
            self.recording = Recording(self.case)
        if self.validated != ctg:
            # define() mutates Simulator even if the new contingency fails validation.
            self.validated = None
            validate(self.pw, ctg)
            self.validated = ctg
        if self.every != every:
            self.release_recording()
            self.recording_scope.enter_context(self.pw.ts.recording(self.recording.watches, every=every))
            self.every = every
        return ctg, interval

    def run(self, ctg, interval, send):
        try:
            return self.recording.solve(self.pw, ctg, interval, send)
        except Exception:
            self.invalidate()
            raise
