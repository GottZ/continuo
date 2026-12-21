"""BCK-254: one release command (scripts/release-check.py) runs every pre-upload check in one pass.

Each check answers one line, ``OK``, ``FAIL <reason>`` or ``SKIP <reason>``; the exit code is 0 only when nothing
failed (``--release``: nothing failed and nothing was skipped). A planted fault stops it and names the fault: a
private author address, an outside author without a Co-authored-by line on the package commit, a test file without a
tier line, a pinned tool version a runner lacks, a ledger the built package reads worse than the public one. The
checks that need the maintainer's private files (ledger, package message) skip with a clear line for a contributor.
No network: the tool-version lists are given as files; git runs on repositories made here.
"""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from tests.backend.helpers import repository_root

SCRIPT = repository_root() / "scripts" / "release-check.py"
MAINT = ("Maint", "101+maint@users.noreply.github.com")
OUTSIDER = ("Outsider", "4242+outsider@users.noreply.github.com")


def test_release_check_rejects_packaged_bundle_with_from_label(tmp_path):
    package = tmp_path / "package"
    package.mkdir()
    bundle = package / "desktop" / "plugin.js"
    bundle.parent.mkdir()
    bundle.write_text('const label = "Pass 2 from"; const other = "blocked";', encoding="utf-8")
    result = subprocess.run([sys.executable, str(SCRIPT), "--only", "package-import", "--package-tree", str(package),
                             "--offline"], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "FAIL package-import:" in result.stdout, result.stdout + result.stderr
    assert "RESULT FAIL" in result.stdout


@pytest.fixture(scope="module")
def rc():
    name = "film_suite_release_check_test"
    spec = importlib.util.spec_from_file_location(name, SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # dataclasses read the module while the file executes
    try:
        spec.loader.exec_module(module)
        yield module
    finally:
        sys.modules.pop(name, None)


def git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()


def commit(repo: Path, message: str, files: dict[str, str], author=MAINT, committer=MAINT) -> str:
    for relative, text in files.items():
        path = repo / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    git(repo, "add", "-A")
    git(repo, "-c", f"user.name={committer[0]}", "-c", f"user.email={committer[1]}", "commit", "-q", "--allow-empty",
        "-m", message, f"--author={author[0]} <{author[1]}>")
    return git(repo, "rev-parse", "HEAD")


@pytest.fixture()
def repo(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init", "-q", "-b", "dev")
    git(root, "config", "core.autocrlf", "false")
    commit(root, "base", {"tests/tiers.txt": "# tiers\ntests/backend/test_old.py | hermes | old\n",
                          "tests/backend/test_old.py": "def test_x():\n    pass\n"})
    return root


def test_identity_names_a_private_author_and_a_private_committer(rc, repo):
    base = git(repo, "rev-parse", "HEAD")
    commit(repo, "clean", {"a.txt": "a\n"})
    bad_author = commit(repo, "private author", {"b.txt": "b\n"}, author=("Someone", "someone@example.com"))
    bad_committer = commit(repo, "private committer", {"c.txt": "c\n"}, committer=("Maint", "maint@example.org"))
    result = rc.check_identity(repo, base, "HEAD")
    assert result.state == "FAIL", result
    assert bad_author[:8] in result.text and "someone@example.com" in result.text, result.text
    assert bad_committer[:8] in result.text and "maint@example.org" in result.text, result.text


def test_identity_passes_when_every_address_is_noreply(rc, repo):
    base = git(repo, "rev-parse", "HEAD")
    commit(repo, "one", {"a.txt": "a\n"})
    commit(repo, "two", {"b.txt": "b\n"}, author=OUTSIDER)
    result = rc.check_identity(repo, base, "HEAD")
    assert result.state == "OK" and "2 commits" in result.text, result


def test_the_package_commit_must_credit_every_outside_author(rc, repo, tmp_path):
    since = git(repo, "rev-parse", "HEAD")
    commit(repo, "outside work", {"a.txt": "a\n"}, author=OUTSIDER)
    commit(repo, "own work", {"b.txt": "b\n"})
    message = tmp_path / "msg.txt"
    message.write_text("Continuo 9.9.9: things\n\nThanks to outsider.\n", encoding="utf-8")
    missing = rc.check_coauthor(repo, since, "HEAD", message)
    assert missing.state == "FAIL", missing
    assert "Co-authored-by: outsider <4242+outsider@users.noreply.github.com>" in missing.text, missing.text
    message.write_text("Continuo 9.9.9: things\n\nCo-authored-by: outsider <4242+outsider@users.noreply.github.com>\n",
                       encoding="utf-8")
    assert rc.check_coauthor(repo, since, "HEAD", message).state == "OK"


def test_the_repository_owner_is_no_outside_author_whoever_committed_last(rc, repo, tmp_path):
    since = git(repo, "rev-parse", "HEAD")
    commit(repo, "owner work", {"a.txt": "a\n"}, author=("Maint", "101+maint@users.noreply.github.com"))
    commit(repo, "a later commit by another own address", {"b.txt": "b\n"},
           author=("Bot", "1+helper@users.noreply.github.com"), committer=("Bot", "1+helper@users.noreply.github.com"))
    message = tmp_path / "msg.txt"
    message.write_text("Continuo 9.9.9\n", encoding="utf-8")
    alone = rc.check_coauthor(repo, since, "HEAD", message, network=False)
    assert alone.state == "FAIL" and "maint" in alone.text, alone  # without the repository the owner is unknown
    named = rc.check_coauthor(repo, since, "HEAD", message, github_repo="maint/continuo", network=False)
    assert named.state == "OK", named


def test_a_range_without_outside_authors_needs_no_trailer(rc, repo, tmp_path):
    since = git(repo, "rev-parse", "HEAD")
    commit(repo, "own work", {"b.txt": "b\n"})
    message = tmp_path / "msg.txt"
    message.write_text("Continuo 9.9.9\n", encoding="utf-8")
    result = rc.check_coauthor(repo, since, "HEAD", message)
    assert result.state == "OK" and "no outside author" in result.text, result


def test_a_new_test_file_without_a_tier_line_is_named(rc, repo):
    base = git(repo, "rev-parse", "HEAD")
    commit(repo, "new tests", {"tests/backend/test_new_thing.py": "def test_y():\n    pass\n",
                               "tests/backend/test_listed.py": "def test_z():\n    pass\n",
                               "tests/tiers.txt": "# tiers\ntests/backend/test_old.py | hermes | old\n"
                                                  "tests/backend/test_listed.py::test_z | core | listed by node id\n"})
    result = rc.check_tiers(repo, base, "HEAD")
    assert result.state == "FAIL" and "tests/backend/test_new_thing.py" in result.text, result
    assert "test_listed.py" not in result.text, result.text
    commit(repo, "tier line", {"tests/tiers.txt": "# tiers\ntests/backend/test_old.py | hermes | old\n"
                                                  "tests/backend/test_listed.py::test_z | core | listed by node id\n"
                                                  "tests/backend/test_new_thing.py | core | listed\n"})
    assert rc.check_tiers(repo, base, "HEAD").state == "OK"


WORKFLOW = """name: ci
on: [push]
env:
  PYTHON_VERSION: "3.11.18"
  PYTHON_VERSION_DESKTOP: "{desktop}"
jobs:
  linux:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/setup-python@0000000000000000000000000000000000000000 # v7.1.0
        with:
          python-version: ${{{{ env.PYTHON_VERSION }}}}
  windows:
    runs-on: windows-2025
    steps:
      - uses: actions/setup-python@0000000000000000000000000000000000000000 # v7.1.0
        with:
          python-version: ${{{{ env.PYTHON_VERSION_DESKTOP }}}}
"""
MANIFEST = [
    {"version": "3.11.18", "files": [{"platform": "linux", "platform_version": "24.04", "arch": "x64"}]},
    {"version": "3.11.9", "files": [{"platform": "linux", "platform_version": "24.04", "arch": "x64"},
                                    {"platform": "win32", "arch": "x64"}, {"platform": "darwin", "arch": "arm64"}]},
]


def test_a_pinned_python_that_a_runner_lacks_is_named(rc, tmp_path):
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    manifest = tmp_path / "versions-manifest.json"
    manifest.write_text(json.dumps(MANIFEST), encoding="utf-8")
    (workflows / "ci.yml").write_text(WORKFLOW.format(desktop="3.11.18"), encoding="utf-8")
    result = rc.check_pins(tmp_path, python_manifest=manifest, network=False)
    assert result.state == "FAIL", result
    assert "3.11.18" in result.text and "windows-2025" in result.text and "ubuntu-24.04" not in result.text, result.text
    (workflows / "ci.yml").write_text(WORKFLOW.format(desktop="3.11.9"), encoding="utf-8")
    result = rc.check_pins(tmp_path, python_manifest=manifest, network=False)
    assert result.state == "OK", result


FAKE_PROBE = """import sys
from pathlib import Path
name = Path(sys.argv[1]).name
answers = {
    "clean": ["from x", "jobs 7 bad 0"],
    "empty": ["jobs 0 bad 0"],
    "fewer": ["jobs 6 bad 0"],
    "duplicate": ["BAD plugin a error", "BAD plugin a error", "jobs 7 bad 2"],
    "anonymous": ["BAD plugin ? error", "jobs 7 bad 1"],
    "missing": ["jobs 7 bad 1"],
    "broken": ["BAD film-suite job_a ContractError unrecognized-capability-or-graph",
               "BAD film-suite job_b ContractError unrecognized-capability-or-graph", "jobs 7 bad 2"],
    "pkg": ["BAD film-suite job_p KeyError 'gpt-image-2-edit-v1'", "jobs 7 bad 1"],
    "pkgworse": ["BAD film-suite job_p KeyError 'gpt-image-2-edit-v1'", "BAD film-suite job_q KeyError 'x'", "jobs 7 bad 2"],
    "pub": ["BAD film-suite job_p KeyError 'gpt-image-2-edit-v1'", "jobs 7 bad 1"],
}
print("\\n".join(answers[name]))
"""


def test_empty_or_mismatched_ledgers_cannot_pass(rc, tmp_path):
    probe = tmp_path / "probe.py"
    probe.write_text(FAKE_PROBE, encoding="utf-8")
    home = tmp_path / "home"
    home.mkdir()
    run = rc.LedgerProbe(probe=probe, home=home, python=Path(sys.executable), cwd=tmp_path)
    results = [rc.check_ledger_source(run, tmp_path / "empty")]
    for candidate, public in (("empty", "empty"), ("fewer", "clean"), ("clean", "fewer")):
        results.append(rc.check_ledger_package(run, tmp_path / candidate, tmp_path / public))
    assert all(result.state == "FAIL" for result in results), results


def test_the_ledger_probe_answer_decides(rc, tmp_path):
    probe = tmp_path / "probe.py"
    probe.write_text(FAKE_PROBE, encoding="utf-8")
    home = tmp_path / "home"
    home.mkdir()
    run = rc.LedgerProbe(probe=probe, home=home, python=Path(sys.executable), cwd=tmp_path)
    for name in ("duplicate", "anonymous", "missing"):
        result = rc.check_ledger_package(run, tmp_path / name, tmp_path / name)
        assert result.state == "FAIL", (name, result)
    clean = rc.check_ledger_source(run, tmp_path / "clean")
    assert clean.state == "OK" and "jobs 7 bad 0" in clean.text, clean
    broken = rc.check_ledger_source(run, tmp_path / "broken")
    assert broken.state == "FAIL" and "2 of 7" in broken.text and "unrecognized-capability-or-graph" in broken.text, broken
    same = rc.check_ledger_package(run, tmp_path / "pkg", tmp_path / "pub")
    assert same.state == "OK" and "1 of 7" in same.text, same
    worse = rc.check_ledger_package(run, tmp_path / "pkgworse", tmp_path / "pub")
    assert worse.state == "FAIL" and "job_q" in worse.text and "job_p" not in worse.text, worse


def _run(args: list[str], cwd: Path) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items()
           if k not in {"CONTINUO_LEDGER_HOME", "CONTINUO_LEDGER_PROBE", "CONTINUO_PRIVATE_GUARD_LIST", "FILM_SUITE_PLAN"}}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return subprocess.run([sys.executable, str(SCRIPT), *args], cwd=str(cwd), capture_output=True, text=True,
                          encoding="utf-8", env=env, timeout=120)


def test_one_line_per_check_and_the_exit_code_follows_the_faults(repo):
    base = git(repo, "rev-parse", "HEAD")
    commit(repo, "planted", {"tests/backend/test_planted.py": "def test_p():\n    pass\n"},
           author=("Someone", "someone@example.com"))
    answer = _run(["--repo", str(repo), "--base", base, "--only", "identity,tiers"], repo)
    lines = [line for line in answer.stdout.splitlines() if line.strip()]
    assert answer.returncode == 1, answer.stdout + answer.stderr
    assert [line.split()[0] for line in lines[:2]] == ["FAIL", "FAIL"], lines
    assert "someone@example.com" in lines[0] and "tests/backend/test_planted.py" in lines[1], lines
    assert lines[-1].startswith("RESULT") and len(lines) == 3, lines


def test_a_contributor_run_skips_private_checks_and_a_release_run_refuses_them(repo):
    base = git(repo, "rev-parse", "HEAD")
    commit(repo, "own work", {"a.txt": "a\n"})
    contributor = _run(["--repo", str(repo), "--base", base, "--only", "identity,coauthor,ledger-source"], repo)
    lines = [line for line in contributor.stdout.splitlines() if line.strip()]
    assert contributor.returncode == 0, contributor.stdout + contributor.stderr
    assert lines[0].startswith("OK") and lines[1].startswith("SKIP") and lines[2].startswith("SKIP"), lines
    assert "--package-message" in lines[1] and "CONTINUO_LEDGER_HOME" in lines[2], lines
    release = _run(["--repo", str(repo), "--base", base, "--only", "identity,coauthor,ledger-source", "--release"], repo)
    assert release.returncode == 1, release.stdout
    assert [line.split()[0] for line in release.stdout.splitlines() if line.strip()][:3] == ["OK", "FAIL", "FAIL"], release.stdout


def test_the_package_tree_names_its_source_and_is_compared_with_the_public_one(rc, tmp_path):
    head = "a" * 40
    new, pub = tmp_path / "new", tmp_path / "pub"
    for tree, readme in ((new, "new text\n"), (pub, "old text\n")):
        (tree / "dashboard").mkdir(parents=True)
        (tree / "plugin.yaml").write_text("version: 9.9.9\n", encoding="utf-8")
        (tree / "README.md").write_text(readme, encoding="utf-8")
        (tree / "dashboard" / "same.py").write_text("x = 1\n", encoding="utf-8")
    (new / "dashboard" / "added.py").write_text("y = 2\n", encoding="utf-8")
    (pub / "dashboard" / "gone.py").write_text("z = 3\n", encoding="utf-8")
    (new / "BUILD-INFO.json").write_text(json.dumps({"source_commit": head}), encoding="utf-8")
    (pub / "BUILD-INFO.json").write_text(json.dumps({"source_commit": "b" * 40}), encoding="utf-8")
    result = rc.check_package_tree(new, pub, head)
    assert result.state == "OK", result
    assert "1 new" in result.text and "1 gone" in result.text and "2 changed" in result.text, result.text
    assert rc.check_package_tree(new, pub, "c" * 40).state == "FAIL"
    (new / "dashboard" / "__pycache__").mkdir()
    (new / "dashboard" / "__pycache__" / "same.cpython-311.pyc").write_bytes(b"\0")
    compiled = rc.check_package_tree(new, pub, head)
    assert compiled.state == "FAIL" and "__pycache__" in compiled.text, compiled


def test_every_link_the_package_adds_must_answer(rc, tmp_path):
    import http.server
    import threading

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.send_response(200 if self.path == "/ok" else 404)
            self.end_headers()

        def do_GET(self):
            self.do_HEAD()

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_address[1]}"
        new, pub = tmp_path / "new", tmp_path / "pub"
        new.mkdir()
        pub.mkdir()
        (pub / "README.md").write_text(f"see <{base}/old-and-dead>\n", encoding="utf-8")
        (new / "README.md").write_text(f"see <{base}/old-and-dead> and [this]({base}/ok) and {base}/missing.\n",
                                       encoding="utf-8")
        result = rc.check_links(new, pub, allow_loopback=True)
        assert result.state == "FAIL", result
        assert f"{base}/missing" in result.text and "/ok" not in result.text and "old-and-dead" not in result.text, result
        (new / "README.md").write_text(f"see [this]({base}/ok).\n", encoding="utf-8")
        assert rc.check_links(new, pub, allow_loopback=True).state == "OK"
    finally:
        server.shutdown()
        thread.join(5)


def test_a_capability_pin_that_changes_without_its_history_entry_is_named(rc):
    a, b, c, d = "a" * 64, "b" * 64, "c" * 64, "d" * 64
    before = {"krea2-turbo-t2i-create": {"current": [a, b], "earlier": [[c, d]]}, "gone-target": {"current": [c, c], "earlier": []}}
    same = rc.compare_capability_pins({k: v for k, v in before.items() if k != "gone-target"},
                                      {"krea2-turbo-t2i-create": {"current": [a, b], "earlier": [[c, d]]}})
    assert same.state == "OK", same
    kept = rc.compare_capability_pins({"krea2-turbo-t2i-create": before["krea2-turbo-t2i-create"]},
                                      {"krea2-turbo-t2i-create": {"current": [d, b], "earlier": [[a, b], [c, d]]}})
    assert kept.state == "OK" and "1 moved" in kept.text, kept
    changed = rc.compare_capability_pins(before, {"krea2-turbo-t2i-create": {"current": [d, b], "earlier": [[c, d]]}})
    assert changed.state == "FAIL", changed
    assert "krea2-turbo-t2i-create pin aaaaaaaaaaaa/bbbbbbbbbbbb changed" in changed.text and "gone-target is gone" in changed.text
    lost = rc.compare_capability_pins({"t": {"current": [a, b], "earlier": [[c, d]]}}, {"t": {"current": [a, b], "earlier": []}})
    assert lost.state == "FAIL" and "lost 1 earlier pin" in lost.text, lost


def test_the_pins_are_read_from_the_contracts_of_this_tree(rc):
    pins = rc.read_capability_pins(repository_root())
    assert len(pins) >= 20, sorted(pins)
    krea = pins["krea2-turbo-t2i-create"]
    assert len(krea["current"]) == 2 and all(len(x) == 64 for x in krea["current"])
    assert krea["earlier"], krea  # the pin it had before 1.2.3 is recorded


# A comment the release adds must give the reason, never a working label; the lines below are planted on purpose.
_CARRIED = "# lane w12-old: a note that already stood in the public release\n"
_CLEAN = {
    "backend/film-suite/old.py": "def f():\n    " + _CARRIED.strip() + "\n    return 1\n",
    "backend/film-suite/new.py": ('"""Reads test_r4_place and $R4_COST_OUT, Hermes 2026.8429 on ComfyUI 0.48.0 (CUT-129)."""\n'
                                 "# Drag the picture onto card 1.2; the artist decided; the music lane stays locked.\n"
                                 '# until 2026-10-18 the prompt read otherwise; the Media column shows "Oct 18".\n'
                                 "X = 1\n"),
    "desktop/film-suite/src/a.js": "// the schema review compares the live shape\nexport const A = 1\n",
}


def _comment_run(repo: Path, base: str, package: Path) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), "--only", "comment-labels", "--repo", str(repo), "--base", base,
                           "--package-tree", str(package), "--offline"], capture_output=True, text=True, encoding="utf-8")


