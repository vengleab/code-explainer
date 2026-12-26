"""Shared snippet execution for the NumPy and pandas canvas visualizers."""
import ast
import io
import sys
import time
import warnings
from contextlib import contextmanager, redirect_stdout

from .sandbox import (
    MAX_CODE_LEN,
    TRACE_TIMEOUT_SECONDS,
    ExecutionTimeout,
    check_tree,
    make_restricted_globals,
)


class ModelError(Exception):
    """A problem with the snippet that can be shown in the sidebar."""


def parse_source(source: str, allowed_imports: set[str], empty_message: str) -> ast.Module:
    """Validate the entire snippet, including statements after the animation target."""
    if not isinstance(source, str) or not source.strip():
        raise ModelError(empty_message)
    if len(source) > MAX_CODE_LEN:
        raise ModelError(f"code too long ({len(source)} chars, max {MAX_CODE_LEN})")
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        raise ModelError(f"SyntaxError: {exc.msg} (line {exc.lineno})") from exc
    check_tree(tree, allowed_imports)
    return tree


@contextmanager
def model_errors():
    """Report runtime errors from user code without obscuring validation or timeout errors."""
    try:
        yield
    except (ModelError, ExecutionTimeout):
        raise
    except Exception as exc:
        raise ModelError(f"{type(exc).__name__}: {exc}") from exc


class ModelExecution:
    """Setup, slice bounds, operands and the final expression share one deadline."""

    def __init__(self, allowed_imports: set[str]):
        self.namespace = make_restricted_globals(allowed_imports)
        self._deadline = time.monotonic() + TRACE_TIMEOUT_SECONDS

    def _check_timeout(self, frame, event, arg):
        if event == "line" and time.monotonic() > self._deadline:
            raise ExecutionTimeout(f"execution exceeded {TRACE_TIMEOUT_SECONDS}s")
        return self._check_timeout

    @contextmanager
    def _guarded(self):
        with warnings.catch_warnings():
            # The models handle non-finite results when converting values to JSON.
            warnings.simplefilter("ignore")
            previous_trace = sys.gettrace()
            sys.settrace(self._check_timeout)
            try:
                yield
            finally:
                sys.settrace(previous_trace)

    def run(self, statements: list[ast.stmt]) -> None:
        """Execute only the statements preceding the selected expression."""
        with redirect_stdout(io.StringIO()), self._guarded():
            for statement in statements:
                module = ast.Module(body=[statement], type_ignores=[])
                exec(compile(ast.fix_missing_locations(module), "<snippet>", "exec"), self.namespace)

    def evaluate(self, node: ast.expr) -> object:
        with self._guarded():
            expression = ast.Expression(body=node)
            return eval(compile(ast.fix_missing_locations(expression), "<snippet>", "eval"), self.namespace)
