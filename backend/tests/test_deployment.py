"""Smoke-test each WSGI entrypoint with only its declared Python bundle."""
import glob
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]

# Load each app in a fresh interpreter so package imports cannot mask missing files.
CHECK_APP = """
import importlib, io, json, sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
service = importlib.import_module(sys.argv[1])
if service.ROUTE_PATH.startswith("/api/generate"):
    from views.canvas import MONO, MONO_B
    assert all(Path(path).is_file() for path in (MONO, MONO_B))

body = json.dumps({"code": "import os"}).encode()
environ = {
    "PATH_INFO": service.ROUTE_PATH,
    "REQUEST_METHOD": "POST",
    "CONTENT_LENGTH": str(len(body)),
    "wsgi.input": io.BytesIO(body),
}
statuses = []
service.app(environ, lambda status, headers: statuses.append(status))
assert statuses == ["400 Bad Request"], statuses
"""


class DeploymentTests(unittest.TestCase):
    def test_serverless_imports_and_error_handling(self):
        config = json.loads((ROOT / "vercel.json").read_text())
        for build in config["builds"]:
            if build["use"] != "@vercel/python":
                continue
            entry = Path(build["src"])
            with self.subTest(entry=entry), TemporaryDirectory() as tmp:
                bundle = Path(tmp)
                for pattern in [build["src"], *build["config"]["includeFiles"]]:
                    for path in glob.iglob(pattern, root_dir=ROOT, recursive=True):
                        if "__pycache__" in Path(path).parts or not (ROOT / path).is_file():
                            continue
                        dest = bundle / path
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(ROOT / path, dest)
                result = subprocess.run(
                    [sys.executable, "-I", "-c", CHECK_APP, entry.stem],
                    cwd=bundle / entry.parent, capture_output=True, text=True, timeout=30,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
