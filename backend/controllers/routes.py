"""Shared path matching, method dispatch and JSON request decoding."""
import json

if __package__ == "controllers":  # Vercel imports from the backend directory.
    from views.responses import json_response
else:
    from ..views.responses import json_response


def make_route(route_path, get, post):
    """Dispatch a single path, decoding JSON only for POST requests."""
    def app(environ, start_response):
        method = environ.get("REQUEST_METHOD", "GET")
        path = (environ.get("PATH_INFO") or "/").partition("?")[0]
        if path != route_path:
            return json_response(start_response, 404, {"error": "not found"})
        if method == "GET":
            return get(start_response, environ.get("QUERY_STRING") or "")
        if method != "POST":
            return json_response(start_response, 405, {"error": "method not allowed"})

        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
            body = environ["wsgi.input"].read(length) if length else b""
            payload = json.loads(body or b"{}")
        except ValueError:
            return json_response(start_response, 400, {"error": "invalid JSON body"})
        return post(start_response, payload)

    return app
