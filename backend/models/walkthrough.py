"""Turn pre-line snapshots into the effects students see after each line runs."""
import ast
import reprlib

from .loops import active_loop, find_for_loops, fix_loop_headers

_OPERATORS = {ast.Add: "+", ast.Sub: "−", ast.Mult: "×", ast.Div: "÷", ast.Mod: "%", ast.FloorDiv: "//", ast.Pow: "**"}
_MAX_ITEMS = 40


def _preview(value, index=0):
    """Bound large collections and keep Python-specific values JSON safe."""
    kind = type(value).__name__
    if type(value) in (list, tuple):
        start = max(0, min(index - _MAX_ITEMS // 2, len(value) - _MAX_ITEMS))
        return {"type": kind, "length": len(value), "start": start,
                "items": [reprlib.repr(item)[:64] for item in value[start:start + _MAX_ITEMS]]}
    if kind in ("DataFrame", "Series") and type(value).__module__.startswith("pandas."):
        frame = value.to_frame() if kind == "Series" else value
        sample = frame.iloc[:6, :6]
        return {"type": kind, "shape": list(frame.shape),
                "columns": [str(c)[:40] for c in sample.columns],
                "rows": [[str(cell)[:40] for cell in row] for row in sample.itertuples(index=False, name=None)]}
    if kind == "ndarray" and type(value).__module__ == "numpy":
        if value.ndim == 1:
            return {"type": kind, "length": len(value), "items": [str(v)[:64] for v in value[:_MAX_ITEMS]]}
        if value.ndim == 2:
            return {"type": kind, "shape": list(value.shape), "columns": list(range(min(6, value.shape[1]))),
                    "rows": [[str(v)[:40] for v in row] for row in value[:6, :6]]}
    text = repr(value) if type(value) in (int, float, bool) else reprlib.repr(value)
    return {"type": kind, "text": text[:180]}


def _calculation(node, before, after):
    """Use only observed scalar values. Never re-evaluate the student's expression."""
    match node:
        case ast.AugAssign(target=ast.Name(id=out), op=op, value=right):
            left = ast.Name(id=out)
        case ast.Assign(targets=[ast.Name(id=out)], value=ast.BinOp(left=left, op=op, right=right)):
            pass
        case _:
            return None
    if type(op) not in _OPERATORS or type(after.get(out)) not in (int, float):
        return None
    operands = _operands(left, right, before)
    if operands:
        return {"operands": operands, "symbol": _OPERATORS[type(op)], "out": out}


def _operands(left, right, before):
    operands = []
    for term in (left, right):
        if isinstance(term, ast.Name):
            label, value = term.id, before.get(term.id)
        elif isinstance(term, ast.Constant):
            label, value = "value", term.value
        else:
            return None
        if type(value) not in (int, float):
            return None
        operands.append({"label": label, "value": repr(value)[:120]})
    return operands


def _return_formula(node, variables):
    """Substitute the observed operands of a simple numeric return."""
    if not isinstance(node, ast.Return) or not isinstance(node.value, ast.BinOp):
        return None
    expr = node.value
    operands = _operands(expr.left, expr.right, variables)
    if not operands or type(expr.op) not in _OPERATORS:
        return None
    left, right = (term["value"] for term in operands)
    if isinstance(expr.op, ast.Pow) and left.startswith("-"):
        left = f"({left})"
    return f"{left} {_OPERATORS[type(expr.op)]} {right}"


def walkthrough(source, steps, calls=None):
    """Pair adjacent trace events. The synthetic final event holds the last result."""
    loops = find_for_loops(source)
    if loops and hasattr(steps[0], "loop_indices"):
        fix_loop_headers(steps, loops, update_bindings=False)
    if calls:
        steps = calls.expand(steps)
    tree = calls.tree if calls else ast.parse(source)
    statements = {n.lineno: n for n in ast.walk(tree) if isinstance(n, ast.stmt)}
    definitions = {n.lineno: n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
    results = []
    for before, after in zip(steps, steps[1:]):
        positions = getattr(before, "loop_indices", {})
        event = getattr(before, "call", None)
        returning = event and event["kind"] == "return"
        state = before if returning or (after.error and getattr(before, "scope", 0)) else after
        variables = {k: _preview(v, positions.get(k, 0)) for k, v in list(state.variables.items())[:20]}
        item = {"line": before.line, "variables": variables, "stdout": after.stdout[-2000:],
                "error": after.error, "nextLine": after.line}
        node = statements.get(before.line)
        if event:
            item["call"] = event
            if returning:
                event["formula"] = _return_formula(node, before.variables)
        if before.line in definitions and not event:
            definition = definitions[before.line]
            item["definition"] = {"name": definition.name, "parameters": ast.unparse(definition.args)}
        if getattr(state, "scope", 0):
            item["scope"] = state.scope
        loop = active_loop(before.line, loops)
        if loop and loop.iterable_name in positions:
            item["loop"] = {"name": loop.iterable_name, "variable": loop.loop_var,
                            "index": positions[loop.iterable_name], "header": loop.header}
        if not after.error and not event:
            item["calculation"] = _calculation(node, before.variables, after.variables)
        results.append(item)
    return {"steps": results}
