#!/usr/bin/env python3
"""One release command: every check that must pass before anything of a release is uploaded, in one run (BCK-254).

    python scripts/release-check.py --base <public dev head> --public <clone of public main> \\
        --package-message <commit message file of the package commit> --ledger-home <Hermes home> \\
        --ledger-probe <openprobe3.py> [--release]

Every check prints one line, ``OK <check>: ...``, ``FAIL <check>: <reason>`` or ``SKIP <check>: <reason>``, and a last
``RESULT`` line. The exit code is 0 only when no check failed; with ``--release`` a skipped check fails the run too.
Progress goes to stderr, so stdout holds exactly those lines.

Checks, in this order (``--only`` / ``--skip`` take their names, comma separated):
  worktree        the source worktree is committed and clean (a release is built from a commit, never a working copy)
  identity        author and committer address of every commit in --base..--head is a noreply address
  coauthor        the package commit message (--package-message) ends with a Co-authored-by line for every outside
                  author of the source range since the last package (BUILD-INFO.json of --public, or --credit-since)
  tiers           every test file added in --base..--head has a line in tests/tiers.txt
  tool-pins       every tool version the workflows pin exists for every runner that uses it: Python (actions/
                  python-versions manifest), Node (nodejs.org index), action commits against their version tags,
                  checked-out repositories at a pinned commit, the gitleaks release
  capability-pins every image target's capability pin (manifest and graph sha256) at --base is still accepted at
                  --head: unchanged, or the old pair is in the target's earlier pins, so every job a user's install
                  holds keeps decoding (the ledger probe sees only the pins the maintainer's own jobs carry)
  gate-*          the repository's own gates: bundle (build --check), baseline, privacy guard, wait ratchet,
                  source size, design ratchet
  package         builds the package (scripts/build-catalog.py) into --out, checks it names the source head and holds
                  no compiled or test file, runs the privacy guard over it and compares it with --public
  package-import  the built package's desktop/plugin.js passes the legacy loader's import scanner
  comment-labels  no comment line that --base..--head adds to backend/ or desktop/film-suite/src/, and none in the built
                  package, names a lane or branch, a card, a review round, a delegation, a person's ruling or a date:
                  a comment gives the reason for the code; names each file and line
  ledger-source   the maintainer's real image-job records read by the source (the ledger probe; --ledger-home and
                  --ledger-probe, or CONTINUO_LEDGER_HOME / CONTINUO_LEDGER_PROBE): every record must decode
  ledger-package  the same records read by the built package: it may refuse only the records the public package
                  refuses too (targets the package does not ship)
  links           every link the package adds against --public (documents and data files) answers below 400

A contributor without the maintainer's files runs it without --release: the private checks (ledger, package message,
the private word list) then print SKIP with what they need, and the rest runs as for a release. Nothing here writes to
a remote; the network is read only (tool version lists, link checks, version tags). ``--offline`` skips those reads.
Developer tool: never shipped in the package.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import dataclasses
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Iterable

REPO = Path(__file__).resolve().parents[1]
NOREPLY = "@users.noreply.github.com"
PYTHON_MANIFEST_URL = "https://raw.githubusercontent.com/actions/python-versions/main/versions-manifest.json"
NODE_INDEX_URL = "https://nodejs.org/dist/index.json"
LEDGER_HOME_VARIABLE = "CONTINUO_LEDGER_HOME"
LEDGER_PROBE_VARIABLE = "CONTINUO_LEDGER_PROBE"
PRIVATE_LIST_VARIABLE = "CONTINUO_PRIVATE_GUARD_LIST"
PLAN_VARIABLE = "FILM_SUITE_PLAN"
CHECKS = ("worktree", "identity", "coauthor", "tiers", "tool-pins", "capability-pins", "gate-build", "gate-baseline", "gate-privacy",
          "gate-wait", "gate-source-size", "gate-design", "package", "package-import", "comment-labels",
          "ledger-source", "ledger-package", "links")
_NOREPLY_RE = re.compile(r"^(?:(?P<id>\d+)\+)?(?P<login>[A-Za-z0-9](?:[A-Za-z0-9-]|\[bot\])*)@users\.noreply\.github\.com$",
                         re.I)
_SHA_RE = re.compile(r"^[0-9a-f]{40}$")


@dataclasses.dataclass
class Result:
    name: str
    state: str  # OK | FAIL | SKIP
    text: str

    def line(self) -> str:
        return f"{self.state} {self.name}: {' '.join(self.text.split())}"


def ok(name: str, text: str) -> Result:
    return Result(name, "OK", text)


def fail(name: str, text: str) -> Result:
    return Result(name, "FAIL", text)


def skip(name: str, text: str) -> Result:
    return Result(name, "SKIP", text)


def _say(text: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {text}", file=sys.stderr, flush=True)


def _git(repo: Path, *args: str) -> str:
    answer = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, encoding="utf-8",
                            errors="replace")
    if answer.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {answer.stderr.strip() or answer.returncode}")
    return answer.stdout


def _commits(repo: Path, base: str, head: str) -> list[dict[str, str]]:
    out = _git(repo, "log", "--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce", f"{base}..{head}")
    rows = []
    for line in out.splitlines():
        if line.strip():
            sha, an, ae, cn, ce = line.split("\x1f")
            rows.append({"sha": sha, "an": an, "ae": ae, "cn": cn, "ce": ce})
    return rows


# --------------------------------------------------------------------------------------------------------- git checks


def check_worktree(repo: Path, head: str) -> Result:
    status = _git(repo, "status", "--porcelain").splitlines()
    sha = _git(repo, "rev-parse", head).strip()
    if status:
        return fail("worktree", f"{len(status)} uncommitted paths (first: {status[0].strip()}); a release is built "
                                f"from a commit")
    return ok("worktree", f"clean at {sha[:12]}")


def check_identity(repo: Path, base: str, head: str, allowed: Iterable[str] = ()) -> Result:
    allowed = {address.lower() for address in allowed}
    rows = _commits(repo, base, head)
    bad = []
    for row in rows:
        for role, name, address in (("author", row["an"], row["ae"]), ("committer", row["cn"], row["ce"])):
            if not address.lower().endswith(NOREPLY) and address.lower() not in allowed:
                bad.append(f"{row['sha'][:8]} {role} {name} <{address}>")
    if not rows:
        return fail("identity", f"no commit in {base[:12]}..{head}: the range is wrong")
    if bad:
        return fail("identity", f"{len(bad)} address(es) that are not noreply: " + "; ".join(bad[:12]))
    extra = f" ({len(allowed)} named address(es) allowed)" if allowed else ""
    return ok("identity", f"{len(rows)} commits, every author and committer address is a noreply address{extra}")


def _github_user(repo_slug: str | None, sha: str, network: bool) -> tuple[str, int] | None:
    """(login, id) of the GitHub account a commit of ``repo_slug`` is attributed to (one GET of the commits API)."""
    if not repo_slug or not network:
        return None
    request = urllib.request.Request(f"https://api.github.com/repos/{repo_slug}/commits/{sha}",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": "release-check"})
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310 - fixed GitHub API host
            author = json.loads(response.read()).get("author") or {}
    except (OSError, ValueError):
        return None
    if isinstance(author.get("login"), str) and isinstance(author.get("id"), int):
        return author["login"], author["id"]
    return None


def _trailer(login: str, number: int) -> str:
    return f"Co-authored-by: {login} <{number}+{login}{NOREPLY}>"


def check_coauthor(repo: Path, since: str, head: str, message: Path | None, *, maintainers: Iterable[str] = (),
                   github_repo: str | None = None, network: bool = True) -> Result:
    if message is None:
        return skip("coauthor", "no package commit message given (--package-message FILE); the package commit's "
                                "Co-authored-by lines are not checked")
    if not message.is_file():
        return fail("coauthor", f"package commit message {message} is not a file")
    rows = _commits(repo, since, head)
    own = {address.lower() for address in maintainers}
    own.add(_git(repo, "log", "-1", "--format=%ce", head).strip().lower())
    owner = github_repo.split("/", 1)[0].lower() if github_repo and "/" in github_repo else None

    def is_own(address: str) -> bool:
        match = _NOREPLY_RE.match(address)
        return address in own or bool(owner and match and match.group("login").lower() == owner)

    outside: dict[str, dict[str, str]] = {}
    for row in rows:
        if not is_own(row["ae"].lower()) and not row["an"].endswith("[bot]") and "[bot]" not in row["ae"]:
            outside.setdefault(row["ae"].lower(), row)
    if not outside:
        return ok("coauthor", f"no outside author in {since[:12]}..{head} ({len(rows)} commits)")
    lines = {line.strip().lower() for line in message.read_text(encoding="utf-8").splitlines()}
    missing, named = [], []
    for address, row in sorted(outside.items()):
        match = _NOREPLY_RE.match(address)
        login, number = (match.group("login"), int(match.group("id"))) if match and match.group("id") else (None, None)
        if login is None:
            found = _github_user(github_repo, row["sha"], network)
            if found is None:
                missing.append(f"{row['an']} <{row['ae']}> (commit {row['sha'][:8]}): GitHub login unknown; pass "
                               f"--github-repo <owner/repo> where the commit is public, or write the trailer by hand")
                continue
            login, number = found
        want = _trailer(login, number)
        (named if want.lower() in lines else missing).append(want)
    if missing:
        return fail("coauthor", f"the package commit lacks {len(missing)} line(s): " + "; ".join(missing))
    return ok("coauthor", f"{len(named)} outside author(s) credited: " + "; ".join(named))


def _tier_prefixes(text: str) -> list[str]:
    out = []
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "|" in line:
            out.append(line.split("|", 1)[0].strip())
    return out


def check_tiers(repo: Path, base: str, head: str) -> Result:
    added = [path for path in _git(repo, "diff", "--name-only", "--diff-filter=A", f"{base}..{head}", "--",
                                   "tests").splitlines()
             if re.fullmatch(r"tests/.*/test_[^/]*\.py", path.strip())]
    try:
        tiers = _git(repo, "show", f"{head}:tests/tiers.txt")
    except RuntimeError:
        return fail("tiers", "tests/tiers.txt is missing at the head")
    prefixes = _tier_prefixes(tiers)
    missing = [path for path in added
               if not any(prefix == path or prefix.startswith(path + "::") for prefix in prefixes)]
    if missing:
        return fail("tiers", f"{len(missing)} new test file(s) without a line in tests/tiers.txt: " + ", ".join(missing))
    return ok("tiers", f"{len(added)} new test file(s), each with a tier line")


# -------------------------------------------------------------------------------------------------------- tool pins


def _runner_platform(label: str) -> tuple[str, str | None, str] | None:
    """setup-python's (platform, platform_version, arch) for a GitHub-hosted runner label."""
    label = label.strip().lower()
    match = re.fullmatch(r"ubuntu-(\d+\.\d+)(-arm)?", label)
    if match:
        return "linux", match.group(1), "arm64" if match.group(2) else "x64"
    if label == "ubuntu-latest":
        return "linux", "24.04", "x64"
    if re.fullmatch(r"windows-(\d+|latest)(-arm)?", label):
        return "win32", None, "arm64" if label.endswith("-arm") else "x64"
    match = re.fullmatch(r"macos-(\d+|latest)(-intel|-large)?", label)
    if match:
        old_intel = match.group(1).isdigit() and int(match.group(1)) <= 13
        return "darwin", None, "x64" if (match.group(2) or old_intel) else "arm64"
    return None


