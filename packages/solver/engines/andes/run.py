import gc
from contextlib import contextmanager
from tempfile import TemporaryDirectory

import andes

from case import AndesCase
from case_data import load, require
from models import describe
from native import add_native
from recording import reader
from rows import recorder
from study import Study


@contextmanager
def session():
    yield describe(), prepare


def schedule(system, settings, native):
    line = system.Line
    buses = dict(enumerate(system.Bus.idx.v, 1)) if native else {bus: bus for bus in system.Bus.idx.v}
    lines = {f"Line:{idx}" if native else idx: idx for idx in line.idx.v}
    study = Study(settings, buses, dict(zip(lines, map(bool, line.u.v))), {"rel_tol", "abs_tol"})
    for bus, start, end, z in study.faults:
        system.add("Fault", bus=buses[bus], tf=start, tc=end, rf=z.real, xf=z.imag)
    for device, time, _ in study.switching:
        system.add("Toggle", model="Line", dev=lines[device], t=time)
    return study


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
    case, path = load(settings["system_model_file"]), settings.get("state_file")
    # Release the previous system and its cyclic references before allocating another.
    gc.collect()
    system = andes.System(no_output=True)
    selection = settings.get("monitored_variables")
    native = "Bus" in case
    with TemporaryDirectory() as directory:
        if native:
            require(not path, "Native cases include their own operating point")
            monitors = add_native(system, case, directory, selection)
        else:
            translated = AndesCase(case, load(path) if path else {})
            translated.build(system)
            monitors = translated.monitors(selection)
        study, tds = schedule(system, settings, native), system.TDS
        tds.config.tf, tds.config.tstep = study.duration, study.interval
        tds.config.reltol, tds.config.abstol = study.rel_tol, study.abs_tol
        tds.config.save_every = 0
        tds.config.no_tqdm = 1
        initialize(system)
    record = recorder(monitors, reader(system, not native), send)
    tds.streaming_step = lambda: record(float(system.dae.t))

    def run():
        tds.streaming_step()
        require(tds.run(no_summary=True) and not system.exit_code and system.dae.t >= study.duration - 1e-9,
                "ANDES stopped before the requested end time.")
        tds.streaming_step()

    return run
