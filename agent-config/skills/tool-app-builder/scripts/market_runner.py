"""Entrypoint for a read-only market build, invoked by the sandbox broker."""
import base64
import contextlib
import json
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from tool_app import Context, InputError, Package, invoke, test_case


class RunContext(Context):
    # Runtime inputs can reference only files supplied for this call.
    def fixtures(self, value, root):
        return value


def execute(request):
    package = Package(ROOT / "source")
    if request["action"] == "test":
        covered = set()
        for case in package.cases:
            try:
                test_case(package, case)
            except Exception as exc:
                raise ValueError(f"{case['name']}: {exc}") from exc
            covered.add(case["operation"])
        if covered != set(package.ops):
            raise ValueError("Missing cases for: " + ", ".join(set(package.ops) - covered))
        return {"passed": len(package.cases)}
    if request["action"] != "invoke":
        raise ValueError("Unknown action")
    with tempfile.TemporaryDirectory() as tmp:
        ctx = RunContext(Path(tmp))
        for key, encoded in request.get("files", {}).items():
            file = Path(tmp) / str(len(ctx.paths))
            file.write_bytes(base64.b64decode(encoded, validate=True))
            ctx.paths[key] = file
        inputs = set(ctx.paths)
        result = invoke(package, request["operation"], request["input"], ctx)
        files = {}
        size = 0
        for key in ctx.paths.keys() - inputs:
            file = ctx.paths[key]
            size += file.stat().st_size
            if size > 12 * 1024 * 1024:
                raise ValueError("Output files exceed 12 MiB")
            files[key] = base64.b64encode(file.read_bytes()).decode("ascii")
        return {"result": result, "files": files}


try:
    with contextlib.redirect_stdout(sys.stderr):
        response = execute(json.load(sys.stdin))
except InputError as exc:
    response = {"error": str(exc), "code": "INVALID_INPUT", "field": exc.field}
except Exception as exc:
    response = {"error": str(exc) or type(exc).__name__, "code": "FAILED"}
print(json.dumps(response, allow_nan=False))
