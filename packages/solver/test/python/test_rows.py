import unittest

import numpy as np
from rows import recorder


class RowsTest(unittest.TestCase):
    def test_preserves_changes_at_equal_times_once(self):
        voltage, frames = np.array([1.0]), []
        record = recorder([("Bus", 1, "Vm", "Bus_1_Vm")], lambda model, key, ids: lambda: voltage, frames.append)
        record(1)
        record(1)
        voltage[0] = 0.75
        record(1)
        record(1)
        self.assertEqual(frames[0], b"t,Bus_1_Vm\n")
        self.assertEqual([np.frombuffer(data, dtype="<f8").tolist() for data in frames[1:]], [[1, 1], [1, 0.75]])


if __name__ == "__main__":
    unittest.main()
