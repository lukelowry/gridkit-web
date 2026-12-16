"""Translate one study in memory. The GridKit IDs stay on our side of the API."""

from cmath import phase
from collections import Counter, defaultdict
from math import degrees, isfinite

import numpy as np
import pandas as pd
from case_data import Case, power, require
from esapp import grid as g
from models import devices

BASE = 100.0
LAGS = {
    "Ieeet1": ("TSTr", "TSTa", "TSTe", "TSTf"),
    "Esdc1a": ("TSTr", "TSTa", "TSTb", "TSTe", "TSTf:1"),
}


def number(counts, key):
    counts[key] += 1
    require(counts[key] <= 99, "Too many parallel devices for a two-digit ID.")
    return str(counts[key])


def branch(row, state, circuit):
    a, b = row["ports"]["bus1"], row["ports"]["bus2"]
    p = row["params"]
    z = complex(p.get("R", 0), p.get("X", 0))
    charging = complex(p.get("G", 0), p.get("B", 0))
    require(a != b and z != 0, "Invalid branch.")
    require(not p.get("Gmag") and not p.get("Bmag"), "Magnetizing branches are unsupported.")
    keys = {"BusNum": a, "BusNum:1": b, "LineCircuit": circuit}
    line = {
        **keys,
        "LineR": z.real,
        "LineX": z.imag,
        "LineAMVA": 0.0,
        "LineAMVA:1": 0.0,
        "LineAMVA:2": 0.0,
        "LineC": charging.imag,
        "LineG": charging.real,
        "LineStatus": "Closed",
    }
    if state.get("phase", 0) or state.get("tap", 1) != 1:
        line.update(transformer(state))
    return line


def transformer(state):
    tap, angle = state.get("tap", 1), state.get("phase", 0)
    require(isfinite(tap) and tap > 0 and isfinite(angle), "Invalid branch.")
    return {"LineXFType": "Phase" if angle else "Fixed", "LineTap": tap, "LinePhase": degrees(angle)}


def load(row, v, state, idx):
    params = row["params"]
    if row["class"] == "LoadZ":
        z = complex(params.get("R", 0), params.get("X", 0))
        require(z != 0, "Invalid load impedance.")
        s, i, z = 0j, 0j, BASE / z.conjugate()
    else:
        # Simulator requires setpoints to create even an unsolved network.
        demand = 0j if state is None else -BASE * power(v, state)
        p, a = params["alphaP"], params["alphaI"]
        require(min(p, a, 1 - p - a) >= 0, "Invalid ZIP fractions.")
        s, i, z = demand * p, demand * a / abs(v), demand * (1 - p - a) / abs(v) ** 2
    return {
        "BusNum": row["ports"]["bus"],
        "LoadID": idx,
        "LoadStatus": "Closed",
        "LoadSMW": s.real,
        "LoadSMVR": s.imag,
        "LoadIMW": i.real,
        "LoadIMVR": i.imag,
        "LoadZMW": z.real,
        "LoadZMVR": z.imag,
    }


def generator(row, v, state, idx, slack):
    mva = row["params"]["mva"]
    s = 0j if state is None else BASE * power(v, state)
    require(mva > 0 and isfinite(abs(s)), "Invalid generator state.")
    # Required, nonbinding power-flow limits. No dispatch optimization.
    limit = 2 * max(mva, abs(s))
    return {
        "BusNum": row["ports"]["bus"],
        "GenID": idx,
        "GenMVABase": mva,
        "GenStatus": "Closed",
        "GenMWSetPoint": s.real,
        "GenMvrSetPoint": s.imag,
        "GenVoltSet": abs(v),
        "GenMWMax": limit,
        "GenMWMin": -limit,
        "GenMVRMax": limit,
        "GenMVRMin": -limit,
        "GenAGCAble": "NO",
        "GenAVRAble": "YES" if slack else "NO",
    }


