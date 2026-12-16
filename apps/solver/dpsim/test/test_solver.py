import json
import tempfile
import unittest
from itertools import product
from pathlib import Path

import numpy as np
from case import axis
from case_data import StudyError
from run import session

library = Path(__file__).resolve().parents[4] / "library" / "cases" / "IEEE39"
FAULT = [{"type": "fault_on", "time": 1, "bus": 16, "R": 0.001, "X": 0.02},
         {"type": "fault_off", "time": 1.15, "bus": 16}]
# GridKit at rel_tol 1e-6. Without the ExciterDC1 correction the later voltages miss by 0.06.
REFERENCE = (("Bus_16_Vm", 1.05, 0.591, 0.01), ("Bus_16_Vm", 1.3, 1.040, 0.01), ("Bus_16_Vm", 2, 1.064, 0.01),
             ("Branch_branch_1_2_1_p1", 1.05, 1.895, 0.02))


def simulate(edit=lambda case: None, **settings):
    case = json.loads((library / "IEEE39.case.json").read_text())
    for row in case["buses"]:
        row["mon"] = ["Vm"]
    for row in case["devices"]:
        row["mon"] = {"Genrou": ["omega"], "Branch": ["p1"]}.get(row["class"], [])
    edit(case)
    out = []
    with tempfile.TemporaryDirectory() as directory, session() as (_, prepare):
        path = Path(directory) / "study.case.json"
        path.write_text(json.dumps(case))
        prepare({"system_model_file": str(path), "state_file": str(library / "states" / "IEEE39.state.json"),
                 "tmax": 2, **settings}, out.append)()
    names = out[0].decode().strip().split(",")
    return dict(zip(names, np.frombuffer(b"".join(out[1:]), "<f8").reshape(-1, len(names)).T))


class Solver(unittest.TestCase):
    def test_axis_keeps_the_operational_impedance(self):
        x, xp, xpp, xl, tp, tpp = 1.8, 0.3, 0.2, 0.15, 8.0, 0.03
        xt, slow, fast, leak = axis(x, xp, xpp, xl, tp, tpp)
        self.assertTrue(xpp < xt < x and slow > fast > 0 and leak > 0)
        self.assertAlmostEqual(slow * fast, tp * tpp)

    def test_holds_the_operating_point(self):
        rows = simulate()
        self.assertEqual(len(rows["t"]), 201)
        for name, values in rows.items():
            if name != "t":
                self.assertLess(np.ptp(values), 1e-6, name)

    def test_fault_matches_gridkit(self):
        rows = simulate(events=FAULT)
        for name, time, expected, delta in REFERENCE:
            self.assertAlmostEqual(rows[name][round(time / 0.01)], expected, delta=delta, msg=f"{name} at {time}")

    def test_rejects_what_dpsim_leaves_out(self):
        def saturate(case):
            next(row for row in case["devices"] if row["class"] == "Genrou")["params"]["S10"] = 0.1

        with self.assertRaisesRegex(StudyError, "S10 = 0"):
            simulate(saturate)
        with self.assertRaisesRegex(StudyError, "rel_tol"):
            simulate(rel_tol=1e-6)
        with self.assertRaisesRegex(StudyError, "integration step"):
            simulate(events=[{**FAULT[0], "time": 1.0004}, FAULT[1]])


if __name__ == "__main__":
    unittest.main()
