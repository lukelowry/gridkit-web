import base64
import io
import json
import tempfile
import unittest
from pathlib import Path

import andes
import numpy as np

from case import AndesCase
from case_data import load
from models import describe
from native import series_files
from run import prepare

root = Path(__file__).resolve().parents[5]


def export(example):
    system = andes.load(andes.get_case(example), setup=False, no_output=True)
    stream = io.StringIO()
    andes.io.json.write(system, stream, overwrite=True)
    return json.loads(stream.getvalue(), parse_constant=lambda _: None)


def simulate(case, **study):
    frames = []
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "case.json"
        path.write_text(json.dumps(case, allow_nan=False), encoding="utf-8")
        study["system_model_file"] = path
        prepare(study, frames.append)()
    columns = frames[0].decode().strip().split(",")
    rows = np.asarray([np.frombuffer(frame, dtype="<f8") for frame in frames[1:]])
    assert rows.shape[1] == len(columns)
    assert np.isfinite(rows).all() and (np.diff(rows[:, 0]) >= 0).all()
    assert np.isclose(rows[-1, 0], study["tmax"])
    return dict(zip(columns, rows.T))


class SolverTests(unittest.TestCase):
    def test_advertises_installed_models_and_exported_inputs(self):
        formats = describe()["formats"]
        native = {item["class"]: item for item in formats["andes"]["models"]}
        system = andes.System(no_output=True)
        self.assertEqual(native.keys(), system.models.keys())
        for name, model in system.models.items():
            item = native[name]
            self.assertEqual({p["name"] for p in item["parameters"] + item["buses"]},
                             {key for key, field in model.params.items() if field.export})
        translated = {item["class"]: item for item in formats["gridkit"]["models"]}
        self.assertTrue(formats["andes"]["native"])
        self.assertFalse(formats["gridkit"]["native"])
        self.assertEqual(formats["gridkit"]["caseEncoding"], "json")
        self.assertEqual(formats["andes"]["caseEncoding"], "json")
        self.assertTrue(formats["gridkit"]["positiveBusNumbers"])
        self.assertFalse(formats["gridkit"]["synchronousReference"])
        self.assertTrue(translated["Genrou"]["requiresState"])
        speed = next(item for item in translated["Genrou"]["monitors"] if item["name"] == "omega")
        self.assertEqual(speed["description"], "Rotor speed deviation from nominal")
        self.assertNotIn("Gensal", translated)

    def test_unsupported_device_is_not_replaced(self):
        case = load(root / "packages/solver/test/python/TwoBus.case.json")
        case["devices"][-1]["class"] = "Gensal"
        with self.assertRaisesRegex(ValueError, "Gensal"):
            AndesCase(case, {})

    def test_native_device_output_and_line_switch(self):
        case = export("kundur/kundur_full.xlsx")
        idx = case["GENROU"][0]["idx"]
        selection = {"GENROU": {f"GENROU:{idx}": ["omega"]}, "Bus": {"1": ["Vr"]}}
        event = dict(time=0.05, type="out_of_service", device="Line:" + str(case["Line"][-1]["idx"]))
        data = simulate(case, tmax=0.1, events=[event], monitored_variables=selection)
        self.assertIn("Bus_1_Vr", data)
        self.assertAlmostEqual(data[f"GENROU_GENROU:{idx}_omega"][0], 1.0)
        self.assertEqual(sum(key.endswith("_omega") for key in data), 1)

    def test_playback_uses_selected_workbook(self):
        case = export("ieee14/ieee14_plbvfu1.xlsx")
        workbook = Path(andes.get_case("ieee14/plbvf.xlsx")).read_bytes()
        case["_files"] = {"plbvf.xlsx": base64.b64encode(workbook).decode()}
        data = simulate(case, tmax=0.1, monitored_variables={"PLBVFU1": {"*": ["omega"]}})
        self.assertTrue(any(key.startswith("PLBVFU1_") for key in data))

    def test_time_series_cannot_read_other_files(self):
        with tempfile.TemporaryDirectory() as directory:
            for path in ("missing.csv", "/tmp/read.csv", "../file.csv", "file.txt"):
                with self.subTest(path=path), self.assertRaises(ValueError):
                    series_files(directory, {"TimeSeries": [{"path": path}], "_files": {"../file.csv": "MQ=="}})

    def test_gridkit_operating_points(self):
        for name in ("IEEE39", "WECC240"):
            path = root / "library/cases" / name
            with self.subTest(case=name):
                case = load(path / f"{name}.case.json")
                state = path / "states" / f"{name}.state.json"
                voltages = load(state)["buses"]
                data = simulate(case, state_file=state, tmax=0.05, monitored_variables={"Bus": {"*": ["Vm"]}})
                for bus, value in voltages.items():
                    expected = abs(complex(value["Vr"], value["Vi"]))
                    self.assertAlmostEqual(data[f"Bus_{bus}_Vm"][0], expected, delta=1e-4)
