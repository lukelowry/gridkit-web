"""GridKit topology, signal ownership and operating point for Python solvers."""

import json
from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property
from math import isfinite
from pathlib import Path


class StudyError(ValueError):
    """Only use for messages that may be sent to the client."""


def require(condition, message):
    if not condition:
        raise StudyError(message)


def load(path):
    with open(path, encoding="utf-8") as source:
        return json.load(source)


def recording_header(names):
    require(
        len(names) > 1
        and len(set(names)) == len(names)
        and all(not set(name).intersection(",\r\n") for name in names),
        "Invalid or missing monitors.",
    )
    return (",".join(names) + "\n").encode("utf-8")


def power(voltage, initial):
    # GridKit state currents are injections on the system base.
    return voltage * complex(initial["ir"], -initial["ii"])


# The study events every Python solver accepts, with the fields each one carries.
EVENTS = {"fault_on": {"bus", "R", "X"}, "fault_off": {"bus"}, "in_service": {"device"}, "out_of_service": {"device"}}

# GridKit records initial values and signal ports. Each adapter consumes the
# subset in Device.state and initializes the other signals from the network.
STATE_FIELDS = load(Path(__file__).with_name("state-fields.json"))


def pairs(text):
    return {item[0]: item[-1] for item in (word.split("=") for word in text.split())}


@dataclass(frozen=True)
class Device:
    """One GridKit class in an engine's terms.

    `fields` are engine inputs, renamed after "=". `reads` are inputs the translator uses itself.
    `only` lists inputs the engine cannot vary, with the one value it represents. `positive` lists inputs it
    needs above zero.
    """

    model: str | type
    fields: str = ""
    buses: str = ""
    inputs: str = ""
    outputs: str = ""
    state: str = ""
    monitors: str = ""
    reads: str = ""
    only: str = ""
    positive: str = ""

    @cached_property
    def targets(self):
        return pairs(self.fields)

    @cached_property
    def limits(self):
        return {name: float(value) for name, value in pairs(self.only).items()}

    @cached_property
    def names(self):
        return [*self.targets, *self.reads.split(), *self.limits]

    def assign(self, params):
        """The engine inputs, by the engine's names."""
        return {self.targets[name]: value for name, value in params.items() if name in self.targets}

    def limit(self, name):
        if name in self.limits:
            return {"only": self.limits[name]}
        return {"positive": True} if name in self.positive.split() else {}

    def describe(self, name, parameters):
        def fields(keys, **extra):
            return [dict(name=k, description=k, **extra) for k in keys.split()]

        labels = {"omega": "Rotor speed deviation from nominal", "delta": "Rotor angle",
                  "p1": "Active power entering bus 1", "p2": "Active power entering bus 2",
                  "q1": "Reactive power entering bus 1", "q2": "Reactive power entering bus 2"}
        return {
            "class": name,
            "description": self.model if isinstance(self.model, str) else self.model.__name__,
            "requiresState": "ir" in self.state,
            "parameters": [{**item, **self.limit(item["name"])} for item in parameters],
            "buses": fields(self.buses),
            "inputs": fields(self.inputs),
            "outputs": fields(self.outputs),
            "initial_values": fields(self.state, units=""),
            "monitors": [dict(name=k, description=labels.get(k, k), units="rad" if k == "delta" else "p.u.")
                         for k in self.monitors.split()],
        }


def plain(_, key):
    return {"name": key, "description": key, "units": "", "symbol": key}


def gridkit_format(devices, parameter=plain, *, synchronous_reference=False):
    return {"models": [spec.describe(name, [parameter(name, key) for key in spec.names])
                       for name, spec in devices.items()],
            "native": False, "caseEncoding": "json", "positiveBusNumbers": True, "synchronousReference": synchronous_reference,
            "states": True, "partitions": False, "events": list(EVENTS)}


def monitors(selection, groups):
    """Resolve class defaults and ID overrides to engine variables and GridKit columns."""
    require(isinstance(selection, dict), "Expected monitored_variables.")
    result = []
    for kind, model, ids, fields in groups:
        if kind not in selection:
            continue
        by_id = selection[kind]
        require(isinstance(by_id, dict), "Invalid monitor selection.")
        variables = {}
        for label, names in by_id.items():
            require(isinstance(names, list) and all(isinstance(key, str) and key in fields for key in names),
                    f"Unsupported {kind} monitor.")
            variables[label] = tuple(dict.fromkeys(names))
        defaults = variables.get("*", ())
        for label, idx in ids:
            for key in variables.get(label, defaults):
                result.append((model, idx, key, f"{kind}_{label}_{key}"))
    require(result, "Select variables to record.")
    return result


