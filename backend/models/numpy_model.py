"""
backend/models/numpy_model.py — turn a NumPy snippet into a drawable model (no images).

The NumPy page animates on an HTML canvas in the browser (arrows sweeping
source -> result, cells filling in, a speed slider), so what the frontend needs
is not a GIF but *data*: the real arrays, and a description of the single
operation to animate.

Two sources of truth, deliberately:

  - real NumPy, for values      — the snippet is exec'd, so `np.random.seed`,
                                  dtypes, broadcasting and the result of the
                                  expression are genuinely NumPy's, not a
                                  reimplementation.
  - the AST, for geometry       — the drawing needs the *rectangle* a slice
                                  selects (r0:r1, c0:c1), which the resulting
                                  array no longer knows. Slice bounds are read
                                  off the syntax and resolved against the real
                                  shape via slice().indices().

The last "animatable" statement wins: an assignment or bare expression whose
value is a subscript (slice or boolean mask) or arithmetic on arrays. Everything
before it is executed first, so `B = A + 1` then `C = B[0:2]` works.

Sandboxing is the shared one (models/sandbox.py): AST denylist, reduced builtins,
guarded __import__, code-length cap, plus the same settrace wall-clock guard the
tracer uses — signal.alarm is avoided on purpose (main-thread only, which the
serverless runtime does not guarantee).
"""
import ast
import math

from .canvas_execution import ModelError, ModelExecution, model_errors, parse_source

# numpy only — no pandas here, and no filesystem/network modules.
ALLOWED_IMPORTS = {
    "numpy", "np", "math", "random", "itertools", "functools", "statistics",
}

# Drawing limits: cells carry readable numbers only while they stay large.
MAX_DIM = 12    # per axis, for 2-D arrays
MAX_1D = 20     # a source 1-D array is drawn as a single row, so it can be longer
MAX_CELLS = MAX_DIM * MAX_DIM  # ceiling for a 1-D *result*, which wraps in the strip
ROUND_DP = 4    # trims float noise (0.30000000000000004) out of the payload

CMP_SYMBOLS = {
    ast.Gt: ">", ast.Lt: "<", ast.GtE: ">=", ast.LtE: "<=",
    ast.Eq: "==", ast.NotEq: "!=",
}
BIN_OPS = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/"}


# --------------------------------------------------------------------------
# Array validation / conversion
# --------------------------------------------------------------------------
def _is_ndarray(value):
    return type(value).__module__ == "numpy" and hasattr(value, "ndim") and hasattr(value, "dtype")


def _lookup(namespace, name):
    """Fetch an array the drawing needs, or explain that it was never created."""
    if name not in namespace:
        raise ModelError(f'"{name}" is not defined — create it first, e.g. {name} = np.arange(9).reshape(3, 3)')
    return namespace[name]


def _check_numeric(array, name):
    if not _is_ndarray(array):
        raise ModelError(f"{name} is not a NumPy array — build it with np.array(...) or np.arange(...)")
    if array.dtype.kind not in "iufb":
        raise ModelError(f"{name} holds {array.dtype} values — only numbers (and booleans) can be drawn")
    if array.ndim == 0:
        raise ModelError(f"{name} is a single number, not an array")
    if array.ndim > 2:
        raise ModelError(f"{name} is {array.ndim}-D — only 1-D and 2-D arrays can be drawn")


def _check_dims(rows, cols, name, limit_1d=MAX_1D):
    if rows < 1 or cols < 1:
        raise ModelError(f"{name} is empty — nothing to draw")
    if rows == 1:
        if cols > limit_1d:
            raise ModelError(f"{name} has {cols} values — keep 1-D arrays within {limit_1d} so the cells stay readable")
        return
    if rows > MAX_DIM or cols > MAX_DIM:
        raise ModelError(f"{name} is {rows}×{cols} — keep arrays within {MAX_DIM}×{MAX_DIM} so the cells stay readable")


