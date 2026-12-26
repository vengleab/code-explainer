"""HTTP controller for the NumPy and pandas canvas models."""
from .routes import make_route

if __package__ == "controllers":
    from models.canvas_execution import ModelError
    from models.sandbox import ExecutionTimeout, UnsafeCodeError
    from views.responses import json_response
else:
    from ..models.canvas_execution import ModelError
    from ..models.sandbox import ExecutionTimeout, UnsafeCodeError
    from ..views.responses import json_response


def make_canvas_app(route_path, analyze, *, usage, limits):
    """Serve a canvas model and describe its drawing limits on GET."""
    def get(start_response, query):
        return json_response(start_response, 200, {"ok": True, "usage": usage, "limits": limits})

    def post(start_response, payload):
        try:
            model = analyze(payload.get("code", ""))
        except (ModelError, UnsafeCodeError, ExecutionTimeout) as exc:
            return json_response(start_response, 400, {"error": str(exc)})
        except Exception as exc:
            return json_response(start_response, 500, {"error": f"{type(exc).__name__}: {exc}"})
        return json_response(start_response, 200, model)

    return make_route(route_path, get, post)
