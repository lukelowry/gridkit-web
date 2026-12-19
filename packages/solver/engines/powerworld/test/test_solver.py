import json
import os
from contextlib import ExitStack, nullcontext
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from case import PowerWorldCase, branch, dynamic, load
from case_data import StudyError
from esapp import PowerWorld
from esapp import grid as g
from esapp.testing import FakeSimAuto
from models import describe, devices
from recording import Recording
from run import Session, revision, schedule, session, write

cases = Path(__file__).resolve().parents[5] / "library" / "cases"


def files(name):
    folder = cases / name
    return {
        "system_model_file": str(folder / f"{name}.case.json"),
        "state_file": str(folder / "states" / f"{name}.state.json"),
    }


def read(name):
    paths = files(name)
    return [json.loads(Path(p).read_bytes()) for p in paths.values()]


def test_metadata_uses_the_same_models_as_translation():
    config = describe("24")["formats"]["gridkit"]
    assert {m["class"] for m in config["models"]} == devices.keys()
    assert not config["native"] and config["states"] and not config["partitions"]
    assert config["caseEncoding"] == "json"
    assert config["positiveBusNumbers"] and config["synchronousReference"]
    assert {"Regca", "Reecb", "Repca"} <= devices.keys()


def test_branch_uses_native_tap_and_phase():
    row = {"ports": {"bus1": 1, "bus2": 2}, "params": {"R": 0.1, "X": 0.4, "G": 0.01, "B": 0.05}}
    data = branch(row, {"tap": 1.043, "phase": 0.05}, "1")
    assert data["LineTap"] == 1.043
    assert data["LinePhase"] == pytest.approx(np.degrees(0.05))
    assert (data["LineR"], data["LineX"], data["LineG"], data["LineC"]) == (0.1, 0.4, 0.01, 0.05)


def test_renewable_controls_share_the_machine_id():
    case = PowerWorldCase(*read("WECC240"))
    for name in ("Reecb", "Repca"):
        model = devices[name].model
        for row, target in zip(case.rows[name], case.dynamics[model], strict=True):
            unit = case.refs[case.converter(row)["id"]]
            assert (target["BusNum"], target["GenID"]) == unit.key


def test_gridkit_state_with_terminal_currents_and_control_signals():
    model, state = read("WECC240")
    case = PowerWorldCase(model, {})
    assert case.changes(state)
    fields = {
        "Branch": dict(ir1=0.2, ii1=-0.3, ir2=-0.2, ii2=0.3, in_service=True),
        "Genrou": dict(in_service=True, speed=0, pmech=1.2, efd=1.1),
        "Tgov1": dict(pmech=1.2, speed=0, pref=1.2),
        "SexsPti": dict(efd=1.1, vs=0, vuel=0, voel=0, vref=1.01),
        "Reecb": dict(pfaref=0, pref=1, iqcmd=0, ipcmd=1),
        "Repca": dict(freq=1, vref=1, pref=1, qref=0, freqref=1),
    }
    for kind, values in fields.items():
        device = case.rows[kind][0]["id"]
        state["devices"].setdefault(device, {}).update(values)
    assert not case.changes(state)


@pytest.mark.parametrize(("field", "value", "error"), [
    ("pref", 1, "unsupported state field pref"),
    ("ir1", float("nan"), "invalid state value for ir1"),
    ("ii2", True, "invalid state value for ii2"),
    ("in_service", 1, "must be a boolean"),
    ("in_service", False, "out of service"),
])
def test_rejects_invalid_branch_state_with_device_name(field, value, error):
    model, state = read("IEEE39")
    case = PowerWorldCase(model, state)
    device = case.rows["Branch"][0]["id"]
    state["devices"].setdefault(device, {})[field] = value
    with pytest.raises(StudyError, match=f"Branch {device}: .*{error}"):
        case.changes(state)


def test_converter_keeps_source_fields_out_of_powerworld():
    spec = devices["Regca"]
    params = dict.fromkeys(spec.names, 1.0)
    row = {"class": "Regca", "params": params}
    unit = g.Gen(1, "1")
    translated = dynamic(row, row, unit)
    for key in ("Qmin", "Khv", "Xe"):
        del params[key]
    assert dynamic(row, row, unit) == translated
    assert not {"TSQmin", "TSKhv", "TSXe"} & translated.keys()


