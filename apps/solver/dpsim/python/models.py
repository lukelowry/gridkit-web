"""The GridKit inputs DPsim represents exactly. `only` marks what its equations leave out."""

from importlib.metadata import version

from case_data import Device, gridkit_format
from dpsimpy import signal, sp

machine = "H Tdop Tdopp Tqopp Xd Xdp Xdpp Xq Xl mva"
linear = "D=0 Ra=0 S10=0 S12=0"
exciter = "Tr Ka Ta Ke=Kef Te=Tef Kf Vrmin=MinVa Vrmax=MaxVa"

devices = {
    "Branch": Device(sp.ph1.Inductor, reads="R X G B Gmag Bmag", buses="bus1 bus2",
                     state="tap phase", monitors="p1 q1 p2 q2"),
    "LoadZ": Device(sp.ph1.Load, reads="R X", buses="bus"),
    "LoadZIP": Device(sp.ph1.Load, only="alphaI=0 alphaP=0", buses="bus", state="ir ii"),
    "Genrou": Device(sp.ph1.SynchronGenerator6aOrderVBR, reads=machine + " Tqop Xqp Xqpp", only=linear, buses="bus",
                     inputs="pmech efd", outputs="speed", state="ir ii", monitors="omega delta"),
    "Gensal": Device(sp.ph1.SynchronGenerator5OrderVBR, reads=machine, only=linear, buses="bus",
                     inputs="pmech efd", outputs="speed", state="ir ii", monitors="omega delta"),
    "Tgov1": Device(signal.SteamTurbineGovernor, "R T1=T3 Pvmin=Pmin Pvmax=Pmax", reads="Trate T2 T3", only="Dt=0",
                    inputs="speed", outputs="pmech"),
    "Ieeet1": Device(signal.ExciterDC1Simp, exciter + " Tf", reads="E1 E2", only="Se1=0 Se2=0 Ispdlim=0",
                     buses="bus", inputs="speed vs", outputs="efd"),
    "Esdc1a": Device(signal.ExciterDC1, exciter + " Tf1=Tf Tb Tc", reads="E1 E2",
                     only="Se1=0 Se2=0 Spdmlt=0 UEL=2 exclim=0", buses="bus", inputs="speed vs", outputs="efd"),
    "SexsPti": Device(signal.ExciterStatic, "Ta Tb Te K=Ka Efdmax=MaxEfd Efdmin=MinEfd",
                      buses="bus", inputs="vs", outputs="efd"),
    "Ieeest": Device(signal.PSS1A, "T1 T2 T3 T4 T6=Tw Lsmin=Vs_min Lsmax=Vs_max", reads="T5 Ks",
                     only="A1=0 A2=0 A3=0 A4=0 A5=0 A6=0 Vcl=0 Vcu=0 Tdelay=0", positive="T6", inputs="input", outputs="output"),
}


def describe():
    return {"engine": {"DPsim": version("dpsim")}, "formats": {"gridkit": gridkit_format(devices)}}