def _to_grid(array, name, limit_1d=MAX_1D):
    """Validate an ndarray and convert it to a JSON-safe 2-D list of numbers.

    `limit_1d` is raised for *results*: a source 1-D array is drawn as one row
    of cells, but a 1-D result goes into the wrapping strip (see drawFilter),
    which reflows and shrinks its cells to fit.
    """
    _check_numeric(array, name)
    rows, cols = (1, array.shape[0]) if array.ndim == 1 else array.shape
    _check_dims(rows, cols, name, limit_1d)

    grid = []
    for row in (array.reshape(1, -1) if array.ndim == 1 else array).tolist():
        out = []
        for value in row:
            number = float(value)
            if not math.isfinite(number):
                raise ModelError(f"{name} contains NaN or infinity, which cannot be drawn")
            rounded = round(number, ROUND_DP)
            out.append(int(rounded) if rounded == int(rounded) else rounded)
        grid.append(out)
    return grid


# --------------------------------------------------------------------------
# Finding the statement to animate
# --------------------------------------------------------------------------
def _find_target(tree):
    """Find the last slice, filter or arithmetic operation on a named array."""
    for index in reversed(range(len(tree.body))):
        match tree.body[index]:
            case ast.Assign(targets=[ast.Name(id=name)], value=node):
                out_name = name
            case ast.Expr(value=node):
                out_name = "result"
            case _:
                continue

        match node:
            case ast.Subscript(value=ast.Name()):
                return index, node, out_name
            case ast.BinOp(left=ast.Name(), op=op) if type(op) in BIN_OPS:
                return index, node, out_name

    raise ModelError(
        "add an expression to animate — a slice (C = A[1:5, 1:5]), a mask (C = A[A > 50]) "
        "or arithmetic (C = A + 10, C = A * B)")


# --------------------------------------------------------------------------
# Index geometry
# --------------------------------------------------------------------------
def _eval_number(node, execution, what):
    value = execution.evaluate(node)
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ModelError(f"{what} must be a number")
    if math.isnan(number):
        raise ModelError(f"{what} must be a number")
    return number


def _eval_int(node, execution, what):
    number = _eval_number(node, execution, what)
    if number != int(number):
        raise ModelError(f"{what} must be a whole number, got {number}")
    return int(number)


def _resolve_index(node, size, axis, execution):
    """Resolve one index or slice to a half-open interval on the canvas."""
    if isinstance(node, ast.Slice):
        if node.step is not None:
            step = _eval_int(node.step, execution, "a slice step")
            if step != 1:
                raise ModelError(f"slice steps (a:b:{step}) are not supported yet")
        lower = None if node.lower is None else _eval_int(node.lower, execution, f"the {axis} start")
        upper = None if node.upper is None else _eval_int(node.upper, execution, f"the {axis} stop")
        start, stop, _ = slice(lower, upper).indices(size)
        if stop <= start:
            shown = f"{'' if lower is None else lower}:{'' if upper is None else upper}"
            raise ModelError(f"{shown} selects nothing along the {axis} axis (size {size})")
        return start, stop

    index = _eval_int(node, execution, f"the {axis} index")
    normalized = index + size if index < 0 else index
    if not 0 <= normalized < size:
        raise ModelError(f"{axis} index {index} is out of bounds for size {size}")
    return normalized, normalized + 1


# --------------------------------------------------------------------------
# Target builders
# --------------------------------------------------------------------------
def _build_subscript(node, execution):
    name = node.value.id
    array = _lookup(execution.namespace, name)
    _check_numeric(array, f'"{name}"')
    rows, cols = (1, array.shape[0]) if array.ndim == 1 else array.shape
    index = node.slice

    # Boolean mask: A[A > 50]
    if isinstance(index, ast.Compare):
        if len(index.ops) != 1:
            raise ModelError("chained comparisons are not supported — use one condition, e.g. A[A > 50]")
        operator = type(index.ops[0])
        if operator not in CMP_SYMBOLS:
            raise ModelError("that comparison cannot be drawn — use >, <, >=, <=, == or !=")
        if not (isinstance(index.left, ast.Name) and index.left.id == name):
            raise ModelError(f"the mask must test the same array, e.g. {name}[{name} > 50]")
        threshold = _eval_number(index.comparators[0], execution, "the mask threshold")
        return {
            "mode": "filter",
            "a": name,
            "cmp": CMP_SYMBOLS[operator],
            "thresh": round(threshold, ROUND_DP),
        }

    # Index / slice: A[1:5, 1:5]
    if array.ndim == 1:
        if isinstance(index, ast.Tuple):
            raise ModelError(f'"{name}" is 1-D — it takes a single index, e.g. {name}[1:5]')
        c0, c1 = _resolve_index(index, cols, "value", execution)
        return {"mode": "slice", "a": name, "r0": 0, "r1": 1, "c0": c0, "c1": c1}

    specs = list(index.elts) if isinstance(index, ast.Tuple) else [index]
    if len(specs) > 2:
        raise ModelError("only 1-D and 2-D indexing can be drawn")
    r0, r1 = _resolve_index(specs[0], rows, "row", execution)
    if len(specs) == 2:
        c0, c1 = _resolve_index(specs[1], cols, "column", execution)
    else:
        c0, c1 = 0, cols
    return {"mode": "slice", "a": name, "r0": r0, "r1": r1, "c0": c0, "c1": c1}


