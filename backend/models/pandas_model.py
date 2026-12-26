"""
backend/models/pandas_model.py — turn a Pandas snippet into a JSON drawable model.

Analyzes Pandas expressions into a structured JSON payload ({ dfs, target })
so the browser can animate DataFrames on an HTML5 canvas.
"""
import ast
import math

from .canvas_execution import ModelError, ModelExecution, model_errors, parse_source

ALLOWED_IMPORTS = {
    "pandas", "pd", "numpy", "np", "math", "random", "itertools", "functools", "statistics"
}

MAX_ROWS = 12
MAX_COLS = 10
MAX_GROUPS = 6
ROUND_DP = 4

METHOD_MODES = {
    "mean": "groupby", "sum": "groupby", "count": "groupby", "min": "groupby", "max": "groupby",
    "sort_values": "sort", "sort_index": "sort",
    "fillna": "fillna", "dropna": "fillna", "replace": "fillna",
    "head": "slice", "tail": "slice", "iloc": "slice", "loc": "slice",
    "concat": "concat", "merge": "align", "join": "align",
}


def _is_df_or_series(val):
    mod = getattr(type(val), "__module__", "")
    name = getattr(type(val), "__name__", "")
    return "pandas" in mod and name in ("DataFrame", "Series")


def _as_frame(obj):
    import pandas as pd
    return obj.to_frame() if isinstance(obj, pd.Series) else obj


def _fmt_cell(val):
    import numpy as np
    import pandas as pd


    if pd.isna(val):
        return "NaN"
    if isinstance(val, (bool, np.bool_)):
        return bool(val)
    if isinstance(val, (int, np.integer)):
        return int(val)
    if isinstance(val, (float, np.floating)):
        fval = float(val)
        if not math.isfinite(fval):
            return "NaN" if math.isnan(fval) else ("inf" if fval > 0 else "-inf")
        rounded = round(fval, ROUND_DP)
        return int(rounded) if rounded == int(rounded) else rounded
    return str(val)


def _format_row(frame, position, columns):
    row = frame.iloc[position]
    return [_fmt_cell(row[col]) for col in columns]


def _to_df_dict(obj, name):
    if not _is_df_or_series(obj):
        raise ModelError(f'"{name}" is not a Pandas DataFrame or Series')

    df = _as_frame(obj).iloc[:MAX_ROWS, :MAX_COLS]
    dtypes = {str(col): str(df[col].dtype) for col in df.columns}
    return {
        "columns": list(map(str, df.columns)),
        "index": list(map(str, df.index)),
        "data": [_format_row(df, i, df.columns) for i in range(len(df))],
        "dtypes": dtypes,
        "shape": [len(df), len(df.columns)],
    }


def _find_root_name(node):
    cur = node
    while True:
        if isinstance(cur, ast.Name):
            return cur.id
        if isinstance(cur, ast.Call) and isinstance(cur.func, ast.Attribute):
            cur = cur.func.value
        elif isinstance(cur, (ast.Subscript, ast.Attribute)):
            cur = cur.value
        else:
            return None


