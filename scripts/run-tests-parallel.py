#!/usr/bin/env python3
"""Opt-in parallel runner for the backend tests: whole test files on N pytest workers, with the result accounted
test by test against one reference collection. Developer tool: CI keeps running ci/run-tier.sh.

    python scripts/run-tests-parallel.py [--workers N] [-m EXPR] [--history FILE] [--out DIR]
                                         [--serial PREFIX ...] [--compare-with SUMMARY] [paths ...] [-- pytest args]

What it does, in order:
1. Collects once with ``--collect-only`` (the same paths, ``-m`` and pytest arguments): the reference list of node
   ids, after tests/conftest.py has applied tiers, platform-only skips, the quarantine list and ``--shard``.
2. Plans: a test file is the unit (module fixtures and the per-module leak guard stay whole). Files named by a
   serial prefix (``SERIAL`` below, plus ``--serial``) run afterwards in one session with no other worker alive.
   The rest is spread over the workers by longest-processing-time first, from the per-file seconds of an earlier
   run (``--history``) or, without one, from the number of tests. Each worker keeps the collection order.
3. Runs every worker as a plain ``python -m pytest`` of its files with the same ``-m`` and arguments, its own temp
   folder (pytest's numbered base-temp folders are not safe across concurrent sessions) and no cache provider. The
   environment is otherwise the caller's: tests/conftest.py isolates each worker session itself, and the machine
   guards of tests/backend/conftest.py (engine ports, machine records) watch the same roots as in a serial run.
4. Accounts: each worker's collection must equal its share of the reference list; every reference id must be
   reported exactly once (subtest reports apart) and no other id may appear. A worker that died, timed out or
   ended without its closing line makes its unreported tests "not run" and the whole run red.

Exit code: 0 only when every test passed, xfailed, xpassed (non-strict), or was skipped, and the accounting is
exact; 1 when a test failed or errored; 2 for any structural fault (collection error, missing, extra or duplicate
ids, a worker interrupted, a worker exit code that does not match its reports, a difference to --compare-with).

Files written to --out: schedule.json (head, command lines, files per worker), worker logs and JSON lines, summary.json
(per-test outcome, counts, skip reasons, slowest tests sorted by duration then id). ``--compare-with`` compares the
per-test outcomes with an earlier summary.json (for example of ``--workers 1``, which is one plain serial session).
No network, no port, no install; nothing is written outside --out, the history file and the workers' temp folders.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PLUGIN = "scripts.parallel_test_report"


def plugin_file(repo: Path) -> str:
    """The report plugin the workers must load: this repository's own copy (a regular ``scripts`` package earlier on
    sys.path would win over the namespace folder, so every session's start line is checked against this)."""
    return os.path.normcase(os.path.abspath(repo / "scripts" / "parallel_test_report.py"))

# Files that never run beside another worker. Each line: the reason it is unsafe in parallel.
SERIAL: dict[str, str] = {
    "tests/backend/test_leak_guard.py": "starts child pytest sessions and counts child processes of the whole tree",
    "tests/backend/test_w45_s8_records_isolation.py": "starts child pytest sessions against the machine records guard",
    "tests/backend/test_w48_quarantine_subtests.py": "starts child pytest sessions",
    "tests/backend/test_w28_fix_render_check_cancel.py": "starts child pytest sessions and cancels them on a timer",
    "tests/backend/test_w45_s19_segment_check_cancel.py": "starts child pytest sessions and cancels them on a timer",
    "tests/backend/test_media_list_bounds.py": "asserts a wall-clock bound",
    "tests/backend/test_w29_fix2_responsive.py": "asserts a wall-clock bound",
    "tests/backend/test_w45_s26_selection_cost.py": "asserts a wall-clock bound",
    "tests/backend/test_w22_img2_bridge.py": "waits on a pane thread with a fixed deadline (a known full-run timing red)",
}
DEFAULT_SECONDS_PER_TEST = 0.25
DEFAULT_SECONDS_PER_FILE = 1.0
HISTORY_VERSION = 1


# --- collection and reports ------------------------------------------------------------------------------------------
def read_jsonl(path: Path) -> list[dict]:
    out = []
    if not path.is_file():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:  # a line cut by a killed worker
            out.append({"event": "torn-line"})
    return out


def file_of(nodeid: str) -> str:
    return nodeid.split("::", 1)[0]