def dynamic(row, machine, unit):
    name, params = row["class"], row["params"]
    spec = devices[name]
    fields = spec.parameters
    missing = fields.keys() - params.keys()
    if name == "Regca":
        # Source-only fields in both engines.
        missing -= {"Qmin", "Khv", "Xe"}
    if name == "Hygov" and missing:
        require(missing == {f"{k}{i}" for k in ("Gv", "Pgv") for i in range(6)}, "Incomplete hydro curve.")
    else:
        require(not missing, f"Incomplete {name} parameters.")
    values = {fields[k]: float(value) for k, value in params.items() if fields[k] in spec.targets}
    if name in LAGS:
        # GridKit clamps these lags to 1 ms before initialization.
        for key in LAGS[name]:
            values[key] = max(0.001, values[key])
    elif name == "Repca":
        values["TSFlag"] = 1
    elif name == "Genrou":
        require(params["Xqpp"] == params["Xdpp"], "GENROU requires equal subtransient reactances.")
    elif name == "GastPti":
        require(params["Trate"] == machine["params"]["mva"], "GAST requires the machine MVA base.")
    elif name == "SexsPti":
        require(params["Tb"] > 0, "Invalid SEXS time constant.")
        values["TSTaSlashTb"] /= params["Tb"]
    elif name == "Ieeest":
        values["TSIcs"] = 1
    return dict(BusNum=unit.key[0], GenID=unit.key[1], **values)


