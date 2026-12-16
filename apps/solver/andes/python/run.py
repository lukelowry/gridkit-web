import gc
import math
from contextlib import contextmanager
from tempfile import TemporaryDirectory

import andes

from case import AndesCaseReader
from case_data import load, require
from models import describe
from native import add_native
from recording import recorder


@contextmanager
def session():
    yield describe(), prepare


def schedule(system, events, duration, native):
    faults = {}
    lines = {f"Line:{idx}" if native else idx: idx for idx in system.Line.idx.v}
    online = dict(zip(system.Line.idx.v, system.Line.u.v))
    buses = list(system.Bus.idx.v)
    bus_ids = set(buses)
    for event in sorted(events, key=lambda e: e["time"]):
        time, kind = event["time"], event["type"]
        require(0 < time <= duration, "Event outside simulation")
        if kind in ("in_service", "out_of_service"):
            device = lines[event["device"]]
            require(online[device] != (kind == "in_service"),
                    "Invalid line switching event")
            online[device] = kind == "in_service"
            system.add("Toggle", model="Line", dev=device, t=time)
            continue
        bus = event["bus"]
        if native:
            require(1 <= bus <= len(buses), "Unknown fault bus")
            bus = buses[bus - 1]
        require(bus in bus_ids, "Unknown fault bus")
        if kind == "fault_on":
            require(bus not in faults and (event["R"] or event["X"]), "Invalid fault")
            faults[bus] = (time, event["R"], event["X"])
        elif kind == "fault_off":
            start, r, x = faults.pop(bus)
            require(start < time, "Invalid clearing time")
            system.add("Fault", bus=bus, tf=start, tc=time, rf=r, xf=x)
        else:
            raise ValueError("Unsupported event")
    require(not faults, "Missing fault clearing event")


def initialize(system):
    # ANDES 2.0.0 replaces ESDC2A's voltage-dependent bounds on ESDC1A
    # but leaves the limiter pointing to the inherited scalar services.
    avr = system.ESDC1A
    avr.LA_lim.lower, avr.LA_lim.upper = avr.VRL, avr.VRU
    require(system.setup() and system.PFlow.run(), "Power flow did not converge")
    tds = system.TDS
    # A saturated REECB1 starts Qerr at the pre-limiter value. Solve its
    # algebraic equation (slope -1) before testing the entire initial residual.
    tds.config.test_init = 0
    tds.init()
    if system.REECB1.n:
        q = system.REECB1.Qerr.a
        system.dae.y[q] += system.dae.g[q]
        system.vars_to_models()
        tds.fg_update(system.exist.tds, init=True)
    tds.test_ok = tds.test_init()
    require(tds.test_ok and not system.exit_code, "Invalid initial conditions")


def prepare(settings, send):
    settings = settings.copy()
    case = load(settings.pop("system_model_file"))
    state_path = settings.pop("state_file", None)
    duration, step = settings.pop("tmax"), settings.pop("dt_monitor", 0.01)
    tol, absolute = settings.pop("rel_tol", 1e-3), settings.pop("abs_tol", 1e-5)
    events = settings.pop("events", [])
    for key, default in (("max_order", 5), ("dt_fixed", 0), ("max_steps", -1), ("consistent_ic_type", "ya_ydp")):
        require(settings.pop(key, default) == default, "Unsupported integrator option")
    require(0 < duration <= 20, "ANDES studies must be longer than zero and at most 20 seconds.")
    require(not settings and 0 < step and duration / step <= 100000
            and tol > 0 and absolute > 0 and all(map(math.isfinite, (step, tol, absolute))),
            "Unsupported study")

    # Release the previous system and its cyclic references before allocating another.
    gc.collect()
    system = andes.System(no_output=True)
    native = "Bus" in case
    tds = system.TDS
    tds.config.tf, tds.config.tstep = duration, step
    tds.config.reltol, tds.config.abstol = tol, absolute
    tds.config.save_every = 0
    tds.config.no_tqdm = 1
    with TemporaryDirectory() as directory:
        if native:
            require(not state_path, "Native cases include their own operating point")
            monitors = add_native(system, case, directory)
        else:
            reader = AndesCaseReader(case, load(state_path) if state_path else {})
            reader.build(system)
            monitors = reader.monitors
        schedule(system, events, duration, native)
        initialize(system)
    header, record = recorder(system, monitors, send, not native)
    tds.streaming_step = record

    def run():
        send(header)
        record()
        require(tds.run(no_summary=True) and not system.exit_code and system.dae.t >= duration - 1e-9,
                "ANDES stopped before the requested end time.")
        record()

    return run