def _package(tmp_path: Path, files: dict[str, str]) -> Path:
    package = tmp_path / "package"
    for relative, text in files.items():
        (package / relative).parent.mkdir(parents=True, exist_ok=True)
        (package / relative).write_text(text, encoding="utf-8")
    return package


def test_a_clean_release_passes_the_comment_rule(repo, tmp_path):
    tool = '"""A tool the package ships from scripts/ (lane w6-song)."""\n'
    base = commit(repo, "public", {"backend/film-suite/old.py": _CLEAN["backend/film-suite/old.py"], "scripts/tool.py": tool})
    commit(repo, "release", _CLEAN)
    package = _package(tmp_path, {"dashboard/new.py": _CLEAN["backend/film-suite/new.py"],
                                  "old.py": _CLEAN["backend/film-suite/old.py"], "scripts/tool.py": tool})
    result = _comment_run(repo, base, package)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "OK comment-labels:" in result.stdout and "3 line(s) carried" in result.stdout, result.stdout


@pytest.mark.parametrize("planted, kind", [
    ("# Lane r4-schema: judged against the pin\n", "lane"),
    ("# rc130/combo: the seed goes there too\n", "branch"),
    ("# R4/08: a swap keeps its time\n", "release-lane"),
    ("# as deleg_7f3a found\n", "delegation"),
    ("# card 05 asks for no write on read\n", "card"),
    ("# second review C3: off the loop\n", "review"),
    ("# owner ruling: reads never write\n", "person"),
    ("# the maintainer said so\n", "person"),
    ("# noted 2026-12-18\n", "date"),
    ("# noted 18 December 2026\n", "date"),
])
def test_a_planted_comment_stops_the_release_run_and_names_its_line(repo, tmp_path, planted, kind):
    base = commit(repo, "public", {"backend/film-suite/old.py": _CLEAN["backend/film-suite/old.py"]})
    commit(repo, "release", {**_CLEAN, "backend/film-suite/new.py": "X = 1\n" + planted})
    result = _comment_run(repo, base, _package(tmp_path, {"old.py": _CLEAN["backend/film-suite/old.py"]}))
    assert result.returncode == 1, result.stdout + result.stderr
    assert "FAIL comment-labels: 1 comment line(s)" in result.stdout, result.stdout
    assert f"backend/film-suite/new.py:2: {kind} " in result.stdout, result.stdout
    assert "RESULT FAIL" in result.stdout


