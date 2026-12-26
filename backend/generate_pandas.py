"""WSGI entrypoint for /api/generate-pandas."""
if __package__:
    from .controllers.gif import make_gif_app
    from .controllers.visualizer import PandasVisualizer
    from .models.sandbox import STDLIB_IMPORTS
    from .views.encoding import encode_gif
else:  # Vercel imports this file as a top-level module.
    from controllers.gif import make_gif_app
    from controllers.visualizer import PandasVisualizer
    from models.sandbox import STDLIB_IMPORTS
    from views.encoding import encode_gif

ROUTE_PATH = "/api/generate-pandas"

ALLOWED_IMPORTS = STDLIB_IMPORTS | {"pandas", "numpy", "pd", "np"}

# Denser presets than the plain-Python endpoint: table grids read fine smaller.
QUALITY_PRESETS = {
    "low":    {"code_size": 11, "scale": 0.6},
    "medium": {"code_size": 17, "scale": 1.0},
    "high":   {"code_size": 24, "scale": 1.4},
}

_visualizer = PandasVisualizer(ALLOWED_IMPORTS)

# Re-exported for tests and the golden-image tooling.
build_frames = _visualizer.build_frames

app = make_gif_app(ROUTE_PATH, _visualizer, QUALITY_PRESETS)