def pytest_command(python: str, args: list[str], report: Path, marker: str, extra: list[str]) -> list[str]:
    cmd = [python, "-m", "pytest", *args, "-p", PLUGIN, f"--parallel-report={report}", "-p", "no:cacheprovider",
           "-q", "-rfEs"]
    if marker:
        cmd += ["-m", marker]
    return cmd + list(extra)


def worker_env(tmp: Path) -> dict[str, str]:
    """The caller's environment with an own temp folder. Without CONTINUO_TEST_SESSION, so tests/conftest.py gives
    each worker a fresh session (own HOME, HERMES_HOME, LOCALAPPDATA) even when the runner itself runs under pytest."""
    env = {k: v for k, v in os.environ.items() if k != "CONTINUO_TEST_SESSION"}
    tmp.mkdir(parents=True, exist_ok=True)
    for name in ("TMPDIR", "TMP", "TEMP"):
        env[name] = str(tmp)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def kill_tree(proc: subprocess.Popen) -> None:
    try:
        import psutil
        try:
            parent = psutil.Process(proc.pid)
            family = parent.children(recursive=True) + [parent]
        except psutil.Error:
            family = []
        for p in family:
            try:
                p.kill()
            except psutil.Error:
                pass
        psutil.wait_procs(family, timeout=10)
    except ImportError:
        proc.kill()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass


def collect(repo: Path, python: str, paths: list[str], marker: str, extra: list[str], out: Path) -> dict:
    report = out / "collect.jsonl"
    report.unlink(missing_ok=True)
    log = out / "collect.log"
    cmd = pytest_command(python, paths, report, marker, extra) + ["--collect-only"]
    start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="pc-") as temp, open(log, "wb") as handle:
        rc = subprocess.run(cmd, cwd=repo, env=worker_env(Path(temp)), stdout=handle,
                            stderr=subprocess.STDOUT).returncode
    records = read_jsonl(report)
    collected = [r for r in records if r.get("event") == "collected"]
    errors = [r for r in records if r.get("event") == "collect-error"]
    return {"rc": rc, "seconds": round(time.monotonic() - start, 3), "command": cmd,
            "nodeids": collected[-1]["nodeids"] if collected else None, "errors": errors,
            "finished": any(r.get("event") == "finish" for r in records),
            "plugins": {r.get("plugin") for r in records if r.get("event") == "start"}}


# --- plan ------------------------------------------------------------------------------------------------------------
def load_history(path: Path | None) -> dict[str, dict]:
    if not path or not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("version") != HISTORY_VERSION:
        raise SystemExit(f"{path}: history version {data.get('version')!r}, expected {HISTORY_VERSION}")
    return data.get("files", {})


def estimate(path: str, tests: int, history: dict[str, dict]) -> float:
    known = history.get(path)
    if known and known.get("tests") and known.get("seconds") is not None:
        # Scaled by the test count, so a file that grew is not planned with its old size.
        return float(known["seconds"]) * max(tests, 1) / max(int(known["tests"]), 1)
    return DEFAULT_SECONDS_PER_FILE + DEFAULT_SECONDS_PER_TEST * tests


def is_serial(path: str, prefixes: list[str]) -> bool:
    return any(path == p or path.startswith(p.rstrip("/") + "/") for p in prefixes)


def plan(nodeids: list[str], workers: int, serial_prefixes: list[str], history: dict[str, dict]) -> dict:
    order: list[str] = []
    counts: dict[str, int] = {}
    for nodeid in nodeids:
        path = file_of(nodeid)
        if path not in counts:
            order.append(path)
            counts[path] = 0
        counts[path] += 1
    serial = [p for p in order if is_serial(p, serial_prefixes)]
    pool = [p for p in order if p not in serial]
    est = {p: estimate(p, counts[p], history) for p in order}
    bins: list[list[str]] = [[] for _ in range(max(1, min(workers, len(pool)) if pool else 0))]
    loads = [0.0] * len(bins)
    for path in sorted(pool, key=lambda p: (-est[p], p)):
        i = min(range(len(bins)), key=lambda k: (loads[k], k))
        bins[i].append(path)
        loads[i] += est[path]
    rank = {p: i for i, p in enumerate(order)}
    groups = [{"name": f"w{i + 1}", "files": sorted(b, key=lambda p: rank[p]), "estimate": round(loads[i], 3)}
              for i, b in enumerate(bins) if b]
    if serial:
        groups.append({"name": "serial", "files": serial, "estimate": round(sum(est[p] for p in serial), 3)})
    return {"groups": groups, "tests_per_file": counts, "estimate_per_file": {p: round(est[p], 3) for p in order}}


