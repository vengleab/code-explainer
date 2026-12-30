"""Build GIF frames by tracing, analyzing and rendering each execution step.

PythonVisualizer corrects loop headers and passes loop metadata to the composer.
PandasVisualizer identifies array masks for cell highlighting.
"""
if __package__ == "controllers":
    from models.calls import CallTrace
    from models.loops import find_for_loops, fix_loop_headers
    from models.masks import find_array_mask_filters
    from models.tracer import PandasTracer, PythonTracer
    from models.walkthrough import walkthrough
    from views.composer import PandasComposer, PythonComposer
    from views.theme import get_palette
else:
    from ..models.calls import CallTrace
    from ..models.loops import find_for_loops, fix_loop_headers
    from ..models.masks import find_array_mask_filters
    from ..models.tracer import PandasTracer, PythonTracer
    from ..models.walkthrough import walkthrough
    from ..views.composer import PandasComposer, PythonComposer
    from ..views.theme import get_palette

MS_MIN, MS_MAX = 200, 2000


class Visualizer:
    """Base pipeline. Construct with the endpoint's allowed-import policy."""

    # The plain-Python timings; PandasVisualizer overrides all three. Also read
    # by gif.make_gif_app, so `default_ms` is defined only here.
    default_ms = 900
    default_code_size = 34
    final_duration_mult = 2.6   # the last frame lingers this many x longer

    def __init__(self, allowed_imports):
        self.allowed_imports = allowed_imports

    # ── hooks ─────────────────────────────────────────────────────────
    def build_walkthrough(self, source):
        calls = CallTrace() if self.tracer_type is PythonTracer else None
        steps = self.tracer_type(self.allowed_imports).trace(source, calls=calls)
        return walkthrough(source, steps, calls)

    def _trace_and_analyze(self, source):
        """Return (steps, context). Override per mode."""
        raise NotImplementedError

    def _make_composer(self, palette_colors, code_size, context):
        """Return the FrameComposer for this mode. Override."""
        raise NotImplementedError

    # ── template method ───────────────────────────────────────────────
    def build_frames(self, source, ms=None, code_size=None, scale=1.0, palette="dark"):
        ms = self.default_ms if ms is None else ms
        code_size = self.default_code_size if code_size is None else code_size
        ms = max(MS_MIN, min(MS_MAX, ms))
        steps, context = self._trace_and_analyze(source)
        composer = self._make_composer(get_palette(palette), code_size, context)
        frames = composer.render_frames(steps, source.splitlines(), scale)
        durations = [int(ms * self.final_duration_mult) if step.is_final else ms for step in steps]
        return frames, durations


class PythonVisualizer(Visualizer):
    tracer_type = PythonTracer

    def _trace_and_analyze(self, source):
        loops = find_for_loops(source)
        steps = fix_loop_headers(self.tracer_type(self.allowed_imports).trace(source), loops)
        return steps, loops

    def _make_composer(self, palette_colors, code_size, context):
        return PythonComposer(palette_colors, code_size, loops=context)


class PandasVisualizer(Visualizer):
    tracer_type = PandasTracer
    default_ms = 1100
    default_code_size = 17
    final_duration_mult = 2.4

    def _trace_and_analyze(self, source):
        steps = self.tracer_type(self.allowed_imports).trace(source)
        return steps, find_array_mask_filters(source)

    def _make_composer(self, palette_colors, code_size, context):
        return PandasComposer(palette_colors, code_size, mask_filters=context)