@pytest.mark.parametrize("name", ["Ieeet1", "Esdc1a"])
@pytest.mark.parametrize("value", [0.0, 0.0004])
def test_exciter_time_constants_are_passed_to_simulator_unchanged(name, value):
    spec = devices[name]
    fields = {**spec.targets}
    row = {"class": name, "params": dict.fromkeys(fields, value)}
    translated = dynamic(row, row, g.Gen(1, "1"))
    for key, field in fields.items():
        if key.startswith("T"):
            assert translated[field] == value


def test_zip_reconstructs_the_given_demand():
    row = {"class": "LoadZIP", "ports": {"bus": 1}, "params": {"alphaI": 0.3, "alphaP": 0.4}}
    voltage = 0.95 + 0.05j
    state = {"ir": -0.5, "ii": 0.25}
    data = load(row, voltage, state, "1")
    s = sum(complex(data[f"Load{k}MW"], data[f"Load{k}MVR"]) * abs(voltage) ** i for i, k in enumerate("SIZ"))
    assert s == pytest.approx(-100 * voltage * complex(-0.5, -0.25))


def test_only_the_reference_can_balance_the_network():
    import pandas as pd

    case = PowerWorldCase(*read("IEEE39"))
    fake = FakeSimAuto()
    fake.add(g.Bus, pd.DataFrame(case.network[g.Bus]))
    units = pd.DataFrame(case.network[g.Gen]).rename(
        columns={"GenMWSetPoint": "GenMW", "GenMvrSetPoint": "GenMVR"}
    )
    ref = (units.BusNum == case.reference[0]) & (units.GenID == case.reference[1])
    units.loc[ref, "GenMW"] += 0.001 * units.loc[ref, "GenMVABase"]
    with PowerWorld(transport=fake) as pw:
        fake.add(g.Gen, units)
        case.verify(pw)
        units.loc[~ref, "GenMW"] += 10
        fake.add(g.Gen, units)
        with pytest.raises(StudyError, match="injections"):
            case.verify(pw)


def test_rejects_mismatched_control_even_on_shared_bus():
    case, state = read("IEEE39")
    machines = [d for d in case["devices"] if d["class"] == "Genrou"]
    owner, other = machines[:2]
    other["ports"]["bus"] = owner["ports"]["bus"]
    avr = next(d for d in case["devices"] if d["class"] == "Esdc1a" and d["ports"]["efd"] == other["ports"]["efd"])
    avr["ports"]["bus"] = owner["ports"]["bus"]
    parsed = PowerWorldCase(case, state)
    assert parsed.refs[owner["id"]] != parsed.refs[other["id"]]
    avr["ports"]["speed"] = owner["ports"]["speed"]
    with pytest.raises(StudyError, match="Exciter"):
        PowerWorldCase(case, state)


def test_no_substitution_and_no_dropped_options():
    case, state = read("IEEE39")
    parsed = PowerWorldCase(case, state)
    ctg, every, interval = schedule(parsed, {"tmax": 10})
    assert ctg.step == 0.002 and every == 5 and ctg.step * every == interval
    ctg, every, interval = schedule(parsed, {"tmax": 10, "dt_monitor": 0.005})
    assert ctg.step == 0.00125 and every == 4 and ctg.step * every == interval
    with pytest.raises(StudyError, match="microseconds"):
        schedule(parsed, {"tmax": 1, "dt_fixed": 0.0000001, "max_order": 2})
    with pytest.raises(StudyError, match="multiple"):
        schedule(parsed, {"tmax": 1, "dt_fixed": 0.003, "max_order": 2})
    with pytest.raises(StudyError, match="clearing"):
        schedule(parsed, {"tmax": 1, "events": [{"type": "fault_on", "bus": 2, "time": 0.1, "R": 0, "X": 0.05}]})
    with pytest.raises(StudyError, match="partition"):
        schedule(parsed, {"tmax": 1, "partition_file": "unused"})
    case["devices"][0]["class"] = "UnsupportedMachine"
    with pytest.raises(StudyError, match="UnsupportedMachine"):
        PowerWorldCase(case, state)


