"""scripts/release-preflight.py: the fast offline preflight runs the repository's own validators and fails on each fault.

The preflight calls named test functions of tests/backend in a child interpreter isolated by tests/conftest.py, runs
two Node checks and the FCPXML DTD lookup of the export tests. These tests pin that it names only tests that exist,
that its runner expands parametrize cases and module fixtures and reports a failure (never a silent pass), that the
DTD lookup fails closed, that a new test file without a tier line fails, and that every run says what it does not
prove. No network; every repository here is made in tmp_path. Only ``tmp_path`` is used as a fixture, so the
preflight's own runner can run this file too.
"""
from __future__ import annotations

import ast
import importlib.util
import os
import subprocess
import sys
from pathlib import Path

from tests.backend.helpers import node_executable, repository_root

ROOT = repository_root()
SCRIPT = ROOT / "scripts" / "release-preflight.py"


def _preflight():
    spec = importlib.util.spec_from_file_location("film_suite_release_preflight_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _fake_repo(root: Path, module_source: str) -> Path:
    """A repository with an empty tests/conftest.py and one test module, tests/backend/test_planted.py."""
    (root / "tests" / "backend").mkdir(parents=True)
    (root / "tests" / "__init__.py").write_text("", encoding="utf-8")
    (root / "tests" / "backend" / "__init__.py").write_text("", encoding="utf-8")
    (root / "tests" / "conftest.py").write_text("", encoding="utf-8")
    (root / "tests" / "backend" / "test_planted.py").write_text(module_source, encoding="utf-8")
    return root


PLANTED = '''
import pytest

CALLS = []


@pytest.fixture(scope="module")
def table():
    return {"a": 1, "b": 2}


def test_passes(table):
    assert table["a"] == 1


@pytest.mark.parametrize("key, value", [("a", 1), ("b", 3)])
def test_one_case_fails(table, key, value):
    assert table[key] == value, f"{key} is {table[key]}"


def test_uses_tmp_path(tmp_path):
    (tmp_path / "x").write_text("y")
'''


def test_every_named_test_exists_in_its_module():
    """A renamed or deleted test would otherwise leave a check that runs nothing."""
    preflight = _preflight()
    for check, (module, names) in preflight.TEST_CHECKS.items():
        path = ROOT / Path(*module.split(".")).with_suffix(".py")
        assert path.is_file(), (check, module)
        defined = {node.name for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
                   if isinstance(node, ast.FunctionDef)}
        missing = [name for name in names if name not in defined]
        assert missing == [], (check, missing)
    assert set(preflight.GROUPS["agent-routing"]) <= set(preflight.TEST_CHECKS)
    assert {name for name in preflight.TEST_CHECKS if name not in preflight.GROUPS["agent-routing"]} <= set(preflight.CHECKS)


def test_the_runner_expands_cases_and_fixtures_and_reports_the_failing_case(tmp_path):
    preflight = _preflight()
    repo = _fake_repo(tmp_path / "repo", PLANTED)
    (tmp_path / "scratch").mkdir()
    state, text = preflight.run_tests(repo, "tests.backend.test_planted",
                                      ("test_passes", "test_one_case_fails", "test_uses_tmp_path"), tmp_path / "scratch")
    assert state == "FAIL", text
    assert text.startswith("1 of 4 failed"), text
    assert "test_one_case_fails[b,3]" in text and "b is 2" in text, text


def test_the_runner_passes_only_when_every_case_passes(tmp_path):
    preflight = _preflight()
    repo = _fake_repo(tmp_path / "repo", PLANTED)
    (tmp_path / "scratch").mkdir()
    state, text = preflight.run_tests(repo, "tests.backend.test_planted", ("test_passes", "test_uses_tmp_path"),
                                      tmp_path / "scratch")
    assert (state, text) == ("OK", "2 test case(s) of test_planted passed")


def test_a_named_test_that_is_gone_fails(tmp_path):
    preflight = _preflight()
    repo = _fake_repo(tmp_path / "repo", PLANTED)
    (tmp_path / "scratch").mkdir()
    state, text = preflight.run_tests(repo, "tests.backend.test_planted", ("test_passes", "test_renamed_away"),
                                      tmp_path / "scratch")
    assert state == "FAIL" and "test_renamed_away: not in tests.backend.test_planted" in text, text


def test_a_module_that_cannot_import_fails(tmp_path):
    preflight = _preflight()
    repo = _fake_repo(tmp_path / "repo", "import a_module_that_does_not_exist\n")
    (tmp_path / "scratch").mkdir()
    state, text = preflight.run_tests(repo, "tests.backend.test_planted", ("test_passes",), tmp_path / "scratch")
    assert state == "FAIL" and "could not run" in text, text


def _run(*args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    base = {key: value for key, value in os.environ.items() if key not in ("PYTHONPATH", "PYTHONHOME", "FCPXML_DTD")}
    return subprocess.run([sys.executable, "-B", str(SCRIPT), *args], cwd=str(ROOT), capture_output=True, text=True,
                          encoding="utf-8", errors="replace", env={**base, **(env or {})}, timeout=300)


def test_the_dtd_check_fails_closed_on_a_wrong_or_missing_file_and_the_run_names_what_it_does_not_prove(tmp_path):
    wrong = tmp_path / "wrong.dtd"
    wrong.write_text("<!-- not the DTD -->\n", encoding="utf-8")
    for named in (wrong, tmp_path / "missing.dtd"):
        answer = _run("--only", "fcpxml-dtd", env={"FCPXML_DTD": str(named)})
        assert answer.returncode == 1, answer.stdout + answer.stderr
        assert answer.stdout.startswith("FAIL fcpxml-dtd"), answer.stdout
        assert "NOT COVERED" in answer.stdout and "ledger" in answer.stdout and "install" in answer.stdout
        assert "RESULT FAIL" in answer.stdout


def test_without_any_dtd_the_check_fails_rather_than_skips(tmp_path):
    empty = tmp_path / "temp"
    empty.mkdir()
    answer = _run("--only", "fcpxml-dtd", env={"TMPDIR": str(empty), "TEMP": str(empty), "TMP": str(empty)})
    assert answer.returncode == 1 and answer.stdout.startswith("FAIL fcpxml-dtd"), answer.stdout + answer.stderr


def _git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), "-c", "user.name=T", "-c", "user.email=t@users.noreply.github.com", *args],
                   check=True, capture_output=True)


