#!/usr/bin/env python3
"""Verify repository files and membership-pinned source packages."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import sys
from pathlib import Path
from typing import Any

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
BASELINE_PATH = REPOSITORY_ROOT / "docs" / "references" / "baseline.json"
_SHA256_LENGTH = 64
_SHA256_PATTERN = re.compile(r"[0-9a-fA-F]{64}")
_MAX_PACKAGE_FILES = 4096
_MAX_RELATIVE_BYTES = 512
_REPARSE_POINT = 0x400
_REPOSITORY_HASH_HINT = ("\nIf this is an existing Windows checkout, Git may have kept CRLF line endings after pulling. "
                         "Try the same commit in a fresh clone; do not refresh the baseline to hide a mismatch.")


class BaselineError(RuntimeError):
    """Raised when a recorded baseline cannot be verified."""


class BaselineMismatch(BaselineError):
    """Raised when a readable baseline file has a different SHA-256 hash."""


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _is_reparse_or_symlink(path: Path) -> bool:
    try:
        info = os.lstat(path)
    except OSError as exc:
        raise BaselineError(f"cannot inspect filesystem object: {path}: {exc}") from exc
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & _REPARSE_POINT)


def _default_hermes_home() -> Path:
    try:
        configured = os.environ.get("HERMES_HOME")
        if configured and configured.strip():
            return Path(configured).expanduser()
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
        return base / "hermes"
    except (OSError, RuntimeError, ValueError) as exc:
        raise BaselineError(f"Hermes home cannot be determined: {exc}") from exc


def _load_baseline(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise BaselineError(f"recorded baseline is missing: {path}") from exc
    except (OSError, RuntimeError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BaselineError(f"recorded baseline is unreadable: {path}: {exc}") from exc
    if not isinstance(value, dict):
        raise BaselineError(f"recorded baseline must contain a JSON object: {path}")
    return value


def _relative_path(raw: Any, label: str, *, posix: bool = False) -> Path:
    if not isinstance(raw, str) or not raw.strip():
        raise BaselineError(f"{label} has no relative path in the recorded baseline")
    if "\x00" in raw:
        raise BaselineError(f"{label} contains an invalid NUL path")
    if posix and "\\" in raw:
        raise BaselineError(f"{label} is not a safe relative POSIX path: {raw}")
    try:
        path = Path(raw)
    except (OSError, RuntimeError, ValueError) as exc:
        raise BaselineError(f"{label} has an invalid relative path: {raw}") from exc
    if path.anchor or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
        raise BaselineError(f"{label} is not a safe relative path: {raw}")
    for part in path.parts:
        if ":" in part:
            raise BaselineError(f"{label} is not a safe relative path: {raw}")
    if len(raw.encode("utf-8")) > _MAX_RELATIVE_BYTES:
        raise BaselineError(f"{label} relative path exceeds {_MAX_RELATIVE_BYTES} UTF-8 bytes")
    return path


def _recorded_hash(entry: Any, label: str) -> str:
    if not isinstance(entry, dict):
        raise BaselineError(f"{label} is not an object in the recorded baseline")
    value = entry.get("sha256")
    if not isinstance(value, str) or len(value) != _SHA256_LENGTH or _SHA256_PATTERN.fullmatch(value) is None:
        raise BaselineError(f"{label} has no valid recorded sha256")
    return value.lower()


def _resolve_path(path: Path, label: str) -> Path:
    if "\x00" in str(path):
        raise BaselineError(f"{label} contains an invalid NUL path")
    try:
        return path.resolve()
    except (OSError, RuntimeError, ValueError) as exc:
        raise BaselineError(f"{label} cannot be resolved: {path}: {exc}") from exc


def _confined_path(root: Path, relative: Path, label: str, root_label: str) -> Path:
    resolved_root = _resolve_path(root, root_label)
    resolved_path = _resolve_path(resolved_root / relative, label)
    try:
        resolved_path.relative_to(resolved_root)
    except ValueError as exc:
        raise BaselineError(f"{label} escapes {root_label}: {relative}") from exc
    return resolved_path


def _ignored_runtime_path(path: Path) -> bool:
    return "__pycache__" in path.parts or path.suffix.lower() in {".pyc", ".pyo", ".pyd"}


def _enumerate_package(directory: Path, label: str) -> dict[str, str]:
    try:
        if not directory.is_dir() or _is_reparse_or_symlink(directory):
            raise BaselineError(f"{label} is not a regular non-reparse directory: {directory}")
    except OSError as exc:
        raise BaselineError(f"{label} cannot be accessed: {directory}: {exc}") from exc
    members: dict[str, str] = {}
    for current, dirs, files in os.walk(directory, topdown=True, followlinks=False):
        current_path = Path(current)
        kept: list[str] = []
        for name in sorted(dirs):
            child = current_path / name
            if name == "__pycache__":
                continue
            if _is_reparse_or_symlink(child) or not child.is_dir():
                raise BaselineError(f"{label} contains a symlink/reparse or non-directory: {child}")
            kept.append(name)
        dirs[:] = kept
        for name in sorted(files):
            path = current_path / name
            if _ignored_runtime_path(path):
                continue
            if _is_reparse_or_symlink(path) or not path.is_file():
                raise BaselineError(f"{label} contains a non-regular file: {path}")
            relative = path.relative_to(directory).as_posix()
            _relative_path(relative, f"{label} member", posix=True)
            members[relative] = _sha256(path)
            if len(members) > _MAX_PACKAGE_FILES:
                raise BaselineError(f"{label} contains more than {_MAX_PACKAGE_FILES} source files")
    return dict(sorted(members.items()))


def _validate_package(repository_root: Path, name: str, entry: Any) -> tuple[Path, dict[str, str]]:
    label = f"repository package {name}"
    if not isinstance(entry, dict):
        raise BaselineError(f"{label} is not an object in the recorded baseline")
    relative_directory = _relative_path(entry.get("repository_directory"), label)
    raw_files = entry.get("files")
    if not isinstance(raw_files, dict) or len(raw_files) > _MAX_PACKAGE_FILES:
        raise BaselineError(f"{label} files must be an object with at most {_MAX_PACKAGE_FILES} members")
    expected: dict[str, str] = {}
    for raw_relative, value in raw_files.items():
        relative = _relative_path(raw_relative, f"{label} member", posix=True).as_posix()
        if relative != raw_relative:
            raise BaselineError(f"{label} member is not a normalized POSIX path: {raw_relative}")
        if not isinstance(value, str) or _SHA256_PATTERN.fullmatch(value) is None:
            raise BaselineError(f"{label} member {raw_relative} has no valid recorded sha256")
        expected[relative] = value.lower()
    if list(raw_files) != sorted(raw_files):
        raise BaselineError(f"{label} files are not sorted")
    directory = _confined_path(repository_root, relative_directory, label, "the repository root")
    actual = _enumerate_package(directory, label)
    if actual != expected:
        missing = sorted(set(expected) - set(actual))
        extra = sorted(set(actual) - set(expected))
        changed = sorted(name for name in set(actual) & set(expected) if actual[name] != expected[name])
        detail: list[str] = []
        if missing:
            detail.append(f"missing={missing[:3]}")
        if extra:
            detail.append(f"extra={extra[:3]}")
        if changed:
            detail.append(f"hash_mismatch={changed[:3]}")
        hint = _REPOSITORY_HASH_HINT if changed else ""
        raise BaselineMismatch(f"{label} membership mismatch: {'; '.join(detail)}{hint}")
    return directory, expected


def _check_file(path: Path, expected: str, label: str, *, mismatch_hint: str = "") -> str:
    try:
        is_file = path.is_file() and not _is_reparse_or_symlink(path)
    except (OSError, RuntimeError, ValueError) as exc:
        raise BaselineError(f"{label} cannot be accessed: {path}: {exc}") from exc
    if not is_file:
        raise BaselineError(f"{label} is missing: {path}")
    try:
        actual = _sha256(path)
    except (OSError, RuntimeError, ValueError) as exc:
        raise BaselineError(f"{label} cannot be read: {path}: {exc}") from exc
    print(f"{label}: {path} sha256={actual}")
    if actual != expected:
        raise BaselineMismatch(
            f"{label} hash mismatch: {path}\n  expected recorded sha256={expected}\n  actual sha256={actual}{mismatch_hint}"
        )
    return actual


def verify_baseline(
    *,
    repository_root: Path = REPOSITORY_ROOT,
    baseline_path: Path = BASELINE_PATH,
    hermes_home: Path | None = None,
    check_live: bool = False,
    require_repository_match: bool = False,
) -> None:
    baseline = _load_baseline(baseline_path)
    sources = baseline.get("sources")
    workflows = baseline.get("workflows")
    packages = baseline.get("packages", {})
    if not isinstance(sources, dict) or not isinstance(workflows, dict) or not isinstance(packages, dict):
        raise BaselineError("recorded baseline must contain sources, workflows, and packages objects")
    repository_root = _resolve_path(repository_root, "repository root")
    for name, entry in sources.items():
        label = f"repository {name}"
        if not isinstance(entry, dict):
            raise BaselineError(f"{label} is not an object in the recorded baseline")
        relative = _relative_path(entry.get("repository_path"), label)
        expected = _recorded_hash(entry, label)
        path = _confined_path(repository_root, relative, label, "the repository root")
        try:
            _check_file(path, expected, label, mismatch_hint=_REPOSITORY_HASH_HINT)
        except BaselineMismatch as exc:
            if require_repository_match:
                raise
            print(f"{label} drift: {exc}")
    for name, entry in workflows.items():
        label = f"repository workflow {name}"
        if not isinstance(entry, dict):
            raise BaselineError(f"{label} is not an object in the recorded baseline")
        relative = _relative_path(entry.get("repository_path"), label)
        expected = _recorded_hash(entry, label)
        _check_file(_confined_path(repository_root, relative, label, "the repository root"), expected, label,
                    mismatch_hint=_REPOSITORY_HASH_HINT)
    for name, entry in packages.items():
        try:
            directory, expected = _validate_package(repository_root, name, entry)
        except BaselineMismatch as exc:
            if require_repository_match:
                raise
            print(f"repository package {name} drift: {exc}")
            continue
        for relative, value in expected.items():
            print(f"repository package {name}/{relative}: {directory / relative} sha256={value}")
    if not check_live:
        print("live sources: skipped (pass --check-live to compare installed files)")
        return
    live_root = _resolve_path(hermes_home or _default_hermes_home(), "Hermes home")
    for name, entry in sources.items():
        label = f"live {name}"
        if not isinstance(entry, dict):
            raise BaselineError(f"{label} is not an object in the recorded baseline")
        relative = _relative_path(entry.get("live_path_relative_to_hermes_home"), label)
        expected = _recorded_hash(entry, f"repository {name}")
        _check_file(_confined_path(live_root, relative, label, "the Hermes home"), expected, label)
    print(f"live sources: verified against {live_root}")


def refresh_baseline(
    *,
    repository_root: Path = REPOSITORY_ROOT,
    baseline_path: Path = BASELINE_PATH,
    captured_at: str | None = None,
) -> dict[str, Any]:
    """Rebuild package membership and refresh all recorded hashes from bytes."""
    import time as _time

    current = _load_baseline(baseline_path) if baseline_path.exists() else {}
    sources = current.get("sources", {})
    workflows = current.get("workflows", {})
    packages = current.get("packages", {})
    if not isinstance(sources, dict) or not isinstance(workflows, dict) or not isinstance(packages, dict):
        raise BaselineError("baseline sources, workflows, and packages must be objects")
    repository_root = _resolve_path(repository_root, "repository root")
    # Hermes discovers backend routes only through this installed manifest.
    # Adopt the loader door during refresh, not through an out-of-band copy.
    manifest_relative = "backend/film-suite/dashboard/manifest.json"
    if (repository_root / manifest_relative).exists():
        sources = dict(sources)
        sources["dashboard_manifest"] = {
            "repository_path": manifest_relative,
            "live_path_relative_to_hermes_home": "plugins/film-suite/dashboard/manifest.json",
        }
    lazy_module_relative = "backend/film-suite/dashboard/lazy_module.py"
    if (repository_root / lazy_module_relative).exists():
        sources = dict(sources)
        sources["lazy_module"] = {
            "repository_path": lazy_module_relative,
            "live_path_relative_to_hermes_home": "plugins/film-suite/dashboard/lazy_module.py",
        }
    # Tool wiring imports this module beside __init__.py. The installer copies
    # explicit baseline sources, not arbitrary files at the plugin root.
    agent_tools_relative = "backend/film-suite/agent_tools.py"
    if (repository_root / agent_tools_relative).exists():
        sources = dict(sources)
        sources["agent_route_tools"] = {
            "repository_path": agent_tools_relative,
            "live_path_relative_to_hermes_home": "plugins/film-suite/agent_tools.py",
        }
    # Weg A1 push events: plugin_api (routes/shared/events_1.py) and the agent
    # tools (__init__.py) load this helper beside image_bridge.py/music_bridge.py.
    film_events_relative = "backend/film-suite/dashboard/film_events.py"
    if (repository_root / film_events_relative).exists():
        sources = dict(sources)
        sources["film_events"] = {
            "repository_path": film_events_relative,
            "live_path_relative_to_hermes_home": "plugins/film-suite/dashboard/film_events.py",
        }
    # The model source list (lane w5-backend) sits beside the workflow directories, not inside one, so the
    # workflow surface never copies it; GET /models/missing reads it at run time from the installed dashboard.
    model_sources_relative = "workflows/model-sources.json"
    if (repository_root / model_sources_relative).exists():
        sources = dict(sources)
        sources["model_sources"] = {
            "repository_path": model_sources_relative,
            "live_path_relative_to_hermes_home": "plugins/film-suite/dashboard/workflows/model-sources.json",
        }
    # Lane w19-g7hermes (HER-063): the plugin's skills (backend/film-suite/skills/<name>/SKILL.md, registered by
    # __init__.py with ctx.register_skill) are installed beside __init__.py; without a source entry they would not ship.
    skills_root = repository_root / "backend/film-suite/skills"
    if skills_root.is_dir():
        for skill_md in sorted(skills_root.glob("*/SKILL.md")):
            sources = dict(sources)
            sources[f"skill_{skill_md.parent.name}".replace("-", "_")] = {
                "repository_path": f"backend/film-suite/skills/{skill_md.parent.name}/SKILL.md",
                "live_path_relative_to_hermes_home": f"plugins/film-suite/skills/{skill_md.parent.name}/SKILL.md",
            }
            # Lane w41-skills: a skill's supporting files (skills/<name>/references/*) are served by Hermes from the
            # folder of the registered SKILL.md (skill_view('film-suite:<name>', 'references/<file>')); without a
            # source entry the local installer never copies them.
            references = skill_md.parent / "references"
            if references.is_dir():
                for reference in sorted(p for p in references.rglob("*") if p.is_file()):
                    relative_reference = reference.relative_to(skills_root).as_posix()
                    key = f"skill_{skill_md.parent.name}__ref_{reference.relative_to(references).with_suffix('').as_posix()}"
                    sources[key.replace("-", "_").replace("/", "__").replace(".", "_")] = {
                        "repository_path": f"backend/film-suite/skills/{relative_reference}",
                        "live_path_relative_to_hermes_home": f"plugins/film-suite/skills/{relative_reference}",
                    }
    refreshed_sources: dict[str, Any] = {}
    for name, entry in sources.items():
        if not isinstance(entry, dict):
            raise BaselineError(f"baseline source {name} is not an object")
        relative = _relative_path(entry.get("repository_path"), f"baseline source {name}")
        path = _confined_path(repository_root, relative, f"baseline source {name}", "the repository root")
        if not path.is_file():
            raise BaselineError(f"baseline source {name} is missing from the repository: {relative}")
        updated = dict(entry)
        updated["sha256"] = _sha256(path)
        refreshed_sources[name] = updated
    # Every JSON file of a workflow directory with a manifest is loaded by the backend at run time;
    # one a lane forgets to list is silently left out of the install (box and stems workflows were).
    workflows = dict(workflows)
    listed = {entry.get("repository_path") for entry in workflows.values() if isinstance(entry, dict)}
    workflow_root = repository_root / "workflows"
    if workflow_root.is_dir():
        for directory in sorted(workflow_root.iterdir()):
            if not (directory / "manifest.json").is_file():
                continue
            for file in sorted(directory.glob("*.json")):
                relative = f"workflows/{directory.name}/{file.name}"
                if relative in listed:
                    continue
                key = (directory.name + "__" + file.stem).replace("-", "_").replace(".", "_")
                while key in workflows:
                    key += "_"
                workflows[key] = {"repository_path": relative}
                listed.add(relative)
    refreshed_workflows: dict[str, Any] = {}
    for name, entry in workflows.items():
        if not isinstance(entry, dict):
            raise BaselineError(f"baseline workflow {name} is not an object")
        relative = _relative_path(entry.get("repository_path"), f"baseline workflow {name}")
        path = _confined_path(repository_root, relative, f"baseline workflow {name}", "the repository root")
        if not path.is_file():
            raise BaselineError(f"baseline workflow {name} is missing from the repository: {relative}")
        updated = dict(entry)
        updated["sha256"] = _sha256(path)
        refreshed_workflows[name] = updated
    # The area package is a new install surface. Discover it on refresh so a
    # prior baseline cannot silently leave its files outside hash coverage.
    routes_relative = "backend/film-suite/dashboard/routes"
    if (repository_root / routes_relative).exists():
        packages = dict(packages)
        packages["routes"] = {"repository_directory": routes_relative}
    # Timeline (fs-tl: document, ops, resolver) and its export (fs-tlx) are loaded by
    # path from dashboard/; without a package entry install-local would not copy them
    # and the routes would answer timeline_unavailable / export_unavailable.
    # The script document (lane script) is loaded by path from dashboard/script the same way.
    # Every Python package under dashboard/ is loaded by path the same way (voice and control
    # arrived later and were silently left out of the install), so discover them all.
    dashboard = repository_root / "backend/film-suite/dashboard"
    if dashboard.is_dir():
        for child in sorted(dashboard.iterdir()):
            if child.is_dir() and (child / "__init__.py").is_file():
                packages = dict(packages)
                packages[child.name] = {"repository_directory": f"backend/film-suite/dashboard/{child.name}"}
    refreshed_packages: dict[str, Any] = {}
    for name, entry in sorted(packages.items()):
        if not isinstance(entry, dict):
            raise BaselineError(f"baseline package {name} is not an object")
        relative = _relative_path(entry.get("repository_directory"), f"baseline package {name}")
        directory = _confined_path(repository_root, relative, f"baseline package {name}", "the repository root")
        membership = _enumerate_package(directory, f"baseline package {name}")
        refreshed_packages[name] = {"repository_directory": relative.as_posix(), "files": membership}
    baseline = {
        "schema": current.get("schema", "studio.source-baseline/1"),
        "captured_at": captured_at or _time.strftime("%Y-%m-%d", _time.gmtime()),
        "installed_plugin_id": current.get("installed_plugin_id", "film-suite"),
        "sources": refreshed_sources,
        "workflows": refreshed_workflows,
        "packages": refreshed_packages,
    }
    baseline_path.parent.mkdir(parents=True, exist_ok=True)
    baseline_path.write_text(json.dumps(baseline, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return baseline


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-live", action="store_true")
    parser.add_argument("--require-repository-match", action="store_true")
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--repository-root", type=Path, default=REPOSITORY_ROOT, help=argparse.SUPPRESS)
    parser.add_argument("--baseline", type=Path, default=BASELINE_PATH, help=argparse.SUPPRESS)
    parser.add_argument("--hermes-home", type=Path, default=None, help=argparse.SUPPRESS)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.refresh:
            refresh_baseline(repository_root=args.repository_root, baseline_path=args.baseline)
            print(f"baseline refreshed: {args.baseline}")
            return 0
        verify_baseline(repository_root=args.repository_root, baseline_path=args.baseline, hermes_home=args.hermes_home, check_live=args.check_live, require_repository_match=args.require_repository_match)
    except BaselineError as exc:
        print(f"baseline verification failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
