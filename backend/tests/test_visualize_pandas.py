"""
Tests for pandas_model.analyze() — the data model behind the Pandas canvas visualizer page.
"""
import json
import unittest
from io import BytesIO

from backend.models.pandas_model import analyze, ModelError
from backend import visualize_pandas

HEADER = "import pandas as pd\nimport numpy as np\n"
INIT_DF = HEADER + "df = pd.DataFrame({'dept': ['eng', 'eng', 'sales'], 'salary': [90, 60, 50]})\n"


class PandasTargetDetectionTests(unittest.TestCase):
    def test_groupby_aggregation(self):
        model = analyze(INIT_DF + "summary = df.groupby('dept').mean()")
        self.assertEqual(model["target"]["mode"], "groupby")
        self.assertEqual(model["target"]["out"], "summary")
        self.assertIn("summary", model["dfs"])
        self.assertEqual(model["dfs"]["summary"]["columns"], ["salary"])
        gb = model["target"]["groupby"]
        self.assertEqual(gb["keys"], ["dept"])
        self.assertEqual(gb["agg"], "mean")
        self.assertEqual(gb["columns"], ["dept", "salary"])
        self.assertEqual(len(gb["groups"]), 2)
        self.assertEqual(gb["groups"][0]["key"], "eng")
        self.assertEqual(gb["groups"][0]["row_indices"], [0, 1])
        self.assertEqual(gb["groups"][0]["split"]["data"], [["eng", 90], ["eng", 60]])
        self.assertEqual(gb["groups"][0]["apply"]["data"], [["eng", 75]])
        self.assertEqual(gb["groups"][1]["key"], "sales")
        self.assertEqual(gb["groups"][1]["apply"]["data"], [["sales", 50]])

    def test_groupby_split_apply_combine_interleaved(self):
        code = (
            HEADER
            + "df = pd.DataFrame({'key': ['A', 'B', 'C', 'A', 'B', 'C'], 'data': [1, 2, 3, 4, 5, 6]})\n"
            + "out = df.groupby('key').sum()"
        )
        model = analyze(code)
        gb = model["target"]["groupby"]
        self.assertEqual(gb["agg"], "sum")
        self.assertEqual(gb["columns"], ["key", "data"])
        self.assertEqual([g["key"] for g in gb["groups"]], ["A", "B", "C"])
        self.assertEqual(gb["groups"][0]["split"]["data"], [["A", 1], ["A", 4]])
        self.assertEqual(gb["groups"][0]["apply"]["data"], [["A", 5]])
        self.assertEqual(gb["groups"][1]["split"]["data"], [["B", 2], ["B", 5]])
        self.assertEqual(gb["groups"][1]["apply"]["data"], [["B", 7]])
        self.assertEqual(gb["groups"][2]["split"]["data"], [["C", 3], ["C", 6]])
        self.assertEqual(gb["groups"][2]["apply"]["data"], [["C", 9]])

    def test_groupby_series_selection(self):
        code = (
            HEADER
            + "sales = pd.DataFrame({'key': ['A', 'B', 'A'], 'data': [10, 20, 30], 'other': [1, 2, 3]})\n"
            + "out = sales.groupby('key')['data'].sum()"
        )
        model = analyze(code)
        self.assertEqual(model["target"]["mode"], "groupby")
        self.assertEqual(model["target"]["source"], "sales")
        gb = model["target"]["groupby"]
        self.assertEqual(gb["columns"], ["key", "data"])
        self.assertEqual(gb["groups"][0]["apply"]["data"], [["A", 40]])
        self.assertEqual(gb["groups"][1]["apply"]["data"], [["B", 20]])

    def test_groupby_as_index_false(self):
        code = (
            HEADER
            + "df = pd.DataFrame({'key': ['A', 'B', 'A'], 'data': [1, 2, 4]})\n"
            + "out = df.groupby('key', as_index=False).sum()"
        )
        model = analyze(code)
        gb = model["target"]["groupby"]
        self.assertEqual(gb["keys"], ["key"])
        self.assertEqual(gb["columns"], ["key", "data"])
        self.assertEqual(gb["groups"][0]["apply"]["data"], [["A", 5]])
        self.assertEqual(gb["groups"][1]["apply"]["data"], [["B", 2]])

    def test_filter_mask(self):
        model = analyze(INIT_DF + "top = df[df['salary'] > 55]")
        self.assertEqual(model["target"]["mode"], "filter")
        self.assertEqual(model["target"]["out"], "top")
        self.assertEqual(len(model["dfs"]["top"]["data"]), 2)

    def test_filter_highlights_rows_but_not_all_columns(self):
        target = analyze(INIT_DF + "df[df['salary'] < 80]")["target"]
        self.assertEqual(target["active_rows"], [1, 2])
        self.assertIsNone(target["active_cols"])

    def test_selection_highlights_source_column_by_position(self):
        target = analyze(INIT_DF + "staff = df\nstaff[['salary']]")["target"]
        self.assertEqual(target["mode"], "slice")
        self.assertEqual(target["source"], "staff")
        self.assertEqual(target["active_cols"], [1])

    def test_multi_key_groupby_with_named_aggregation(self):
        code = INIT_DF + "df['team'] = ['a', 'a', 'b']\n" + (
            "df.groupby(by=['dept', 'team'])['salary'].agg('sum')"
        )
        groupby = analyze(code)["target"]["groupby"]
        self.assertEqual(groupby["keys"], ["dept", "team"])
        self.assertEqual(groupby["agg"], "sum")
        self.assertEqual(groupby["groups"][0]["row_indices"], [0, 1])
        self.assertEqual(groupby["groups"][0]["apply"]["data"], [["eng", "a", 150]])

    def test_new_column_assignment(self):
        model = analyze(INIT_DF + "df['bonus'] = df['salary'] * 0.1")
        self.assertEqual(model["target"]["mode"], "transform")
        self.assertIn("bonus", model["dfs"]["df"]["columns"])

    def test_column_assignment_keeps_both_tables(self):
        model = analyze(INIT_DF + "staff = df.copy()\nstaff['bonus'] = staff['salary'] * 0.1")
        target = model["target"]
        self.assertEqual(target["source"], "staff")
        self.assertEqual(target["before"]["columns"], ["dept", "salary"])
        self.assertEqual(target["column"], "bonus")
        self.assertEqual(target["result"]["data"][0], ["eng", 90, 9])

    def test_sort_values(self):
        model = analyze(INIT_DF + "ranked = df.sort_values(by='salary', ascending=False)")
        self.assertEqual(model["target"]["mode"], "sort")
        self.assertEqual(model["target"]["out"], "ranked")
        self.assertEqual(model["dfs"]["ranked"]["data"][0][1], 90)

    def test_fillna(self):
        code = HEADER + "df = pd.DataFrame({'a': [1, np.nan, 3]})\nfilled = df.fillna(0)"
        model = analyze(code)
        self.assertEqual(model["target"]["mode"], "fillna")
        self.assertEqual(model["dfs"]["filled"]["data"][1][0], 0)


class PandasWsgiTests(unittest.TestCase):
    def call(self, method="POST", body=None, path=visualize_pandas.ROUTE_PATH):
        raw = json.dumps(body or {}).encode() if body is not None else b""
        environ = {
            "REQUEST_METHOD": method,
            "PATH_INFO": path,
            "CONTENT_LENGTH": str(len(raw)),
            "wsgi.input": BytesIO(raw),
        }
        captured = []
        chunks = visualize_pandas.app(environ, lambda status, headers: captured.append((status, headers)))
        return int(captured[0][0].split()[0]), json.loads(b"".join(chunks))

    def test_post_returns_pandas_model(self):
        status, payload = self.call(body={"code": INIT_DF + "top = df[df['salary'] > 55]"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["target"]["mode"], "filter")
        self.assertIn("df", payload["dfs"])

    def test_user_error_returns_400(self):
        status, payload = self.call(body={"code": "x = 1"})
        self.assertEqual(status, 400)
        self.assertIn("error", payload)


if __name__ == "__main__":
    unittest.main()
