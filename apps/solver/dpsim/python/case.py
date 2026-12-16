"""Build one study in per unit: 1 V and 1 VA are the system bases, so GridKit values need no conversion."""

from itertools import pairwise
from math import pi, sqrt

import dpsimpy
import numpy as np
from case_data import Case, power, require
from dpsimpy import signal, sp
from models import devices

ph1, ground = sp.ph1, sp.SimNode.gnd
OMEGA = 2 * pi * 60
OPEN, CLOSED = 1e9, 1e-9


def axis(x, xp, xpp, xl, tp, tpp):
    """Restate one GENROU axis as DPsim's cascade of two lags. Both have the same operational impedance."""
    a = (x - xp) * (xp - xpp) / (xp - xl) ** 2
    total, leak = tp + (1 + a) * tpp, tpp * (xpp - xl) / (xp - xl)
    slow = (total + sqrt(total**2 - 4 * tp * tpp)) / 2
    fast = tp * tpp / slow
    b = xpp * (1 + fast / slow) + (leak * (x - xp - a * (xp - xl)) + (xp - xpp) * tp) / slow
    return (b + sqrt(b**2 - 4 * xpp * x * fast / slow)) / 2, slow, fast, leak


def admittance(row, state):
    """Branch currents into both terminals from both voltages. The tap is at bus 1."""
    p, tap = row["params"], state.get("tap", 1)
    z = complex(p.get("R", 0), p.get("X", 0.01))
    shunt = complex(p.get("G", 0), p.get("B", 0)) / 2
    require(z != 0 and tap > 0, "Invalid branch.")
    # DPsim applies a complex ratio without its conjugate, so a phase shift would not conserve power.
    require(not state.get("phase", 0), "DPsim does not support phase shifters.")
    magnetizing = complex(p.get("Gmag", 0), p.get("Bmag", 0))
    return np.array([[1 / z / tap**2 + shunt + magnetizing, -1 / z / tap], [-1 / z / tap, 1 / z + shunt]])


