"""
backend/models/tracer.py — execute a snippet under sys.settrace and snapshot each line.

`Tracer` (Template Method) owns the machinery that is identical for both
visualizers: the AST safety pre-check, compiling, the settrace line/return loop,
the MAX_STEPS / wall-clock guards, stdout capture, and building the synthetic
final step. Subclasses fill in the parts that genuinely differ:

  - PythonTracer  — records every line in the snippet (including inside functions
                    the snippet defines), snapshots *all* showable locals, and
                    reads final state from the module frame's `return` event.
  - PandasTracer  — records only module-level lines (so pandas internals and
                    .apply() lambdas don't explode the step count), snapshots
                    only DataFrames/Series/1D-2D ndarrays/scalars, and reads
                    final state by scanning the namespace after exec().

IMPORTANT (see fix_loop_headers in loops.py): the "line" event fires *before*
the line's bytecode runs, so each step snapshots state as it is *entering* that
line. Loop headers are corrected downstream for this.
"""
import copy
import io
import sys
import time
import types
from contextlib import redirect_stdout

from .sandbox import (
    MAX_STEPS,
    TRACE_TIMEOUT_SECONDS,
    ExecutionTimeout,
    StepLimitExceeded,
    check_safe,
    make_restricted_globals,
)
from .steps import PythonStep, Step


class Tracer:
    """Base tracer. Subclasses select a step type and snapshot policy."""

    step_type = Step
    filename = "<snippet>"          # compile name + the frame filter key
    trace_into_nonrecording = True  # keep tracing (vs stop) in frames we don't record
    track_return = False            # capture final state from the return event?

    def __init__(self, allowed_imports):
        self.allowed_imports = allowed_imports

    # ── hooks ─────────────────────────────────────────────────────────
    def should_record(self, frame):
        """Whether line events in `frame` become steps."""
        return frame.f_code.co_filename == self.filename

    def snapshot(self, frame):
        """Return the {name: value} snapshot drawn for this line. Override."""
        raise NotImplementedError

    def final_variables(self, namespace, last_return_vars, steps):
        """Return the {name: value} state for the synthetic final step. Override."""
        raise NotImplementedError

    def make_step(self, line, variables, stdout, is_final=False, error=None):
        return self.step_type(line=line, variables=variables, stdout=stdout,
                              is_final=is_final, error=error)

    # ── template method ───────────────────────────────────────────────
    def trace(self, source, *, calls=None):
        """Execute `source` under the sandbox and return the list of Steps."""
        check_safe(source, self.allowed_imports)
        compiled = compile(source, self.filename, "exec")
        if calls is not None:
            calls.prepare(source)
        steps = []
        stdout_buffer = io.StringIO()
        start_time = time.monotonic()
        last_return_vars = None

        def tracer(frame, event, arg):
            nonlocal last_return_vars
            if not self.should_record(frame):
                return tracer if self.trace_into_nonrecording else None
            if event == "line":
                if len(steps) >= MAX_STEPS:
                    raise StepLimitExceeded(f"step limit ({MAX_STEPS}) reached")
                if time.monotonic() - start_time > TRACE_TIMEOUT_SECONDS:
                    raise ExecutionTimeout(f"tracing exceeded {TRACE_TIMEOUT_SECONDS}s")
                steps.append(self.make_step(frame.f_lineno, self.snapshot(frame),
                                            stdout_buffer.getvalue()))
            elif event == "return" and self.track_return:
                # Fires once the traced frame finishes; the only point where the
                # effect of the *last* executed line is observable (line events
                # snapshot *before* each line runs).
                last_return_vars = self.snapshot(frame)
            if calls is not None:
                calls.observe(frame, event, arg, steps, stdout_buffer, self.snapshot)
            return tracer

        namespace = make_restricted_globals(self.allowed_imports)
        error_message = None
        with redirect_stdout(stdout_buffer):
            previous_trace = sys.gettrace()
            sys.settrace(tracer)
            try:
                exec(compiled, namespace)
            except (StepLimitExceeded, ExecutionTimeout) as exc:
                error_message = str(exc)
            except Exception as exc:
                error_message = f"{type(exc).__name__}: {exc}"
            finally:
                sys.settrace(previous_trace)

        final_vars = self.final_variables(namespace, last_return_vars, steps)
        if calls is not None and last_return_vars is not None:
            final_vars = last_return_vars
        steps.append(self.make_step(None, final_vars, stdout_buffer.getvalue(),
                                    is_final=True, error=error_message))
        return steps


def _is_showable(value):
    """Exclude modules, functions, classes, and methods from the variables panel."""
    return not isinstance(value, (types.ModuleType, types.FunctionType,
                                  types.BuiltinFunctionType, type, types.MethodType))


class PythonTracer(Tracer):
    """Plain-Python tracer: deep-copies every showable local per line."""

    step_type = PythonStep
    track_return = True

    def snapshot(self, frame):
        snapshot = {}
        for name, value in frame.f_locals.items():
            if name.startswith("__") or not _is_showable(value):
                continue
            try:
                snapshot[name] = copy.deepcopy(value)
            except Exception:
                snapshot[name] = repr(value)
        return snapshot

    def final_variables(self, namespace, last_return_vars, steps):
        if last_return_vars:
            return last_return_vars
        return steps[-1].variables if steps else {}


def _snapshot_pandas_value(value):
    """Copy DataFrames/Series/1D-2D ndarrays/scalars for the snapshot; return (kept, copy)."""
    import pandas as pd  # local import: only the pandas tracer needs it
    import numpy as np
    if isinstance(value, (pd.DataFrame, pd.Series)):
        return True, value.copy()
    if isinstance(value, np.ndarray) and value.ndim in (1, 2):
        return True, value.copy()
    is_scalar = isinstance(value, (int, float, str, bool)) or (
        hasattr(value, "dtype") and getattr(value, "shape", None) == ())
    if is_scalar:
        try:
            return True, copy.copy(value)
        except Exception:
            return False, None
    return False, None


class PandasTracer(Tracer):
    """Pandas tracer: snapshots DataFrames/Series/scalars, module-level lines only."""

    filename = "<snip>"
    trace_into_nonrecording = False  # don't step into pandas internals / .apply lambdas

    def should_record(self, frame):
        return frame.f_code.co_filename == self.filename and frame.f_code.co_name == "<module>"

    @staticmethod
    def _snapshot_variables(variables):
        snapshot = {}
        for name, value in variables.items():
            if name.startswith("__"):
                continue
            kept, copied = _snapshot_pandas_value(value)
            if kept:
                snapshot[name] = copied
        return snapshot

    def snapshot(self, frame):
        return self._snapshot_variables(frame.f_locals)

    def final_variables(self, namespace, last_return_vars, steps):
        return self._snapshot_variables(namespace)
