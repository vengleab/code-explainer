"""WSGI entrypoint for the NumPy canvas visualizer."""
if __package__:
    from .models.numpy_model import MAX_DIM, MAX_1D, analyze
    from .controllers.canvas import make_canvas_app
else:  # Vercel imports this file as a top-level module.
    from models.numpy_model import MAX_DIM, MAX_1D, analyze
    from controllers.canvas import make_canvas_app

ROUTE_PATH = "/api/visualize-numpy"

app = make_canvas_app(
    ROUTE_PATH,
    analyze,
    usage="POST {code} -> {arrays, oneD, target}",
    limits={"max_dim": MAX_DIM, "max_1d": MAX_1D},
)
