"""WSGI entrypoint for the pandas canvas visualizer."""
if __package__:
    from .models.pandas_model import MAX_ROWS, MAX_COLS, analyze
    from .controllers.canvas import make_canvas_app
else:  # Vercel imports this file as a top-level module.
    from models.pandas_model import MAX_ROWS, MAX_COLS, analyze
    from controllers.canvas import make_canvas_app

ROUTE_PATH = "/api/visualize-pandas"

app = make_canvas_app(
    ROUTE_PATH,
    analyze,
    usage="POST {code} -> {dfs, target}",
    limits={"max_rows": MAX_ROWS, "max_cols": MAX_COLS},
)
