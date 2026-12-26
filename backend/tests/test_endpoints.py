"""HTTP contracts shared by the GIF and canvas endpoints."""
import base64
import json
import unittest
from io import BytesIO

from backend import generate, generate_pandas, visualize_numpy, visualize_pandas


GIF_APPS = {
    "/api/generate": generate.app,
    "/api/generate-pandas": generate_pandas.app,
}
MODEL_APPS = {
    visualize_numpy.ROUTE_PATH: visualize_numpy.app,
    visualize_pandas.ROUTE_PATH: visualize_pandas.app,
}


def request(app, path, method="POST", body=b"", query=""):
    responses = []
    environ = {
        "PATH_INFO": path,
        "REQUEST_METHOD": method,
        "QUERY_STRING": query,
        "CONTENT_LENGTH": str(len(body)),
        "wsgi.input": BytesIO(body),
    }
    data = b"".join(app(environ, lambda *args: responses.append(args)))
    [(status, headers)] = responses
    return int(status.split()[0]), dict(headers), data


class EndpointTests(unittest.TestCase):
    def test_routing_and_invalid_json(self):
        for path, app in (GIF_APPS | MODEL_APPS).items():
            for url, method, status, error in [
                (path + "/other", "POST", 404, "not found"),
                (path, "PUT", 405, "method not allowed"),
                (path, "POST", 400, "invalid JSON body"),
            ]:
                with self.subTest(path=url, method=method):
                    actual, headers, body = request(app, url, method, b"{")
                    self.assertEqual(actual, status)
                    self.assertEqual(headers["Content-Type"], "application/json")
                    self.assertEqual(json.loads(body), {"error": error})

    def test_gif_share_url_matches_post_with_default_timing(self):
        code = "x = 42"
        encoded = base64.urlsafe_b64encode(code.encode()).decode().rstrip("=")
        for path, app in GIF_APPS.items():
            with self.subTest(path=path):
                post = request(app, path, body=json.dumps({"code": code, "palette": "light"}).encode())
                get = request(app, path, "GET", query=f"c={encoded}&pal=light&ms=invalid")
                self.assertEqual(get[0], 200)
                self.assertEqual(get[1]["Content-Type"], "image/gif")
                self.assertEqual(get, post)

    def test_model_limits(self):
        limits = {
            "/api/visualize-numpy": {"max_dim": 12, "max_1d": 20},
            "/api/visualize-pandas": {"max_rows": 12, "max_cols": 10},
        }
        for path, app in MODEL_APPS.items():
            with self.subTest(path=path):
                status, _, body = request(app, path, "GET")
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body)["limits"], limits[path])

    def test_model_errors_in_setup_and_expression(self):
        for path, app in MODEL_APPS.items():
            for code, message in [
                ("bad = 1 / 0\nout = missing[1:]", "ZeroDivisionError: division by zero"),
                ("import numpy as np\na = np.arange(3)\nout = a + missing", "NameError: name 'missing' is not defined"),
                ("import os\nout = a[1:]", "import of 'os' is not allowed"),
            ]:
                with self.subTest(path=path, code=code):
                    status, _, body = request(app, path, body=json.dumps({"code": code}).encode())
                    self.assertEqual(status, 400)
                    self.assertEqual(json.loads(body), {"error": message})
