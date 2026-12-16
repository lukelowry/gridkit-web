from .network import require


def renewable(kind, data, ports, source):
    if kind == "Regca":
        require(data.pop("Xe", 0) == 0, "Unsupported converter impedance")
        return dict(data, bus=ports["bus"])
    generator = source(ports["pe" if kind == "Reecb" else "p"], "Regca", "pbranch")
    ref = generator["ports"]
    require(ports["bus"] == ref["bus"] and data.pop("mva") == generator["params"]["mva"],
            "Renewable reference mismatch")
    if kind == "Reecb":
        require(ports["qgen"] == ref["qbranch"] and ports["ipcmd"] == ref["ipcmd"]
                and ports["iqcmd"] == ref["iqcmd"], "Converter controller signal mismatch")
        # With external Q commands the voltage PI is disconnected. Prevent its
        # unused integrator winding up against VMIN during initialization.
        if not data["QFLAG"]:
            data["Kqi"] = 0
        return dict(data, reg=generator["id"], Vref0=0)
    control = source(ref["ipcmd"], "Reecb", "ipcmd")
    require(ports["q"] == ref["qbranch"] and ports["ir"] == ref["ir"] and ports["ii"] == ref["ii"]
            and control["ports"].get("pref") == ports.get("pext") and control["ports"]["qext"] == ports["qext"],
            "Plant controller signal mismatch")
    return dict(data, ree=control["id"], PLflag=0)
