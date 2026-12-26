"""Format JSON and GIF responses for WSGI."""
import json


STATUS_REASONS = {
    200: "OK", 400: "Bad Request", 404: "Not Found",
    405: "Method Not Allowed", 500: "Internal Server Error",
}


def status_line(code):
    return f"{code} {STATUS_REASONS.get(code, 'Error')}"


def json_response(start_response, status, payload):
    """Serialize `payload` as the whole JSON response body.

    `allow_nan=False` on purpose: NaN/Infinity are not valid JSON and would
    reach the browser as an unparseable token, so this raises instead.
    """
    body = json.dumps(payload, allow_nan=False).encode("utf-8")
    start_response(status_line(status), [
        ("Content-Type", "application/json"),
        ("Content-Length", str(len(body))),
    ])
    return [body]


def gif_response(start_response, gif_bytes):
    start_response(status_line(200), [
        ("Content-Type", "image/gif"),
        ("Content-Length", str(len(gif_bytes))),
        # Let external fetchers (e.g. Google Slides' image proxy) cache the
        # result instead of re-running the trace on every request.
        ("Cache-Control", "public, max-age=86400"),
    ])
    return [gif_bytes]
