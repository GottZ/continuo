"""scripts/run-tests-parallel.py: file-level parallel pytest with exact per-test accounting against one collection.

Every case builds a small repository in tmp_path with the repository's own tests/conftest.py (tiers, platform-only
skips, quarantine), its own tier/quarantine files and planted test modules, and runs the runner there in a child
process. No network, no port, no real suite; the planted tests take well under a second each.
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from tests.backend.helpers import repository_root

ROOT = repository_root()
RUNNER = ROOT / "scripts" / "run-tests-parallel.py"
PLUGIN = ROOT / "scripts" / "parallel_test_report.py"


def _runner_module():
    spec = importlib.util.spec_from_file_location("film_suite_run_tests_parallel_test", RUNNER)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


PASSING = '''
import pytest

@pytest.fixture(scope="module")
def table():
    return {"a": 1}

def test_one(table):
    assert table["a"] == 1

@pytest.mark.parametrize("n", [1, 2, 3])
def test_cases(n):
    assert n > 0
'''
RED = '''
def test_green():
    assert True

def test_red():
    assert 1 == 2, "planted red"
'''
SKIPS = '''
import pytest

def test_skipped():
    pytest.skip("planted skip reason")

def test_known_red():
    assert False, "listed in known-failures"

def test_known_fixed():
    assert True

def test_windows_only():
    assert True

def test_setup_error(missing_fixture_name):
    assert True
'''
SUBTESTS = '''
def test_with_subtests(subtests):
    for i in range(3):
        with subtests.test(i=i):
            assert i != 1, "planted subtest red"

def test_all_subtests_green(subtests):
    for i in range(2):
        with subtests.test(i=i):
            assert True
'''
TIERS = '''
def test_local_only():
    assert True

def test_core_here():
    assert True
'''
DIES = '''
import os

def test_before():
    assert True

def test_kills_its_worker():
    os._exit(3)

def test_after():
    assert True
'''
SLEEPS = '''
import time

def test_sleeps():
    time.sleep(60)
'''
WHO = '''
import os
import pytest

# A collection that depends on the session: the id differs between the reference collection and the worker.
@pytest.mark.parametrize("pid", [os.getpid()])
def test_by_pid(pid):
    assert pid
'''


def _repo(root: Path, modules: dict[str, str], tiers: str = "", known: str = "", platform: str = "") -> Path:
    (root / "tests" / "backend").mkdir(parents=True)
    (root / "scripts").mkdir()
    shutil.copyfile(ROOT / "tests" / "conftest.py", root / "tests" / "conftest.py")
    shutil.copyfile(PLUGIN, root / "scripts" / "parallel_test_report.py")
    (root / "tests" / "__init__.py").write_text("", encoding="utf-8")
    (root / "tests" / "backend" / "__init__.py").write_text("", encoding="utf-8")
    (root / "tests" / "tiers.txt").write_text(tiers, encoding="utf-8")
    (root / "tests" / "known-failures.txt").write_text(known, encoding="utf-8")
    (root / "tests" / "platform-only.txt").write_text(platform, encoding="utf-8")
    for name, source in modules.items():
        (root / "tests" / "backend" / name).write_text(source, encoding="utf-8")
    return root


def _run(repo: Path, out: Path, *args: str, timeout: float = 240,
         env_extra: dict[str, str] | None = None) -> tuple[int, dict | None, str]:
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env.update(env_extra or {})
    proc = subprocess.run([sys.executable, str(RUNNER), "--repo", str(repo), "--out", str(out),
                           "--no-default-serial", *args], capture_output=True, text=True, timeout=timeout, env=env,
                          cwd=repo)
    summary = out / "summary.json"
    data = json.loads(summary.read_text(encoding="utf-8")) if summary.is_file() else None
    return proc.returncode, data, proc.stdout + proc.stderr


def _outcomes(summary: dict) -> dict[str, str]:
    return {n: e["outcome"] for n, e in summary["tests"].items()}


B = "tests/backend/"
PLATFORM_LINE = f"{B}test_skips.py::test_windows_only | {'linux' if sys.platform == 'win32' else 'windows'} | planted\n"
KNOWN = (f"{B}test_skips.py::test_known_red | planted cause | fix or delete\n"
         f"{B}test_skips.py::test_known_fixed | planted cause | fix or delete\n")


def test_evidence_directory_does_not_contain_worker_homes(tmp_path: Path) -> None:
    out = tmp_path / "saved-evidence"
    module = """from pathlib import Path
import tempfile
assert 'saved-evidence' not in Path(tempfile.gettempdir()).parts

def test_isolated(tmp_path):
    assert 'saved-evidence' not in tmp_path.parts