def test_new_selection_replaces_only_the_watches(monkeypatch):
    watches, validated = [], []

    def watch(fields, every):
        watches.append((fields, every))
        return nullcontext()

    monkeypatch.setattr("run.validate", lambda pw, ctg: validated.append(ctg))
    with ExitStack() as scope:
        solver = Session(SimpleNamespace(ts=SimpleNamespace(recording=watch)), scope)
        inputs = files("IEEE39")
        solver.case = PowerWorldCase(*read("IEEE39"))
        solver.model_key = revision(inputs["system_model_file"])
        solver.state_key = revision(inputs["state_file"])
        first = {**inputs, "tmax": 1, "monitored_variables": {"Bus": {"1": ["Vm"]}}}
        solver.warm(first)
        solver.warm(first)
        assert solver.recording.header == b"t,Bus_1_Vm\n"
        assert len(watches) == len(validated) == 1
        solver.warm({**first, "monitored_variables": {"Bus": {"2": ["Va"]}}})
        assert solver.recording.header == b"t,Bus_2_Va\n"
        assert len(watches) == 2 and len(validated) == 1


def test_failed_study_and_invalid_times():
    case = PowerWorldCase(*read("IEEE39"))
    rec = Recording(case, case.monitors({"Bus": {"*": ["Vm"]}}))
    with pytest.raises(StudyError, match="did not solve"):
        rec.write(SimpleNamespace(solved=False, summary={}), bytes)
    with pytest.raises(StudyError, match="invalid time"):
        rec.write(SimpleNamespace(solved=True, time=np.array([0.0, 0.1, 0.05])), bytes)


@pytest.fixture
def transient():
    fake = FakeSimAuto()
    fake.add(
        g.Transient_Options,
        {
            "TSStoreResultsInRAM": ["YES"],
            "TSOSaveResultsTimeStepsPerSave": [1],
            "TSOSaveResultsForOpenDevices": ["YES"],
        },
    )
    return fake


@pytest.mark.parametrize("steps, batches", [(100, [101]), (1000, [101] + [100] * 9)])
def test_streams_bounded_batches_without_losing_samples(transient, steps, batches):
    case = SimpleNamespace(buses={1: 1}, rows={"Branch": []})
    ctg, every, interval = schedule(case, {"tmax": steps / 100, "dt_fixed": 0.01})
    times = [i / 100 for i in range(steps + 1)]
    transient.add(g.Bus, {"BusNum": [1]})
    solves = []

    def dynamics(name, elements):
        solves.append(name)
        return times, {(g.Bus(1), "TSBusVPU"): times}

    transient.dynamics = dynamics
    parts = []
    with PowerWorld(transport=transient) as pw:
        pw.ts.define(ctg)
        transient.tables["TSContingency"]["TSTimeInSeconds"] = 0.125
        rec = Recording(case, [("Bus", 1, "Vm", "Bus_1_Vm")])
        rec.capacity = 100
        with pw.ts.recording(rec.watches, every=every):
            assert rec.solve(pw, ctg, interval, lambda data: parts.append(bytes(data))) == 0.125
    assert solves == ["Study"]
    rows = [np.frombuffer(part, dtype="<f8").reshape(-1, 2) for part in parts[1:]]
    assert [len(batch) for batch in rows] == batches
    np.testing.assert_allclose(np.vstack(rows), np.column_stack((times, times)))


