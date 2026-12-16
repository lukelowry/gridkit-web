from case_data import require


def controls(kind, data, ports, source, sink):
    if kind in ("Tgov1", "GastPti", "Hygov"):
        machine = source(ports["speed"], "Genrou", "speed")
        require(machine["ports"].get("pmech") == ports["pmech"], "Governor signal mismatch")
        if kind == "Hygov":
            for key in ("Tnp", "db1", "db2"):
                require(data.pop(key, 0) == 0, "Unsupported hydro governor option")
            require(data.pop("Hdam", 1) == 1, "Unsupported hydro head")
        return dict(data, syn=machine["id"])
    if kind == "Ieeest":
        avr = sink(ports["output"], "vs")
        machine = source(ports["input"], "Genrou", "speed")
        require(machine["ports"]["efd"] == avr["ports"]["efd"], "Stabilizer signal mismatch")
        require(data.pop("Tdelay", 0) == 0, "Unsupported stabilizer delay")
        return dict(data, avr=avr["id"], MODE=1)

    machine = sink(ports["efd"], "efd")
    require(machine["class"] == "Genrou" and machine["ports"]["bus"] == ports["bus"]
            and ("speed" not in ports or machine["ports"]["speed"] == ports["speed"]), "Exciter signal mismatch")
    require(not data.pop("Switch", 0), "Unsupported exciter speed multiplier")
    if kind == "SexsPti":
        data["TATB"] /= data["TB"]
    if kind == "Esdc1a":
        require(data.pop("UEL", 2) == 2 and not data.pop("exclim", False), "Unsupported exciter limit")
    return dict(data, syn=machine["id"])