class PowerWorldCase(Case):
    def __init__(self, case, state):
        self.source_data = case
        super().__init__(case, state, devices)
        machines = self.rows["Genrou"] + self.rows["Gensal"]
        require(self.infinite is None and machines, "Supply a synchronous reference machine.")
        self.network, self.dynamics = defaultdict(list), defaultdict(list)
        self.refs = {}
        # PowerWorld can redistribute Q among parallel generators at the slack bus.
        self.generators = generators = machines + self.rows["Regca"]
        counts = Counter(row["ports"]["bus"] for row in generators)

        def priority(row):
            bus = row["ports"]["bus"]
            return counts[bus] == 1, row["params"]["mva"], -bus, row["id"]

        reference = max(machines, key=priority)
        self.slack = reference["ports"]["bus"]
        for bus, kv in self.buses.items():
            v = self.voltages[bus]
            self.network[g.Bus].append(
                {
                    "BusNum": bus,
                    "BusName": str(bus),
                    "BusNomVolt": kv,
                    "AreaNum": 1,
                    "ZoneNum": 1,
                    "BusSlack": "YES" if bus == self.slack else "NO",
                    "BusPUVolt": abs(v),
                    "BusAngle": degrees(phase(v)),
                }
            )
        circuits, loads, units = Counter(), Counter(), Counter()
        for row in self.rows["Branch"]:
            key, ports = row["id"], row["ports"]
            a, b = ports["bus1"], ports["bus2"]
            circuit = number(circuits, tuple(sorted((a, b))))
            self.network[g.Branch].append(branch(row, self.initial.get(key, {}), circuit))
            self.refs[key] = g.Branch(a, b, circuit)
        self.loads = self.rows["LoadZIP"] + self.rows["LoadZ"]
        for row in self.loads:
            bus = row["ports"]["bus"]
            data = load(
                row, self.voltages[bus], self.initial.get(row["id"], {}) if state else None, number(loads, bus)
            )
            self.network[g.Load].append(data)
        for row in generators:
            bus, key = row["ports"]["bus"], row["id"]
            uid = number(units, bus)
            self.refs[key] = g.Gen(bus, uid)
            self.network[g.Gen].append(
                generator(row, self.voltages[bus], self.initial[key] if state else None, uid, row is reference)
            )
        self.reference = self.refs[reference["id"]].key
        self.step = 0.002
        for name, spec in devices.items():
            if spec.model in (g.Branch, g.Load):
                continue
            for row in self.rows[name]:
                machine = self.owner(row)
                unit = self.refs[machine["id"]]
                values = dynamic(row, machine, unit)
                if name in LAGS and any(values[key] < 0.008 for key in LAGS[name]):
                    self.step = 0.00025
                self.dynamics[spec.model].append(values)

    def matches(self, data):
        # A new compilation may only have changed the requested channels.
        def model(raw):
            for key, value in raw.items():
                if key != "mon":
                    yield key, value

        old = self.source_data
        return {k: v for k, v in old.items() if k not in ("buses", "devices")} == {
            k: v for k, v in data.items() if k not in ("buses", "devices")
        } and all(
            len(old[k]) == len(data[k])
            and all(dict(model(a)) == dict(model(b)) for a, b in zip(old[k], data[k], strict=True))
            for k in ("buses", "devices")
        )

    def read_state(self, state):
        require(not state.keys() - {"header", "buses", "devices"}, "Unknown state fields.")
        if state:
            require(all(not v.keys() - {"Vr", "Vi"} for v in state["buses"].values()), "Unsupported bus state.")
        super().read_state(state)

    def changes(self, state):
        """Return only changed records, grouped by Simulator object type."""
        self.read_state(state)
        changed = defaultdict(list)

        def update(kind, record, fields):
            if any(record.get(k) != v for k, v in fields.items()):
                record.update(fields)
                keys = {k: record[k] for k in kind.schema.key_names}
                changed[kind].append({**keys, **fields})

        for record in self.network[g.Bus]:
            v = self.voltages[record["BusNum"]]
            update(g.Bus, record, {"BusPUVolt": abs(v), "BusAngle": degrees(phase(v))})
        for row, record in zip(self.rows["Branch"], self.network[g.Branch], strict=True):
            values = self.initial.get(row["id"], {})
            if "LineTap" in record or values.get("phase") or values.get("tap", 1) != 1:
                update(g.Branch, record, transformer(values))
        for row, record in zip(self.loads, self.network[g.Load], strict=True):
            if row["class"] == "LoadZIP":
                v = self.voltages[record["BusNum"]]
                update(g.Load, record, load(row, v, self.initial[row["id"]], record["LoadID"]))
        for row, record in zip(self.generators, self.network[g.Gen], strict=True):
            key = record["BusNum"], record["GenID"]
            update(
                g.Gen,
                record,
                generator(row, self.voltages[key[0]], self.initial[row["id"]], key[1], key == self.reference),
            )
        return changed

    def owner(self, row):
        name, p = row["class"], row["ports"]
        if name in ("Genrou", "Gensal", "Regca"):
            return row
        if name in ("Reecb", "Repca"):
            return self.converter(row)
        if "pmech" in p:
            machine = self.sink(p["pmech"], "pmech")
            require(machine["ports"]["speed"] == p["speed"], "Governor speed signal mismatch.")
        elif name == "Ieeest":
            avr = self.sink(p["output"], "vs")
            machine = self.sink(avr["ports"]["efd"], "efd")
            require(machine["ports"]["speed"] == p["input"], "Stabilizer speed signal mismatch.")
        else:
            machine = self.sink(p["efd"], "efd")
            m = machine["ports"]
            require(
                m["bus"] == p["bus"] and ("speed" not in p or p["speed"] == m["speed"]),
                "Exciter connection mismatch.",
            )
        require(machine["class"] in ("Genrou", "Gensal"), "Control needs a synchronous machine.")
        return machine

    def verify(self, pw):
        solved = pw.pf.voltages()
        require(solved.index.is_unique and len(solved) == len(self.buses), "PowerWorld changed the bus set.")
        v = solved.reindex(self.buses).to_numpy()
        reference = np.array(list(self.voltages.values()))
        shift = np.angle(solved.loc[self.slack] / self.voltages[self.slack])
        require(
            np.max(abs(v * np.exp(-1j * shift) - reference)) <= 0.01,
            "Solved voltages differ from the supplied state.",
        )
        data = pw[g.Gen, [g.Gen.GenMW, g.Gen.GenMVR]].set_index(["BusNum", "GenID"])
        expected = pd.DataFrame(self.network[g.Gen]).set_index(["BusNum", "GenID"])
        require(data.index.is_unique and len(data) == len(expected), "PowerWorld changed the generator set.")
        actual = data.reindex(expected.index)[["GenMW", "GenMVR"]].to_numpy()
        delta = actual - expected[["GenMWSetPoint", "GenMvrSetPoint"]].to_numpy()
        # Only the reference can absorb residual mismatch from rounded source data.
        allowance = np.maximum(0.05, expected["GenMVABase"].to_numpy() * 1e-4)
        allowance[expected.index.get_loc(self.reference)] += 2e-3 * expected.loc[self.reference, "GenMVABase"]
        require(
            np.all(np.hypot(delta[:, 0], delta[:, 1]) <= allowance),
            "Solved generator injections differ from the supplied state.",
        )
