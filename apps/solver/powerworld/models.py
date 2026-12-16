"""The GridKit inputs consumed by the translator, also used for GET /."""

from case_data import Device
from esapp import grid as g
from esapp.schema import Role

machine = (
    "H=TSH D=TSD Ra=TSRa Tdop=TSTdo Tdopp=TSTdo:1 Tqopp=TSTqo:1 "
    "Xd=TSXd Xdp=TSXd:1 Xdpp=TSXd:2 Xq=TSXq Xl=TSXl S10=TSS1 S12=TSS1:1 mva"
)
exciter = (
    "Tr=TSTr Ka=TSKa Ta=TSTa Ke=TSKe Te=TSTe Kf=TSKf "
    "Vrmin=TSVrMin Vrmax=TSVrMax E1=TSE E2=TSE:1 Se1=TSSE Se2=TSSE:1"
)
turbine = "R=TSR T1=TST:1 T2=TST:2 T3=TST:3"
curve = " ".join(f"{name}{i}=TS{name}" + (f":{i}" if i else "") for name in ("Gv", "Pgv") for i in range(6))
filters = " ".join(f"{key}{i}=TS{key}:{i}" for key in "AT" for i in range(1, 7))

devices = {
    "Branch": Device(g.Branch, "R X G B Gmag Bmag", "bus1 bus2", state="tap phase", monitors="p1 q1 p2 q2"),
    "LoadZ": Device(g.Load, "R X", "bus"),
    "LoadZIP": Device(g.Load, "alphaI alphaP", "bus", state="ir ii"),
    "Genrou": Device(
        g.MachineModel_GENROU,
        machine + " Tqop=TSTqo Xqp=TSXq:1 Xqpp",
        "bus",
        "pmech efd",
        "speed",
        "ir ii",
        "omega delta",
    ),
    "Gensal": Device(g.MachineModel_GENSAL, machine, "bus", "pmech efd", "speed", "ir ii", "omega delta"),
    "Regca": Device(
        g.MachineModel_REGC_A,
        "mva Tg=TSTd TM=TSTLVPL Rqmax=Iqrmax Rqmin=Iqrmin Rpmax=TSrrpwr sL=TSLVPLSW "
        "IL1=TSLVPL1 VL0=TSzerox VL1=TSbrkpt VA0=TSLvpnt VA1=TSLvpnt:1 Vhvmax=TSVlim Qmin Khv Xe",
        "bus",
        "ipcmd iqcmd",
        "ir ii pbranch qbranch",
        "ir ii",
    ),
    "Reecb": Device(
        g.Exciter_REECB1,
        "mva=TSMWCap PfFlag=TSpfaflg VFlag=TSvltflg QFlag=TSvarflg Pqflag=TSPqflag Trv=TSTV Tp=TSTp "
        "Vdip=TSVdip Vup=TSVup dbd1=TSVdbd:1 dbd2=TSVdbd:2 kqv=TSKqv Iql1=TSIql:1 Iqh1=TsIqh:1 "
        "Qmax=TSQmax Qmin=TSQmin Kqp=TSKqp Kqi=TSKqi Vmax=TSVmax Vmin=TSVmin Kvp=TSKvp Kvi=TSKvi "
        "Tiq=TSTiq Tpord=TSTpo dPmax=TSRpmax dPmin=TSRPmin Pmax=TSPmax Pmin=TSPmin Imax=TSImax",
        "bus",
        "pe qgen qext pref",
        "ipcmd iqcmd",
    ),
    "Repca": Device(
        g.PlantController_REPCA1,
        "mva VcompFlag=VcompFlag RefFlag=RefFlag Freqflag=FreqFlag Tfltr=TSTf Vfrz=TSVfrz Rc=TSRc Xc=TSXc "
        "Kc=TSKc dbdlow=Dbd dbdupper=Dbd:3 emax=TSMaxerr emin=TSMinerr Kp=TSKp Ki=TSKi "
        "Qmax=TSQmax Qmin=TSQmin Tft=Tft Tfv=TSTfv Tp=TSTp fdbd1=Dbd:1 fdbd2=Dbd:2 Ddn=Ddn Dup=Dup "
        "femax=Femax femin=Femin Kpg=Kpg Kig=Kig Pmax=TSPmax Pmin=TSPmin Tlag=TSTlag",
        "bus",
        "ir ii p q",
        "qext pext",
    ),
    "Tgov1": Device(
        g.Governor_TGOV1,
        turbine + " Trate=TSTrate Pvmin=TSVmin Pvmax=TSVmax Dt=TSDt",
        inputs="speed",
        outputs="pmech",
    ),
    "GastPti": Device(
        g.Governor_GAST_PTI,
        turbine + " Trate At=TSAt Kt=TSKt Vmax=TSVmax Vmin=TSVmin Dturb=TSDturb",
        inputs="speed",
        outputs="pmech",
    ),
    "Hygov": Device(
        g.Governor_HYGOV,
        "Trate=TSTrate Rperm=TSRperm Rtemp=TSRtemp Tr=TSTr Tf=TSTf Tg=TSTg Velm=TSVelm "
        "Gmax=TSGmax Gmin=TSGmin Tw=TSTw At=TSAt Dturb=TSDturb Qnl=TSQnl Tn=TSTn Tnp=TSTnp "
        "db1=TSDb:1 db2=TSDb:2 Hdam=TSHdam " + curve,
        inputs="speed",
        outputs="pmech",
    ),
    "Ieeet1": Device(g.Exciter_IEEET1, exciter + " Tf=TSTf Ispdlim=TSSpdmlt", "bus", "speed vs", "efd"),
    "Esdc1a": Device(
        g.Exciter_ESDC1A,
        exciter + " Tb=TSTb Tc=TSTc Tf1=TSTf:1 Spdmlt=TSSpdmlt UEL=TSUEL exclim=TSExcLim",
        "bus",
        "speed vs",
        "efd",
    ),
    "SexsPti": Device(
        g.Exciter_SEXS_PTI,
        "Ta=TSTaSlashTb Tb=TSTb Te=TSTe K=TSK Efdmax=TSEfdMax Efdmin=TSEfdMin",
        "bus",
        "vs",
        "efd",
    ),
    "Ieeest": Device(
        g.Stabilizer_IEEEST,
        filters + " Ks=TSKs Lsmin=TSLsmin Lsmax=TSLsmax Vcl=TSVcl Vcu=TSVcu Tdelay=TSTdelay",
        inputs="input",
        outputs="output",
    ),
}


def describe(version):
    def fields(names, **extra):
        return [dict(name=k, description=k, **extra) for k in names.split()]

    models = []
    for name, spec in devices.items():
        params = []
        for key, target in spec.parameters.items():
            if target in spec.targets:
                field = spec.model.schema.field(target)
                if not field.role & Role.ENTERABLE:
                    raise RuntimeError(f"{spec.model.__name__}.{target} cannot be assigned")
            params.append({"name": key, "description": key, "units": "", "symbol": key})
        monitors = [
            {"name": k, "description": k, "units": "rad" if k == "delta" else "p.u."}
            for k in spec.monitors.split()
        ]
        models.append(
            {
                "class": name,
                "description": spec.model.__name__,
                "requiresState": "ir" in spec.state,
                "parameters": params,
                "buses": fields(spec.buses),
                "inputs": fields(spec.inputs),
                "outputs": fields(spec.outputs),
                "initial_values": fields(spec.state, units=""),
                "monitors": monitors,
            }
        )
    gridkit = {
        "models": models,
        "states": True,
        "partitions": False,
        "events": ["fault_on", "fault_off", "in_service", "out_of_service"],
    }
    return {"engine": {"PowerWorld": version}, "formats": {"gridkit": gridkit}}