def test_a_new_test_file_without_a_tier_line_fails(tmp_path):
    preflight = _preflight()
    repo = tmp_path / "repo"
    (repo / "tests" / "backend").mkdir(parents=True)
    (repo / "scripts").mkdir()
    (repo / "scripts" / "release-check.py").write_bytes((ROOT / "scripts" / "release-check.py").read_bytes())
    (repo / "tests" / "tiers.txt").write_text("tests/backend/test_known.py | media | ffmpeg\n", encoding="utf-8")
    _git(repo, "init", "-q")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "base")
    for name in ("test_known.py", "test_new.py"):
        (repo / "tests" / "backend" / name).write_text("def test_x():\n    pass\n", encoding="utf-8")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "two tests")
    state, text = preflight.check_tiers(repo, "HEAD~1")
    assert state == "FAIL" and "tests/backend/test_new.py" in text and "test_known.py" not in text, text


def test_the_import_scanner_check_fails_on_a_label_ending_in_from(tmp_path):
    """The 1.2.9 fault: a UI label "Pass 2 from" followed by a string reads as an import and bricks the plugin."""
    assert node_executable(), "Node is needed for this check"
    preflight = _preflight()
    plugin = tmp_path / "plugin.js"
    plugin.write_text('var rows = [["second_pass_start", "Pass 2 from"], ["x", "y"]];\n', encoding="utf-8")
    state, text = preflight.run_node(ROOT, ["checks/plugin-import-scanner.cjs", str(plugin)], tmp_path)
    assert state == "FAIL" and "Pass 2 from" in text, text
    plugin.write_text('var rows = [["second_pass_start", "Pass 2 at"], ["x", "y"]];\n', encoding="utf-8")
    assert preflight.run_node(ROOT, ["checks/plugin-import-scanner.cjs", str(plugin)], tmp_path)[0] == "OK"
