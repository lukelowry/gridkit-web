"""GridKit device fields accepted by each translation. Names after '=' are ANDES inputs."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Device:
    model: str
    fields: str
    buses: str = ""
    inputs: str = ""
    outputs: str = ""
    state: str = ""
    monitors: str = ""

    @property
    def parameters(self):
        return {parts[0]: parts[-1] for parts in (item.split("=") for item in self.fields.split())}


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