# --- run -------------------------------------------------------------------------------------------------------------
def start_group(repo: Path, python: str, group: dict, marker: str, extra: list[str], out: Path, temp: Path) -> dict:
    folder = out / group["name"]
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    argfile = folder / "files.txt"
    argfile.write_text("\n".join(group["files"]) + "\n", encoding="utf-8")
    report = folder / "report.jsonl"
    cmd = pytest_command(python, [f"@{argfile}"], report, marker, extra)
    log = open(folder / "pytest.log", "wb")
    proc = subprocess.Popen(cmd, cwd=repo, env=worker_env(temp / group["name"]), stdout=log, stderr=subprocess.STDOUT)
    return {"group": group, "proc": proc, "log": log, "report": report, "command": cmd, "start": time.monotonic(),
            "rc": None, "timed_out": False, "folder": folder, "plugin_file": plugin_file(repo)}


def wait_all(running: list[dict], timeout: float | None) -> None:
    while any(r["rc"] is None for r in running):
        for r in running:
            if r["rc"] is not None:
                continue
            rc = r["proc"].poll()
            if rc is None and timeout and time.monotonic() - r["start"] > timeout:
                r["timed_out"] = True
                kill_tree(r["proc"])
                rc = r["proc"].returncode if r["proc"].returncode is not None else -9
            if rc is not None:
                r["rc"] = rc
                r["seconds"] = round(time.monotonic() - r["start"], 3)
                r["log"].close()
        time.sleep(0.2)


def run_groups(repo: Path, python: str, groups: list[dict], marker: str, extra: list[str], out: Path,
               timeout: float | None, temp: Path) -> list[dict]:
    parallel = [g for g in groups if g["name"] != "serial"]
    serial = [g for g in groups if g["name"] == "serial"]
    done: list[dict] = []
    running: list[dict] = []
    try:
        running = [start_group(repo, python, g, marker, extra, out, temp) for g in parallel]
        wait_all(running, timeout)
        done += running
        for g in serial:  # alone: every pool worker has ended
            running = [start_group(repo, python, g, marker, extra, out, temp)]
            wait_all(running, timeout)
            done += running
    except BaseException:
        for r in running:
            if r["rc"] is None:
                kill_tree(r["proc"])
                r["log"].close()
        raise
    return done


# --- accounting ------------------------------------------------------------------------------------------------------
def outcome_of(reports: list[dict]) -> str:
    """The pytest outcome of one test id from its setup/call/teardown reports (subtest reports excluded)."""
    by = {r["when"]: r for r in reports}
    setup, call, teardown = by.get("setup"), by.get("call"), by.get("teardown")
    if setup and setup["outcome"] == "failed":
        return "error"
    if setup and setup["outcome"] == "skipped":
        return "xfailed" if "wasxfail" in setup else "skipped"
    if call is None:
        return "error" if teardown and teardown["outcome"] == "failed" else "not-run"
    if call["outcome"] == "failed":
        result = "failed"
    elif call["outcome"] == "skipped":
        result = "xfailed" if "wasxfail" in call else "skipped"
    else:
        result = "xpassed" if "wasxfail" in call else "passed"
    if teardown and teardown["outcome"] == "failed":
        result += "+error"
    return result


RED = ("failed", "error")