def test_the_built_package_is_read_too_the_bundle_and_its_css_included(repo, tmp_path):
    base = commit(repo, "public", {"backend/film-suite/old.py": _CLEAN["backend/film-suite/old.py"]})
    commit(repo, "release", _CLEAN)
    bundle = ("// desktop/film-suite/src/page/css.js\nvar css = `\n/* Lane winctl: the bar makes room */\n.a{}`;\n"
              "// node_modules/some-package@1.0.0/index.js\n// lane w99-x: third-party text is not read\n")
    package = _package(tmp_path, {"desktop/plugin.js": bundle, "dashboard/b.py": "# review round 2 Q1: no scan\nY = 2\n"})
    result = _comment_run(repo, base, package)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "package:desktop/plugin.js:3: lane 'Lane winctl'" in result.stdout, result.stdout
    assert "package:dashboard/b.py:1: review " in result.stdout, result.stdout
    assert "w99-x" not in result.stdout, result.stdout


def test_the_comment_rule_needs_a_range_and_a_package(repo):
    base = git(repo, "rev-parse", "HEAD")
    answer = subprocess.run([sys.executable, str(SCRIPT), "--only", "comment-labels", "--repo", str(repo), "--base", base,
                             "--offline"], capture_output=True, text=True, encoding="utf-8")
    assert answer.returncode == 1 and "FAIL comment-labels: no built package" in answer.stdout, answer.stdout
