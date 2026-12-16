"""GridKit topology, signal ownership and operating point for Python solvers."""

import json
from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property
from math import isfinite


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


@dataclass(frozen=True)
class Device:
    model: str | type
    fields: str
    buses: str = ""
    inputs: str = ""
    outputs: str = ""
    state: str = ""
    monitors: str = ""

    @cached_property
    def targets(self):
        return {item.split("=")[1] for item in self.fields.split() if "=" in item}

    @cached_property
    def parameters(self):
        return {parts[0]: parts[-1] for parts in (item.split("=") for item in self.fields.split())}

    def describe(self, name, parameters):
        def fields(keys, **extra):
            return [dict(name=k, description=k, **extra) for k in keys.split()]

        labels = {"omega": "Rotor speed deviation from nominal", "delta": "Rotor angle",
                  "p1": "Active power into terminal 1", "p2": "Active power into terminal 2",
                  "q1": "Reactive power into terminal 1", "q2": "Reactive power into terminal 2"}
        return {
            "class": name,
            "description": self.model if isinstance(self.model, str) else self.model.__name__,
            "requiresState": "ir" in self.state,
            "parameters": parameters,
            "buses": fields(self.buses),
            "inputs": fields(self.inputs),
            "outputs": fields(self.outputs),
            "initial_values": fields(self.state, units=""),
            "monitors": [dict(name=k, description=labels.get(k, k), units="rad" if k == "delta" else "p.u.")
                         for k in self.monitors.split()],
        }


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
        self.types = {}
        for row in case["buses"]:
            require(not row.keys() - {"number", "class", "name", "params", "mon", "extension"}, "Unsupported bus")
            bus, kv = row["number"], row["params"]["kv"]
            require(type(bus) is int and bus > 0 and bus not in self.buses and kv > 0, "Invalid bus")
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
            require(not row.keys() - {"class", "id", "params", "ports", "mon", "extension"}, "Unsupported device")
            kind, idx, ports = row["class"], row["id"], row["ports"]
            require(kind in devices, f"Unsupported GridKit model {kind}"[:160])
            spec = devices[kind]
            require(
                not row["params"].keys() - spec.parameters.keys()
                and all(isfinite(v) for v in row["params"].values()),
                "Invalid parameters",
            )
            require(isinstance(idx, str) and idx and idx not in self.types, "Duplicate device")
            self.types[idx] = spec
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
        self.read_monitors(case)

    def read_state(self, state):
        initial = state.get("devices", {})
        buses = state.get("buses", {})
        require(not initial.keys() - self.types.keys(), "Unresolved reference")
        for key, values in initial.items():
            require(not values.keys() - set(self.types[key].state.split()), "Unsupported device state")
        require(not buses.keys() - {str(bus) for bus in self.buses}, "State names an unknown bus")
        voltages = {}
        for bus in self.buses:
            v = buses[str(bus)] if state else {"Vr": 1, "Vi": 0}
            voltage = complex(v["Vr"], v["Vi"])
            require(0 < abs(voltage) and isfinite(abs(voltage)), "Invalid bus voltage")
            voltages[bus] = voltage
        self.voltages, self.initial = voltages, initial

    def read_monitors(self, case):
        monitors = []
        for row in case["buses"]:
            bus = row["number"]
            for name in row.get("mon", []):
                require(name in ("Vm", "Va", "Vr", "Vi"), "Unsupported bus monitor")
                monitors.append(("Bus", bus, name, f"Bus_{bus}_{name}"))
        for row in case["devices"]:
            kind, idx = row["class"], row["id"]
            spec = self.types[idx]
            for name in row.get("mon", []):
                require(name in spec.monitors.split(), "Unsupported monitor")
                monitors.append((spec.model, idx, name, f"{kind}_{idx}_{name}"))
        self.monitors = monitors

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
