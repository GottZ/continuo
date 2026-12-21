#!/usr/bin/env python3
"""Run each selected renderer check once against the repository bundle."""

import argparse
import atexit
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BUNDLE = "desktop/film-suite/plugin.js"
DEFAULT_SECONDS = 10


def positive(value):
    n = int(value)
    if n < 1:
        raise ValueError("expected a positive integer")
    return n


def shard(value):
    try:
        index, total = map(positive, value.split("/"))
        if index <= total:
            return index, total
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("expected I/N with 1 <= I <= N")


def exclusions(checks):
    path = ROOT / "checks/renderer-local.tsv"
    listed = {}
    for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        columns = line.split("\t")
        if (len(columns) != 2 or columns[0] not in checks or columns[0] in listed
                or not columns[1].strip()):
            raise ValueError(f"{path.name}:{i}: expected a unique check name and a reason, separated by a tab")
        name, reason = columns
        listed[name] = reason
    return listed


def plan(args, checks, listed):
    if args.check:
        names = [name.removesuffix(".cjs") for name in args.check]
        if any(name not in checks for name in names):
            raise ValueError("unknown check: " + ", ".join(name for name in names if name not in checks))
        if len(set(names)) != len(names):
            raise ValueError("check names must not be repeated")
    else:
        names = sorted(checks - listed.keys())
    weights = json.loads((ROOT / "checks/renderer-times.json").read_text(encoding="utf-8"))
    if not isinstance(weights, dict) or any(
        name not in checks or type(seconds) is not int or seconds < 1 for name, seconds in weights.items()
    ):
        raise ValueError("renderer-times.json: expected known check names and positive whole seconds")
    seconds = {name: weights.get(name, DEFAULT_SECONDS) for name in names}
    if args.shard is None:
        return [(name, seconds[name]) for name in names]
    index, total = args.shard
    if total > len(names):
        raise ValueError("cannot shard into more jobs than selected checks")
    buckets = [[] for _ in range(total)]
    loads = [0] * total
    # Longest first, assign to the lightest shard. Ties are stable by name and shard index.
    for name in sorted(names, key=lambda n: (-seconds[n], n)):
        slot = min(range(total), key=loads.__getitem__)
        buckets[slot].append((name, seconds[name]))
        loads[slot] += seconds[name]
    return buckets[index - 1]


def short_tmp(session, base="/tmp"):
    """The session's tmp folder under a short path; removed when the runner ends."""
    link = session / "tmp"
    if not link.exists():
        directory = tempfile.mkdtemp(prefix="cr-", dir=base)
        atexit.register(shutil.rmtree, directory, ignore_errors=True)
        link.symlink_to(directory, target_is_directory=True)
    return Path(os.path.realpath(link))


def check_env(node, names):
    env = os.environ.copy()
    overlay = env.get("CONTINUO_PRIVATE_OVERLAY") if "image-pane-live" in names else None
    scratch = env.get("HERMES_SCRATCH_DIR") or env.get("TMPDIR")
    if not scratch or not Path(scratch).is_absolute():
        raise ValueError("set HERMES_SCRATCH_DIR or TMPDIR to a native absolute scratch path")
    Path(scratch).mkdir(parents=True, exist_ok=True)
    # Resolve before replacing the home variables used by the package locator and the Hermes source lookup.
    env.pop("NODE_OPTIONS", None)
    if not env.get("HERMES_AGENT_ROOT") and env.get("LOCALAPPDATA"):
        env["HERMES_AGENT_ROOT"] = str(Path(env["LOCALAPPDATA"]) / "hermes" / "hermes-agent")
    packages = subprocess.check_output(
        [node, "tools/node-packages.cjs", "--checks"], cwd=ROOT, env=env, text=True, timeout=30,
    ).strip()
    for key in list(env):
        if key.startswith(("CONTINUO_PRIVATE_", "FILM_SUITE_", "XDG_")) or key in {"PYTHONPATH", "PYTHONHOME"}:
            del env[key]
    if overlay:
        env["CONTINUO_PRIVATE_OVERLAY"] = overlay
    session = Path(tempfile.mkdtemp(prefix="renderer-", dir=scratch)).resolve()
    for key, leaf in {
        "HOME": "home", "USERPROFILE": "home", "APPDATA": "appdata", "LOCALAPPDATA": "localappdata",
        "HERMES_HOME": "hermes", "HERMES_SCRATCH_DIR": "tmp", "TMPDIR": "tmp", "TEMP": "tmp", "TMP": "tmp",
        "SHOTS": "shots", "XDG_CONFIG_HOME": "config", "XDG_CACHE_HOME": "cache", "XDG_DATA_HOME": "data",
    }.items():
        directory = session / leaf
        if leaf == "tmp" and os.name != "nt":
            # Chromium puts a Unix socket below TMPDIR and aborts when its path passes about 100 characters.
            directory = short_tmp(session)
        directory.mkdir(exist_ok=True)
        env[key] = str(directory)
    preloads = [ROOT / "checks/lib" / name for name in ("fixed-zone.cjs", "net-guard.cjs")]
    env.update(
        HERMES_NODE_MODULES=packages, NODE_PATH=packages, NODE_ENV="production",
        HERMES_PYTHON=env.get("HERMES_PYTHON") or sys.executable,
        FFMPEG_PATH=env.get("FFMPEG_PATH") or shutil.which("ffmpeg") or "ffmpeg",
        PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", LANG="C.UTF-8", LC_ALL="C.UTF-8",
        FILM_SUITE_COMFY_NO_PROBE="1", CONTINUO_CHECK_BLOCK_ENGINE_PORTS="1",
        NODE_OPTIONS=" ".join(f"--require={json.dumps(path.as_posix(), ensure_ascii=False)}" for path in preloads),
    )
    logs = session / "logs"
    logs.mkdir()
    return env, logs


