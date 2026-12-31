import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import scalars


class ScalarTests(unittest.TestCase):
    def test_only_field_projections(self):
        field = {"field": "total", "type": "i64"}
        scalars.validate({"count.read": field})
        for invalid in [None, {}, [], {"cap.batch": field}, {"bad\n": field},
                        {"read": dict(field, type="json")}, {"read": dict(field, extra=True)},
                        {"read": dict(field, field="values.len()")}, {"read": dict(field, field="x.y")},
                        {"read": dict(field, field=3)}, {f"c{i}": field for i in range(65)}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                scalars.validate(invalid)

    def test_window_grant_required(self):
        config = {"scalarReads": {"read": {"field": "count", "type": "i64"}}}
        with self.assertRaisesRegex(cli.Problem, "Window.commands"):
            cli.check_declarations(config, {"windows": [{"commands": ["change"]}]})
