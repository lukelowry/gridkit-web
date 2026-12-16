from collections import defaultdict
from math import isfinite

from .controls import controls
from .models import devices
from .network import add_generator, add_load, add_network, line, require
from .renewables import renewable


class AndesCaseReader:
    def __init__(self, case, state):
        require(not case.keys() - {"header", "params", "devices", "buses", "signals", "extension"},
                "Unsupported case fields")
        require(case["params"] == {"freq_base": 60, "va_base": 1e8}, "Unsupported system base")
        self.buses = {}
        self.voltages = {}
        self.infinite = None
        self.monitors = []
        self.rows = defaultdict(list)
        self.producers = {}
        self.consumers = defaultdict(list)
        self.initial = state.get("devices", {})
        initial = state.get("buses", {})
        for row in case["buses"]:
            require(not row.keys() - {"number", "class", "name", "params", "mon", "extension"}, "Unsupported bus")
            bus, kv = row["number"], row["params"]["kv"]
            require(type(bus) is int and bus > 0 and bus not in self.buses and kv > 0, "Invalid bus")
            require(row["class"] in ("Bus", "BusInfinite") and row["params"].keys() == {"kv"}, "Unsupported bus model")
            if row["class"] == "BusInfinite":
                require(self.infinite is None, "Multiple infinite buses")
                self.infinite = bus
            self.buses[bus] = kv
            v = initial[str(bus)] if state else {"Vr": 1, "Vi": 0}
            voltage = complex(v["Vr"], v["Vi"])
            require(0 < abs(voltage) and isfinite(abs(voltage)), "Invalid bus voltage")
            self.voltages[bus] = voltage
            for name in row.get("mon", []):
                require(name in ("Vm", "Va", "Vr", "Vi"), "Unsupported bus monitor")
                self.monitors.append(("Bus", bus, name, f"Bus_{bus}_{name}"))
        require(not initial.keys() - {str(bus) for bus in self.buses}, "State names an unknown bus")
        ids = set()
        signals = {row["signal_id"] for row in case.get("signals", [])}
        require(len(signals) == len(case.get("signals", [])), "Duplicate signal")
        for row in case["devices"]:
            require(not row.keys() - {"class", "id", "params", "ports", "mon", "extension"}, "Unsupported device")
            kind, idx, ports = row["class"], row["id"], row["ports"]
            require(kind in devices, f"Unsupported GridKit model {kind}")
            spec = devices[kind]
            require(isinstance(idx, str) and idx and idx not in ids, "Duplicate device")
            ids.add(idx)
            require(not self.initial.get(idx, {}).keys() - set(spec.state.split()), "Unsupported device state")
            require(not ports.keys() - set((spec.buses + " " + spec.inputs + " " + spec.outputs).split()),
                    "Unknown port")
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
            for name in row.get("mon", []):
                require(name in spec.monitors.split(), "Unsupported monitor")
                self.monitors.append((spec.model, idx, name, f"{kind}_{idx}_{name}"))
            self.rows[kind].append(row)
        require(not self.initial.keys() - ids and not self.consumers.keys() - self.producers.keys(), "Unresolved reference")

    def source(self, signal, kind, port):
        row, name = self.producers[signal]
        require(row["class"] == kind and name == port, "Unexpected signal source")
        return row

    def sink(self, signal, port):
        (row, name), = self.consumers[signal]
        require(name == port, "Unexpected signal destination")
        return row

    def build(self, system):
        add_network(system, self.buses, self.voltages, self.infinite)
        generators = self.rows["Genrou"] + self.rows["Regca"]
        require(self.infinite is not None or generators, "No reference generator")
        # The supplied operating point fixes the reference angle and injection.
        for i, row in enumerate(generators):
            bus = row["ports"]["bus"]
            add_generator(system, row, self.buses[bus], self.voltages[bus], self.initial[row["id"]],
                          i == 0 and self.infinite is None)
        for kind, spec in devices.items():
            fields = spec.parameters
            for row in self.rows[kind]:
                idx, ports, params = row["id"], row["ports"], row["params"]
                state = self.initial.get(idx, {})
                require(not params.keys() - fields.keys() and all(isfinite(v) for v in params.values()),
                        "Invalid parameters")
                data = {fields[k]: v for k, v in params.items() if kind != "Hygov" or k != "Tn"}
                if kind == "Hygov":
                    require(params.get("Tn", 0) == 0, "Unsupported hydro turbine lag")
                if kind == "Branch":
                    data = line(data, ports, state, self.buses)
                elif kind in ("LoadZ", "LoadZIP"):
                    bus = ports["bus"]
                    add_load(system, kind, idx, data, bus, self.buses[bus], self.voltages[bus], state)
                    continue
                elif kind == "Genrou":
                    bus = ports["bus"]
                    data.update(bus=bus, gen=idx, Vn=self.buses[bus], fn=60, M=2 * data["M"])
                elif kind in ("Regca", "Reecb", "Repca"):
                    data = renewable(kind, data, ports, self.source)
                    if kind == "Regca":
                        data["gen"] = idx
                else:
                    data = controls(kind, data, ports, self.source, self.sink)
                require(not data.keys() - system.models[spec.model].params.keys(), "Unknown model input")
                system.add(spec.model, idx=idx, **data)