"""
    repo = _repo(tmp_path / "repo", {"test_a.py": module, "test_b.py": module})
    rc, summary, log = _run(repo, out, "--workers", "2")
    assert rc == 0, log
    assert summary is not None and len(summary["tests"]) == 2
    assert not (out / "tmp-collect").exists()


def test_serial_and_parallel_account_every_outcome_the_same_way(tmp_path: Path) -> None:
    modules = {"test_passing.py": PASSING, "test_red.py": RED, "test_skips.py": SKIPS, "test_subtests.py": SUBTESTS,
               "test_tiers.py": TIERS}
    repo = _repo(tmp_path / "repo", modules, tiers=f"{B}test_tiers.py::test_local_only | local | planted\n",
                 known=KNOWN, platform=PLATFORM_LINE)
    rc1, serial, log1 = _run(repo, tmp_path / "serial", "--workers", "1", "-m", "not local")
    rc4, par, log4 = _run(repo, tmp_path / "par", "--workers", "4", "-m", "not local",
                          "--compare-with", str(tmp_path / "serial" / "summary.json"))
    assert rc1 == 1 and rc4 == 1, log1 + log4
    assert serial["problems"] == [] and par["problems"] == [], log4
    assert par["compare"]["differences"] == []
    assert _outcomes(serial) == _outcomes(par)
    out = _outcomes(par)
    assert f"{B}test_tiers.py::test_local_only" not in out  # deselected by the tier, never counted as missing
    assert out[f"{B}test_red.py::test_red"] == "failed"
    assert out[f"{B}test_skips.py::test_skipped"] == "skipped"
    assert out[f"{B}test_skips.py::test_known_red"] == "xfailed"
    assert out[f"{B}test_skips.py::test_known_fixed"] == "xpassed"
    assert out[f"{B}test_skips.py::test_windows_only"] == "skipped"
    assert out[f"{B}test_skips.py::test_setup_error"] == "error"
    # pytest 9 reports the parent of a red subtest as failed ("contains 1 failed subtest"); counts kept per outcome.
    assert out[f"{B}test_subtests.py::test_with_subtests"] == "failed"
    assert par["tests"][f"{B}test_subtests.py::test_with_subtests"]["subtests"] == {"failed": 1, "passed": 2}
    assert out[f"{B}test_subtests.py::test_all_subtests_green"] == "passed"
    assert par["tests"][f"{B}test_skips.py::test_skipped"]["skip_reason"] == "Skipped: planted skip reason"
    assert "platform-only" in par["skips"][f"{B}test_skips.py::test_windows_only"]
    assert par["known_failures"] == {"red": [f"{B}test_skips.py::test_known_red"],
                                     "green": [f"{B}test_skips.py::test_known_fixed"]}
    assert sorted(par["red"]) == sorted([f"{B}test_red.py::test_red", f"{B}test_skips.py::test_setup_error",
                                         f"{B}test_subtests.py::test_with_subtests"])
    assert par["counts"] == serial["counts"] == {"error": 1, "failed": 2, "passed": 7, "skipped": 2, "xfailed": 1,
                                                 "xpassed": 1}
    assert len([w for w in par["workers"]]) == 4 and all(w["finished"] for w in par["workers"])
    assert par["tests_expected"] == len(out) == 14
    # The slowest list is ordered by seconds, then id: reproducible for equal durations.
    keys = [(-s["seconds"], s["nodeid"]) for s in par["slowest"]]
    assert keys == sorted(keys)


def test_an_all_green_parallel_run_exits_zero_and_records_history(tmp_path: Path) -> None:
    repo = _repo(tmp_path / "repo", {"test_a.py": PASSING, "test_b.py": PASSING.replace("table", "tab")})
    history = tmp_path / "history.json"
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "2", "--history", str(history))
    assert rc == 0, log
    assert summary["counts"] == {"passed": 8}
    files = json.loads(history.read_text(encoding="utf-8"))["files"]
    assert set(files) == {f"{B}test_a.py", f"{B}test_b.py"} and all(f["tests"] == 4 for f in files.values())


def test_a_worker_that_dies_leaves_its_tests_not_run_and_the_run_red(tmp_path: Path) -> None:
    repo = _repo(tmp_path / "repo", {"test_dies.py": DIES, "test_passing.py": PASSING})
    history = tmp_path / "history.json"
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "2", "--history", str(history))
    assert rc == 2, log
    out = _outcomes(summary)
    assert out[f"{B}test_dies.py::test_before"] == "passed"
    assert out[f"{B}test_dies.py::test_kills_its_worker"] == "not-run"
    assert out[f"{B}test_dies.py::test_after"] == "not-run"
    assert all(v == "passed" for k, v in out.items() if "test_passing" in k)
    assert any("ended without its closing line" in p for p in summary["problems"]), summary["problems"]
    assert any("2 reference tests were never reported" in p for p in summary["problems"])
    assert not history.exists()  # an incomplete run never feeds the plan


def test_a_worker_over_its_time_limit_is_stopped_and_counted(tmp_path: Path) -> None:
    repo = _repo(tmp_path / "repo", {"test_sleeps.py": SLEEPS, "test_passing.py": PASSING})
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "2", "--worker-timeout", "8")
    assert rc == 2, log
    assert _outcomes(summary)[f"{B}test_sleeps.py::test_sleeps"] == "not-run"
    assert any("timed out" in p for p in summary["problems"]), summary["problems"]


def test_a_collection_that_differs_per_session_is_missing_and_extra(tmp_path: Path) -> None:
    repo = _repo(tmp_path / "repo", {"test_who.py": WHO, "test_passing.py": PASSING})
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "2")
    assert rc == 2, log
    problems = "\n".join(summary["problems"])
    assert "never reported" in problems and "not in the reference collection" in problems, problems


def test_a_collection_error_stops_before_any_worker(tmp_path: Path) -> None:
    repo = _repo(tmp_path / "repo", {"test_broken.py": "import not_a_module_here\n", "test_passing.py": PASSING})
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "2")
    assert rc == 2 and summary is None, log
    assert "collection failed" in log and "test_broken.py" in log


def test_serial_files_run_after_the_pool_and_alone(tmp_path: Path) -> None:
    probe = '''
import json, os, time
from pathlib import Path

def test_mark():
    Path(os.environ["PTR_MARKS"], "%s").write_text(json.dumps([time.time(), os.getpid(), os.environ["HERMES_HOME"],
                                                               os.environ["CONTINUO_TEST_SESSION"]]))
'''
    marks = tmp_path / "marks"
    marks.mkdir()
    repo = _repo(tmp_path / "repo", {f"test_m{i}.py": probe % f"m{i}" for i in range(3)})
    rc, summary, log = _run(repo, tmp_path / "out", "--workers", "3", "--serial", f"{B}test_m2.py",
                            env_extra={"PTR_MARKS": str(marks)})
    assert rc == 0, log
    names = {w["name"]: w for w in summary["workers"]}
    assert set(names) == {"w1", "w2", "serial"}
    seen = {p.name: json.loads(p.read_text()) for p in marks.iterdir()}
    assert seen["m2"][0] > max(seen["m0"][0], seen["m1"][0])
    # Each worker is its own isolated session: own process, Hermes home and session folder, none of this session's.
    for column in (1, 2, 3):
        assert len({v[column] for v in seen.values()}) == 3
    assert all(v[3] != os.environ["CONTINUO_TEST_SESSION"] for v in seen.values())
    assert all(v[2] != os.environ["HERMES_HOME"] for v in seen.values())
    assert summary["tests"][f"{B}test_m2.py::test_mark"]["worker"] == "serial"


def test_the_accounting_names_duplicate_and_extra_reports(tmp_path: Path) -> None:
    runner = _runner_module()
    ids = [f"{B}test_a.py::test_x", f"{B}test_b.py::test_y"]

    def worker(name, files, records):
        report = tmp_path / f"{name}.jsonl"
        report.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
        return {"group": {"name": name, "files": files}, "report": report, "rc": 0, "timed_out": False,
                "plugin_file": "p"}

    def passed(nodeid):
        return [{"event": "report", "nodeid": nodeid, "when": w, "outcome": "passed", "duration": 0.1}
                for w in ("setup", "call", "teardown")]

    start = {"event": "start", "plugin": "p"}
    a = worker("w1", [f"{B}test_a.py"], [start, {"event": "collected", "nodeids": ids[:1]}, *passed(ids[0]),
                                         *passed(ids[1]), *passed(f"{B}test_c.py::test_z"), {"event": "finish"}])
    b = worker("w2", [f"{B}test_b.py"], [start, {"event": "collected", "nodeids": ids[1:]}, *passed(ids[1]),
                                         {"event": "finish"}])
    result = runner.account(ids, [a, b])
    assert result["duplicates"] == [ids[1]]
    assert result["extra"] == [f"{B}test_c.py::test_z"]
    # A worker that wrote reports but whose exit code says otherwise is a structural fault, not a pass.
    c = worker("w1", [f"{B}test_a.py"], [start, {"event": "collected", "nodeids": ids[:1]}, *passed(ids[0]),
                                         {"event": "finish"}])
    c["rc"] = 1
    d = worker("w2", [f"{B}test_b.py"], [start, {"event": "collected", "nodeids": ids[1:]}, *passed(ids[1]),
                                         {"event": "finish"}])
    assert any("exit code 1 but 0 red" in p for p in runner.account(ids, [c, d])["problems"])


def test_the_plan_balances_by_history_and_keeps_files_whole() -> None:
    runner = _runner_module()
    ids = [f"{B}test_big.py::t{i}" for i in range(4)] + [f"{B}test_s{i}.py::t" for i in range(4)]
    history = {f"{B}test_big.py": {"seconds": 40.0, "tests": 4}, **{f"{B}test_s{i}.py": {"seconds": 10.0, "tests": 1}
                                                                      for i in range(4)}}
    groups = runner.plan(ids, 2, [], history)["groups"]
    assert [g["estimate"] for g in groups] == [40.0, 40.0]
    assert groups[0]["files"] == [f"{B}test_big.py"]
    spread = sorted(f for g in groups for f in g["files"])
    assert spread == sorted({runner.file_of(n) for n in ids})


@pytest.mark.parametrize("prefix", ["tests/backend/test_leak_guard.py", "tests/backend/test_w45_s26_selection_cost.py"])
def test_the_built_in_serial_list_names_existing_files(prefix: str) -> None:
    runner = _runner_module()
    assert prefix in runner.SERIAL
    for path in runner.SERIAL:
        assert (ROOT / path).is_file(), path