_NODE_FILE = {("linux", "x64"): "linux-x64", ("linux", "arm64"): "linux-arm64", ("win32", "x64"): "win-x64-zip",
              ("win32", "arm64"): "win-arm64-zip", ("darwin", "x64"): "osx-x64-tar", ("darwin", "arm64"): "osx-arm64-tar"}


def _resolve(value: Any, envs: list[dict[str, Any]]) -> tuple[str | None, str]:
    """A workflow value with ``${{ env.X }}`` replaced from the job and workflow env; (value, how it was named)."""
    if not isinstance(value, (str, int, float)):
        return None, repr(value)
    text = str(value)
    match = re.fullmatch(r"\$\{\{\s*env\.([A-Za-z0-9_]+)\s*\}\}", text.strip())
    if match:
        for env in envs:
            if match.group(1) in env:
                return str(env[match.group(1)]), match.group(1)
        return None, match.group(1)
    return text, text


def _load_yaml(path: Path) -> Any:
    import yaml  # ci/requirements.txt has it; only this check needs it

    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _fetch_json(url: str, timeout: float = 60.0) -> Any:
    request = urllib.request.Request(url, headers={"User-Agent": "release-check"})
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - fixed public hosts
        return json.loads(response.read())


def _tag_commit(repo_url: str, tag: str) -> str | None:
    answer = subprocess.run(["git", "ls-remote", repo_url, f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"],
                            capture_output=True, text=True, timeout=60)
    refs = dict(reversed(line.split("\t")) for line in answer.stdout.splitlines() if "\t" in line)
    return refs.get(f"refs/tags/{tag}^{{}}") or refs.get(f"refs/tags/{tag}")


def _url_answers(url: str, timeout: float = 30.0) -> tuple[bool, str]:
    return _probe_url(url, timeout)


def check_pins(root: Path, *, python_manifest: Path | None = None, node_index: Path | None = None,
               network: bool = True) -> Result:
    workflows = sorted((root / ".github" / "workflows").glob("*.yml")) + sorted((root / ".github" / "workflows").glob("*.yaml"))
    if not workflows:
        return fail("tool-pins", "no workflow under .github/workflows")
    try:
        pythons = json.loads(python_manifest.read_text(encoding="utf-8")) if python_manifest else (
            _fetch_json(PYTHON_MANIFEST_URL) if network else None)
        nodes = json.loads(node_index.read_text(encoding="utf-8")) if node_index else (
            _fetch_json(NODE_INDEX_URL) if network else None)
    except (OSError, ValueError) as exc:
        return fail("tool-pins", f"a tool version list could not be read: {exc}")
    python_files = {entry["version"]: entry.get("files", []) for entry in pythons or []}
    node_files = {entry["version"].lstrip("v"): entry.get("files", []) for entry in nodes or []}
    problems: list[str] = []
    checked: list[str] = []
    actions: dict[tuple[str, str], set[str]] = {}
    commits: set[tuple[str, str]] = set()
    downloads: set[str] = set()
    for path in workflows:
        doc = _load_yaml(path) or {}
        top_env = doc.get("env") or {}
        if "GITLEAKS_VERSION" in top_env:
            version = str(top_env["GITLEAKS_VERSION"])
            downloads.add(f"https://github.com/gitleaks/gitleaks/releases/download/v{version}/gitleaks_{version}_linux_x64.tar.gz")
        for job_name, job in (doc.get("jobs") or {}).items():
            envs = [job.get("env") or {}, top_env]
            labels = job.get("runs-on")
            matrix = ((job.get("strategy") or {}).get("matrix") or {})
            if isinstance(labels, str) and labels.strip().startswith("${{ matrix."):
                key = labels.strip()[len("${{ matrix."):].rstrip("} ").strip()
                labels = matrix.get(key, [])
            labels = [labels] if isinstance(labels, str) else list(labels or [])
            for step in job.get("steps") or []:
                uses = str(step.get("uses") or "")
                inputs = step.get("with") or {}
                envs_step = [step.get("env") or {}, *envs]
                if "@" in uses:
                    action, ref = uses.split("@", 1)
                    if _SHA_RE.match(ref):
                        actions.setdefault((action, ref), set())
                if uses.startswith("actions/checkout@") and inputs.get("repository") and inputs.get("ref"):
                    ref, _ = _resolve(inputs["ref"], envs_step)
                    if ref and _SHA_RE.match(ref):
                        commits.add((str(inputs["repository"]), ref))
                for tool, key, table in (("Python", "python-version", python_files), ("Node", "node-version", node_files)):
                    if key not in inputs or not uses.startswith(f"actions/setup-{tool.lower()}@"):
                        continue
                    version, named = _resolve(inputs[key], envs_step)
                    if version is None:
                        problems.append(f"{path.name} job {job_name}: {tool} version {named} is not defined")
                        continue
                    if (pythons if tool == "Python" else nodes) is None:
                        continue
                    for label in labels:
                        platform = _runner_platform(label)
                        if platform is None:
                            problems.append(f"{path.name} job {job_name}: runner {label} is not known to this check")
                            continue
                        files = table.get(version)
                        if tool == "Python":
                            found = files is not None and any(
                                f.get("platform") == platform[0] and f.get("arch") == platform[2]
                                and (platform[1] is None or f.get("platform_version") == platform[1]) for f in files)
                        else:
                            found = files is not None and _NODE_FILE.get((platform[0], platform[2])) in files
                        checked.append(f"{tool} {version} on {label}")
                        if not found:
                            where = "is not in the version list" if files is None else f"has no build for {label}"
                            problems.append(f"{tool} {version} ({named}) {where} ({path.name} job {job_name})")
    if network:
        for (action, ref) in sorted(actions):
            comment = _action_comment(workflows, action, ref)
            if comment:
                tagged = _tag_commit(f"https://github.com/{action.split('/')[0]}/{action.split('/')[1]}.git", comment)
                if tagged != ref:
                    problems.append(f"{action}@{ref[:12]} is not the commit of its tag {comment} ({(tagged or 'none')[:12]})")
                else:
                    checked.append(f"{action} {comment}")
        for repository, ref in sorted(commits):
            found = _github_commit_exists(repository, ref)
            if found is not True:
                problems.append(f"{repository} commit {ref[:12]}: {found}")
            else:
                checked.append(f"{repository}@{ref[:12]}")
        for url in sorted(downloads):
            answered, how = _url_answers(url)
            if not answered:
                problems.append(f"{url}: {how}")
            else:
                checked.append(url.rsplit("/", 1)[-1])
    if problems:
        return fail("tool-pins", f"{len(problems)} pin(s) a runner cannot get: " + "; ".join(problems))
    note = "" if network else "; action tags, pinned commits and downloads not read (offline)"
    return ok("tool-pins", f"{len(checked)} pinned tool versions exist for their runners{note}")


def _action_comment(workflows: list[Path], action: str, ref: str) -> str | None:
    pattern = re.compile(re.escape(f"{action}@{ref}") + r"\s*#\s*(v[0-9][\w.\-]*)")
    for path in workflows:
        match = pattern.search(path.read_text(encoding="utf-8"))
        if match:
            return match.group(1)
    return None


def _github_commit_exists(repository: str, sha: str) -> bool | str:
    request = urllib.request.Request(f"https://api.github.com/repos/{repository}/commits/{sha}",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": "release-check"})
    try:
        with urllib.request.urlopen(request, timeout=30):  # noqa: S310 - fixed GitHub API host
            return True
    except urllib.error.HTTPError as exc:
        return f"GitHub answers {exc.code}"
    except OSError as exc:
        return f"unreachable ({exc})"


# -------------------------------------------------------------------------------------------------- capability pins

# Run in a child interpreter on one tree's generation package: target id -> current pair and earlier pairs, read from
# the contracts themselves (create, edit, catalog workflows, and the built-in targets).
_PIN_PROBE = r"""
import importlib, importlib.util, json, sys
from pathlib import Path
gen = Path(sys.argv[1])
name = "release_check_generation_probe"
spec = importlib.util.spec_from_file_location(name, gen / "__init__.py", submodule_search_locations=[str(gen)])
pkg = importlib.util.module_from_spec(spec); sys.modules[name] = pkg; spec.loader.exec_module(pkg)
mod = lambda m: importlib.import_module(name + "." + m)
out = {}
c = mod("image_contract")
out[c.TARGET_ID] = {"current": [c.CAPABILITY_SHA256, c.GRAPH_SHA256], "earlier": sorted(map(list, c.earlier_create_pins()))}
e = mod("image_edit_contract")
for t, entry in e.EDIT_TARGETS.items():
    out[t] = {"current": [entry["capability_manifest_sha256"], entry["api_graph_sha256"]],
              "earlier": sorted(map(list, e.earlier_edit_pins(t)))}
w = mod("image_workflow_contract")
history = w.pin_history()
for t, (_family, entry) in w.entries().items():
    out[t] = {"current": [entry["manifest_sha256"], entry["api_sha256"]], "earlier": sorted(map(list, history.get(t, ())))}
for m in ("image_import", "image_compose", "image_upscale"):
    x = mod(m)
    out[x.TARGET_ID] = {"current": [x.CAPABILITY_SHA256, x.GRAPH_SHA256], "earlier": []}
print(json.dumps(out, sort_keys=True))
"""
_PIN_TREE = ("backend/film-suite", "workflows")


def read_capability_pins(tree: Path) -> dict[str, dict[str, Any]]:
    """Every image target's current (manifest, graph) pin and its earlier accepted pins, as the tree's code reads them."""
    env = {key: value for key, value in os.environ.items() if key not in ("PYTHONPATH", "PYTHONHOME")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    answer = subprocess.run([sys.executable, "-c", _PIN_PROBE, str(tree / "backend" / "film-suite" / "dashboard" / "generation")],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=300)
    if answer.returncode != 0:
        tail = [line for line in answer.stderr.splitlines() if line.strip()]
        raise RuntimeError(f"the pins of {tree} could not be read: {(tail[-1] if tail else answer.returncode)}")
    return json.loads(answer.stdout)


def compare_capability_pins(before: dict[str, dict[str, Any]], after: dict[str, dict[str, Any]]) -> Result:
    problems, moved = [], 0
    for target, old in sorted(before.items()):
        new = after.get(target)
        if new is None:
            problems.append(f"{target} is gone: the jobs made with it stop decoding")
            continue
        accepted = {tuple(new["current"]), *map(tuple, new["earlier"])}
        if tuple(old["current"]) != tuple(new["current"]):
            if tuple(old["current"]) in accepted:
                moved += 1
            else:
                problems.append(f"{target} pin {old['current'][0][:12]}/{old['current'][1][:12]} changed to "
                                f"{new['current'][0][:12]}/{new['current'][1][:12]} without the old pair in its earlier pins")
        lost = [pair for pair in map(tuple, old["earlier"]) if pair not in accepted]
        if lost:
            problems.append(f"{target} lost {len(lost)} earlier pin(s) ({lost[0][0][:12]}...)")
    if problems:
        return fail("capability-pins", f"{len(problems)} target(s) would refuse jobs an install holds: " + "; ".join(problems))
    added = len(set(after) - set(before))
    return ok("capability-pins", f"{len(before)} image targets: {len(before) - moved} unchanged, {moved} moved with the "
                                 f"old pin kept; {added} new")


def check_capability_pins(repo: Path, base: str, head: str) -> Result:
    with tempfile.TemporaryDirectory(prefix="release-check-pins-") as scratch:
        pins = {}
        for label, ref in (("base", base), ("head", head)):
            folder = Path(scratch) / label
            folder.mkdir()
            archive = subprocess.run(["git", "-C", str(repo), "archive", "--format=tar", ref, *_PIN_TREE], capture_output=True)
            if archive.returncode != 0:
                return fail("capability-pins", f"git archive {ref}: {archive.stderr.decode('utf-8', 'replace').strip()[:200]}")
            import io
            import tarfile
            with tarfile.open(fileobj=io.BytesIO(archive.stdout)) as tar:
                tar.extractall(folder, filter="data")
            pins[label] = read_capability_pins(folder)
    return compare_capability_pins(pins["base"], pins["head"])


# ------------------------------------------------------------------------------------------------------------ gates


def _node() -> str | None:
    configured = os.environ.get("NODE_EXE") or os.environ.get("NODE")
    if configured and Path(configured).is_file():
        return configured
    return shutil.which("node")


def _run_gate(name: str, argv: list[str], repo: Path, timeout: float = 900.0) -> Result:
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    try:
        answer = subprocess.run(argv, cwd=str(repo), capture_output=True, text=True, encoding="utf-8", errors="replace",
                                timeout=timeout, env=env)
    except (OSError, subprocess.SubprocessError) as exc:
        return fail(name, f"could not run {Path(argv[1]).name if len(argv) > 1 else argv[0]}: {exc}")
    tail = [line for line in (answer.stdout + "\n" + answer.stderr).splitlines() if line.strip()]
    last = tail[-1].strip()[:240] if tail else "(no output)"
    if answer.returncode != 0:
        return fail(name, f"rc {answer.returncode}: {last}")
    return ok(name, last)


def gate(name: str, repo: Path) -> Result:
    node = _node()
    py = sys.executable
    table: dict[str, tuple[list[str], bool]] = {
        "gate-build": ([node or "node", "tools/build.cjs", "--check"], True),
        "gate-wait": ([node or "node", "checks/wait-ratchet.cjs"], True),
        "gate-source-size": ([node or "node", "checks/source-size.cjs", "desktop/film-suite/plugin.js"], True),
        "gate-design": ([node or "node", "checks/design-ratchet.cjs", "desktop/film-suite/plugin.js"], True),
        "gate-baseline": ([py, "scripts/verify-baseline.py", "--require-repository-match"], False),
        "gate-privacy": ([py, "checks/privacy-guard.py"], False),
    }
    argv, needs_node = table[name]
    if needs_node and node is None:
        return fail(name, "Node is not found (NODE_EXE or node on PATH)")
    return _run_gate(name, argv, repo)


# ---------------------------------------------------------------------------------------------------------- package


def _tree_files(root: Path) -> dict[str, Path]:
    return {path.relative_to(root).as_posix(): path for path in root.rglob("*")
            if path.is_file() and ".git" not in path.relative_to(root).parts}


def check_package_tree(tree: Path, public: Path | None, head: str) -> Result:
    files = _tree_files(tree)
    if "plugin.yaml" not in files:
        return fail("package", f"{tree} holds no plugin.yaml")
    try:
        info = json.loads((tree / "BUILD-INFO.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return fail("package", f"BUILD-INFO.json unreadable: {exc}")
    if info.get("source_commit") != head:
        return fail("package", f"BUILD-INFO.json names {info.get('source_commit')}, not the source head {head}")
    compiled = [name for name in files if "__pycache__" in name.split("/") or name.endswith((".pyc", ".pyo"))
                or name.startswith("tests/") or "/tests/" in name]
    if compiled:
        return fail("package", f"{len(compiled)} compiled or test file(s) in the package: " + ", ".join(sorted(compiled)[:8]))
    version = next((line.split(":", 1)[1].strip() for line in (tree / "plugin.yaml").read_text(encoding="utf-8").splitlines()
                    if line.startswith("version:")), "?")
    if public is None:
        return ok("package", f"{len(files)} files, version {version}, names {head[:12]}; not compared (no --public)")
    old = _tree_files(public)
    new_names = sorted(set(files) - set(old))
    gone = sorted(set(old) - set(files))
    changed = sorted(name for name in set(files) & set(old)
                     if files[name].read_bytes().replace(b"\r", b"") != old[name].read_bytes().replace(b"\r", b""))
    def shown(names: list[str]) -> str:
        return (" (" + ", ".join(names[:6]) + (", ..." if len(names) > 6 else "") + ")") if names else ""
    return ok("package", f"{len(files)} files, version {version}, names {head[:12]}; against the public package: "
                         f"{len(new_names)} new{shown(new_names)}, {len(gone)} gone{shown(gone)}, "
                         f"{len(changed)} changed{shown(changed)}")


def build_package(repo: Path, out: Path, *, release: bool) -> tuple[Result | None, str]:
    """Build into ``out``; (a failing Result or None, a note about the private word list)."""
    plan = os.environ.get(PLAN_VARIABLE)
    args = [sys.executable, "-B", "scripts/build-catalog.py", "--out", str(out)]
    note = ""
    if not (os.environ.get(PRIVATE_LIST_VARIABLE) and Path(os.environ[PRIVATE_LIST_VARIABLE]).is_file()):
        if release:
            return fail("package", f"{PRIVATE_LIST_VARIABLE} names no file: a release package is built with the private "
                                   f"word list"), note
        args.append("--no-private-list")
        note = "; built without the private word list (contributor run)"
    if not plan:
        if release:
            return fail("package", f"{PLAN_VARIABLE} is not set: a release package writes ROADMAP.md from the plan"), note
        args += ["--plan", "ci/roadmap-plan.json"]
        note += "; ROADMAP.md from ci/roadmap-plan.json"
    if out.exists():
        shutil.rmtree(out)
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    answer = subprocess.run(args, cwd=str(repo), capture_output=True, text=True, encoding="utf-8", errors="replace",
                            env=env, timeout=1800)
    if answer.returncode != 0:
        tail = [line for line in (answer.stdout + "\n" + answer.stderr).splitlines() if line.strip()]
        return fail("package", f"build-catalog rc {answer.returncode}: {(tail[-1] if tail else '')[:240]}"), note
    guard = subprocess.run([sys.executable, "checks/privacy-guard.py", "--root", str(out)], cwd=str(repo),
                           capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=900)
    if guard.returncode != 0:
        tail = [line for line in (guard.stdout + "\n" + guard.stderr).splitlines() if line.strip()]
        return fail("package", f"the privacy guard refuses the built package: {(tail[-1] if tail else '')[:240]}"), note
    return None, note

# --------------------------------------------------------------------------------------------------------- comments

# A comment gives the reason for the code, never who said what and when. These closed forms are the working notes that
# slip into comments: a lane or branch name, the release lane's label, a delegation id, a card number, a review round or
# finding, a person's ruling and a calendar date. Version numbers ("0.48.0", "Hermes 2026.8429"), requirement ids
# ("CUT-129"), shot cards ("card 1.2") and identifiers that hold such letters ("test_r4_place", "$R4_COST_OUT") do not
# match; a prompt text's version key (a date after "until") and a date in quotes (a UI format) are no note either.
_MONTHS = r"(?:January|February|March|April|May|June|July|August|September|October|November|December)"
_MONTHS_DAY = r"(?:January|February|March|April|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)"
COMMENT_LABELS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("lane", re.compile(r"\b[Ll]anes?\s+(?=[\w./-]*\d)[A-Za-z][\w./-]*\d[\w./-]*"
                        r"|\b[Ll]ane\s+(?:loop|winctl|smallfix|filmfix|combo)\b")),
    ("branch", re.compile(r"\b(?:rc|lane|local)\d{3}/[\w-]+")),
    ("release-lane", re.compile(r"(?<![\w$.])R4\b|\br4-[a-z]\w*|(?<![\w$.])r4[a-z]{3,}\w*")),
    ("delegation", re.compile(r"\bdeleg_\w+")),
    ("card", re.compile(r"\b[Cc]ards?\s+\d{2}\b(?![.\d])")),
    ("review", re.compile(r"\b[Rr]eview(?:er)?(?:'s)?\s+(?:round\s+)?(?:[A-Z]{1,2}-?\d+|\d+)\b"
                          r"|\b(?:[Ss]econd|[Cc]old|[Ii]ndependent)\s+review\b|\b[Rr]eview round\b"
                          r"|\b[Rr]ound\s+\d+\s+[A-Z]{1,2}\d*\b|\breviewer's\s+(?:reproducer|probe)")),
    ("person", re.compile(r"\b(?:[Oo]wner|[Mm]aintainer|[Rr]eviewer|[Tt]ester)(?:'s)?\s+(?:ruling|decision|follow-up|answer|"
                          r"rule|request|window|review|said|asked|wanted|wrote)\b|\((?:the\s+)?(?:owner|maintainer)\)"
                          r"|\b(?:the|our)\s+(?:owner|maintainer|reviewer|tester)\s+(?:said|asked|wanted|wrote|reported|"
                          r"requested|ruled|decided)\b")),
    ("date", re.compile(r"(?<![\"'])(?<!until )(?:\b20\d\d-[01]\d-[0-3]\d\b|\b[0-3]?\d\.?\s+" + _MONTHS + r"\s+20\d\d\b"
                        r"|\b" + _MONTHS_DAY + r"\.?\s+[0-3]?\d(?:st|nd|rd|th)?\b(?![.:]\d)|\b[0-3]?\d\.[01]?\d\.20\d\d\b)")),
)
COMMENT_ROOTS = ("backend/", "desktop/film-suite/src/")
_CODE_SUFFIXES = (".py", ".js", ".cjs", ".mjs")
_CSS_COMMENT = re.compile(r"/\*[^*]*\*+(?:[^/*][^*]*\*+)*/")


def _privacy_guard():
    """checks/privacy-guard.py of this checkout: its comment readers (Python comments and docstrings, JavaScript
    comments outside strings, the bundle's own source sections)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("film_suite_privacy_guard", REPO / "checks" / "privacy-guard.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


def comment_lines(rel: str, text: str, guard: Any) -> list[tuple[int, str]]:
    """(line, text) of every physical comment line of one code file; a JavaScript file's CSS block comments inside
    template strings count too (the page's style sheets are written there)."""
    if not rel.endswith(_CODE_SUFFIXES):
        return []
    got = guard.note_parts(rel, text)
    parts = list(got[0]) if got else []
    if rel.endswith((".js", ".cjs", ".mjs")):
        spans = guard._bundle_spans(text) if rel in guard.BUNDLES else guard._js_comment_spans(text)
        if rel in guard.BUNDLES:
            marks = [(m.start(), m.group(1)) for m in re.finditer(r"^// ((?:node_modules|desktop)/\S+)\r?$", text, re.MULTILINE)]
            own = [(at, marks[k + 1][0] if k + 1 < len(marks) else len(text)) for k, (at, name) in enumerate(marks)
                   if name.startswith("desktop/")]
        else:
            own = [(0, len(text))]
        for m in _CSS_COMMENT.finditer(text):
            if any(a <= m.start() < b for a, b in own) and not any(a <= m.start() < b for a, b in spans):
                parts.append((text.count("\n", 0, m.start()) + 1, m.group(0)))
    lines = []
    for line, body in parts:
        for k, row in enumerate(body.split("\n")):
            lines.append((line + k, row))
    return lines


def _note_key(row: str) -> str:
    return " ".join(row.strip().lstrip("#/*\"' ").split())


def comment_labels(rel: str, text: str, guard: Any) -> list[tuple[int, str, str, str]]:
    """(line, label kind, matched text, the line's comment text) for every comment line naming a working label."""
    found = []
    for line, row in comment_lines(rel, text, guard):
        for kind, pattern in COMMENT_LABELS:
            match = pattern.search(row)
            if match:
                found.append((line, kind, match.group(0), _note_key(row)))
                break
    return found


def _git_texts(repo: Path, rev: str, roots: Iterable[str]) -> dict[str, str]:
    names = [name for name in _git(repo, "ls-tree", "-r", "--name-only", rev, "--", *roots).splitlines()
             if name.endswith(_CODE_SUFFIXES)]
    if not names:
        return {}
    answer = subprocess.run(["git", "-C", str(repo), "cat-file", "--batch"], input="".join(f"{rev}:{n}\n" for n in names).encode(),
                            capture_output=True, check=True).stdout
    texts, at = {}, 0
    for name in names:
        header_end = answer.index(b"\n", at)
        size = int(answer[at:header_end].split()[2])
        texts[name] = answer[header_end + 1:header_end + 1 + size].decode("utf-8", "replace")
        at = header_end + 1 + size + 1
    return texts


def check_comment_labels(repo: Path, base: str, head: str, tree: Path) -> Result:
    """Every comment line of the source (backend/, desktop/film-suite/src/ at ``head``) and of the built package that
    names a working label fails, with its file and line. A line that already stood word for word in a comment of any
    file at ``base`` is carried, not new: the rule stops what this release adds."""
    guard = _privacy_guard()
    carried: set[str] = set()
    for rel, text in _git_texts(repo, base, ()).items():  # every file: the package also ships some of scripts/
        carried.update(note for *_, note in comment_labels(rel, text, guard))
    found: list[str] = []
    old = read = 0
    sources = [(rel, text) for rel, text in _git_texts(repo, head, COMMENT_ROOTS).items()]
    sources += [("package:" + rel, path.read_text(encoding="utf-8", errors="replace"))
                for rel, path in sorted(_tree_files(tree).items()) if rel.endswith(_CODE_SUFFIXES)]
    for shown, text in sources:
        rel = shown.split(":", 1)[1] if shown.startswith("package:") else shown
        read += 1
        for line, kind, match, note in comment_labels(rel, text, guard):
            if note in carried:
                old += 1
                continue
            found.append(f"{shown}:{line}: {kind} '{match}'")
    if found:
        return fail("comment-labels", f"{len(found)} comment line(s) name a working label (a comment gives the reason "
                                      f"for the code): " + "; ".join(found[:40]) + (" ..." if len(found) > 40 else ""))
    return ok("comment-labels", f"{read} files read (source and package): no new comment names a lane, branch, card, "
                                f"review round, delegation, person's ruling or date; {old} line(s) carried from {base[:12]}")



# ----------------------------------------------------------------------------------------------------------- ledger


@dataclasses.dataclass
class LedgerProbe:
    """The maintainer's ledger probe (a script that prints ``BAD <plugin> <job id> <error>`` lines and ``jobs N bad M``)."""
    probe: Path
    home: Path
    python: Path
    cwd: Path

    def read(self, tree: Path) -> tuple[int, dict[str, str]] | str:
        env = {key: value for key, value in os.environ.items() if key not in ("PYTHONPATH", "PYTHONHOME")}
        env.update(HERMES_HOME=str(self.home), PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
        try:
            answer = subprocess.run([str(self.python), str(self.probe), str(tree)], cwd=str(self.cwd), capture_output=True,
                                    text=True, encoding="utf-8", errors="replace", env=env, timeout=1200)
        except (OSError, subprocess.SubprocessError) as exc:
            return f"the probe could not run: {exc}"
        lines = [line.strip() for line in answer.stdout.splitlines() if line.strip()]
        last = re.fullmatch(r"jobs (\d+) bad (\d+)", lines[-1]) if lines else None
        if answer.returncode != 0 or last is None:
            tail = [line for line in (answer.stdout + "\n" + answer.stderr).splitlines() if line.strip()]
            return f"the probe ended rc {answer.returncode} without a count: {(tail[-1] if tail else '')[:200]}"
        refused = {}
        for line in lines:
            parts = line.split(" ", 3)
            if parts[0] == "BAD":
                if len(parts) < 3 or parts[2] in ("", "?") or parts[2] in refused:
                    return "the probe returned a missing or duplicate job ID"
                refused[parts[2]] = parts[3] if len(parts) > 3 else ""
        if len(refused) != int(last.group(2)) or len(refused) > int(last.group(1)):
            return "the refusal count does not match the probe's job IDs or total"
        return int(last.group(1)), refused


def _probe_tree(tree: Path, scratch: Path) -> Path:
    """The probe reads ``<repo>/backend/film-suite/dashboard``; a package tree (``dashboard/`` at its root) is copied."""
    if (tree / "dashboard").is_dir() and not (tree / "backend").is_dir():
        target = scratch / tree.name
        shutil.copytree(tree, target / "backend" / "film-suite", ignore=shutil.ignore_patterns(".git", "__pycache__"))
        return target
    return tree


def _causes(refused: dict[str, str]) -> str:
    counts: dict[str, int] = {}
    for text in refused.values():
        key = " ".join(text.split()[:2])[:120]
        counts[key] = counts.get(key, 0) + 1
    return "; ".join(f"{n}x {text}" for text, n in sorted(counts.items(), key=lambda item: -item[1]))


def check_ledger_source(run: LedgerProbe | None, tree: Path) -> Result:
    if run is None:
        return skip("ledger-source", f"the maintainer's job records are not given ({LEDGER_HOME_VARIABLE} and "
                                     f"{LEDGER_PROBE_VARIABLE}, or --ledger-home and --ledger-probe)")
    answer = run.read(tree)
    if isinstance(answer, str):
        return fail("ledger-source", answer)
    total, refused = answer
    if not total:
        return fail("ledger-source", "the probe read no job records")
    if refused:
        return fail("ledger-source", f"{len(refused)} of {total} job records refused by the source: {_causes(refused)}")
    return ok("ledger-source", f"jobs {total} bad 0")


def check_ledger_package(run: LedgerProbe | None, tree: Path | None, public: Path | None) -> Result:
    if run is None:
        return skip("ledger-package", f"the maintainer's job records are not given ({LEDGER_HOME_VARIABLE} and {LEDGER_PROBE_VARIABLE})")
    if tree is None or public is None:
        return fail("ledger-package", "needs the built package and a clone of the public package (--public)")
    with tempfile.TemporaryDirectory(prefix="release-check-probe-") as scratch:
        answers = {}
        for label, folder in (("package", tree), ("public package", public)):
            answer = run.read(_probe_tree(folder, Path(scratch)))
            if isinstance(answer, str):
                return fail("ledger-package", f"{label}: {answer}")
            answers[label] = answer
    total, refused = answers["package"]
    previous_total, before = answers["public package"]
    if not total or total != previous_total:
        return fail("ledger-package", f"expected equal, nonzero job counts; package: {total}, public package: {previous_total}")
    new = {job: text for job, text in refused.items() if job not in before}
    if new:
        return fail("ledger-package", f"the package refuses {len(new)} job record(s) the public package reads: "
                                      + "; ".join(f"{job} {text}" for job, text in sorted(new.items())[:10]))
    tail = f": {_causes(refused)}" if refused else ""
    return ok("ledger-package", f"jobs {total}, {len(refused)} of {total} refused, the same records the public package "
                                f"refuses{tail}")


# ------------------------------------------------------------------------------------------------------------ links

_URL_RE = re.compile(r"https?://[^\s<>\"'`()\[\]{}|\\^]+")
_LINK_SUFFIXES = {".md", ".yml", ".yaml", ".json", ".toml", ".txt", ".cff", ".html"}
_PLACEHOLDER_HOSTS = re.compile(r"(^|\.)(example\.(com|org|net)|invalid|test|local|localhost)$")


def _links(root: Path, allow_loopback: bool) -> dict[str, str]:
    found: dict[str, str] = {}
    for name, path in sorted(_tree_files(root).items()):
        if path.suffix.lower() not in _LINK_SUFFIXES and path.name not in ("LICENSE", "CODEOWNERS"):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for raw in _URL_RE.findall(text):
            url = raw.rstrip(".,;:!?*'\"")
            host = urllib.request.urlparse(url).hostname or ""
            loopback = host in ("127.0.0.1", "localhost", "::1", "0.0.0.0")
            if "$" in url or (loopback and not allow_loopback) or (not loopback and "." not in host):
                continue
            if _PLACEHOLDER_HOSTS.search(host) and not loopback:
                continue
            found.setdefault(url, name)
    return found


class _KeepMethod(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001 - urllib's signature
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            new.method = req.get_method()
        return new


def _probe_url(url: str, timeout: float = 30.0) -> tuple[bool, str]:
    opener = urllib.request.build_opener(_KeepMethod())
    last = ""
    for method, extra in (("HEAD", {}), ("GET", {"Range": "bytes=0-0"})):
        request = urllib.request.Request(url, method=method, headers={"User-Agent": "release-check", **extra})
        try:
            with opener.open(request, timeout=timeout) as response:  # noqa: S310 - a link the package publishes
                return response.status < 400, f"{method} {response.status}"
        except urllib.error.HTTPError as exc:
            last = f"{method} {exc.code}"
            if exc.code not in (403, 405, 429, 501):
                return False, last
        except OSError as exc:
            last = f"{method} unreachable ({getattr(exc, 'reason', exc)})"
    return False, last


def check_links(tree: Path | None, public: Path | None, *, allow_loopback: bool = False, network: bool = True) -> Result:
    if tree is None:
        return fail("links", "no built package to read (run with the package check or pass --package-tree)")
    if public is None:
        return skip("links", "no public package to compare with (--public): every link would count as new")
    if not network:
        return skip("links", "offline")
    new_links = _links(tree, allow_loopback)
    old_links = _links(public, allow_loopback)
    added = {url: name for url, name in new_links.items() if url not in old_links}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        answers = dict(zip(added, pool.map(_probe_url, added)))
    dead = [f"{url} ({added[url]}: {how})" for url, (answered, how) in sorted(answers.items()) if not answered]
    if dead:
        return fail("links", f"{len(dead)} of {len(added)} added link(s) do not answer: " + "; ".join(dead[:12]))
    return ok("links", f"{len(added)} link(s) added by the package, each answers")


# ------------------------------------------------------------------------------------------------------------- main


def _ledger(args: argparse.Namespace) -> LedgerProbe | None:
    home = args.ledger_home or os.environ.get(LEDGER_HOME_VARIABLE)
    probe = args.ledger_probe or os.environ.get(LEDGER_PROBE_VARIABLE)
    if not home or not probe:
        return None
    agent = args.hermes_root or os.environ.get("HERMES_AGENT_ROOT") or str(
        Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "hermes" / "hermes-agent")
    python = args.ledger_python or os.environ.get("HERMES_PYTHON") or sys.executable
    return LedgerProbe(probe=Path(probe), home=Path(home), python=Path(python), cwd=Path(agent))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", type=Path, default=REPO, help="the source worktree (default: this repository)")
    parser.add_argument("--base", help="the public dev head: the range --base..--head is what goes up")
    parser.add_argument("--head", default="HEAD")
    parser.add_argument("--public", type=Path, help="a clone of the public package (branch main)")
    parser.add_argument("--package-message", type=Path, help="the commit message file of the package commit")
    parser.add_argument("--credit-since", help="source commit of the previous package (default: --public BUILD-INFO.json)")
    parser.add_argument("--github-repo", help="owner/repo where the source commits are public: finds an outside author's "
                        "login; the owner's own noreply addresses are not outside (default: origin of --public)")
    parser.add_argument("--maintainer", action="append", default=[], help="an own address (not an outside author)")
    parser.add_argument("--allow-address", action="append", default=[],
                        help="a non-noreply address that is public already (an outside author's own commits)")
    parser.add_argument("--ledger-home", help=f"the Hermes home whose job records are probed (else ${LEDGER_HOME_VARIABLE})")
    parser.add_argument("--ledger-probe", help=f"the ledger probe script (else ${LEDGER_PROBE_VARIABLE})")
    parser.add_argument("--ledger-python", help="the Python the probe runs with (else HERMES_PYTHON)")
    parser.add_argument("--hermes-root", help="the Hermes Agent checkout (else HERMES_AGENT_ROOT)")
    parser.add_argument("--out", type=Path, help="where the package is built (default: a new temporary folder)")
    parser.add_argument("--package-tree", type=Path, help="an already built package (with --skip package)")
    parser.add_argument("--python-manifest", type=Path, help="a saved actions/python-versions manifest")
    parser.add_argument("--node-index", type=Path, help="a saved nodejs.org dist index")
    parser.add_argument("--only", help="comma separated check names")
    parser.add_argument("--skip", help="comma separated check names")
    parser.add_argument("--release", action="store_true", help="a skipped check fails the run")
    parser.add_argument("--offline", action="store_true", help="no network reads")
    args = parser.parse_args(argv)

    selected = [name for name in CHECKS if not args.only or name in args.only.split(",")]
    selected = [name for name in selected if not args.skip or name not in args.skip.split(",")]
    unknown = {name for text in (args.only, args.skip) if text for name in text.split(",")} - set(CHECKS)
    if unknown:
        parser.error(f"unknown check(s): {', '.join(sorted(unknown))}; known: {', '.join(CHECKS)}")
    repo = args.repo.resolve()
    network = not args.offline
    head = _git(repo, "rev-parse", args.head).strip()
    tree = args.package_tree
    results: list[Result] = []

    def run(name: str, work: Callable[[], Result]) -> None:
        _say(f"{name} ...")
        try:
            result = work()
        except Exception as exc:  # noqa: BLE001 - one broken check is a FAIL line, never the end of the run
            result = fail(name, f"{type(exc).__name__}: {exc}")
        if args.release and result.state == "SKIP":
            result = fail(name, "a release run skips nothing: " + result.text)
        results.append(result)
        print(result.line(), flush=True)

    def needs_base(name: str, work: Callable[[str], Result]) -> Callable[[], Result]:
        return (lambda: work(args.base)) if args.base else (lambda: fail(name, "no range: pass --base <public dev head>"))

    def github_repo() -> str | None:
        """--github-repo, else the owner/repo of the public clone's origin when it is a GitHub address."""
        if args.github_repo:
            return args.github_repo
        if args.public and (args.public / ".git").exists():
            try:
                url = _git(args.public, "remote", "get-url", "origin").strip()
            except RuntimeError:
                return None
            match = re.search(r"github\.com[:/]([A-Za-z0-9-]+/[A-Za-z0-9._-]+?)(?:\.git)?$", url)
            return match.group(1) if match else None
        return None

    def since() -> str | None:
        if args.credit_since:
            return args.credit_since
        if args.public and (args.public / "BUILD-INFO.json").is_file():
            return json.loads((args.public / "BUILD-INFO.json").read_text(encoding="utf-8")).get("source_commit")
        return args.base

    def package() -> Result:
        nonlocal tree
        out = args.out or Path(tempfile.mkdtemp(prefix="continuo-package-"))
        failed, note = build_package(repo, out, release=args.release)
        if failed is not None:
            return failed
        tree = out
        result = check_package_tree(out, args.public, head)
        result.text += f"; built into {out}{note}"
        return result

    for name in selected:
        if name == "worktree":
            run(name, lambda: check_worktree(repo, head))
        elif name == "identity":
            run(name, needs_base(name, lambda base: check_identity(repo, base, head, args.allow_address)))
        elif name == "coauthor":
            if args.package_message is None:
                run(name, lambda: check_coauthor(repo, head, head, None))
            else:
                start = since()
                run(name, (lambda: check_coauthor(repo, start, head, args.package_message, maintainers=args.maintainer,
                                                  github_repo=github_repo(), network=network)) if start else
                    (lambda: fail(name, "no range: pass --credit-since, --public or --base")))
        elif name == "tiers":
            run(name, needs_base(name, lambda base: check_tiers(repo, base, head)))
        elif name == "tool-pins":
            run(name, lambda: check_pins(repo, python_manifest=args.python_manifest, node_index=args.node_index,
                                         network=network))
        elif name == "capability-pins":
            run(name, needs_base(name, lambda base: check_capability_pins(repo, base, head)))
        elif name.startswith("gate-"):
            run(name, lambda name=name: gate(name, repo))
        elif name == "package":
            run(name, package)
        elif name == "package-import":
            if tree is None:
                run(name, lambda: fail(name, "no built package (run the package check or pass --package-tree)"))
            elif _node() is None:
                run(name, lambda: fail(name, "Node is not found (NODE_EXE or node on PATH)"))
            else:
                run(name, lambda: _run_gate(name, [_node(), "checks/plugin-import-scanner.cjs",
                                                   str(tree / "desktop" / "plugin.js")], repo))
        elif name == "comment-labels":
            if tree is None:
                run(name, lambda: fail(name, "no built package (run the package check or pass --package-tree)"))
            else:
                run(name, needs_base(name, lambda base: check_comment_labels(repo, base, head, tree)))
        elif name == "ledger-source":
            run(name, lambda: check_ledger_source(_ledger(args), repo))
        elif name == "ledger-package":
            run(name, lambda: check_ledger_package(_ledger(args), tree, args.public))
        elif name == "links":
            run(name, lambda: check_links(tree, args.public, network=network))

    failed = [r.name for r in results if r.state == "FAIL"]
    skipped = [r.name for r in results if r.state == "SKIP"]
    if failed:
        print(f"RESULT FAIL: {len(failed)} of {len(results)} checks failed: {', '.join(failed)}")
        return 1
    tail = f"; skipped: {', '.join(skipped)}" if skipped else ""
    print(f"RESULT OK: {len(results) - len(skipped)} of {len(results)} checks passed{tail}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