def execute(node, names, timeout, env, logs):
    failed = 0
    print(f"Logs: {logs}", flush=True)
    print("CHECK\tRESULT\tEXIT\tSECONDS", flush=True)
    for name in names:
        start = time.monotonic()
        log = logs / f"{name}.log"
        with log.open("wb") as out:
            with subprocess.Popen(
                [node, f"checks/{name}.cjs", BUNDLE], cwd=ROOT, env=env,
                stdout=out, stderr=subprocess.STDOUT, start_new_session=(os.name != "nt"),
            ) as child:
                try:
                    rc = child.wait(timeout=timeout)
                    status = "FAIL" if rc else "PASS"
                except (subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
                    if os.name == "nt":
                        # Chromium and the Python fixture processes must not survive a timed-out check.
                        subprocess.run(["taskkill", "/F", "/T", "/PID", str(child.pid)], stdout=out, stderr=out)
                        child.kill()
                    else:
                        try:
                            os.killpg(child.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                    child.wait()
                    if isinstance(exc, KeyboardInterrupt):
                        raise
                    rc, status = 124, "TIMEOUT"
        print(f"{name}\t{status}\t{rc}\t{time.monotonic() - start:.2f}", flush=True)
        if rc:
            failed += 1
            print(f"  Evidence: {log}", flush=True)
            # Keep full logs on disk; put the tail in the CI log even without an artifact upload.
            with log.open("rb") as out:
                out.seek(max(0, log.stat().st_size - 4000))
                print(out.read().decode("utf-8", errors="replace"), flush=True)
    print(f"PASS={len(names) - failed} FAIL={failed}")
    return int(bool(failed))


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("check", nargs="*", help="check names (with or without .cjs); listed checks are opt-in")
    parser.add_argument("--fast", action="store_true", help="compatibility flag; the default is already one pass")
    parser.add_argument("--list", action="store_true", help="print selected checks, estimated seconds and declared exclusions")
    parser.add_argument("--shard", type=shard, metavar="I/N", help="run one balanced shard, numbered from 1")
    parser.add_argument("--timeout", type=positive, default=600, metavar="SECONDS", help="per-check limit (default 600)")
    args = parser.parse_intermixed_args()
    try:
        checks = {p.stem for p in (ROOT / "checks").glob("*.cjs") if p.is_file()}
        listed = exclusions(checks)
        selected = plan(args, checks, listed)
        if not selected:
            raise ValueError("no renderer checks selected")
        for name, reason in sorted(listed.items()):
            print(f"LISTED\t{name}\t{reason}", flush=True)
        if args.list:
            for name, seconds in selected:
                print(f"RUN\t{name}\t{seconds}")
            return 0
        if not (ROOT / BUNDLE).is_file():
            raise ValueError(f"repository bundle missing: {BUNDLE}")
        node = os.environ.get("NODE_EXE") or "node"
        names = [name for name, _ in selected]
        env, logs = check_env(node, names)
        return execute(node, names, args.timeout, env, logs)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"renderer runner: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
