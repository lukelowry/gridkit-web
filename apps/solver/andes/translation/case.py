from case_data import Case, require

from .controls import controls
from .models import devices
from .network import add_generator, add_load, add_network, line


class AndesCaseReader(Case):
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
            fields = spec.parameters
            for row in self.rows[kind]:
                idx, ports, params = row["id"], row["ports"], row["params"]
                state = self.initial.get(idx, {})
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
                elif kind == "Regca":
                    require(data.pop("Xe", 0) == 0, "Unsupported converter impedance")
                    data.update(bus=ports["bus"], gen=idx)
                elif kind in ("Reecb", "Repca"):
                    generator = self.converter(row)
                    data.pop("mva")
                    if kind == "Reecb":
                        # With external Q commands the unused PI would wind up against VMIN.
                        if not data["QFLAG"]:
                            data["Kqi"] = 0
                        data.update(reg=generator["id"], Vref0=0)
                    else:
                        controller = self.source(generator["ports"]["ipcmd"], "Reecb", "ipcmd")
                        data.update(ree=controller["id"], PLflag=0)
                else:
                    data = controls(kind, data, ports, self.source, self.sink)
                require(not data.keys() - system.models[spec.model].params.keys(), "Unknown model input")
                system.add(spec.model, idx=idx, **data)
