import unittest

from case_data import StudyError
from study import Fault, Study, Switching

ON = {"type": "fault_on", "time": 1, "bus": 1, "R": 0, "X": 0.1}
OFF = {"type": "fault_off", "time": 2, "bus": 1}
TRIP = {"type": "out_of_service", "time": 1, "device": "line"}


def study(honors=(), **settings):
    return Study({"system_model_file": "a.case.json", "tmax": 5, **settings}, {1}, {"line": True}, honors)


class StudyTest(unittest.TestCase):
    def test_pairs_events(self):
        read = study(events=[OFF, ON, TRIP])
        self.assertEqual(read.faults, [Fault(1, 1, 2, 0.1j)])
        self.assertEqual(read.switching, [Switching("line", 1, False)])

    def test_refuses_what_an_engine_cannot_do(self):
        for settings in ({"partition_file": "p"}, {"rel_tol": 1e-6}, {"surprise": 1}, {"tmax": float("nan")}, {"events": [ON]},
                         {"events": [OFF]}, {"events": [{**ON, "X": 0}, OFF]}, {"events": [{**ON, "bus": 9}, OFF]},
                         {"events": [TRIP, TRIP]}, {"events": [{**TRIP, "device": "gen"}]}, {"events": [{**TRIP, "time": 6}]},
                         {"events": [{"type": "explode", "time": 1}]}, {"dt_fixed": 0.001, "max_order": 2}):
            with self.subTest(settings), self.assertRaises(StudyError):
                study(**settings)

    def test_steps(self):
        self.assertEqual(study().steps(0.002), (0.002, 5))
        self.assertEqual(study(dt_monitor=0.005).steps(0.002), (0.00125, 4))
        self.assertEqual(study({"dt_fixed"}, dt_fixed=0.005, max_order=2).steps(0.002), (0.005, 2))
        with self.assertRaises(StudyError):
            study({"dt_fixed"}, dt_fixed=0.003, max_order=2).steps(0.002)


if __name__ == "__main__":
    unittest.main()
