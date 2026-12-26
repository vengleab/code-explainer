"""Student-facing snapshots show effects of the highlighted line."""
import json
import unittest

from backend import generate, generate_pandas
from backend.tests.test_endpoints import request


class WalkthroughTests(unittest.TestCase):
    def trace(self, code, app=generate):
        status, _, body = request(app.app, app.ROUTE_PATH, body=json.dumps({"code": code, "format": "trace"}).encode())
        self.assertEqual(status, 200)
        return json.loads(body)["steps"]

    def test_running_total_and_duplicate_elements(self):
        steps = self.trace("nums = [2, 2]\ntotal = 0\nfor n in nums:\n    total += n\n    print(total)")
        self.assertNotIn("n", steps[1]["variables"])
        self.assertEqual(steps[3]["variables"]["total"]["text"], "2")
        self.assertEqual(steps[4]["stdout"], "2\n")
        self.assertEqual(steps[6]["loop"]["index"], 1)
        self.assertEqual(steps[6]["calculation"]["operands"][0]["value"], "2")
        self.assertEqual(steps[-1]["stdout"], "2\n4\n")

    def test_long_list_keeps_the_current_item_in_view(self):
        steps = self.trace("items = list(range(50))\nfor item in items:\n    print(item)")
        items = steps[-2]["variables"]["items"]
        self.assertEqual(items["items"][49 - items["start"]], "49")

    def test_error_at_failing_line(self):
        steps = self.trace("x = 0\ny = 1 / x")
        self.assertEqual(steps[-1]["line"], 2)
        self.assertIn("ZeroDivisionError", steps[-1]["error"])

    def test_dataframe_is_a_grid(self):
        steps = self.trace("import pandas as pd\ndf = pd.DataFrame({'a': [1,2]})", generate_pandas)
        self.assertEqual(steps[-1]["variables"]["df"]["rows"], [["1"], ["2"]])
