"""Exercise the renderer runner without a browser, Node packages or a live engine."""

import importlib.util
import os
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[2]
RUNNER = Path("checks/run-bundle-parity.py")
EXCLUSIONS = Path("checks/renderer-local.tsv")


def run(root, *args, env=None):
    return subprocess.run(
        [sys.executable, str(root / RUNNER), *args], cwd=root, env=env,
        capture_output=True, text=True, timeout=30,
    )


def test_shards_partition_every_check_and_only_declared_exclusions():
    expected = {p.stem for p in (ROOT / "checks").glob("*.cjs")}
    rows = (ROOT / EXCLUSIONS).read_text(encoding="utf-8").splitlines()
    exclusions = dict(row.split("\t", 1) for row in rows if row and not row.startswith("#"))
    assert "film-suite-page-live" in exclusions
    assert exclusions.keys() <= expected
    assert all(reason.strip() for reason in exclusions.values())
    counts = Counter()
    for i in range(1, 5):
        result = run(ROOT, "--list", f"--shard={i}/4")
        assert result.returncode == 0, result.stderr
        lines = [line.split("\t") for line in result.stdout.splitlines()]
        assert {name: reason for kind, name, reason in lines if kind == "LISTED"} == exclusions
        selected = [name for kind, name, _ in lines if kind == "RUN"]
        assert selected
        counts.update(selected)
    assert counts == Counter(expected - exclusions.keys())


def test_hosted_matrix_runs_the_full_partition_and_feeds_the_ci_gate():
    jobs = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))["jobs"]
    assert "renderer" in jobs["ci"]["needs"]
    renderer = jobs["renderer"]
    shards = renderer["strategy"]["matrix"]["shard"]
    assert shards == list(range(1, len(shards) + 1))
    run_step = next(step for step in renderer["steps"] if step.get("name") == "renderer checks")
    assert run_step["run"].strip() == "bash checks/run-bundle-parity.sh --shard=${{ matrix.shard }}/${{ strategy.job-total }}"
    all_checks = run(ROOT, "--list")
    assert all_checks.returncode == 0, all_checks.stderr
    expected = Counter(line for line in all_checks.stdout.splitlines() if line.startswith("RUN\t"))
    planned = Counter()
    for i in shards:
        result = run(ROOT, "--list", f"--shard={i}/{len(shards)}")
        assert result.returncode == 0, result.stderr
        planned.update(line for line in result.stdout.splitlines() if line.startswith("RUN\t"))
    assert expected and planned == expected


@pytest.mark.skipif(os.name == "nt", reason="Unix sockets: Windows has no path limit of this kind")
def test_the_browser_socket_fits_below_a_deep_scratch_folder(tmp_path):
    spec = importlib.util.spec_from_file_location("renderer_runner", ROOT / RUNNER)
    runner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runner)
    session = tmp_path / ("deep-" * 20)
    session.mkdir()
    folder = runner.short_tmp(session)
    assert folder == runner.short_tmp(session)
    assert len(str(folder / "org.chromium.Chromium.abcdef" / "SingletonSocket")) < 100


def fixture_repo(tmp_path):
    (tmp_path / "checks").mkdir()
    (tmp_path / "tools").mkdir()
    shutil.copyfile(ROOT / RUNNER, tmp_path / RUNNER)
    (tmp_path / EXCLUSIONS).write_text("", encoding="utf-8")
    (tmp_path / "checks/renderer-times.json").write_text("{}", encoding="utf-8")
    return tmp_path


def test_bad_list_entries_are_not_silently_excluded(tmp_path):
    root = fixture_repo(tmp_path)
    (root / "checks/one.cjs").touch()
    for rows in ("one\t\n", "missing\treason\n", "one\treason\none\tother\n"):
        (root / EXCLUSIONS).write_text(rows, encoding="utf-8")
        result = run(root, "--list")
        assert result.returncode == 2
        assert "renderer-local.tsv" in result.stderr


def test_execution_is_single_pass_and_red_failures_do_not_stop_later_checks(tmp_path, monkeypatch):
    root = fixture_repo(tmp_path)
    (root / "tools/node-packages.cjs").write_text("print('test-packages')\n", encoding="utf-8")
    (root / "checks/green.cjs").write_text(
        "import sys, os\n"
        "assert sys.argv[1:] == ['desktop/film-suite/plugin.js']\n"
        "assert os.environ['HERMES_NODE_MODULES'] == os.environ['NODE_PATH']\n"
        "assert os.environ['FILM_SUITE_COMFY_NO_PROBE'] == '1'\n"
        "with open('calls.txt', 'a') as f: f.write('green\\n')\n",
        encoding="utf-8",
    )
    (root / "checks/broken.cjs").write_text("assert False, 'broken check'\n", encoding="utf-8")
    (root / "checks/crashed.cjs").write_text("import os; os._exit(37)\n", encoding="utf-8")
    (root / "checks/hung.cjs").write_text("import time; time.sleep(60)\n", encoding="utf-8")
    (root / "desktop/film-suite").mkdir(parents=True)
    (root / "desktop/film-suite/plugin.js").touch()
    monkeypatch.setenv("NODE_EXE", sys.executable)
    monkeypatch.setenv("HERMES_SCRATCH_DIR", str(root))
    green = run(root, "--fast", "green.cjs")
    assert green.returncode == 0, green.stderr
    assert "green\tPASS\t0\t" in green.stdout
    red = run(root, "--timeout=2", "broken", "crashed", "hung", "green")
    assert red.returncode == 1, red.stderr
    assert "broken\tFAIL\t1\t" in red.stdout
    assert "crashed\tFAIL\t37\t" in red.stdout
    assert "hung\tTIMEOUT\t124\t" in red.stdout
    assert "green\tPASS\t0\t" in red.stdout
    assert (root / "calls.txt").read_text().splitlines() == ["green", "green"]
    assert len(list(root.glob("renderer-*/logs/broken.log"))) == 1
    assert "broken check" in next(root.glob("renderer-*/logs/broken.log")).read_text()
