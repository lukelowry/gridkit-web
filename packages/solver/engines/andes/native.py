"""Load native model tables. Only explicitly supplied time-series data reaches ANDES."""
import base64
from math import isfinite
from pathlib import Path
from zipfile import ZipFile

from andes.core.param import NumParam

from case_data import monitors, require
from models import variables


def series_files(directory, case):
    files = {}
    uploads = case.get("_files", {})
    size, expanded = 0, 0
    for item in case.get("TimeSeries", []):
        name = item["path"]
        if name in files:
            continue
        suffix = Path(name).suffix.lower()
        require(name in uploads and Path(name).name == name and "\\" not in name and suffix in (".csv", ".xlsx"),
                "Pick the time series with the case")
        path = Path(directory) / f"{len(files)}{suffix}"
        data = base64.b64decode(uploads[name], validate=True)
        size += len(data)
        require(size <= 32 << 20, "Time series too large")
        path.write_bytes(data)
        if suffix == ".xlsx":
            with ZipFile(path) as workbook:
                expanded += sum(entry.file_size for entry in workbook.infolist())
                require(expanded <= 128 << 20, "Workbook too large")
        files[name] = str(path)
    return files


def valid_value(model, key, value):
    if model == "ShuntSw" and key in ("ns", "gs", "bs") and isinstance(value, list):
        return all(isfinite(x) for x in value)
    return value is None or isinstance(value, str) or (isinstance(value, (int, float)) and isfinite(value))


def writable(model, key):
    field = model.params.get(key)
    return (isinstance(field, NumParam) and field.export) or key in model.services


def add_native(system, case, directory, selection):
    require(not case.keys() - system.models.keys() - {"_config", "_files"}, "Unknown ANDES model")
    files = series_files(directory, case)
    for item in case.get("_config", []):
        if item.get("section") == "System" and item.get("key") in ("freq", "mva"):
            key, value = item["key"], float(item["value"])
            require(isfinite(value) and value > 0, "Invalid system base")
            setattr(system.config, key, value)
    playback = {}
    for item in case.get("TimeSeries", []):
        if item["model"] == "PLBVFU1" and item.get("u", 1):
            fields = playback.setdefault(item["dev"], {})
            fields.update((key.strip(), files[item["path"]]) for key in item["dests"].split(","))
    for name, model in system.models.items():
        if name == "Output" or name not in case:
            continue
        fields = {k for k, p in model.params.items() if p.export}
        required = {k for k in fields if model.params[k].property["mandatory"]}
        for item in case[name]:
            row = dict(item)
            require(required <= row.keys() <= fields and all(valid_value(name, k, v) for k, v in row.items()),
                    "Invalid ANDES parameters")
            if name == "Toggle":
                require(row["model"] in system.models or row["model"] in system.groups, "Unknown toggle target")
            elif name in ("Alter", "TimeSeries"):
                target = system.models[row["model"]]
                if name == "Alter":
                    require(writable(target, row["src"]) and row.get("attr", "v") == "v"
                            and row["method"] in ("+", "-", "*", "/", "="), "Invalid alteration")
                if name == "TimeSeries":
                    dests = [key.strip() for key in row["dests"].split(",")]
                    require(row.get("mode", 1) in (1, "1") and len(dests) == len(row["fields"].split(","))
                            and all(writable(target, key) for key in dests), "Invalid time series")
                    row["path"] = files[row["path"]]
            elif name == "PLBVFU1":
                # ANDES requires a filename but plays the TimeSeries destinations.
                signals = playback.get(row["idx"], {})
                for flag, key in (("Vflag", "Vts"), ("fflag", "fts")):
                    if row.get("u", 1) and row.get(flag, 1):
                        require(key in signals, "Missing playback data")
                row["filename"] = next(iter(signals.values()), "")
            system.add(name, param_dict=row)

    def groups():
        buses = ((str(number), idx) for number, idx in enumerate(system.Bus.idx.v, 1))
        yield "Bus", "Bus", buses, ("Vm", "Va", "Vr", "Vi")
        for name in case:
            if name in ("Bus", "Output", "_config", "_files"):
                continue
            model = system.models[name]
            ids = ((f"{name}:{idx}", idx) for idx in model.idx.v)
            yield "Branch" if name == "Line" else name, name, ids, variables(model)

    return monitors(selection, groups())
