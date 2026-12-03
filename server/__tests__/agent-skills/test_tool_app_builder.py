"""Exercise the workspace builder commands against the package in its authoring spec."""
import json
from pathlib import Path
import re
import subprocess
import sys
import zipfile

import pytest


SKILL = Path(__file__).resolve().parents[3] / "agent-config/skills/tool-app-builder"


@pytest.fixture
def app(tmp_path):
    root = tmp_path / "app"
    spec = (SKILL / "references/tool-app-spec-v1.md").read_text()
    blocks = re.findall(r"^### `([^`]+)`\n\n```\w+\n(.*?)\n```", spec, re.M | re.S)
    for name, content in blocks:
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content + "\n")
    return root


def command(app, name, *args, check=True):
    return subprocess.run(
        [sys.executable, str(SKILL / "scripts/tool_app.py"), name, str(app), *args],
        capture_output=True, text=True, check=check,
    )


def test_workspace_spec_package(app):
    assert json.loads(command(app, "check").stdout)["operations"] == ["compare"]
    assert "2/2 passed" in command(app, "test").stdout
    value = command(app, "invoke", "compare", "--input", '{"before":"A","after":"B"}')
    assert json.loads(value.stdout) == {"added": ["B"], "removed": ["A"]}
    archive = Path(command(app, "pack").stdout.strip())
    assert command(app, "pack").stdout.strip() == str(archive)
    with zipfile.ZipFile(archive) as package:
        assert set(package.namelist()) == {p.relative_to(app).as_posix() for p in app.rglob("*") if p.is_file()}


def test_repeated_export_replaces_the_same_archive(app):
    archive = Path(command(app, "pack").stdout.strip())
    (app / "notes.txt").write_text("updated")
    assert Path(command(app, "pack").stdout.strip()) == archive
    assert list(archive.parent.iterdir()) == [archive]
    with zipfile.ZipFile(archive) as package:
        assert package.read("notes.txt") == b"updated"


def test_file_fixture_and_output_contents(app):
    manifest = json.loads((app / "tool.json").read_text())
    ref = {"$ref": "coregenie://FileRef"}
    manifest["operations"]["copy"] = {
        "runtime": "server-job", "entry": "backend/copy_file.py#run",
        "inputSchema": ref, "outputSchema": ref,
    }
    (app / "tool.json").write_text(json.dumps(manifest))
    (app / "backend/copy_file.py").write_text(
        'def run(data, ctx):\n'
        '    with ctx.open_binary(data) as src, ctx.create_output("copy.txt", "text/plain") as out:\n'
        '        out.write(src.read())\n'
        '    return out.ref\n'
    )
    (app / "fixture.txt").write_text("sample")
    cases = [{"name": "copy", "operation": "copy", "input": {"$fixture": "fixture.txt"},
              "expect": {"files": [{"at": "", "name": "copy.txt", "text": "sample"}]}}]
    (app / "tests/cases.json").write_text(json.dumps(cases))
    assert "1/1 passed" in command(app, "test").stdout
    cases[0]["expect"]["files"][0]["text"] = "other"
    (app / "tests/cases.json").write_text(json.dumps(cases))
    failed = command(app, "test", check=False)
    assert failed.returncode != 0
    assert "FAIL copy:" in failed.stderr