def _extract_groupby_call(node):
    """Walk a chained expression looking for a .groupby(...) call.

    Returns (groupby_call_node, agg_label, selected_cols) or None.
    """
    agg_label = None
    selected_cols = None
    cur = node

    while True:
        if isinstance(cur, ast.Call) and isinstance(cur.func, ast.Attribute):
            attr = cur.func.attr
            if attr == "groupby":
                return cur, agg_label, selected_cols
            if agg_label is None:
                if attr == "agg" and cur.args and isinstance(cur.args[0], ast.Constant) and isinstance(cur.args[0].value, str):
                    agg_label = cur.args[0].value
                else:
                    agg_label = attr
            cur = cur.func.value
        elif isinstance(cur, ast.Subscript):
            if selected_cols is None:
                sl = cur.slice
                if isinstance(sl, ast.Constant) and isinstance(sl.value, str):
                    selected_cols = [sl.value]
                elif isinstance(sl, ast.List):
                    vals = [e.value for e in sl.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
                    if vals:
                        selected_cols = vals
            cur = cur.value
        elif isinstance(cur, ast.Attribute):
            cur = cur.value
        else:
            return None


def _parse_groupby_keys(gb_call):
    """Return list of column name strings passed as the groupby key(s), or None."""
    key_node = None
    if gb_call.args:
        key_node = gb_call.args[0]
    else:
        for kw in gb_call.keywords:
            if kw.arg == "by":
                key_node = kw.value
                break
    if key_node is None:
        return None
    if isinstance(key_node, ast.Constant) and isinstance(key_node.value, str):
        return [key_node.value]
    if isinstance(key_node, (ast.List, ast.Tuple)):
        keys = [e.value for e in key_node.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
        return keys if len(keys) == len(key_node.elts) and keys else None
    return None


def _group_positions(source, keys):
    """Map each key to source positions, including rows beyond the display cap."""
    positions = {}
    for pos in range(len(source)):
        row = source.iloc[pos]
        key = tuple(row[k] for k in keys)
        positions.setdefault(key, []).append(pos)
    return positions


def _result_key(result, pos, keys, keys_in_columns):
    # as_index=False leaves the group keys in the result columns.
    if keys_in_columns:
        row = result.iloc[pos]
        return tuple(row[k] for k in keys)
    index = result.index[pos]
    return index if len(keys) > 1 and isinstance(index, tuple) else (index,)


def _group_values(source, result, keys, keys_in_columns, selection):
    """Keep only columns that can be displayed in both the split and the result."""
    values = [
        col for col in result.columns
        if col in source.columns and not (keys_in_columns and col in keys)
    ]
    if selection:
        values = [col for col in values if col in selection] or values
    return values[:max(1, MAX_COLS - len(keys))]


def _build_groupby_payload(groupby, source, result):
    """Build split and aggregate rows in the order returned by pandas."""
    import pandas as pd

    call, aggregation, selection = groupby
    keys = _parse_groupby_keys(call)
    if not keys or not isinstance(source, pd.DataFrame) or any(k not in source.columns for k in keys):
        return None

    result = _as_frame(result)
    keys_in_columns = all(k in result.columns for k in keys)
    values = _group_values(source, result, keys, keys_in_columns, selection)
    if not values or result.empty:
        return None

    columns = keys + values
    labels = list(map(str, columns))
    positions = _group_positions(source, keys)
    groups = []
    for pos in range(min(len(result), MAX_GROUPS)):
        key = _result_key(result, pos, keys, keys_in_columns)
        indices = positions.get(key, [])
        key_values = [_fmt_cell(v) for v in key]
        split = [_format_row(source, i, columns) for i in indices[:MAX_ROWS]]
        aggregate = key_values + _format_row(result, pos, values)
        groups.append({
            "key": ", ".join(map(str, key_values)),
            "key_values": key_values,
            "row_indices": indices,
            "split": {"columns": labels, "data": split},
            "apply": {"columns": labels, "data": [aggregate]},
        })

    return {
        "keys": keys,
        "agg": aggregation or "agg",
        "value_cols": list(map(str, values)),
        "columns": labels,
        "input_rows": [_format_row(source, i, columns) for i in range(min(len(source), MAX_ROWS))],
        "total_groups": len(result),
        "groups": groups,
    }


def _find_target(tree):
    """Select the last assignment or bare expression that can be animated."""
    for index in reversed(range(len(tree.body))):
        match tree.body[index]:
            case ast.Assign(targets=[ast.Name(id=name)], value=value):
                return index, value, name
            case ast.Assign(targets=[ast.Subscript()], value=value):
                return index, value, "df"
            case ast.Expr(value=value):
                return index, value, "result"
    raise ModelError(
        "add a Pandas expression to animate — e.g. summary = df.groupby('dept').mean(), "
        "top = df[df['salary'] > 55], or df['bonus'] = df['salary'] * 0.1"
    )


def _operation(node, groupby):
    """Return the animation mode and the source variable, when known."""
    if groupby is not None:
        return "groupby", _find_root_name(groupby[0])
    match node:
        case ast.BinOp():
            return "align", None
        case ast.Call(func=ast.Attribute(attr=method)):
            return METHOD_MODES.get(method, "transform"), _find_root_name(node)
        case ast.Call(func=ast.Name(id=func)) if func in ("concat", "merge"):
            return METHOD_MODES[func], None
        case ast.Subscript(value=source, slice=spec):
            mode = "slice" if isinstance(spec, (ast.List, ast.Constant)) else "filter"
            return mode, source.id if isinstance(source, ast.Name) else None
        case _:
            return "transform", None


def _active_indices(source, result, mode):
    """Match labels against the full source before the display rows are capped."""
    if not _is_df_or_series(source):
        return None, None

    source = _as_frame(source)
    result = _as_frame(result)
    # Either axis can have labels that cannot be compared. Keep the other axis.
    try:
        indices = set(result.index)
        rows = [i for i, label in enumerate(source.index) if label in indices]
    except Exception:
        rows = None

    try:
        labels = set(map(str, result.columns))
        cols = [i for i, col in enumerate(source.columns) if str(col) in labels]
        if mode == "filter" and len(cols) == len(source.columns):
            cols = None
    except Exception:
        cols = None
    return rows, cols


def analyze(source: str) -> dict:
    """Build the DataFrame sidebar and the operation shown on the canvas."""
    tree = parse_source(source, ALLOWED_IMPORTS, "write some Pandas code first")
    index, node, out_name = _find_target(tree)
    execution = ModelExecution(ALLOWED_IMPORTS)
    namespace = execution.namespace
    statement = tree.body[index]
    assignment = None
    with model_errors():
        execution.run(tree.body[:index])
        target = statement.targets[0] if isinstance(statement, ast.Assign) else None
        match target:
            case ast.Subscript(value=ast.Name(id=name), slice=ast.Constant(value=str() as column)) \
                    if type(namespace.get(name)).__name__ == "DataFrame" and _is_df_or_series(namespace[name]):
                # The RHS alone would display a Series and lose the assigned column.
                before = _to_df_dict(namespace[name], name)
                execution.run([statement])
                result = namespace[name]
                out_name = name
                assignment = {"before": before, "column": column, "statement": ast.unparse(statement)}
            case _:
                result = execution.evaluate(node)

    if assignment:
        groupby = None
        mode, root = "transform", out_name
    else:
        groupby = _extract_groupby_call(node)
        mode, root = _operation(node, groupby)
    source_name = root or "df"
    result_dict = _to_df_dict(result, out_name)
    rows, cols = _active_indices(namespace.get(source_name), result, mode)
    target = {
        "mode": mode,
        "source": source_name,
        "out": out_name,
        "expr": ast.unparse(node),
        "result": result_dict,
        "active_rows": rows,
        "active_cols": cols,
    }
    if assignment:
        target.update(assignment)
    if groupby is not None and root:
        info = _build_groupby_payload(groupby, namespace.get(root), result)
        if info is not None:
            target["groupby"] = info

    dfs = {
        name: _to_df_dict(value, name)
        for name, value in namespace.items()
        if not name.startswith("__") and _is_df_or_series(value)
    }
    # Preserve the source in the sidebar if the expression reuses its name.
    dfs.setdefault(out_name, result_dict)
    return {"dfs": dfs, "target": target}
