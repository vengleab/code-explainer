"""Record Python call boundaries for the interactive walkthrough only."""
import ast
import inspect
import reprlib
from itertools import islice

from .steps import PythonStep


def _value(value):
    # Snapshot display text immediately, before the caller can mutate a result.
    if inspect.isfunction(value):
        return value.__name__
    return reprlib.repr(value)[:100]


def _location(node):
    return node.lineno, node.end_lineno, node.col_offset, node.end_col_offset


class CallTrace:
    """Track each invocation separately, even on a shared line or in recursion."""

    def prepare(self, source):
        self.tree = ast.parse(source)
        self.calls = {_location(n): n for n in ast.walk(self.tree) if isinstance(n, ast.Call)}
        self.expressions = {n.lineno: n.value for n in ast.walk(self.tree) if isinstance(n, ast.Expr)}
        self.active = {}
        self.completed = {}
        self.destinations = {}
        self.events = {}
        self.serial = 0

    def observe(self, frame, event, arg, steps, stdout, snapshot):
        if not steps or frame.f_code.co_name.startswith("<"):
            return
        if frame.f_code.co_flags & (inspect.CO_GENERATOR | inspect.CO_COROUTINE):
            return
        caller = frame.f_back
        if caller is None or caller.f_code.co_filename != frame.f_code.co_filename:
            return
        index = len(steps) - 1
        if event == "call":
            self._enter(frame, caller, index)
        elif event == "return":
            call = self.active.pop(id(frame), None)
            if call is None or call.get("exception"):
                return
            self.completed[call["parent"], call["site"]] = call["id"]
            self.events.setdefault(index, []).append((
                {"kind": "return", "id": call["id"], "value": _value(arg)},
                PythonStep(line=caller.f_lineno, variables=snapshot(caller), stdout=stdout.getvalue(), scope=call["parent"]),
            ))
        elif id(frame) in self.active:
            call = self.active[id(frame)]
            if event == "exception":
                call["exception"] = True
            elif event == "line":
                call.pop("exception", None)
                steps[index].scope = call["id"]

    def _enter(self, frame, caller, index):
        code = frame.f_code
        count = code.co_argcount + code.co_kwonlyargcount
        count += bool(code.co_flags & inspect.CO_VARARGS) + bool(code.co_flags & inspect.CO_VARKEYWORDS)
        local = frame.f_locals
        args = {k: _value(local[k]) for k in code.co_varnames[:min(count, 12)] if k in local}

        # CPython exposes one source span per two-byte instruction. Match the
        # actual CALL site, so two identical values never imply a data flow.
        offset = max(0, caller.f_lasti // 2)
        span = next(islice(caller.f_code.co_positions(), offset, None), None)
        node = self.calls.get(span)
        parent = self.active.get(id(caller))
        parent_id = parent["id"] if parent else 0
        inputs = []
        if node:
            terms = [*node.args, *(kw.value for kw in node.keywords)]
            for term in terms:
                source = self.completed.pop((parent_id, _location(term)), None)
                if source is not None:
                    inputs.append(source)

        self.serial += 1
        self.active[id(frame)] = {"id": self.serial, "site": span, "parent": parent_id}
        if parent_id:
            self.destinations[self.serial] = parent_id
        for source in inputs:
            self.destinations[source] = self.serial
        self.events.setdefault(index, []).append(({
            "kind": "enter", "id": self.serial, "name": code.co_name,
            "arguments": args, "parent": parent_id or None,
            "line": caller.f_lineno, "inputs": inputs,
            "expression": ast.unparse(node) if node else code.co_name + "(…)",
            "standalone": node is not None and self.expressions.get(caller.f_lineno) is node,
        }, None))

    def expand(self, steps):
        """Insert caller resumptions after loop indexing and step-limit checks."""
        expanded = []
        for index, step in enumerate(steps):
            expanded.append(step)
            for event, resume in self.events.get(index, ()):
                if event["kind"] == "enter":
                    # A result goes to a consuming argument or back to its
                    # caller. The outermost call identifies this whole group.
                    root = event["id"]
                    while root in self.destinations:
                        root = self.destinations[root]
                    event["group"] = root
                expanded[-1].call = event
                if resume is not None:
                    resume.call = {"kind": "resume", "id": event["id"]}
                    expanded.append(resume)
        return expanded
