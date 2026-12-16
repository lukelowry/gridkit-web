"""Describe the installed ANDES registry and the implemented GridKit translations."""
import andes

from case_data import Device

# Names after '=' are ANDES inputs.

devices = {
    "Branch": Device("Line", "R=r X=x G=g B=b Gmag=g1 Bmag=b1", "bus1 bus2",
                     state="tap phase", monitors="p1 q1 p2 q2"),
    "LoadZ": Device("Shunt", "R X", "bus"),
    "LoadZIP": Device("ZIP", "alphaI alphaP", "bus", state="ir ii"),
    "Genrou": Device("GENROU", "H=M D Ra=ra Tdop=Td10 Tdopp=Td20 Tqop=Tq10 Tqopp=Tq20 "
                     "Xd=xd Xdp=xd1 Xdpp=xd2 Xq=xq Xqp=xq1 Xqpp=xq2 Xl=xl S10 S12 mva=Sn",
                     "bus", "pmech efd", "speed", "ir ii", "omega delta"),
    "Tgov1": Device("TGOV1", "Trate=Tn R T1 T2 T3 Pvmin=VMIN Pvmax=VMAX Dt", inputs="speed", outputs="pmech"),
    "GastPti": Device("GAST", "Trate=Tn R T1 T2 T3 At=AT Kt=KT Vmax=VMAX Vmin=VMIN Dturb=Dt",
                      inputs="speed", outputs="pmech"),
    "Hygov": Device("HYGOV", "Trate=Tn Rperm=R Rtemp=r Tr Tf Tg Velm=VELM Gmax=GMAX Gmin=GMIN "
                    "Tw At Dturb=Dt Qnl=qNL Tn Tnp db1 db2 Hdam", inputs="speed", outputs="pmech"),
    "Ieeet1": Device("IEEET1", "Tr=TR Ka=KA Ta=TA Ke=KE Te=TE Kf=KF Tf=TF Vrmin=VRMIN Vrmax=VRMAX "
                     "E1 E2 Se1=SE1 Se2=SE2 Ispdlim=Switch", "bus", "speed vs", "efd"),
    "Esdc1a": Device("ESDC1A", "Tr=TR Ka=KA Ta=TA Tb=TB Tc=TC Vrmax=VRMAX Vrmin=VRMIN Ke=KE Te=TE "
                     "Kf=KF Tf1=TF1 Spdmlt=Switch E1 E2 Se1=SE1 Se2=SE2 UEL exclim", "bus", "speed vs", "efd"),
    "SexsPti": Device("SEXS", "Ta=TATB Tb=TB Te=TE K Efdmax=EMAX Efdmin=EMIN", "bus", "vs", "efd"),
    "Ieeest": Device("IEEEST", "A1 A2 A3 A4 A5 A6 T1 T2 T3 T4 T5 T6 Ks=KS Lsmin=LSMIN "
                     "Lsmax=LSMAX Vcl=VCL Vcu=VCU Tdelay", inputs="input", outputs="output"),
    "Regca": Device("REGCA1", "mva=Sn Tg TM=Tfltr Rqmax=Iqrmax Rqmin=Iqrmin Rpmax=Rrpwr sL=Lvplsw "
                    "IL1=Lvpl1 VL0=Zerox VL1=Brkpt VA0=Lvpnt0 VA1=Lvpnt1 Vhvmax=Volim Qmin=Iolim Khv Xe",
                    "bus", "ipcmd iqcmd", "ir ii pbranch qbranch", "ir ii"),
    "Reecb": Device("REECB1", "mva PfFlag=PFFLAG VFlag=VFLAG QFlag=QFLAG Pqflag=PQFLAG Trv Tp Vdip Vup "
                    "dbd1 dbd2 kqv=Kqv Iql1 Iqh1 Qmax=QMax Qmin=QMin Kqp Kqi Vmax=VMAX Vmin=VMIN Kvp Kvi "
                    "Tiq Tpord dPmax dPmin Pmax=PMAX Pmin=PMIN Imax", "bus", "pe qgen qext pref", "ipcmd iqcmd"),
    "Repca": Device("REPCA1", "mva VcompFlag=VCFlag RefFlag Freqflag=Fflag Tfltr Vfrz Rc Xc Kc dbdlow=dbd1 "
                    "dbdupper=dbd2 emax emin Kp Ki Qmax Qmin Tft Tfv Tp fdbd1 fdbd2 Ddn Dup femax femin "
                    "Kpg Kig Pmax Pmin Tlag=Tg", "bus", "ir ii p q", "qext pext"),
}


def port(name, field=None):
    return dict(name=name, description=getattr(field, "info", None) or name)


def quantity(name, field):
    return dict(**port(name, field), units=getattr(field, "unit", None) or "")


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
    return spec.describe(name, params)


def describe():
    models = andes.System(no_output=True).models
    events = ["fault_on", "fault_off", "in_service", "out_of_service"]
    return {"engine": {"ANDES": andes.__version__}, "formats": {
        "gridkit": dict(models=[translated_model(k, spec, models[spec.model]) for k, spec in devices.items()],
                        states=True, partitions=False, events=events),
        "andes": dict(models=[native_model(k, model) for k, model in models.items()],
                      states=False, partitions=False, events=events),
    }}
