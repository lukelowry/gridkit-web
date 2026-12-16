"""Describe the installed ANDES registry and the implemented GridKit translations."""
import andes

from translation.models import devices


def port(name, field=None):
    return dict(name=name, description=getattr(field, "info", None) or name)


def quantity(name, field=None, units=None):
    return dict(**port(name, field), units=units or getattr(field, "unit", None) or "")


def parameter(name, field, native=False):
    item = dict(**quantity(name, field), symbol=getattr(field, "tex_name", None) or name)
    if native:
        item["required"] = field.property["mandatory"]
        if getattr(field, "model", None):
            item["reference"] = field.model
    return item


def variables(model):
    return {**model.states, **model.algebs}


def native_model(name, model):
    buses, parameters = [], []
    for key, field in model.params.items():
        if not field.export:
            continue
        if getattr(field, "model", None) in ("Bus", "ACNode"):
            buses.append(port(key, field))
        else:
            parameters.append(parameter(key, field, native=True))
    return {"class": name, "description": model.group, "parameters": parameters, "buses": buses,
            "inputs": [], "outputs": [], "initial_values": [],
            "monitors": [quantity(key, field) for key, field in variables(model).items()]}


def translated_model(name, spec, model):
    params = []
    for key, target in spec.parameters.items():
        # Converted quantities need the input units and description.
        if (name, key) == ("Genrou", "H"):
            params.append(dict(name=key, description="Inertia constant", units="s", symbol="H"))
        elif (name, key) == ("SexsPti", "Ta"):
            params.append(dict(name=key, description="Lead time constant", units="s", symbol="Ta"))
        else:
            field = None if (name, key) == ("Hygov", "Tn") else model.params.get(target)
            params.append(parameter(key, field))
    return {"class": name, "description": spec.model, "requiresState": "ir" in spec.state, "parameters": params,
            "buses": [port(k) for k in spec.buses.split()],
            "inputs": [port(k) for k in spec.inputs.split()],
            "outputs": [port(k) for k in spec.outputs.split()],
            "initial_values": [quantity(k) for k in spec.state.split()],
            "monitors": [quantity(k, variables(model).get(k), "rad" if k == "delta" else "p.u.")
                         for k in spec.monitors.split()]}


def describe():
    models = andes.System(no_output=True).models
    events = ["fault_on", "fault_off", "in_service", "out_of_service"]
    return {"engine": {"ANDES": andes.__version__}, "formats": {
        "gridkit": dict(models=[translated_model(k, spec, models[spec.model]) for k, spec in devices.items()],
                        states=True, partitions=False, events=events),
        "andes": dict(models=[native_model(k, model) for k, model in models.items()],
                      states=False, partitions=False, events=events),
    }}
