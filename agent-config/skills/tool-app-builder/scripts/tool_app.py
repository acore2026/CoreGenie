"""Workspace source-package checks for the Tool App builder skill."""
import argparse
import hashlib
import importlib.util
import json
import mimetypes
import os
import sys
import tempfile
import uuid
import zipfile
from contextlib import contextmanager
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

FILE_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {key: {"type": "string"} for key in ("id", "name", "mediaType")},
    "required": ["id", "name", "mediaType", "size"],
}
FILE_SCHEMA["properties"]["size"] = {"type": "integer", "minimum": 0}
FILES = Registry().with_resource("coregenie://FileRef", Resource.from_contents(FILE_SCHEMA))


def package_file(root, name):
    if not isinstance(name, str) or not name or Path(name).is_absolute():
        raise ValueError(f"Expected a relative package file, got {name!r}")
    path = (root / name).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError(f"Missing or invalid package file: {name}")
    return path


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def schema_validator(root, value):
    schema = read_json(package_file(root, value)) if isinstance(value, str) else value
    if not isinstance(schema, dict):
        raise ValueError("Expected an object schema or a package-relative schema path")
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, registry=FILES)


class Package:
    def __init__(self, root):
        self.root = root
        data = read_json(package_file(root, "tool.json"))
        if data.get("formatVersion") != 1:
            raise ValueError("Expected formatVersion 1")
        for key in ("title", "summary"):
            if not all(isinstance(data[key].get(lang), str) and data[key][lang].strip()
                       for lang in ("zh", "en")):
                raise ValueError(f"{key} needs zh and en text")
        package_file(root, data["ui"])
        self.ops = {}
        for name, op in data["operations"].items():
            module, sep, function = op["entry"].partition("#")
            entry = package_file(root, module)
            runtime = op["runtime"]
            if runtime == "server-job":
                if not sep or not function.isidentifier() or entry.suffix != ".py":
                    raise ValueError(f"{name}: expected file.py#function")
                compile(entry.read_bytes(), str(entry), "exec")
                if op.get("profile", "python-3.12") != "python-3.12":
                    raise ValueError(f"{name}: unsupported Python profile")
            elif runtime != "browser-worker" or sep:
                raise ValueError(f"{name}: unsupported runtime or entry")
            self.ops[name] = (runtime, entry, function, schema_validator(root, op["inputSchema"]),
                              schema_validator(root, op["outputSchema"]))
        self.cases = read_json(package_file(root, "tests/cases.json"))
        if not isinstance(self.cases, list) or not self.cases:
            raise ValueError("tests/cases.json needs at least one case")
        for case in self.cases:
            if not case["name"] or case["operation"] not in self.ops or "input" not in case:
                raise ValueError(f"Invalid test case: {case.get('name')}")
            expect = case["expect"]
            if not isinstance(expect, dict) or set(expect) not in ({"result"}, {"error"}, {"files"}):
                raise ValueError(f"{case['name']}: expected one result, error or files assertion")


class InputError(ValueError):
    def __init__(self, message, field=None):
        super().__init__(message)
        self.field = field


class Context:
    input_error = InputError

    def __init__(self, temp):
        self.temp = temp
        self.paths = {}

    def reference(self, path, name, media_type):
        ref_id = uuid.uuid4().hex
        self.paths[ref_id] = path
        return {"id": ref_id, "name": name, "mediaType": media_type, "size": path.stat().st_size}

    def fixtures(self, value, root):
        if isinstance(value, list):
            return [self.fixtures(item, root) for item in value]
        if isinstance(value, dict):
            if set(value) == {"$fixture"}:
                file = package_file(root, value["$fixture"])
                return self.reference(file, file.name, mimetypes.guess_type(file.name)[0] or
                                      "application/octet-stream")
            return {k: self.fixtures(v, root) for k, v in value.items()}
        return value

    def open_binary(self, ref):
        return self.paths[ref["id"]].open("rb")

    def open_text(self, ref, encoding="utf-8"):
        return self.paths[ref["id"]].open("r", encoding=encoding, newline="")

    @contextmanager
    def create_output(self, name, media_type):
        path = self.temp / uuid.uuid4().hex
        with path.open("wb") as stream:
            yield stream
        stream.ref = self.reference(path, name, media_type)

    def progress(self, message, completed=None, total=None):
        print(str(message), file=sys.stderr, flush=True)


