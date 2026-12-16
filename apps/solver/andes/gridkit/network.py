import cmath
import math


def require(condition, message):
    if not condition:
        raise ValueError(message)


def line(data, ports, state, kv):
    a, b = ports["bus1"], ports["bus2"]
    tap, phase = state.get("tap", 1), state.get("phase", 0)
    require(a != b and tap > 0 and (data.get("r") or data.get("x")), "Invalid line")
    return dict(data, bus1=a, bus2=b, Sn=100, fn=60, Vn1=kv[a], Vn2=kv[b],
                trans=int(kv[a] != kv[b] or tap != 1 or phase != 0), tap=tap, phi=phase)


def power(voltage, initial):
    # GridKit state currents are injections on the system base.
    return voltage * complex(initial["ir"], -initial["ii"])


def add_network(system, buses, voltages, infinite):
    for bus, kv in buses.items():
        v = voltages[bus]
        system.add("Bus", idx=bus, Vn=kv, v0=abs(v), a0=cmath.phase(v))
    if infinite is not None:
        v = voltages[infinite]
        system.add("Slack", idx="infinite", bus=infinite, Vn=buses[infinite], Sn=100,
                   v0=abs(v), a0=cmath.phase(v))


def add_load(system, kind, idx, data, bus, kv, voltage, state):
    if kind == "LoadZ":
        z = complex(data.get("R", 0), data.get("X", 0))
        require(z != 0 and math.isfinite(abs(z)), "Invalid load impedance")
        y = 1 / z
        system.add("Shunt", idx=idx, bus=bus, Sn=100, Vn=kv, g=y.real, b=y.imag)
        return
    demand = -power(voltage, state)
    system.add("PQ", idx=idx, bus=bus, Vn=kv, p0=demand.real, q0=demand.imag)
    p, i = data["alphaP"] * 100, data["alphaI"] * 100
    z = 100 - p - i
    require(min(p, i, z) >= 0, "Invalid ZIP load fractions")
    system.add("ZIP", idx=idx, pq=idx, kpp=p, kpi=i, kpz=z, kqp=p, kqi=i, kqz=z)


def add_generator(system, device, kv, voltage, state, slack):
    bus, idx = device["ports"]["bus"], device["id"]
    injection = power(voltage, state)
    options = {"a0": cmath.phase(voltage)} if slack else {}
    system.add("Slack" if slack else "PV", idx=idx, bus=bus, Sn=device["params"]["mva"],
               Vn=kv, p0=injection.real, q0=injection.imag, v0=abs(voltage), **options)
