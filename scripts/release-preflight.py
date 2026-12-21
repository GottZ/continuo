#!/usr/bin/env python3
"""Fast offline preflight: the quick checks that stopped a late release run, in about a minute, before the long ones.

    python scripts/release-preflight.py [--repo DIR] [--base REV] [--plugin FILE] [--only a,b] [--list]

Every check runs the repository's OWN validator (a test function of tests/backend, a check under checks/, the DTD
lookup of the export tests) in a separate child interpreter, never a second, weaker copy of its rule. A test function
is called directly, not through pytest: the child first imports tests/conftest.py, which isolates that child exactly
as a pytest session is isolated (own HOME, HERMES_HOME, LOCALAPPDATA and TMPDIR under a new temp folder), then calls
each named function with its module fixtures and parametrize cases. So the preflight can run next to a running
suite without sharing a pytest session, a cache or a Hermes home with it.

Each check prints one line, ``OK``, ``FAIL`` or ``SKIP``, with its run time; then a list of what this preflight does
NOT prove, and a ``RESULT`` line. The exit code is 0 only when no check failed. ``OK`` here never means the release is
ready: the slow and the install checks below still have to pass (scripts/release-check.py, the full suite, the
installer runs).

Checks (``--only`` takes their names, comma separated):
  licences        docs/LICENSES-CHECK.md has a row with link and licence for every model file and node package
  child-env       every process the plugin starts gets the minimal child environment, and the count is the pinned one
  agent-routing   every tool the continuo skill names exists and every registered tool is reached by an intent row;
                  the prompt skills name only existing tools and targets (needs the Hermes Agent checkout)
  refusal-wording backend refusal and error texts state the fact (no instruction, no "first", no "try again")
  bundle          desktop/film-suite/plugin.js is exactly what src/ builds (tools/build.cjs --check)
  import-scanner  the desktop loader's import scanner accepts the bundle (a label ending in "from" bricks the plugin)
  fcpxml-dtd      the FCPXML export tests find the pinned FCPXML 1.9 DTD the same way they will (FCPXML_DTD, else the
                  sha-pinned cache in this run's temp folder); fail closed, no download
  tiers           every test file added in --base..HEAD has a line in tests/tiers.txt (only with --base)

No network, no GPU, no ComfyUI, no install, no write outside a new temp folder. Developer tool: never shipped.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# check -> (module, [function names]). Every function runs with all of its parametrize cases.
TEST_CHECKS: dict[str, tuple[str, tuple[str, ...]]] = {
    "licences": ("tests.backend.test_w24_rest_licences", (
        "test_every_model_file_has_a_row_with_a_link_and_its_licence", "test_every_model_record_names_a_licence",
        "test_every_node_package_has_a_row", "test_the_verdict_is_stated")),
    "child-env": ("tests.backend.test_w39_env_call_sites", (
        "test_the_detector_flags_every_planted_way_to_leak_the_environment",
        "test_the_detector_passes_the_planted_correct_calls",
        "test_every_process_the_plugin_starts_gets_the_minimal_environment",
        "test_only_the_helper_reads_the_whole_environment",
        "test_the_helper_is_the_only_definition_of_the_child_environment")),
    "agent-routing": ("tests.backend.test_w19_g7hermes_skill", (
        "test_every_named_tool_exists", "test_every_registered_tool_has_a_route", "test_rules_are_stated",
        "test_checker_catches_a_planted_name")),
    "agent-routing-prompts": ("tests.backend.test_w39_prompt_skills", (
        "test_named_tools_and_targets_exist", "test_main_skill_routes_and_keeps_its_rules",
        "test_every_skill_view_pointer_resolves")),
    "refusal-wording": ("tests.backend.test_no_instruction_texts", (
        "test_rule_sorts_known_texts", "test_backend_refusal_texts_state_the_fact", "test_gate_sees_the_known_tables",
        "test_gate_sees_returned_message_texts")),
}
# agent-routing runs both modules; the second is not a check name of its own.
GROUPS = {"agent-routing": ("agent-routing", "agent-routing-prompts")}
CHECKS = ("licences", "child-env", "agent-routing", "refusal-wording", "bundle", "import-scanner", "fcpxml-dtd", "tiers")

NOT_COVERED = (
    "ledger-source / ledger-package: the maintainer's real job records (slow, private; scripts/release-check.py)",
    "package: the built user package, its privacy guard and the comparison with public main (release-check.py)",
    "capability-pins, identity, coauthor, tool-pins, links (release-check.py; tool-pins and links read the network)",
    "gate-baseline, gate-privacy, gate-wait, gate-source-size, gate-design and the renderer checks (checks/run-gate.sh)",
    "the full backend suite in every tier (core, media, hermes, local) and the known-failures list",
    "fresh install and upgrade of a used install: scripts/install-local.py into a scratch HERMES_HOME, real load of the "
    "API and tools, project list, covers and media in a started Hermes",
)

# The child: isolate like a pytest session (tests/conftest.py), then call each named test with its fixtures and cases.
_RUNNER = r'''
import importlib, inspect, json, sys, tempfile, traceback
from pathlib import Path
repo, module_name, names = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
sys.path.insert(0, repo)
sys.dont_write_bytecode = True
import tests.conftest  # noqa: F401 - session isolation, exactly as pytest does it
module = importlib.import_module(module_name)
cache = {}
def fixture(name):
    if name in cache:
        return cache[name]
    if name == "tmp_path":
        return Path(tempfile.mkdtemp(prefix="preflight-"))
    defined = getattr(module, name, None)
    function = getattr(defined, "__wrapped__", None) or getattr(defined, "_get_wrapped_function", lambda: None)()
    if function is None:
        raise LookupError(f"fixture {name} is not a module fixture the preflight can provide")
    cache[name] = function(**{p: fixture(p) for p in inspect.signature(function).parameters})
    return cache[name]
def cases(function):
    rows = [{}]
    for mark in getattr(function, "pytestmark", []):
        if mark.name != "parametrize":
            continue
        argnames = [a.strip() for a in (mark.args[0].split(",") if isinstance(mark.args[0], str) else mark.args[0])]
        values = [v if len(argnames) > 1 else (v,) for v in mark.args[1]]
        rows = [{**row, **dict(zip(argnames, getattr(v, "values", v)))} for row in rows for v in values]
    return rows
ran, failed = 0, []
for name in names:
    function = getattr(module, name, None)
    if function is None:
        failed.append(f"{name}: not in {module_name} (the preflight names a test that is gone)")
        continue
    for case in cases(function):
        ran += 1
        try:
            args = {p: case[p] if p in case else fixture(p) for p in inspect.signature(function).parameters}
            function(**args)
        except BaseException as exc:  # noqa: BLE001 - every failure is a finding, never the end of the run
            where = f"{name}[{','.join(str(v)[:40] for v in case.values())}]" if case else name
            text = " ".join(str(exc).split())[:400] or type(exc).__name__
            failed.append(f"{where}: {type(exc).__name__}: {text}")
print(json.dumps({"ran": ran, "failed": failed}))
'''


def _child_env(scratch: Path) -> dict[str, str]:
    env = {key: value for key, value in os.environ.items() if key not in ("PYTHONPATH", "PYTHONHOME")}
    env.update(PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1", TMPDIR=str(scratch), TEMP=str(scratch), TMP=str(scratch))
    return env


def run_tests(repo: Path, module: str, names: tuple[str, ...], scratch: Path, timeout: float = 600) -> tuple[str, str]:
    """(state, text) of one module's named tests, run in a child interpreter isolated by the repository's conftest."""
    env = _child_env(scratch)  # the conftest session folder is made inside this run's own scratch
    answer = subprocess.run([sys.executable, "-B", "-c", _RUNNER, str(repo), module, json.dumps(list(names))],
                            cwd=str(repo), capture_output=True, text=True, encoding="utf-8", errors="replace",
                            env=env, timeout=timeout)
    last = [line for line in answer.stdout.splitlines() if line.startswith("{")]
    if answer.returncode != 0 or not last:
        tail = [line for line in (answer.stdout + "\n" + answer.stderr).splitlines() if line.strip()]
        return "FAIL", f"{module} could not run (rc {answer.returncode}): {(tail[-1] if tail else '')[:300]}"
    report = json.loads(last[-1])
    if report["failed"]:
        return "FAIL", f"{len(report['failed'])} of {report['ran']} failed: " + " | ".join(report["failed"][:6])
    return "OK", f"{report['ran']} test case(s) of {module.rsplit('.', 1)[-1]} passed"


def _node() -> str | None:
    import shutil
    configured = os.environ.get("NODE_EXE") or os.environ.get("NODE")
    return configured if configured and Path(configured).is_file() else shutil.which("node")


def run_node(repo: Path, argv: list[str], scratch: Path) -> tuple[str, str]:
    node = _node()
    if node is None:
        return "FAIL", "Node is not found (NODE_EXE or node on PATH)"
    env = _child_env(scratch)
    if "HERMES_NODE_MODULES" not in env:
        found = subprocess.run([node, "tools/node-packages.cjs", "--checks"], cwd=str(repo), capture_output=True,
                               text=True, encoding="utf-8", errors="replace", env=env, timeout=60)
        if found.returncode == 0 and found.stdout.strip():
            env["HERMES_NODE_MODULES"] = found.stdout.strip()
    answer = subprocess.run([node, *argv], cwd=str(repo), capture_output=True, text=True, encoding="utf-8",
                            errors="replace", env=env, timeout=600)
    lines = [line.strip() for line in (answer.stdout + "\n" + answer.stderr).splitlines() if line.strip()]
    if answer.returncode != 0:
        detail = [line for line in lines if line.startswith(("line ", "FAIL"))][:3] or lines[-1:]
        return "FAIL", f"{argv[0]} rc {answer.returncode}: " + " | ".join(detail)[:400]
    return "OK", (lines[-1] if lines else "(no output)")[:240]


def check_fcpxml_dtd(repo: Path, scratch: Path) -> tuple[str, str]:
    """The export tests' own lookup (tests/backend/helpers.py pinned_fcpxml_dtd), in a child isolated as pytest is."""
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import tests.conftest; "
            "from tests.backend import helpers; import importlib.util as u; "
            "s = u.spec_from_file_location('preflight_fetch_dtd', sys.argv[1] + '/ci/fetch-fcpxml-dtd.py'); "
            "f = u.module_from_spec(s); s.loader.exec_module(f); "
            "assert f.DTD_SHA256 == helpers.FCPXML_DTD_SHA256, 'the fetch and the lookup pin different files'; "
            "p = helpers.pinned_fcpxml_dtd(); print('DTD', p or '')")
    env = {key: value for key, value in os.environ.items() if key not in ("PYTHONPATH", "PYTHONHOME")}
    env.update(PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
    answer = subprocess.run([sys.executable, "-B", "-c", code, str(repo)], cwd=str(repo), capture_output=True, text=True,
                            encoding="utf-8", errors="replace", env=env, timeout=120)
    found = [line[4:].strip() for line in answer.stdout.splitlines() if line.startswith("DTD ")]
    if answer.returncode != 0 or not found:
        tail = [line for line in answer.stderr.splitlines() if line.strip()]
        return "FAIL", f"the DTD lookup refuses: {(tail[-1] if tail else answer.returncode)}"[:400]
    if not found[0]:
        return "FAIL", ("no pinned FCPXML 1.9 DTD for this run: the FCPXML export tests would fail; set FCPXML_DTD or "
                        "fill <temp>/fcpxml-dtd-cache with ci/fetch-fcpxml-dtd.py (sha-checked)")
    return "OK", f"pinned DTD found ({Path(found[0]).name[:16]}...)"


def check_tiers(repo: Path, base: str) -> tuple[str, str]:
    spec = importlib.util.spec_from_file_location("preflight_release_check", repo / "scripts" / "release-check.py")
    if spec is None or spec.loader is None:
        return "FAIL", "scripts/release-check.py cannot be loaded"
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # its dataclasses look their module up while the class is made
    spec.loader.exec_module(module)
    result = module.check_tiers(repo, base, "HEAD")
    return result.state, result.text


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", type=Path, default=REPO, help="the source tree (default: this repository)")
    parser.add_argument("--base", help="a base revision: enables the tiers check for --base..HEAD")
    parser.add_argument("--plugin", type=Path, help="the bundle the import scanner reads (default: the repo's plugin.js)")
    parser.add_argument("--only", help="comma separated check names")
    parser.add_argument("--list", action="store_true", help="name every validator each check runs, and stop")
    args = parser.parse_args(argv)
    selected = [name for name in CHECKS if not args.only or name in args.only.split(",")]
    unknown = set(args.only.split(",")) - set(CHECKS) if args.only else set()
    if unknown:
        parser.error(f"unknown check(s): {', '.join(sorted(unknown))}; known: {', '.join(CHECKS)}")
    repo = args.repo.resolve()
    plugin = (args.plugin or repo / "desktop" / "film-suite" / "plugin.js").resolve()
    if args.list:
        for name in selected:
            for part in GROUPS.get(name, (name,)):
                if part in TEST_CHECKS:
                    module, names = TEST_CHECKS[part]
                    print(f"{name}: {module}::" + ", ".join(names))
        print("bundle: node tools/build.cjs --check\nimport-scanner: node checks/plugin-import-scanner.cjs <plugin>\n"
              "fcpxml-dtd: tests/backend/helpers.py pinned_fcpxml_dtd + ci/fetch-fcpxml-dtd.py pin\n"
              "tiers: scripts/release-check.py check_tiers")
        return 0
    failed, started = [], time.monotonic()
    with tempfile.TemporaryDirectory(prefix="release-preflight-") as folder:
        scratch = Path(folder)
        for name in selected:
            begin = time.monotonic()
            try:
                if name in TEST_CHECKS:
                    answers = [run_tests(repo, *TEST_CHECKS[part], scratch) for part in GROUPS.get(name, (name,))]
                    bad = [text for state, text in answers if state != "OK"]
                    state, text = ("FAIL", "; ".join(bad)) if bad else ("OK", "; ".join(t for _s, t in answers))
                elif name == "bundle":
                    state, text = run_node(repo, ["tools/build.cjs", "--check"], scratch)
                elif name == "import-scanner":
                    state, text = run_node(repo, ["checks/plugin-import-scanner.cjs", str(plugin)], scratch)
                elif name == "fcpxml-dtd":
                    state, text = check_fcpxml_dtd(repo, scratch)
                else:
                    state, text = check_tiers(repo, args.base) if args.base else ("SKIP", "no --base given")
            except Exception as exc:  # noqa: BLE001 - one broken check is a FAIL line, never the end of the run
                state, text = "FAIL", f"{type(exc).__name__}: {exc}"
            if state == "FAIL":
                failed.append(name)
            print(f"{state} {name} ({time.monotonic() - begin:.1f}s): {' '.join(str(text).split())}", flush=True)
    print("NOT COVERED by this preflight (run before any release):")
    for line in NOT_COVERED:
        print(f"  - {line}")
    took = time.monotonic() - started
    if failed:
        print(f"RESULT FAIL ({took:.0f}s): {len(failed)} of {len(selected)} preflight checks failed: {', '.join(failed)}")
        return 1
    print(f"RESULT OK ({took:.0f}s): {len(selected)} preflight checks; this is not a release check")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