def account(expected: list[str], results: list[dict]) -> dict:
    expected_set = set(expected)
    reports: dict[str, list[dict]] = {}
    subtests: dict[str, dict[str, int]] = {}
    owner: dict[str, str] = {}
    duplicates: set[str] = set()
    extra: set[str] = set()
    problems: list[str] = []
    for r in results:
        name = r["group"]["name"]
        records = read_jsonl(r["report"])
        r["records"] = records
        share = [n for n in expected if file_of(n) in set(r["group"]["files"])]
        got = [x for x in records if x.get("event") == "collected"]
        r["finished"] = any(x.get("event") == "finish" for x in records)
        if any(x.get("event") == "torn-line" for x in records):
            problems.append(f"{name}: a report line was cut off")
        for x in records:
            if x.get("event") == "collect-error":
                problems.append(f"{name}: collection error in {x.get('nodeid')}")
        plugins = {x.get("plugin") for x in records if x.get("event") == "start"}
        if plugins != {r["plugin_file"]}:
            problems.append(f"{name}: the report plugin was loaded from {sorted(map(str, plugins))}")
        if not got:
            problems.append(f"{name}: no collection recorded")
        elif got[-1]["nodeids"] != share:
            missing = [n for n in share if n not in set(got[-1]["nodeids"])]
            added = [n for n in got[-1]["nodeids"] if n not in set(share)]
            problems.append(f"{name}: collected {len(got[-1]['nodeids'])} ids, its share of the reference is "
                            f"{len(share)} (missing {missing[:5]}, extra {added[:5]}, order differs: "
                            f"{not missing and not added})")
        for x in records:
            if x.get("event") != "report":
                continue
            nodeid = x["nodeid"]
            if nodeid not in expected_set:
                extra.add(nodeid)
                continue
            if owner.setdefault(nodeid, name) != name:
                duplicates.add(nodeid)
            if "subtest" in x:
                bucket = subtests.setdefault(nodeid, {})
                key = x["outcome"] + ("-xfail" if "wasxfail" in x else "")
                bucket[key] = bucket.get(key, 0) + 1
                continue
            same = [y for y in reports.get(nodeid, []) if y["when"] == x["when"]]
            if same:
                duplicates.add(nodeid)
            reports.setdefault(nodeid, []).append(x)
    tests: dict[str, dict] = {}
    for nodeid in expected:
        rs = reports.get(nodeid, [])
        outcome = outcome_of(rs) if rs else "not-run"
        sub = subtests.get(nodeid, {})
        if sub.get("failed", 0) and outcome in ("passed", "xpassed"):
            outcome = "subtest-failed"
        entry = {"outcome": outcome, "worker": owner.get(nodeid),
                 "seconds": round(sum(y.get("duration", 0.0) for y in rs), 6)}
        if sub:
            entry["subtests"] = dict(sorted(sub.items()))
        skip = next((y.get("message") for y in rs if y["outcome"] == "skipped" and "wasxfail" not in y), None)
        if skip:
            entry["skip_reason"] = skip
        xfail = next((y.get("wasxfail") for y in rs if "wasxfail" in y), None)
        if xfail is not None:
            entry["xfail_reason"] = xfail
        message = next((y.get("message") for y in rs if y["outcome"] == "failed"), None)
        if message:
            entry["message"] = message[-600:]
        tests[nodeid] = entry
    counts: dict[str, int] = {}
    for entry in tests.values():
        for part in entry["outcome"].split("+"):
            counts[part] = counts.get(part, 0) + 1
    not_run = sorted(n for n, e in tests.items() if e["outcome"] == "not-run")
    for r in results:
        name = r["group"]["name"]
        mine = [n for n in not_run if file_of(n) in set(r["group"]["files"])]
        reds = [n for n, e in tests.items() if e["worker"] == name and
                (any(p in RED for p in e["outcome"].split("+")) or e["outcome"] == "subtest-failed")]
        if r.get("timed_out"):
            problems.append(f"{name}: timed out after {r['seconds']} s and was stopped; {len(mine)} tests not run")
        elif not r["finished"]:
            problems.append(f"{name}: ended without its closing line (exit {r['rc']}, interrupted); "
                            f"{len(mine)} tests not run")
        elif r["rc"] not in (0, 1):
            problems.append(f"{name}: pytest exit code {r['rc']}")
        elif (r["rc"] == 1) != bool(reds):
            problems.append(f"{name}: pytest exit code {r['rc']} but {len(reds)} red tests in its reports")
    if not_run:
        problems.append(f"{len(not_run)} reference tests were never reported: {not_run[:10]}")
    if extra:
        problems.append(f"{len(extra)} reported ids are not in the reference collection: {sorted(extra)[:10]}")
    if duplicates:
        problems.append(f"{len(duplicates)} ids were reported twice: {sorted(duplicates)[:10]}")
    return {"tests": tests, "counts": dict(sorted(counts.items())), "problems": problems,
            "not_run": not_run, "extra": sorted(extra), "duplicates": sorted(duplicates)}