@pytest.mark.parametrize("split", [False, True])
def test_esapp_recording_and_events(transient, monkeypatch, split):
    case = PowerWorldCase(*read("IEEE39"))
    key = case.rows["Branch"][0]["id"]
    monitors = case.monitors({"Bus": {"1": ["Vr", "Vi"]}, "Branch": {key: ["p1"]},
                              "Genrou": {case.rows["Genrou"][0]["id"]: ["omega", "delta"]}})
    sequence = [
        {"type": "fault_on", "bus": 1, "time": 0.01, "R": 0, "X": 0.02},
        {"type": "fault_off", "bus": 1, "time": 0.02},
        {"type": "out_of_service", "device": key, "time": 0.02},
        {"type": "in_service", "device": key, "time": 0.03},
    ]
    ctg, every, interval = schedule(case, {"tmax": 0.04, "dt_fixed": 0.01, "events": sequence})
    if split:
        # Force two transfers with a switching event at their common boundary.
        monkeypatch.setattr("recording.MAX_CELLS", 3 * (len(monitors) + 1))
    rec = Recording(case, monitors)

    def dynamics(name, elements):
        assert name == "Study" and len(elements) == 4
        signals = {}
        for refs, field in rec.watches:
            for ref in refs:
                signals[ref, str(field)] = {
                    "TSGenW": [1.0, 1.0, 1.01, 1.0, 1.0, 1.0],
                    "TSGenDelta": [90.0] * 6,
                    "TSBusRad": [0.0] * 6,
                    "TSBusVPU": [1.0, 1.0, 0.5, 1.0, 1.0, 1.0],
                    "TSACLineFromP": [250.0] * 6,
                }[str(field)]
        return [0, 0.01, 0.01, 0.02, 0.03, 0.04], signals

    transient.dynamics = dynamics
    output = bytearray()
    with PowerWorld(transport=transient) as pw:
        write(pw, case.network, create=True)
        write(pw, case.dynamics, create=True)
        pw.ts.define(ctg)
        transient.tables["TSContingency"]["TSTimeInSeconds"] = 0.0
        if split:
            fetch = pw.ts.fetch

            windows = iter([(0, 0.02), (0.015, ctg.stop)])

            def check_window(self, *args, **kwargs):
                assert kwargs["window"] == pytest.approx(next(windows))
                return fetch(*args, **kwargs)

            monkeypatch.setattr(type(pw.ts), "fetch", check_window)
        with pw.ts.recording(rec.watches, every=every):
            assert rec.solve(pw, ctg, interval, output.extend) == 0.0
    header, raw = output.split(b"\n", 1)
    labels = header.decode().split(",")
    values = np.frombuffer(raw, dtype="<f8").reshape(-1, len(labels))
    assert values[:, 0] == pytest.approx([0, 0.01, 0.01, 0.02, 0.03, 0.04])
    assert values[1:3, labels.index("Bus_1_Vr")] == pytest.approx([1.0, 0.5])
    assert values[2, next(i for i, k in enumerate(labels) if k.endswith("_omega"))] == pytest.approx(0.01)
    assert values[1, next(i for i, k in enumerate(labels) if k.endswith("_delta"))] == pytest.approx(np.pi / 2)
    assert values[0, next(i for i, k in enumerate(labels) if k.endswith("_p1"))] == pytest.approx(-2.5)


@pytest.mark.skipif(
    os.environ.get("POWERWORLD_LIVE") != "1", reason="Needs licensed Simulator with Transient Stability"
)
def test_live_library_in_one_session():
    with session() as (metadata, start, solver):
        assert metadata["engine"]["PowerWorld"]
        studies = sorted(cases.glob("*/*.case.json"))
        assert studies
        for path in studies:
            name = path.parent.name
            output = bytearray()
            settings = dict(**files(name), tmax=0.05, dt_monitor=0.01, monitored_variables={"Bus": {"*": ["Vm"]}})
            rows = json.loads(path.read_bytes())["devices"]
            if any(row["class"] == "Ieeet1" and row["params"]["Te"] == 0 for row in rows):
                # Simulator forbids zero Te. The case must be refused, not changed.
                with pytest.raises(StudyError, match="Te > 0"):
                    solver.load_case(settings["system_model_file"])
                continue
            solver.load_case(settings["system_model_file"])
            model = solver.case
            solver.load_state(settings["state_file"])
            start(settings, output.extend)()
            assert solver.case is model
            names, raw = output.split(b"\n", 1)
            labels = names.decode().split(",")
            x = np.frombuffer(raw, dtype="<f8").reshape(-1, len(labels))
            assert x[0, 0] == pytest.approx(0) and abs(x[-1, 0] - settings["tmax"]) < 0.005, name
            assert np.all(np.diff(x[:, 0]) > 0) and np.isfinite(x).all()