def invoke(package, op, data, ctx):
    runtime, entry, function, inputs, outputs = package.ops[op]
    if runtime != "server-job":
        raise ValueError(f"{op}: browser-worker execution requires a browser runner")
    data = ctx.fixtures(data, package.root)
    issue = next(inputs.iter_errors(data), None)
    if issue:
        raise InputError(issue.message, ".".join(map(str, issue.absolute_path)) or None)
    spec = importlib.util.spec_from_file_location(f"_tool_{uuid.uuid4().hex}", entry)
    module = importlib.util.module_from_spec(spec)
    sys.path[:0] = [str(entry.parent), str(package.root)]
    try:
        spec.loader.exec_module(module)
        result = getattr(module, function)(data, ctx)
        result = json.loads(json.dumps(result, allow_nan=False))
        outputs.validate(result)
        return result
    finally:
        del sys.path[:2]


def check_files(result, assertions, ctx):
    if not isinstance(assertions, list) or not assertions:
        raise ValueError("expect.files needs at least one assertion")
    for item in assertions:
        value = result
        at = item["at"]
        if at and not at.startswith("/"):
            raise ValueError(f"Invalid JSON Pointer: {at}")
        for part in at.split("/")[1:]:
            key = part.replace("~1", "/").replace("~0", "~")
            value = value[int(key)] if isinstance(value, list) else value[key]
        data = ctx.paths[value["id"]].read_bytes()
        actual = {"name": value["name"], "sha256": hashlib.sha256(data).hexdigest()}
        if "text" in item:
            actual["text"] = data.decode("utf-8")
        for field in item.keys() - {"at"}:
            if actual[field] != item[field]:
                raise AssertionError(f"{at}: unexpected {field}")


def test_case(package, case):
    with tempfile.TemporaryDirectory() as tmp:
        ctx = Context(Path(tmp))
        expected = case["expect"]
        try:
            result = invoke(package, case["operation"], case["input"], ctx)
        except InputError as exc:
            error = {"code": "INVALID_INPUT", "field": exc.field, "message": str(exc)}
            if "error" not in expected or not expected["error"] or any(
                error.get(k) != v for k, v in expected["error"].items()
            ):
                raise
        else:
            if "files" in expected:
                check_files(result, expected["files"], ctx)
            elif "result" not in expected or json.dumps(result, sort_keys=True) != json.dumps(
                expected["result"], sort_keys=True
            ):
                raise AssertionError(f"expected {expected!r}, got {result!r}")


def pack(root):
    exports = root.parent / "@exports"
    exports.mkdir(exist_ok=True)
    if exports.is_symlink():
        raise ValueError("Invalid export directory")
    output = exports / f"{root.name}.zip"
    with tempfile.TemporaryDirectory(dir=exports) as temp_dir:
        temp = Path(temp_dir) / "source.zip"
        with zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED) as archive:
            for file in sorted(root.rglob("*")):
                relative = file.relative_to(root)
                if set(relative.parts) & {"__pycache__", ".git", "node_modules", ".venv"}:
                    continue
                if file.is_symlink():
                    raise ValueError(f"Unsupported symbolic link: {relative}")
                if file.is_file() and file.suffix != ".pyc":
                    info = zipfile.ZipInfo(relative.as_posix())
                    archive.writestr(info, file.read_bytes(), zipfile.ZIP_DEFLATED)
        os.replace(temp, output)
        return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "test", "invoke", "pack"))
    parser.add_argument("package", type=Path)
    parser.add_argument("operation", nargs="?")
    parser.add_argument("--input", type=json.loads, default={})
    args = parser.parse_args()
    package = Package(args.package.resolve())
    if args.command == "check":
        print(json.dumps({"operations": list(package.ops), "caseCount": len(package.cases)}))
    elif args.command == "pack":
        print(pack(package.root))
    elif args.command == "invoke":
        if args.operation not in package.ops:
            parser.error("invoke needs a declared operation name")
        # File handles in manual probes are scoped to that invocation.
        with tempfile.TemporaryDirectory() as tmp:
            ctx = Context(Path(tmp))
            result = invoke(package, args.operation, args.input, ctx)
            print(json.dumps(result, ensure_ascii=False))
    else:
        failures = 0
        for case in package.cases:
            try:
                test_case(package, case)
                print(f"PASS {case['name']}")
            except Exception as exc:
                failures += 1
                print(f"FAIL {case['name']}: {exc}", file=sys.stderr)
        print(f"{len(package.cases) - failures}/{len(package.cases)} passed")
        return int(bool(failures))
    return 0


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    try:
        sys.exit(main())
    except Exception as error:
        sys.exit(f"{type(error).__name__}: {error}")
