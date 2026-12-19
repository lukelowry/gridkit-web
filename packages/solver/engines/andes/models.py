"""Describe the installed ANDES registry and the implemented GridKit translations."""
import andes

from case_data import EVENTS, Device, gridkit_format

# Names after '=' are ANDES inputs.

devices = {
    "Branch": Device("Line", "R=r X=x G=g B=b Gmag=g1 Bmag=b1", "bus1 bus2",
                     state="tap phase", monitors="p1 q1 p2 q2"),
    "LoadZ": Device("Shunt", reads="R X", buses="bus"),
    "LoadZIP": Device("ZIP", reads="alphaI alphaP", buses="bus", state="ir ii"),
    "Genrou": Device("GENROU", "H=M D Ra=ra Tdop=Td10 Tdopp=Td20 Tqop=Tq10 Tqopp=Tq20 "
                     "Xd=xd Xdp=xd1 Xdpp=xd2 Xq=xq Xqp=xq1 Xqpp=xq2 Xl=xl S10 S12 mva=Sn",
                     "bus", "pmech efd", "speed", "ir ii", "omega delta"),
    "Tgov1": Device("TGOV1", "Trate=Tn R T1 T2 T3 Pvmin=VMIN Pvmax=VMAX Dt", inputs="speed", outputs="pmech"),
    "GastPti": Device("GAST", "Trate=Tn R T1 T2 T3 At=AT Kt=KT Vmax=VMAX Vmin=VMIN Dturb=Dt",
                      inputs="speed", outputs="pmech"),
    "Hygov": Device("HYGOV", "Trate=Tn Rperm=R Rtemp=r Tr Tf Tg Velm=VELM Gmax=GMAX Gmin=GMIN "
                    "Tw At Dturb=Dt Qnl=qNL", only="Tn=0 Tnp=0 db1=0 db2=0 Hdam=1", inputs="speed", outputs="pmech"),
    "Ieeet1": Device("IEEET1", "Tr=TR Ka=KA Ta=TA Ke=KE Te=TE Kf=KF Tf=TF Vrmin=VRMIN Vrmax=VRMAX "
                     "E1 E2 Se1=SE1 Se2=SE2", "bus", "speed vs", "efd", only="Ispdlim=0"),
    "Esdc1a": Device("ESDC1A", "Tr=TR Ka=KA Ta=TA Tb=TB Tc=TC Vrmax=VRMAX Vrmin=VRMIN Ke=KE Te=TE "
                     "Kf=KF Tf1=TF1 E1 E2 Se1=SE1 Se2=SE2", "bus", "speed vs", "efd", only="Spdmlt=0 UEL=2 exclim=0"),
    "SexsPti": Device("SEXS", "Ta=TATB Tb=TB Te=TE K Efdmax=EMAX Efdmin=EMIN", "bus", "vs", "efd"),
    "Ieeest": Device("IEEEST", "A1 A2 A3 A4 A5 A6 T1 T2 T3 T4 T5 T6 Ks=KS Lsmin=LSMIN "
                     "Lsmax=LSMAX Vcl=VCL Vcu=VCU", only="Tdelay=0", inputs="input", outputs="output"),
    "Regca": Device("REGCA1", "mva=Sn Tg TM=Tfltr Rqmax=Iqrmax Rqmin=Iqrmin Rpmax=Rrpwr sL=Lvplsw "
                    "IL1=Lvpl1 VL0=Zerox VL1=Brkpt VA0=Lvpnt0 VA1=Lvpnt1 Vhvmax=Volim Qmin=Iolim Khv",
                    "bus", "ipcmd iqcmd", "ir ii pbranch qbranch", "ir ii", only="Xe=0"),
    "Reecb": Device("REECB1", "PfFlag=PFFLAG VFlag=VFLAG QFlag=QFLAG Pqflag=PQFLAG Trv Tp Vdip Vup "
                    "dbd1 dbd2 kqv=Kqv Iql1 Iqh1 Qmax=QMax Qmin=QMin Kqp Kqi Vmax=VMAX Vmin=VMIN Kvp Kvi "
                    "Tiq Tpord dPmax dPmin Pmax=PMAX Pmin=PMIN Imax", "bus", "pe qgen qext pref", "ipcmd iqcmd",
                    reads="mva"),
    "Repca": Device("REPCA1", "VcompFlag=VCFlag RefFlag Freqflag=Fflag Tfltr Vfrz Rc Xc Kc dbdlow=dbd1 "
                    "dbdupper=dbd2 emax emin Kp Ki Qmax Qmin Tft Tfv Tp fdbd1 fdbd2 Ddn Dup femax femin "
                    "Kpg Kig Pmax Pmin Tlag=Tg", "bus", "ir ii p q", "qext pext", reads="mva"),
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


def describe():
    models = andes.System(no_output=True).models
    # Converted quantities need the input units and description.
    converted = {("Genrou", "H"): "Inertia constant", ("SexsPti", "Ta"): "Lead time constant"}

    def translated(name, key):
        if (name, key) in converted:
            return dict(name=key, description=converted[name, key], units="s", symbol=key)
        spec = devices[name]
        return parameter(key, models[spec.model].params.get(spec.targets.get(key)))

    return {"engine": {"ANDES": andes.__version__}, "formats": {
        "gridkit": gridkit_format(devices, translated),
        "andes": dict(models=[native_model(k, model) for k, model in models.items()],
                      native=True, caseEncoding="json", positiveBusNumbers=False, synchronousReference=False,
                      states=False, partitions=False, events=list(EVENTS)),
    }}