def compare(mine: dict[str, dict], other: dict[str, dict]) -> list[str]:
    diffs = []
    for nodeid in sorted(set(mine) | set(other)):
        a, b = mine.get(nodeid), other.get(nodeid)
        if a is None or b is None:
            diffs.append(f"{nodeid}: {'only in the other run' if a is None else 'only in this run'}")
        elif (a["outcome"], a.get("subtests")) != (b["outcome"], b.get("subtests")):
            diffs.append(f"{nodeid}: {b['outcome']} {b.get('subtests') or ''} -> {a['outcome']} {a.get('subtests') or ''}")
    return diffs


def update_history(path: Path, tests: dict[str, dict], plan_counts: dict[str, int], complete_files: set[str]) -> None:
    history = {"version": HISTORY_VERSION, "files": {}}
    if path.is_file():
        history = json.loads(path.read_text(encoding="utf-8"))
    seconds: dict[str, float] = {}
    for nodeid, entry in tests.items():
        seconds[file_of(nodeid)] = seconds.get(file_of(nodeid), 0.0) + entry["seconds"]
    for file, total in seconds.items():
        if file not in complete_files:
            continue
        old = history["files"].get(file)
        runs = (old or {}).get("runs", 0)
        smooth = total if not old else 0.5 * total + 0.5 * float(old["seconds"])
        history["files"][file] = {"seconds": round(smooth, 3), "tests": plan_counts[file], "runs": runs + 1}
    history["files"] = dict(sorted(history["files"].items()))
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_text(json.dumps(history, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(tmp, path)  # win_io: exempt (developer tool outside backend/, own history file)


def git_head(repo: Path) -> str | None:
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, capture_output=True, text=True,
                              timeout=30).stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


# --- main ------------------------------------------------------------------------------------------------------------
def parse(argv: list[str]) -> tuple[argparse.Namespace, list[str]]:
    extra: list[str] = []
    if "--" in argv:
        i = argv.index("--")
        argv, extra = argv[:i], argv[i + 1:]
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("paths", nargs="*", help="test files or folders (default tests/backend)")
    p.add_argument("--repo", type=Path, default=REPO)
    p.add_argument("--workers", type=int, default=4)
    p.add_argument("-m", dest="marker", default="", help="pytest marker expression (a tier: core, 'core or media')")
    p.add_argument("--history", type=Path, help="per-file seconds of earlier runs; read for the plan, updated after")
    p.add_argument("--out", type=Path, help="evidence folder (default: a new folder in the temp folder)")
    p.add_argument("--serial", action="append", default=[], metavar="PREFIX",
                   help="a further file or folder that runs alone after the pool (repeatable)")
    p.add_argument("--no-default-serial", action="store_true", help="drop the built-in serial list (for tests)")
    p.add_argument("--worker-timeout", type=float, default=0.0, help="seconds per worker; 0 = none")
    p.add_argument("--slowest", type=int, default=15)
    p.add_argument("--compare-with", type=Path, metavar="SUMMARY", help="summary.json of an earlier run")
    p.add_argument("--python", default=sys.executable)
    args = p.parse_args(argv)
    if args.workers < 1:
        p.error("--workers must be at least 1")
    return args, extra


def main(argv: list[str] | None = None) -> int:
    args, extra = parse(sys.argv[1:] if argv is None else argv)
    repo = args.repo.resolve()
    if not Path(plugin_file(repo)).is_file():
        print(f"{repo}: has no scripts/parallel_test_report.py; the workers load the report plugin from the repository")
        return 2
    out = (args.out or Path(tempfile.mkdtemp(prefix="ptr-"))).resolve()
    out.mkdir(parents=True, exist_ok=True)
    paths = args.paths or ["tests/backend"]
    serial_prefixes = ([] if args.no_default_serial else list(SERIAL)) + args.serial
    started = time.monotonic()

    ref = collect(repo, args.python, paths, args.marker, extra, out)
    if ref["plugins"] != {plugin_file(repo)}:
        print(f"the report plugin was loaded from {sorted(map(str, ref['plugins']))}, expected {plugin_file(repo)}; "
              f"see {out / 'collect.log'}")
        return 2
    if ref["nodeids"] is None or ref["errors"] or ref["rc"] not in (0, 5) or not ref["finished"]:
        print(f"collection failed (exit {ref['rc']}, {len(ref['errors'])} errors); see {out / 'collect.log'}")
        for e in ref["errors"]:
            print(f"  ERROR collecting {e.get('nodeid')}")
        return 2
    expected = ref["nodeids"]
    if len(set(expected)) != len(expected):
        print("the reference collection names an id twice; a file-level split cannot account for it")
        return 2
    history = load_history(args.history)
    the_plan = plan(expected, args.workers, serial_prefixes, history)
    manifest = {"head": git_head(repo), "python": args.python, "argv": sys.argv if argv is None else argv,
                "paths": paths, "marker": args.marker, "extra": extra, "workers": args.workers,
                "serial_prefixes": serial_prefixes, "history": str(args.history) if args.history else None,
                "reference": {"tests": len(expected), "seconds": ref["seconds"], "command": ref["command"]},
                "groups": the_plan["groups"]}
    (out / "schedule.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    if not expected:
        print("no test selected")
        return 5

    # Deep evidence paths can break Git checkout and truncate user-facing paths on Windows.
    # Keep worker homes short and private; only durable reports belong under --out.
    with tempfile.TemporaryDirectory(prefix="pw-") as temp:
        results = run_groups(repo, args.python, the_plan["groups"], args.marker, extra, out,
                             args.worker_timeout or None, Path(temp))
    acc = account(expected, results)
    wall = round(time.monotonic() - started, 3)
    if args.compare_with:
        other = json.loads(args.compare_with.read_text(encoding="utf-8"))["tests"]
        diffs = compare(acc["tests"], other)
        if diffs:
            acc["problems"].append(f"{len(diffs)} outcomes differ from {args.compare_with}")
        acc["compare"] = {"with": str(args.compare_with), "differences": diffs}
    slow = sorted(((e["seconds"], n, e["worker"]) for n, e in acc["tests"].items()), key=lambda x: (-x[0], x[1]))
    red = sorted(n for n, e in acc["tests"].items()
                 if any(p in RED for p in e["outcome"].split("+")) or e["outcome"] == "subtest-failed")
    quarantine = {n: e for n, e in acc["tests"].items() if str(e.get("xfail_reason", "")).startswith("known failure")}
    rc = 2 if acc["problems"] else (1 if red else 0)
    summary = {"rc": rc, "wall_seconds": wall, "reference_seconds": ref["seconds"], "counts": acc["counts"],
               "tests_expected": len(expected), "problems": acc["problems"], "red": red,
               "workers": [{"name": r["group"]["name"], "files": len(r["group"]["files"]), "rc": r["rc"],
                            "seconds": r.get("seconds"), "estimate": r["group"]["estimate"],
                            "finished": r["finished"], "timed_out": r["timed_out"]} for r in results],
               "slowest": [{"seconds": s, "nodeid": n, "worker": w} for s, n, w in slow[:args.slowest]],
               "skips": {n: e["skip_reason"] for n, e in sorted(acc["tests"].items()) if "skip_reason" in e},
               "known_failures": {"red": sorted(n for n, e in quarantine.items() if e["outcome"] == "xfailed"),
                                  "green": sorted(n for n, e in quarantine.items() if e["outcome"] == "xpassed")},
               "compare": acc.get("compare"), "tests": acc["tests"]}
    (out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")
    if args.history and not acc["problems"]:
        complete = {f for r in results if r["finished"] and not r["timed_out"] for f in r["group"]["files"]}
        update_history(args.history, acc["tests"], the_plan["tests_per_file"], complete)

    for w in summary["workers"]:
        print(f"WORKER {w['name']}: {w['files']} files, exit {w['rc']}, {w['seconds']} s (planned {w['estimate']} s)"
              f"{'' if w['finished'] else ', INTERRUPTED'}{', TIMED OUT' if w['timed_out'] else ''}")
    print("SLOWEST (seconds, setup+call+teardown):")
    for s in summary["slowest"]:
        print(f"  {s['seconds']:9.3f}  {s['nodeid']}  [{s['worker']}]")
    for n in red:
        print(f"RED {acc['tests'][n]['outcome'].upper()} {n}")
    print(f"KNOWN FAILURES: {len(summary['known_failures']['red'])} still red, "
          f"{len(summary['known_failures']['green'])} passed")
    for p in acc["problems"]:
        print(f"PROBLEM {p}")
    for d in (acc.get("compare") or {}).get("differences", [])[:20]:
        print(f"DIFF {d}")
    counts = ", ".join(f"{v} {k}" for k, v in summary["counts"].items())
    print(f"RESULT rc={rc} tests={len(expected)} ({counts}) wall={wall}s reference-collect={ref['seconds']}s "
          f"evidence={out}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
