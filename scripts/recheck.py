#!/usr/bin/env python3
"""Fresh, dependency-aware diagnostic rechecks; never a release verdict."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

MASK = "page-live:MaskB"
VIDEO = "page-live:P9Video"
LAYOUT = tuple(f"page-live:{s}" for s in ("Layout", "R1", "R2A", "R2B", "core"))
GEOMETRY = "backend:tests/backend/test_image_geometry_jobs.py"
ZONE = "backend:tests/backend/test_gate_fixed_env.py"
CACHE = "backend:tests/backend/test_gate_cache.py"
BACKEND = {GEOMETRY, ZONE, CACHE}
GATE = "checks/run-gate.sh"
BUNDLE = "desktop/film-suite/plugin.js"
SCHEMA = "continuo.recheck/1"
SHARED_LAYOUT = {
    "desktop/film-suite/src/shared/ui/components/workstation.js",
    "desktop/film-suite/src/shared/ui/styles/workstation.js",
}

# A missing mapping is a refusal, not permission to run a smaller selection.
IMPACT = {
    "checks/page-live/maskb.cjs": (MASK,),
    "checks/page-live/r3.cjs": tuple(f"page-live:{s}" for s in (
        "R3", "Dev", "Tat", "Hist", "Relight", "Mask", "MaskB", "Gen", "GenB", "Crop",
        "CropB", "Sel", "Adj", "Nr", "Comp", "Box", "ImgOut", "W11Image",
    )),
    "checks/page-live/p9-video.cjs": (VIDEO,),
    "checks/page-live/layout.cjs": (VIDEO, *LAYOUT),
    "backend/film-suite/dashboard/generation/image_geometry_jobs.py": (MASK, GEOMETRY),
    "desktop/film-suite/src/image/api/geometry-job.js": (MASK, GEOMETRY),
}


def select(inventory, failed, paths, explicit=()):
    """Return ordered job IDs or refuse an incomplete impact map."""
    known = set(inventory) | BACKEND
    jobs = [*failed, *explicit]
    for path in paths:
        if path == "checks/lib/fixed-zone.cjs":
            jobs.extend((*inventory, ZONE, CACHE))
        elif path in SHARED_LAYOUT:
            jobs.extend((VIDEO, *LAYOUT, *inventory))
        elif path == BUNDLE:
            # Generated companion of a mapped source edit; alone it is not mappable.
            if not any(other.startswith("desktop/film-suite/src/") and
                       (other in IMPACT or other in SHARED_LAYOUT) for other in paths):
                raise ValueError(f"unmapped path {path}; run the full uncached checks")
        elif path in IMPACT:
            jobs.extend(IMPACT[path])
        else:
            raise ValueError(f"unmapped path {path}; run the full uncached checks")
    for job in jobs:
        if job not in known:
            raise ValueError(f"unknown job {job}; run the full uncached checks")
    return list(dict.fromkeys(jobs))


def verify_ui(job, rc, rows):
    """Return failed step IDs, or refuse a malformed page-live observation."""
    section = job.removeprefix("page-live:")
    if not rows or rows[0].get("event") != "start":
        raise ValueError(f"{job}: missing start")
    if rows[-1].get("event") != "finish":
        raise ValueError(f"{job}: missing finish (aborted or truncated)")
    if rows[0].get("job") != section or rows[-1].get("job") != section:
        raise ValueError(f"{job}: wrong job in page evidence")
    allowed = {section, "Setup", "Vocabulary", "Errors"}
    allowed |= {"Empty", "C21"} if section == "core" else {"Seed"} if section == "R2A" else set()
    ids, seen, failed = set(), set(), []
    for row in rows[1:-1]:
        group, name = row.get("section"), row.get("id")
        if group not in allowed:
            raise ValueError(f"{job}: unexpected section {group!r}")
        if row.get("event") != "step" or not isinstance(name, str) or not name.startswith(group + "/"):
            raise ValueError(f"{job}: invalid step ID {name!r}")
        if name in ids:
            raise ValueError(f"{job}: duplicate step {name}")
        ids.add(name)
        seen.add(group)
        if row.get("state") == "fail" and row.get("reason"):
            failed.append(name)
        elif row.get("state") != "pass" or row.get("reason") is not None:
            raise ValueError(f"{job}: invalid step state at {name}")
    if rows[-1].get("steps") != len(ids):
        raise ValueError(f"{job}: step count disagrees with finish")
    required = {section, "Errors"} | ({"Seed"} if section == "R2A" else set())
    for missing in sorted(required - seen):
        raise ValueError(f"{job}: no {missing} steps")
    if rows[-1].get("exit") != rc or rc != int(bool(failed)):
        raise ValueError(f"{job}: exit disagrees with step results")
    return failed


def sha(data):
    return hashlib.sha256(data).hexdigest()


def git(root, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    result = subprocess.run(["git", *args], cwd=root, env=env, capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.decode("utf-8", "replace").strip() or f"git {args[0]} failed")
    return result.stdout


def source(root, head, *, live=False):
    if not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", head):
        raise ValueError("a full lowercase Git commit ID is required")
    if git(root, "rev-parse", "--verify", f"{head}^{{commit}}").decode().strip() != head:
        raise ValueError("expected a commit, not a tag")
    bundle = sha(git(root, "cat-file", "blob", f"{head}:{BUNDLE}"))
    if live:
        if git(root, "rev-parse", "HEAD").decode().strip() != head:
            raise ValueError("target HEAD does not match the checkout")
        if git(root, "status", "--porcelain", "--untracked-files=normal"):
            raise ValueError("diagnosis requires a clean checkout")
        if sha((root / BUNDLE).read_bytes()) != bundle:
            raise ValueError("working bundle fingerprint does not match the target commit")
    return {"head": head, "tree": git(root, "rev-parse", f"{head}^{{tree}}").decode().strip(),
            "bundle_sha256": bundle}


def inventory(root, bash):
    call = subprocess.run([bash, GATE, "--list"], cwd=root, capture_output=True, text=True)
    if call.returncode:
        raise ValueError(f"cannot read UI gate inventory: {call.stderr.strip()}")
    jobs = call.stdout.splitlines()
    if ("page-live:core" not in jobs or len(jobs) != len(set(jobs)) or
            any(not re.fullmatch(r"page-live:[A-Za-z0-9]+|checks/[\w.-]+\.cjs", job, re.ASCII) for job in jobs)):
        raise ValueError("invalid or duplicate UI gate inventory")
    return jobs


def read_events(file, prefix=""):
    rows = [json.loads(line[len(prefix):]) for line in file.read_text(encoding="utf-8", errors="replace").split("\n")
            if line.startswith(prefix) and (line or not prefix == "") and line.strip()]
    if any(not isinstance(row, dict) for row in rows):
        raise ValueError(f"invalid event in {file.name}")
    return rows


def verify_backend(job, rc, rows):
    if (not rows or rows[0].get("event") != "start" or rows[-1].get("event") != "finish" or
            rows[-1].get("exitstatus") != rc or rc not in (0, 1)):
        raise ValueError(f"{job}: missing start/finish or invalid pytest exit")
    collected = [row["nodeids"] for row in rows if row.get("event") == "collected"]
    if len(collected) != 1 or not collected[0] or len(set(collected[0])) != len(collected[0]):
        raise ValueError(f"{job}: missing or duplicate collection")
    if any(row.get("event") not in {"collected", "deselected", "report"} for row in rows[1:-1]):
        raise ValueError(f"{job}: invalid or interrupted collection")
    phases = {name: {} for name in collected[0]}
    outcomes = {}
    prefix = job.removeprefix("backend:") + "::"
    if any(not name.startswith(prefix) for name in phases):
        raise ValueError(f"{job}: selected tests outside the requested file")
    deselected = set()
    for row in rows[1:-1]:
        if row["event"] == "deselected":
            for name in row["nodeids"]:
                if name in phases or name in deselected or not name.startswith(prefix):
                    raise ValueError(f"{job}: invalid deselection {name}")
                deselected.add(name)
        if row["event"] != "report":
            continue
        name, phase, outcome = row["nodeid"], row["when"], row["outcome"]
        if name not in phases or phase not in {"setup", "call", "teardown"} or outcome not in {"passed", "failed", "skipped"}:
            raise ValueError(f"{job}: unexpected pytest report {name}/{phase}")
        key = f"{name}/{phase}"
        if "subtest" in row:
            key += " " + json.dumps(row["subtest"], sort_keys=True)
        else:
            phases[name][phase] = outcome
        if key in outcomes and "subtest" not in row:
            raise ValueError(f"{job}: duplicate pytest report {key}")
        # A repeat of the same subtest context is legal; keep its worst state.
        state = "xfail" if row.get("wasxfail") and outcome != "failed" else outcome
        if outcomes.get(key) not in {"failed", "skipped", "xfail"} or state == "failed":
            outcomes[key] = state
    for name, result in phases.items():
        expected = {"setup", "teardown"} | ({"call"} if result.get("setup") == "passed" else set())
        if set(result) != expected:
            raise ValueError(f"{job}: missing or unexpected pytest phases for {name}")
    if not rc and not any(state == "passed" and key.endswith("/call") for key, state in outcomes.items()):
        raise ValueError(f"{job}: no passed pytest calls")
    if bool(rc) != any(state == "failed" for state in outcomes.values()):
        raise ValueError(f"{job}: exit disagrees with pytest results")
    return outcomes


def outcomes(job, rc, folder):
    if job.startswith("backend:"):
        return verify_backend(job, rc, read_events(folder / "pytest.jsonl"))
    log = folder / "check.log"
    if job.startswith("page-live:"):
        rows = read_events(log, "RECHECK ")
        verify_ui(job, rc, rows)
        times = [row.get("elapsed_ms") for row in rows]
        if any(type(t) not in (int, float) or not math.isfinite(t) or t < 0 for t in times) or times != sorted(times):
            raise ValueError(f"{job}: invalid monotonic timestamps")
        return {row["id"]: "failed" if row["state"] == "fail" else "passed" for row in rows[1:-1]}
    if rc not in (0, 1) or not log.stat().st_size:
        raise ValueError(f"{job}: standalone check has no usable exit/log")
    return {job: "failed" if rc else "passed"}


def artifacts(job):
    return ("check.log", "pytest.jsonl") if job.startswith("backend:") else ("check.log", "exit.txt")


def job_name(job):
    return job.replace("page-live:", "page-live-", 1) if job.startswith("page-live:") else Path(job).stem


def ui_exit(job, rc, folder):
    fields = (folder / "exit.txt").read_text(encoding="utf-8").split()
    if len(fields) != 3 or fields[0] != str(rc) or not fields[1].isdigit() or fields[2] != job_name(job):
        raise ValueError(f"{job}: missing, extra or wrong UI exit receipt")


def failed_run(path, base):
    run = json.loads(path.read_text(encoding="utf-8"))
    if run.get("schema") != SCHEMA or run.get("fresh") is not True or not run.get("run_id"):
        raise ValueError("not a fresh bound diagnostic receipt")
    if run.get("source") != base:
        raise ValueError("failed run HEAD, tree or bundle fingerprint does not match the base")
    jobs, results = run["selected"], run["results"]
    if not jobs or len(set(jobs)) != len(jobs) or jobs != [r["job"] for r in results]:
        raise ValueError("failed run selection/results are missing, extra or duplicated")
    failed = {}
    for index, (job, result) in enumerate(zip(jobs, results), 1):
        folder = path.parent / f"job-{index:03d}"
        if {name: sha((folder / name).read_bytes()) for name in artifacts(job)} != result["artifacts"]:
            raise ValueError(f"{job}: raw artifact fingerprint mismatch")
        if not job.startswith("backend:"):
            ui_exit(job, result["exit"], folder)
        red = [key for key, state in outcomes(job, result["exit"], folder).items() if state == "failed"]
        if red != result["failed"]:
            raise ValueError(f"{job}: failed IDs disagree with raw evidence")
        if red:
            failed[job] = red
    if not failed:
        raise ValueError("reference contains no confirmed failure")
    return run["run_id"], failed


def isolated_env(scratch):
    allowed = {"HERMES_AGENT_ROOT", "HERMES_NODE_MODULES"}
    env = {k: v for k, v in os.environ.items()
           if k in allowed or not k.startswith(("HERMES_", "CONTINUO_", "FILM_SUITE_", "PYTEST_", "GIT_"))}
    for name in ("NODE_OPTIONS", "NODE_PATH", "PYTHONPATH", "GATE_LOGS", "BASH_ENV", "ENV"):
        env.pop(name, None)
    home, local, appdata = (scratch / name for name in ("home", "local", "appdata"))
    for folder in (home, local, appdata):
        folder.mkdir()
    env.update(HOME=str(home), USERPROFILE=str(home), HERMES_HOME=str(home), LOCALAPPDATA=str(local),
               APPDATA=str(appdata), XDG_CONFIG_HOME=str(home), XDG_CACHE_HOME=str(local),
               XDG_DATA_HOME=str(appdata), TMPDIR=scratch.as_posix(), TMP=str(scratch), TEMP=str(scratch),
               HERMES_SCRATCH_DIR=scratch.as_posix(), PYTEST_DISABLE_PLUGIN_AUTOLOAD="1")
    return env


def execute(root, bash, job, folder, scratch):
    env = isolated_env(scratch)
    if job.startswith("backend:"):
        command = [sys.executable, "-m", "pytest", "-p", "no:cacheprovider", "-p", "scripts.parallel_test_report",
                   f"--parallel-report={folder / 'pytest.jsonl'}", "--basetemp", str(scratch / "pytest"),
                   "-q", job.removeprefix("backend:")]
        with (folder / "check.log").open("wb") as raw:
            return subprocess.run(command, cwd=root, env=env, stdout=raw, stderr=subprocess.STDOUT).returncode
    with (folder / "launcher.log").open("wb") as raw:
        rc = subprocess.run([bash, GATE, "--fresh-job", job], cwd=root, env=env,
                            stdout=raw, stderr=subprocess.STDOUT).returncode
    lines = (folder / "launcher.log").read_text(encoding="utf-8", errors="replace").splitlines()
    if not lines or not lines[-1].startswith("Logs: "):
        raise ValueError(f"{job}: no launcher receipt; see {folder / 'launcher.log'}")
    logs = Path(lines[-1].removeprefix("Logs: ")).resolve()
    if not logs.is_relative_to(scratch):
        raise ValueError(f"{job}: launcher log escaped isolated scratch")
    shutil.copyfile(logs / (job_name(job) + ".log"), folder / "check.log")
    shutil.copyfile(logs / "results.txt", folder / "exit.txt")
    ui_exit(job, rc, folder)
    return rc


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    sub = parser.add_subparsers(dest="mode", required=True)
    for mode in ("record", "run"):
        cmd = sub.add_parser(mode, allow_abbrev=False)
        cmd.add_argument("--target", required=True, help="full commit ID of the clean checkout")
        cmd.add_argument("--id", action="append", default=[], help="exact gate job or mapped backend ID (repeatable)")
        cmd.add_argument("--out", type=Path, help="new evidence directory outside the checkout")
        cmd.add_argument("--scratch", type=Path, help="existing isolated scratch root outside the checkout")
        if mode == "run":
            cmd.add_argument("--base", required=True, help="full commit ID of the recorded failure")
            cmd.add_argument("--failed-run", type=Path, required=True, help="run.json from a fresh diagnostic record")
            cmd.add_argument("--path", action="append", default=[], help="additional impacted repository path")
            cmd.add_argument("--plan", action="store_true", help="validate and print selection without launching checks")
    args = parser.parse_args(argv)
    try:
        root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel").decode("utf-8").strip()).resolve()
        bash = os.environ.get("RECHECK_BASH") or shutil.which("bash")
        if not bash:
            raise ValueError("Bash not found; set RECHECK_BASH to an absolute Bash executable")
        target = source(root, args.target, live=True)
        ui = inventory(root, bash)
        previous, red, paths = None, {}, []
        if args.mode == "run":
            base = source(root, args.base)
            previous, red = failed_run(args.failed_run, base)
            diff = git(root, "diff", "--name-only", "--no-renames", "-z", args.base, args.target, "--")
            paths = list(dict.fromkeys([*filter(None, diff.decode("utf-8").split("\0")), *args.path]))
        jobs = select(ui, red, paths, args.id)
        if not jobs:
            raise ValueError("choose at least one --id to record")
        if getattr(args, "plan", False):
            print(json.dumps({"selected": jobs, "paths": paths, "diagnostic_only": True}, indent=2))
            return 0
        if not args.out or not args.scratch or not args.scratch.is_dir():
            raise ValueError("execution requires --out and an existing --scratch directory")
        out, scratch = args.out.resolve(), args.scratch.resolve()
        if out.is_relative_to(root) or scratch.is_relative_to(root):
            raise ValueError("output and scratch must be outside the checkout")
        out.mkdir()
        started = time.monotonic_ns()
        results, unresolved = [], []
        for index, job in enumerate(jobs, 1):
            print(f"DIAGNOSTIC {job}", flush=True)
            folder = out / f"job-{index:03d}"
            folder.mkdir()
            opened = time.monotonic_ns() - started
            with tempfile.TemporaryDirectory(prefix="recheck-", dir=scratch) as work:
                rc = execute(root, bash, job, folder, Path(work))
            closed = time.monotonic_ns() - started
            states = outcomes(job, rc, folder)
            for key in red.get(job, []):
                if states.get(key) != "passed":
                    unresolved.append({"job": job, "id": key, "state": states.get(key, "missing")})
            results.append({"job": job, "exit": rc, "failed": [key for key, state in states.items() if state == "failed"],
                            "started_ns": opened, "finished_ns": closed,
                            "artifacts": {name: sha((folder / name).read_bytes()) for name in artifacts(job)}})
        if source(root, args.target, live=True) != target:
            raise ValueError("checkout changed during diagnosis")
        receipt = {"schema": SCHEMA, "fresh": True, "diagnostic_only": True, "run_id": uuid.uuid4().hex,
                   "source": target, "previous_run": previous, "paths": paths, "selected": jobs,
                   "results": results, "unresolved": unresolved}
        (out / "run.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        print(f"DIAGNOSTIC ONLY: {out / 'run.json'}")
        return int(bool(unresolved) or any(row["exit"] for row in results))
    except (ValueError, KeyError, TypeError, OSError) as exc:
        print(f"REFUSED: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