@pytest.mark.skipif(os.environ.get("POWERWORLD_LIVE") != "1", reason="Needs licensed Simulator")
def test_preparation_reuse_and_streaming(tmp_path):
    from cmath import exp

    inputs = files("IEEE39")
    _, state = read("IEEE39")
    inputs["monitored_variables"] = {"Bus": {"7": ["Vr", "Vi"]}}
    with session() as (_, prepare, solver):
        with pytest.raises(StudyError, match="Load a case"):
            solver.load_state(inputs["state_file"])
        solver.load_case(inputs["system_model_file"])
        model = solver.case

        def simulate(selected):
            solver.load_state(selected["state_file"])
            parts = []
            settings = dict(
                **selected,
                tmax=0.25,
                events=[
                    {"type": "fault_on", "time": 0.05, "bus": 7, "R": 0, "X": 0.02},
                    {"type": "fault_off", "time": 0.10, "bus": 7},
                ],
            )
            seconds = prepare(settings, lambda data: parts.append(bytes(data)))()
            timing = solver.pw[g.TSContingency("Study"), [g.TSContingency.TSTimeInSeconds]]
            assert seconds == timing.iloc[0]["TSTimeInSeconds"]
            assert solver.case is model
            assert len(parts) == (6 if solver.recording.capacity == 5 else 2)
            labels = parts[0].decode().strip().split(",")
            rows = np.frombuffer(b"".join(parts[1:]), dtype="<f8").reshape(-1, len(labels))
            assert rows[:, 0] == pytest.approx(np.sort(np.r_[np.arange(26), 5, 10]) / 100)
            vm = np.hypot(rows[:, labels.index("Bus_7_Vr")], rows[:, labels.index("Bus_7_Vi")])
            assert vm.min() < 0.9 * vm[0]
            return rows

        baseline = simulate(inputs)
        # Both application and clearing of the fault are on transfer boundaries.
        solver.recording.capacity = 5
        np.testing.assert_array_equal(simulate(inputs), baseline)
        # A uniform rotation changes the state, preserving relative bus angles and power.
        for fields, real, imag in ((state["buses"], "Vr", "Vi"), (state["devices"], "ir", "ii")):
            for item in fields.values():
                if real in item and imag in item:
                    v = complex(item[real], item[imag]) * exp(0.005j)
                    item[real], item[imag] = v.real, v.imag
        alternate = tmp_path / "alternate.state.json"
        alternate.write_text(json.dumps(state))
        changed = simulate({**inputs, "state_file": str(alternate)})
        assert not np.allclose(baseline, changed)
        np.testing.assert_allclose(simulate(inputs), baseline, atol=1e-5)
        previous = solver.recording
        solver.warm({**inputs, "tmax": 0.25, "monitored_variables": {"Bus": {"7": ["Vm"]}}})
        assert solver.case is model and solver.recording is not previous
        assert solver.recording.header == b"t,Bus_7_Vm\n"

@pytest.mark.skipif(os.environ.get("POWERWORLD_LIVE") != "1", reason="Needs licensed Simulator")
def test_resident_session(monkeypatch):
    import run

    with session() as (_, prepare, solver):
        counts = [0, 0, 0]
        ts = type(solver.pw.ts)
        original = run.validate
        watch = ts.recording
        invoke = PowerWorld.run

        def validate(pw, ctg):
            counts[0] += 1
            original(pw, ctg)

        def record(self, *args, **kwargs):
            counts[1] += 1
            return watch(self, *args, **kwargs)

        def call(self, cmd, *args, **kwargs):
            if str(cmd) == "TSSolve":
                counts[2] += 1
            return invoke(self, cmd, *args, **kwargs)

        monkeypatch.setattr(run, "validate", validate)
        monkeypatch.setattr(ts, "recording", record)
        monkeypatch.setattr(PowerWorld, "run", call)

        def simulate(**changes):
            output = bytearray()
            settings = {**inputs, **changes}
            assert prepare(settings, output.extend)() >= 0
            return output

        inputs = {**files("IEEE39"), "tmax": 0.2, "monitored_variables": {"Bus": {"*": ["Vm"]}}}
        solver.warm(inputs)
        assert counts == [1, 1, 0]
        baseline = simulate()
        assert simulate() == baseline
        assert counts == [1, 1, 2]
        fault = [
            {"type": "fault_on", "time": 0.05, "bus": 7, "R": 0, "X": 0.02},
            {"type": "fault_off", "time": 0.10, "bus": 7},
        ]
        faulted = simulate(events=fault)
        assert faulted != baseline and simulate(events=fault) == faulted
        assert counts == [2, 1, 4]
        alternate = simulate(events=fault, dt_monitor=0.02)
        assert alternate != faulted and simulate(events=fault, dt_monitor=0.02) == alternate
        assert counts == [2, 2, 6]
        assert simulate() == baseline
        assert counts == [3, 3, 7]
        assert simulate(tmax=0.1) != baseline
        assert counts == [4, 3, 8]

        def reject(pw, ctg):
            original(pw, ctg)
            raise StudyError("rejected after defining")

        monkeypatch.setattr(run, "validate", reject)
        with pytest.raises(StudyError, match="rejected after defining"):
            simulate()
        monkeypatch.setattr(run, "validate", validate)
        assert simulate(tmax=0.1) != baseline
        assert counts == [5, 3, 9]
