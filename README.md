# code-explainer

Turns a small Python snippet into an execution GIF: code with the current
line highlighted, the line-by-line execution order, live variables, list
progress for simple `for` loops, and captured stdout.

## Layout

The React frontend calls four Python WSGI apps. Each entrypoint stays at the
root of `backend/` so the local server and Vercel use the same routes.

| Route | Entrypoint | Output |
| --- | --- | --- |
| `/api/generate` | `generate.py` | Python execution GIF or interactive frames |
| `/api/generate-pandas` | `generate_pandas.py` | pandas and NumPy execution GIF or interactive frames |
| `/api/visualize-numpy` | `visualize_numpy.py` | Array data and an operation for the browser canvas |
| `/api/visualize-pandas` | `visualize_pandas.py` | DataFrames and an operation for the browser canvas |

### Backend MVC structure

- [Models](backend/models/) validate and execute snippets, trace variables and
  analyze the selected NumPy or pandas operation.
- [Views](backend/views/) draw and encode frames, load the bundled Roboto Mono
  fonts and format GIF and JSON responses.
- [Controllers](backend/controllers/) route requests, select the model and view,
  and map execution errors to HTTP responses.

For example, a Python GIF request goes through `controllers/gif.py` to
`controllers/visualizer.py`. It uses `models/tracer.py` and `models/loops.py`
to build execution steps, then passes them to `views/composer.py`.
The GIF controller returns the encoded frames using `views/encoding.py` and
`views/responses.py`. Canvas requests use `controllers/canvas.py` and return
JSON for the frontend to draw.

The Python builder uses `backend/pyproject.toml` and `backend/uv.lock`.
`vercel.json` lists the files bundled with each function.

## Local development

Run `make dev` with the frontend dependencies installed and Python 3.12+ in
`.venv` with `backend/requirements.txt` installed. Run `make test` from the
repository root to check the backend and the serverless entrypoints.

You can also run the project through Vercel locally.

```bash
npm i -g vercel   # once
vercel dev         # serves both services locally, same routing as prod
```

## Deploying

**Git-connected (recommended, deploys on every push):**
1. Push this repo to GitHub/GitLab/Bitbucket.
2. [vercel.com/new](https://vercel.com/new) → import the repo → Deploy.

**CLI, one-off:**
```bash
vercel        # preview deploy
vercel --prod # production deploy
```

## Security note

`backend/generate.py` executes user-submitted Python server-side to trace it.
It is *not* a full sandbox — there's no seccomp/gVisor/VM isolation, just
defense-in-depth inside the same process:

- an AST pre-check rejects dunder access, `eval`/`exec`/`open`/`__import__`,
  and imports outside a small stdlib allowlist (`math`, `random`, `string`,
  `itertools`, `functools`, `collections`, `datetime`, `re`, `json`,
  `statistics`, `decimal`, `fractions`)
- `exec()` runs against a reduced `__builtins__` dict
- a 5-second wall-clock check (`time.monotonic`, checked from inside the
  per-line trace callback — no `signal.alarm`, since that only works on the
  main thread and isn't guaranteed here) and a 200-step trace cap bound
  runaway/infinite loops; Vercel's own `maxDuration` is the backstop for
  anything neither catches (e.g. one pathologically slow single line)
- submitted code is capped at 4000 characters

If you expose this publicly, put auth and/or rate limiting in front of it —
don't rely on the above as a complete security boundary.
