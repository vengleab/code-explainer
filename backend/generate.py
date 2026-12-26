"""WSGI entrypoint for /api/generate."""
if __package__:
    from .controllers.gif import make_gif_app
    from .controllers.visualizer import PythonVisualizer
    from .models.sandbox import STDLIB_IMPORTS
    from .views.encoding import encode_gif
else:  # Vercel imports this file as a top-level module.
    from controllers.gif import make_gif_app
    from controllers.visualizer import PythonVisualizer
    from models.sandbox import STDLIB_IMPORTS
    from views.encoding import encode_gif

ROUTE_PATH = "/api/generate"

ALLOWED_IMPORTS = set(STDLIB_IMPORTS)

# Quality presets: map a user-facing label to (code font size, final downscale).
# The Lanczos downscale keeps the canvas proportional so file size scales with
# quality.
QUALITY_PRESETS = {
    "low":    {"code_size": 22, "scale": 0.6},
    "medium": {"code_size": 34, "scale": 1.0},
    "high":   {"code_size": 46, "scale": 1.4},
}

_visualizer = PythonVisualizer(ALLOWED_IMPORTS)

# Re-exported for tests and the golden-image tooling.
build_frames = _visualizer.build_frames

app = make_gif_app(ROUTE_PATH, _visualizer, QUALITY_PRESETS)