class DPsimCase(Case):
    def __init__(self, case, state):
        super().__init__(case, state, devices)
        self.nodes, self.parts, self.branches, self.machines = [], [], {}, {}

    def node(self, voltage=0j):
        node = sp.SimNode(f"n{len(self.nodes)}")
        node.set_initial_voltage(voltage)
        self.nodes.append(node)
        return node

    def add(self, kind, nodes, *values):
        part = kind(f"c{len(self.parts)}", dpsimpy.LogLevel.off)
        part.set_parameters(*values)
        part.connect(list(nodes))
        self.parts.append(part)
        return part

    def series(self, a, b, z):
        # Chain only the elements present. DPsim reads a zero resistance as an open circuit.
        present = [(kind, x) for kind, x in ((ph1.Resistor, z.real), (ph1.Inductor, z.imag / OMEGA)) if x]
        ends = pairwise([a, *(self.node() for _ in present[1:]), b])
        for (kind, value), nodes in zip(present, ends):
            self.add(kind, nodes, value)

    def shunt(self, node, y):
        if y:
            self.add(ph1.Load, [node], y.real, -y.imag, 1)

    def breaker(self, a, b, closed):
        return self.add(ph1.Switch, (a, b), OPEN, CLOSED, closed)

    def build(self, study, step):
        self.buses = {bus: self.node(v) for bus, v in self.voltages.items()}
        if self.infinite is not None:
            self.add(ph1.NetworkInjection, [self.buses[self.infinite]], self.voltages[self.infinite], 0)
        events, switched = [], {device for device, *_ in study.switching}
        for row in self.rows["Branch"]:
            ends = [self.buses[row["ports"][name]] for name in ("bus1", "bus2")]
            require(ends[0] is not ends[1], "Invalid branch.")
            if row["id"] in switched:
                inner = [self.node(), self.node()]
                breakers = [self.breaker(*pair, True) for pair in zip(ends, inner)]
                events += [(time, breaker, closed) for device, time, closed in study.switching
                           if device == row["id"] for breaker in breakers]
                ends = inner
            y = admittance(row, self.initial.get(row["id"], {}))
            self.series(*ends, -1 / y[0, 1])
            for node, value in zip(ends, y.sum(axis=1)):
                self.shunt(node, value)
            self.branches[row["id"]] = y, ends
        for row in self.rows["LoadZ"]:
            z = complex(row["params"].get("R", 0), row["params"].get("X", 0))
            require(z != 0, "Invalid load impedance.")
            self.shunt(self.buses[row["ports"]["bus"]], 1 / z)
        for row in self.rows["LoadZIP"]:
            bus = row["ports"]["bus"]
            v = self.voltages[bus]
            self.shunt(self.buses[bus], -power(v, self.initial[row["id"]]).conjugate() / abs(v) ** 2)
        for bus, start, end, z in study.faults:
            inner = self.node()
            self.series(inner, ground, z)
            breaker = self.breaker(self.buses[bus], inner, False)
            events += [(start, breaker, True), (end, breaker, False)]
        for row in self.rows["Genrou"] + self.rows["Gensal"]:
            self.machine(row)
        for kind in ("Tgov1", "Ieeet1", "Esdc1a", "SexsPti", "Ieeest"):
            for row in self.rows[kind]:
                self.control(row, step)
        return events

    def machine(self, row):
        p, bus = row["params"], row["ports"]["bus"]
        xd, td, tdd, leak = axis(*(p[k] for k in ("Xd", "Xdp", "Xdpp", "Xl", "Tdop", "Tdopp")))
        if row["class"] == "Genrou":
            xq, tq, tqq, _ = axis(*(p[k] for k in ("Xq", "Xqp", "Xqpp", "Xl", "Tqop", "Tqopp")))
            xqq = p["Xqpp"]
        else:
            # A salient rotor has one damper on this axis.
            xq, tq, tqq, xqq = p["Xq"], 1, p["Tqopp"], p["Xdpp"]
        gen = devices[row["class"]].model(row["id"], dpsimpy.LogLevel.off)
        gen.set_operational_parameters_per_unit(
            p["mva"] / 100, 1, 60, p["H"], p["Xd"], p["Xq"], p["Xl"], xd, xq, td, tq, p["Xdpp"], xqq, tdd, tqq, leak)
        s = power(self.voltages[bus], self.initial[row["id"]])
        gen.set_initial_values(s, s.real, self.voltages[bus])
        gen.connect([self.buses[bus]])
        self.parts.append(gen)
        self.machines[row["id"]] = gen

    def control(self, row, step):
        kind, spec, p = row["class"], devices[row["class"]], row["params"]
        owner = self.owner(row)
        gen, values, block = self.machines[owner["id"]], spec.assign(p), spec.model(row["id"], dpsimpy.LogLevel.off)
        if kind == "Tgov1":
            require(p["Trate"] == owner["params"]["mva"], "TGOV1 requires the machine MVA base.")
            bus = owner["ports"]["bus"]
            load = power(self.voltages[bus], self.initial[owner["id"]]).real * 100 / p["Trate"]
            require(0 <= load <= 1, "DPsim needs a governed machine loaded between zero and its rating.")
            lag = max(p["T3"], step)
            # This gain returns a limited valve to its bound in one step.
            values.update(T3=max(values["T3"], step), OmRef=1, dPmax=1e9, dPmin=-1e9, Kbc=1 / step)
            turbine = dict(Fhp=p["T2"] / lag, Fip=1 - p["T2"] / lag, Trh=lag)
            gen.add_governor_and_turbine(block, fill(signal.SteamGovernorParameters, values),
                                         signal.SteamTurbine(row["id"] + "_turbine", dpsimpy.LogLevel.off),
                                         fill(signal.SteamTurbineParameters, turbine))
        elif kind == "Ieeest":
            values["Kw"] = p["Ks"] * p["T5"] / p["T6"]
            for lead, lag in (("T1", "T2"), ("T3", "T4")):
                if not values[lag]:
                    values[lead] = values[lag] = 1
            gen.add_pss(block, fill(signal.PSS1AParameters, values))
        else:
            if kind == "SexsPti":
                values["Kbc"] = (p["Te"] / step - 1) / p["K"]
            else:
                require(p["Ke"], "DPsim cannot derive Ke.")
                for lag in values.keys() & {"Tr", "Ta", "Tb", "Tef", "Tf"}:
                    values[lag] = max(values[lag], step)
            if kind == "Esdc1a":
                # ExciterDC1 multiplies its lead by the time step.
                values["Tc"] /= step
            gen.add_exciter(block, fill(getattr(signal, spec.model.__name__ + "Parameters"), values))

    def reader(self, model, key, ids):
        if model == "Bus":
            part = {"Vm": np.abs, "Va": np.angle, "Vr": np.real, "Vi": np.imag}[key]
            voltages = [self.buses[bus].attr("v") for bus in ids]
            return lambda: part([v.get()[0][0] for v in voltages])
        if key in ("omega", "delta"):
            values = [self.machines[idx].attr("w_r" if key == "omega" else "delta") for idx in ids]
            return lambda: np.array([v.get() for v in values]) - (key == "omega")
        end, part = int(key[1]) - 1, np.real if key[0] == "p" else np.imag
        y = np.array([self.branches[idx][0][end] for idx in ids])
        ends = [[node.attr("v") for node in self.branches[idx][1]] for idx in ids]

        def read():
            v = np.array([[a.get()[0][0], b.get()[0][0]] for a, b in ends])
            # GridKit counts power entering the bus.
            return -part(v[:, end] * np.conj((y * v).sum(axis=1)))

        return read

    def verify(self):
        solved = np.array([node.attr("v").get()[0][0] for node in self.buses.values()])
        require(np.max(abs(solved - list(self.voltages.values()))) <= 0.01,
                "Solved voltages differ from the supplied state.")


def fill(kind, values):
    parameters = kind()
    for name, value in values.items():
        setattr(parameters, name, value)
    return parameters
