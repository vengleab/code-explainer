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

    def test_nested_calls_show_where_the_argument_came_from(self):
        steps = self.trace(
            "def plus(a, b):\n    return a + b\n\n"
            "def square(a):\n    return a ** 2\n\nsquare(plus(4, 5))"
        )
        self.assertEqual([s["line"] for s in steps], [1, 4, 7, 2, 7, 5, 7])
        self.assertEqual(steps[0]["definition"], {"name": "plus", "parameters": "a, b"})
        plus, nine, square, result, end = [s["call"] for s in steps[2:]]
        self.assertEqual(plus["arguments"], {"a": "4", "b": "5"})
        self.assertEqual((nine["formula"], nine["value"]), ("4 + 5", "9"))
        self.assertEqual(square["inputs"], [plus["id"]])
        self.assertEqual(square["arguments"], {"a": "9"})
        self.assertEqual(square["group"], plus["group"])
        self.assertTrue(square["standalone"])
        self.assertEqual((result["formula"], result["value"]), ("9 ** 2", "81"))
        self.assertEqual(end, {"kind": "resume", "id": square["id"]})
        self.assertEqual(steps[-2]["variables"]["a"]["text"], "9")
        self.assertEqual(steps[-1]["variables"], {})
        self.assertEqual(steps[-1]["stdout"], "")

    def test_caller_resumes_with_result_and_side_effects_run_once(self):
        steps = self.trace(
            "def double(x):\n    print(x)\n    return x * 2\n"
            "def outer(x):\n    y = double(x)\n    return y + 1\n"
            "answer = outer(5)\nprint(answer)"
        )
        outer, double, child_return, resume, result, end = [s["call"] for s in steps if "call" in s]
        self.assertEqual(double["parent"], outer["id"])
        self.assertEqual(double["inputs"], [])
        self.assertEqual(child_return["value"], "10")
        self.assertEqual(resume, {"kind": "resume", "id": double["id"]})
        self.assertEqual(result["value"], "11")
        self.assertEqual(end["id"], outer["id"])
        self.assertEqual(steps[-2]["variables"]["answer"]["text"], "11")
        self.assertEqual(steps[-1]["stdout"], "5\n11\n")

    def test_recursive_calls_return_in_reverse_order(self):
        steps = self.trace("def fact(n):\n    if n < 2:\n        return 1\n    return n * fact(n-1)\nprint(fact(3))")
        events = [s["call"] for s in steps if "call" in s]
        first, second, third = events[:3]
        self.assertEqual([second["parent"], third["parent"]], [first["id"], second["id"]])
        self.assertEqual([(e["id"], e["value"]) for e in events if e["kind"] == "return"],
                         [(third["id"], "1"), (second["id"], "2"), (first["id"], "6")])
        self.assertEqual(steps[-1]["stdout"], "6\n")

    def test_repeated_calls_with_identical_values_are_distinct(self):
        steps = self.trace("def f(n):\n    return n\nfor i in [1, 1]:\n    y = f(f(i))")
        a, b, c, d = [s["call"] for s in steps if s.get("call", {}).get("kind") == "enter"]
        self.assertNotEqual(a["group"], c["group"])
        self.assertEqual(b["inputs"], [a["id"]])
        self.assertEqual(d["inputs"], [c["id"]])

    def test_failed_function_has_no_return_value(self):
        steps = self.trace("def reciprocal(x):\n    return 1 / x\nreciprocal(0)")
        self.assertIn("ZeroDivisionError", steps[-1]["error"])
        self.assertEqual([s["call"]["kind"] for s in steps if "call" in s], ["enter"])

    def test_multiline_call_matches_inputs_by_source_position(self):
        steps = self.trace(
            "def f(x):\n    return x\ndef add(a, b):\n    return a + b\n"
            "add(\n    f(4),\n    b=f(4)\n)"
        )
        a, b, add = [s["call"] for s in steps if s.get("call", {}).get("kind") == "enter"]
        self.assertEqual(add["inputs"], [a["id"], b["id"]])
        self.assertEqual(a["group"], add["group"])
        self.assertEqual(b["group"], add["group"])
