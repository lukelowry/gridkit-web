from contextlib import contextmanager
from math import isclose
from tempfile import gettempdir

import dpsimpy
from case import DPsimCase
from case_data import load, require
from models import describe
from rows import recorder
from study import Study


@contextmanager
def session():
    # DPsim creates its log directory even with logging off.
    dpsimpy.Logger.set_log_dir(gettempdir())
    yield describe(), prepare


def prepare(settings, send):
    path = settings.get("state_file")
    case = DPsimCase(load(settings["system_model_file"]), load(path) if path else {})
    study = Study(settings, case.buses, {row["id"]: True for row in case.rows["Branch"]}, {"dt_fixed"})
    step, stride = study.steps(0.001)
    events = case.build(study, step)
    simulation = dpsimpy.Simulation("Study", dpsimpy.LogLevel.off)
    simulation.set_system(dpsimpy.SystemTopology(60, case.nodes, case.parts))
    simulation.set_domain(dpsimpy.Domain.SP)
    simulation.set_time_step(step)
    simulation.set_final_time(study.duration + step)
    for time, breaker, closed in events:
        # DPsim acts on an event at the next step.
        require(isclose(time / step, round(time / step), abs_tol=1e-6), "Put events on the integration step.")
        simulation.add_event(dpsimpy.event.SwitchEvent(time, breaker, closed))
    simulation.start()
    simulation.next()
    if path:
        case.verify()
    record = recorder(case.monitors, case.reader, send)

    def run():
        record(0)
        for n in range(1, round(study.duration / step) + 1):
            simulation.next()
            if n % stride == 0:
                record(n * step)

    return run
