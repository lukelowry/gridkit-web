from case_data import Case, require

from models import devices
from network import add_generator, add_load, add_network, line


class AndesCase(Case):
    def __init__(self, case, state):
        super().__init__(case, state, devices)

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
            for row in self.rows[kind]:
                idx, ports, state = row["id"], row["ports"], self.initial.get(row["id"], {})
                data, bus = spec.assign(row["params"]), ports.get("bus")
                if kind == "Branch":
                    data = line(data, ports, state, self.buses)
                elif kind in ("LoadZ", "LoadZIP"):
                    add_load(system, kind, idx, row["params"], bus, self.buses[bus], self.voltages[bus], state)
                    continue
                elif kind == "Genrou":
                    data.update(bus=bus, gen=idx, Vn=self.buses[bus], fn=60, M=2 * data["M"])
                elif kind == "Regca":
                    data.update(bus=bus, gen=idx)
                elif kind == "Reecb":
                    # With external Q commands the unused PI would wind up against VMIN.
                    if not data["QFLAG"]:
                        data["Kqi"] = 0
                    data.update(reg=self.owner(row)["id"], Vref0=0)
                elif kind == "Repca":
                    controller = self.source(self.owner(row)["ports"]["ipcmd"], "Reecb", "ipcmd")
                    data.update(ree=controller["id"], PLflag=0)
                elif kind == "Ieeest":
                    self.owner(row)
                    data.update(avr=self.sink(ports["output"], "vs")["id"], MODE=1)
                else:
                    data["syn"] = self.owner(row)["id"]
                    if kind == "SexsPti":
                        data["TATB"] /= data["TB"]
                require(not data.keys() - system.models[spec.model].params.keys(), "Unknown model input")
                system.add(spec.model, idx=idx, **data)