class Case:
    def __init__(self, case, state, devices):
        require(
            not case.keys() - {"header", "params", "devices", "buses", "signals", "extension"},
            "Unsupported case fields",
        )
        require(case["params"] == {"freq_base": 60, "va_base": 1e8}, "Unsupported system base")
        self.buses = {}
        self.infinite = None
        self.rows = defaultdict(list)
        self.producers = {}
        self.consumers = defaultdict(list)
        self.models = devices
        self.types = {}
        for row in case["buses"]:
            require(not row.keys() - {"number", "class", "name", "params", "extension"}, "Unsupported bus")
            bus, kv = row["number"], row["params"]["kv"]
            require(type(bus) is int and bus > 0, "Bus numbers must be positive integers.")
            require(bus not in self.buses and kv > 0, "Invalid bus")
            require(
                row["class"] in ("Bus", "BusInfinite") and row["params"].keys() == {"kv"}, "Unsupported bus model"
            )
            if row["class"] == "BusInfinite":
                require(self.infinite is None, "Multiple infinite buses")
                self.infinite = bus
            self.buses[bus] = kv
        signals = {row["signal_id"] for row in case.get("signals", [])}
        require(len(signals) == len(case.get("signals", [])), "Duplicate signal")
        for row in case["devices"]:
            require(not row.keys() - {"class", "id", "params", "ports", "extension"}, "Unsupported device")
            kind, idx, ports = row["class"], row["id"], row["ports"]
            require(kind in devices, f"Unsupported GridKit model {kind}"[:160])
            spec = devices[kind]
            params = row["params"]
            require(not params.keys() - set(spec.names) and all(map(isfinite, params.values())), "Invalid parameters")
            for name, value in spec.limits.items():
                require(params.get(name, value) == value, f"{kind} {idx}: this solver needs {name} = {value:g}."[:160])
            for name in spec.positive.split():
                require(params.get(name, 1) > 0, f"{kind} {idx}: this solver needs {name} > 0."[:160])
            require(isinstance(idx, str) and idx and idx not in self.types, "Duplicate device")
            self.types[idx] = kind
            require(
                not ports.keys() - set((spec.buses + " " + spec.inputs + " " + spec.outputs).split()),
                "Unknown port",
            )
            for name in spec.buses.split():
                require(ports[name] in self.buses, "Invalid terminal")
            for name in spec.outputs.split():
                if name in ports:
                    signal = ports[name]
                    require(signal in signals and signal not in self.producers, "Invalid signal producer")
                    self.producers[signal] = (row, name)
            for name in spec.inputs.split():
                if name in ports:
                    self.consumers[ports[name]].append((row, name))
            self.rows[kind].append(row)
        require(not self.consumers.keys() - self.producers.keys(), "Unresolved reference")
        self.read_state(state)

    def read_state(self, state):
        initial = state.get("devices", {})
        buses = state.get("buses", {})
        require(not initial.keys() - self.types.keys(), "Unresolved reference")
        for key, values in initial.items():
            kind = self.types[key]
            fields = STATE_FIELDS[kind]
            for name, value in values.items():
                if name not in fields:
                    raise StudyError(f"{kind} {key}: unsupported state field {name}."[:200])
                if name == "in_service":
                    require(type(value) is bool, f"{kind} {key}: in_service must be a boolean.")
                    require(value, f"{kind} {key}: this solver cannot start with the device out of service.")
                elif type(value) not in (int, float) or not isfinite(value):
                    raise StudyError(f"{kind} {key}: invalid state value for {name}."[:200])
        require(not buses.keys() - {str(bus) for bus in self.buses}, "State names an unknown bus")
        voltages = {}
        for bus in self.buses:
            v = buses[str(bus)] if state else {"Vr": 1, "Vi": 0}
            voltage = complex(v["Vr"], v["Vi"])
            require(0 < abs(voltage) and isfinite(abs(voltage)), "Invalid bus voltage")
            voltages[bus] = voltage
        self.voltages, self.initial = voltages, initial

    def monitors(self, selection):
        def groups():
            yield "Bus", "Bus", ((str(bus), bus) for bus in self.buses), ("Vm", "Va", "Vr", "Vi")
            for kind, rows in self.rows.items():
                spec = self.models[kind]
                yield kind, spec.model, ((row["id"], row["id"]) for row in rows), spec.monitors.split()

        return monitors(selection, groups())

    def source(self, signal, kind, port):
        row, name = self.producers[signal]
        require(row["class"] == kind and name == port, "Unexpected signal source")
        return row

    def sink(self, signal, port):
        ((row, name),) = self.consumers[signal]
        require(name == port, "Unexpected signal destination")
        return row

    def converter(self, row):
        """Resolve the renewable controls by signals, including parallel units."""
        p = row["ports"]
        electrical = row["class"] == "Reecb"
        gen = self.source(p["pe" if electrical else "p"], "Regca", "pbranch")
        ref = gen["ports"]
        require(
            p["bus"] == ref["bus"] and row["params"]["mva"] == gen["params"]["mva"], "Renewable reference mismatch"
        )
        if electrical:
            require(
                p["qgen"] == ref["qbranch"] and p["ipcmd"] == ref["ipcmd"] and p["iqcmd"] == ref["iqcmd"],
                "Converter controller signal mismatch",
            )
        else:
            control = self.source(ref["ipcmd"], "Reecb", "ipcmd")["ports"]
            require(
                p["q"] == ref["qbranch"]
                and p["ir"] == ref["ir"]
                and p["ii"] == ref["ii"]
                and control.get("pref") == p.get("pext")
                and control["qext"] == p["qext"],
                "Plant controller signal mismatch",
            )
        return gen

    def owner(self, row):
        """Resolve the generator a control acts on by its signals, including parallel units."""
        name, p = row["class"], row["ports"]
        if name in ("Genrou", "Gensal", "Regca"):
            return row
        if name in ("Reecb", "Repca"):
            return self.converter(row)
        if "pmech" in p:
            machine = self.sink(p["pmech"], "pmech")
            require(machine["ports"].get("speed") == p["speed"], "Governor signal mismatch.")
        elif name == "Ieeest":
            machine = self.owner(self.sink(p["output"], "vs"))
            require(machine["ports"].get("speed") == p["input"], "Stabilizer signal mismatch.")
        else:
            machine = self.sink(p["efd"], "efd")
            m = machine["ports"]
            require(m["bus"] == p["bus"] and p.get("speed", m.get("speed")) == m.get("speed"),
                    "Exciter signal mismatch.")
        require(machine["class"] in ("Genrou", "Gensal"), "Control needs a synchronous machine.")
        return machine
