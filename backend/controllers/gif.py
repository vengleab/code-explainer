"""HTTP controller for animated GIFs, interactive frames and shareable links."""
import base64
from urllib.parse import parse_qs

from .routes import make_route

if __package__ == "controllers":
    from models.sandbox import MAX_CODE_LEN, ExecutionTimeout, UnsafeCodeError
    from views.encoding import build_json_payload, encode_gif
    from views.responses import gif_response, json_response
else:
    from ..models.sandbox import MAX_CODE_LEN, ExecutionTimeout, UnsafeCodeError
    from ..views.encoding import build_json_payload, encode_gif
    from ..views.responses import gif_response, json_response


def make_gif_app(route_path, visualizer, quality_presets):
    """Serve a GIF visualizer, using its own quality presets and default timing."""
    default_ms = visualizer.default_ms

    def _render(code, ms, output_format, palette, quality):
        if output_format == "trace":
            return visualizer.build_walkthrough(code)
        preset = quality_presets.get(quality, quality_presets["medium"])
        frames, durations = visualizer.build_frames(
            code, ms=int(ms), code_size=preset["code_size"], scale=preset["scale"], palette=palette)
        if output_format == "json":
            return build_json_payload(frames, durations)
        return encode_gif(frames, durations)

    def _generate_or_error(start_response, code, ms, output_format="gif", palette="dark", quality="medium"):
        if not isinstance(code, str) or not code.strip():
            return json_response(start_response, 400, {"error": "'code' must be a non-empty string"})
        if len(code) > MAX_CODE_LEN:
            return json_response(start_response, 400, {"error": f"code too long (max {MAX_CODE_LEN} characters)"})
        if not isinstance(ms, (int, float)):
            ms = default_ms
        try:
            result = _render(code, ms, output_format, palette, quality)
        except (UnsafeCodeError, ExecutionTimeout) as e:
            return json_response(start_response, 400, {"error": str(e)})
        except Exception as e:
            return json_response(start_response, 500, {"error": f"{type(e).__name__}: {e}"})
        if output_format in ("json", "trace"):
            return json_response(start_response, 200, result)
        return gif_response(start_response, result)

    def get(start_response, query):
        params = parse_qs(query)
        if "c" not in params:
            return json_response(start_response, 200, {
                "ok": True,
                "usage": "POST {code, ms, palette} -> image/gif, or GET ?c=<base64url(code)>&ms=N&pal=dark|light -> image/gif",
            })

        encoded = params["c"][0]
        try:
            padded = encoded + "=" * (-len(encoded) % 4)
            code = base64.urlsafe_b64decode(padded).decode("utf-8")
        except ValueError:
            return json_response(start_response, 400, {
                "error": "invalid 'c' parameter (expected base64url-encoded UTF-8 code)",
            })
        try:
            ms = int(params.get("ms", [default_ms])[0])
        except ValueError:
            ms = default_ms
        return _generate_or_error(start_response, code, ms, palette=params.get("pal", ["dark"])[0])

    def post(start_response, payload):
        return _generate_or_error(
            start_response,
            payload.get("code", ""),
            payload.get("ms", default_ms),
            output_format=payload.get("format", "gif"),
            palette=payload.get("palette", "dark"),
            quality=payload.get("quality", "medium"),
        )

    return make_route(route_path, get, post)