def _build_binop(node, execution):
    name = node.left.id
    left = _lookup(execution.namespace, name)
    _check_numeric(left, f'"{name}"')
    operator = BIN_OPS[type(node.op)]

    # Classify by the *runtime* value, so `A * factor` with factor = 3 is a
    # scalar broadcast while `A * B` with an array B is element-wise.
    right = execution.evaluate(node.right)

    if _is_ndarray(right) and right.ndim > 0:
        if not isinstance(node.right, ast.Name):
            raise ModelError("the right-hand side must be a single array name or a number")
        other = node.right.id
        _check_numeric(right, f'"{other}"')
        if right.shape != left.shape:
            raise ModelError(
                f"shapes do not match: {name} is {'×'.join(map(str, left.shape))}, "
                f"{other} is {'×'.join(map(str, right.shape))}")
        return {"mode": "array", "a": name, "b": other, "op": operator}

    try:
        operand = float(right)
    except (TypeError, ValueError):
        raise ModelError("the right-hand side must be a single array name or a number")
    if math.isnan(operand):
        raise ModelError("the right-hand side must be a number")
    if operator == "/" and operand == 0:
        raise ModelError("division by zero")
    rounded = round(operand, ROUND_DP)
    return {
        "mode": "scalar",
        "a": name,
        "op": operator,
        "operand": int(rounded) if rounded == int(rounded) else rounded,
    }


# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------
def analyze(source: str) -> dict:
    """Turn a NumPy snippet into the model the canvas animates.

    Returns {"arrays": {name: 2-D list}, "oneD": {name: bool}, "target": {...}}.
    Raises ModelError for anything the user can fix, UnsafeCodeError /
    ExecutionTimeout from the sandbox layers.
    """
    tree = parse_source(source, ALLOWED_IMPORTS, "write some NumPy first")
    target_index, target_node, out_name = _find_target(tree)
    execution = ModelExecution(ALLOWED_IMPORTS)
    with model_errors():
        execution.run(tree.body[:target_index])
        # Check shapes and indices before NumPy evaluates the expression so
        # errors can refer to the drawn arrays and their dimensions.
        build = _build_subscript if isinstance(target_node, ast.Subscript) else _build_binop
        target = build(target_node, execution)
        result = execution.evaluate(target_node)

    namespace = execution.namespace
    if not _is_ndarray(result):  # e.g. A[2, 3] -> a plain scalar
        raise ModelError("that expression produces a single number, not an array — try a range, e.g. A[0:2, 0:2]")

    target["out"] = out_name
    target["oneD"] = bool(result.ndim <= 1)
    target["result"] = _to_grid(result, f'"{out_name}"', limit_1d=MAX_CELLS)

    # The drawn arrays must convert; other ndarrays are best-effort extras so
    # the sidebar can list their shapes.
    arrays, one_d = {}, {}
    for name in filter(None, [target["a"], target.get("b")]):
        arrays[name] = _to_grid(namespace[name], f'"{name}"')
        one_d[name] = bool(namespace[name].ndim == 1)
    for name, value in namespace.items():
        if name in arrays or name.startswith("__") or not _is_ndarray(value):
            continue
        try:
            arrays[name] = _to_grid(value, f'"{name}"')
            one_d[name] = bool(value.ndim == 1)
        except ModelError:
            continue  # too big / wrong dtype to show — not fatal, just skip it

    return {"arrays": arrays, "oneD": one_d, "target": target}
