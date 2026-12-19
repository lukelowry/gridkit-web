"""Shared studies for a resident Python solver."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from case_data import Case, Device, StudyError, gridkit_format, load
from run import session

fixtures = Path(__file__).resolve().parent


class Contract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = cls.enterClassContext(session())

    def simulate(self, infinite=False, **changes):
        settings = load(fixtures / "TwoBus.solver.json")
        out = []
        source = fixtures / "TwoBus.case.json"
        _, prepare, *_ = self.engine
        with TemporaryDirectory() as folder:
            # V1 = 1, Zline = 0.01 + j0.1, Zload = 1. Thus Igen = V2.
            v = 1 / complex(1.01, 0.1)
            state = {"buses": {"1": {"Vr": 1, "Vi": 0}, "2": {"Vr": v.real, "Vi": v.imag}}, "devices": {}}
            if not infinite:
                # A real machine lets every engine exercise the same study and error paths.
                case = load(source)
                case["buses"][0]["class"] = "Bus"
                machine = dict(mva=200, H=5, D=0, Ra=0, Tdop=8, Tdopp=0.03, Tqop=0.5, Tqopp=0.05,
                               Xd=1.8, Xdp=0.3, Xdpp=0.2, Xq=1.7, Xqp=0.55, Xqpp=0.2, Xl=0.15, S10=0, S12=0)
                case["devices"].append({"class": "Genrou", "id": "g", "ports": {"bus": 1}, "params": machine})
                state["devices"]["g"] = {"ir": v.real, "ii": v.imag}
                source = Path(folder) / "machine.case.json"
                source.write_text(json.dumps(case))
            point = Path(folder) / "initial.state.json"
            point.write_text(json.dumps(state))
            settings["state_file"] = str(point)
            prepare({**settings, "system_model_file": str(source), **changes}, out.append)()
        names = out[0].decode().strip().split(",")
        return settings, dict(zip(names, np.frombuffer(b"".join(out[1:]), "<f8").reshape(-1, len(names)).T))

    def test_describes_itself(self):
        info = self.engine[0]
        json.dumps(info, allow_nan=False)
        gridkit = info["formats"]["gridkit"]
        self.assertEqual(gridkit["caseEncoding"], "json")
        self.assertEqual(gridkit["events"], ["fault_on", "fault_off", "in_service", "out_of_service"])

    def test_publishes_the_limits_it_enforces(self):
        devices = {"Branch": Device("Line", reads="R X", buses="bus1 bus2", monitors="p1 p2"),
                   "LoadZ": Device("Shunt", reads="R", only="X=0", positive="R", buses="bus")}
        limits = [{k: p[k] for k in p.keys() & {"only", "positive"}} for p in gridkit_format(devices)["models"][1]["parameters"]]
        self.assertEqual(limits, [{"positive": True}, {"only": 0}])
        case = load(fixtures / "TwoBus.case.json")
        Case(case, {}, devices)
        for params, reason in (({"R": 1, "X": 2}, "X = 0"), ({"R": 0, "X": 0}, "R > 0")):
            case["devices"][1]["params"] = params
            with self.assertRaisesRegex(StudyError, reason):
                Case(case, {}, devices)

    def check_fault(self, infinite):
        settings, rows = self.simulate(infinite=infinite)
        voltage = rows["Bus_2_Vm"]
        self.assertTrue((np.diff(rows["t"]) >= 0).all() and rows["t"][0] == 0)
        self.assertAlmostEqual(rows["t"][-1], settings["tmax"])
        self.assertLess(voltage.min(), voltage[0] / 2)
        self.assertGreater(voltage[-1], voltage.min())
        if infinite:
            self.assertAlmostEqual(voltage[-1], voltage[0], places=5)
        # Bus 1 supplies the load, so power leaves bus 1 and enters bus 2.
        self.assertAlmostEqual(rows["Branch_line_p2"][0], voltage[0] ** 2, places=5)
        self.assertLess(rows["Branch_line_p1"][0], -rows["Branch_line_p2"][0])

    def test_solver_selection_replaces_case_outputs(self):
        selection = {"Bus": {"*": ["Va"], "2": ["Vr", "Vi"]}, "Branch": {"*": ["p1"], "line": []}}
        _, rows = self.simulate(monitored_variables=selection)
        self.assertEqual(set(rows), {"t", "Bus_1_Va", "Bus_2_Vr", "Bus_2_Vi"})

    def test_fault_with_a_machine(self):
        self.check_fault(infinite=False)

    def test_infinite_bus(self):
        if self.engine[0]["formats"]["gridkit"]["synchronousReference"]:
            with self.assertRaisesRegex(StudyError, "synchronous reference"):
                self.simulate(infinite=True)
        else:
            self.check_fault(infinite=True)

    def test_refuses_the_same_studies(self):
        fault = {"type": "fault_on", "time": 0.1, "bus": 2, "R": 0, "X": 0.1}
        for changes in ({"events": [fault]}, {"events": [{**fault, "bus": 9}]}, {"max_steps": 5}, {"partition_file": "p"},
                        {"events": [{"type": "out_of_service", "time": 0.1, "device": "load"}]}):
            with self.subTest(changes), self.assertRaises(StudyError):
                self.simulate(**changes)


if __name__ == "__main__":
    unittest.main()
