"""Regression tests for execution shared by the two canvas models."""
import ast
import io
import sys
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from backend.models.canvas_execution import ModelExecution
from backend.models.sandbox import ExecutionTimeout, TRACE_TIMEOUT_SECONDS


class ModelExecutionTests(unittest.TestCase):
    def test_expression_uses_remaining_setup_time(self):
        with patch("backend.models.canvas_execution.time.monotonic", return_value=0) as clock:
            execution = ModelExecution(set())
            execution.run(ast.parse("a = 1").body)
            clock.return_value = TRACE_TIMEOUT_SECONDS + 1
            with self.assertRaises(ExecutionTimeout):
                execution.evaluate(ast.parse("a + 1", mode="eval").body)

    def test_setup_error_restores_stdout_and_tracing(self):
        output = io.StringIO()
        previous = sys.gettrace()
        with redirect_stdout(output):
            with self.assertRaises(ZeroDivisionError):
                ModelExecution(set()).run(ast.parse("print(1)\nx = 1 / 0").body)
            print("restored")
        self.assertEqual(output.getvalue(), "restored\n")
        self.assertIs(sys.gettrace(), previous)
