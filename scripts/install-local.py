#!/usr/bin/env python3
"""Crash-safe, drift-safe local installer for the film-suite plugin."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any

# Stateless migration is also used by top-level, unregistered host loaders.
import importlib.util as _migration_import
_migration_spec = _migration_import.spec_from_file_location("film_suite_legacy_migration", Path(__file__).resolve().parents[1] / "backend/film-suite/dashboard/generation/legacy_plugin_migration.py")
_migration_module = _migration_import.module_from_spec(_migration_spec)
_migration_spec.loader.exec_module(_migration_module)
state_root = _migration_module.state_root
config_bytes = _migration_module.config_bytes
LEGACY_PLUGIN_ID = _migration_module.LEGACY_ID

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
INSTALLED_PLUGIN_ID = "film-suite"
INSTALL_MANIFEST_NAME = "install-manifest.json"
BACKUP_PREFIX = "install-backup-"
# BCK-247: the install backups kept after a successful install (each holds every replaced file, about 30 MB); older
# ones are removed with their blob folders. --keep-backups N or CONTINUO_INSTALL_BACKUPS_KEPT sets another number.
DEFAULT_KEEP_BACKUPS = 5
KEEP_BACKUPS_VARIABLE = "CONTINUO_INSTALL_BACKUPS_KEPT"
_BACKUP_TX_RE = re.compile(r"\d{8}T\d{6}Z-\d+")
_MARKER_TX_RE = re.compile(r"tx-\d+-[0-9a-f]{32}")
RECOVERY_NAME = "install-recovery.json"
_SHA256_PATTERN = re.compile(r"[0-9a-fA-F]{64}")
_MAX_PACKAGE_FILES = 4096
_MAX_RELATIVE_BYTES = 512
_MAX_MARKER_BYTES = 1024 * 1024
_MAX_BACKUP_RECORD_BYTES = 4 * 1024 * 1024
OVERLAY_ENV = OVERLAY_ENV_NAME = "CONTINUO_PRIVATE_OVERLAY"
OVERLAY_LABEL_PREFIX = "overlay:"
_MAX_OVERLAY_FILES = 4096
_REPARSE_POINT = 0x400


_REPOSITORY_HASH_HINT = ("\nIf this is an existing Windows checkout, Git may have kept CRLF line endings after pulling. "
                         "Try the same commit in a fresh clone; do not refresh the baseline to hide a mismatch.")


class InstallError(RuntimeError):
    """Raised when an install/rollback precondition or transaction fails."""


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
        raise InstallError(f"cannot inspect filesystem object: {path}: {exc}") from exc
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & _REPARSE_POINT)


def _safe_relative(raw: Any, label: str, *, posix: bool = False) -> Path:
    if not isinstance(raw, str) or not raw.strip():
        raise InstallError(f"{label} has no relative path")
    if "\x00" in raw:
        raise InstallError(f"{label} contains an invalid NUL path")
    if "\\" in raw and posix:
        raise InstallError(f"{label} is not a safe relative POSIX path: {raw}")
    try:
        path = Path(raw)
    except (OSError, RuntimeError, ValueError) as exc:
        raise InstallError(f"{label} has an invalid path: {raw}") from exc
    if path.anchor or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
        raise InstallError(f"{label} is not a safe relative path: {raw}")
    for part in path.parts:
        if ":" in part:
            raise InstallError(f"{label} is not a safe relative path: {raw}")
    if len(raw.encode("utf-8")) > _MAX_RELATIVE_BYTES:
        raise InstallError(f"{label} relative path exceeds {_MAX_RELATIVE_BYTES} UTF-8 bytes")
    return path


def _recorded_hash(entry: Any, label: str) -> str:
    if not isinstance(entry, dict):
        raise InstallError(f"{label} is not an object")
    value = entry.get("sha256")
    if not isinstance(value, str) or len(value) != 64 or _SHA256_PATTERN.fullmatch(value) is None:
        raise InstallError(f"{label} has no valid recorded sha256")
    return value.lower()


def _fsync_parent(path: Path) -> None:
    try:
        descriptor = os.open(str(path), os.O_RDONLY)
    except OSError:
        return
    try:
        try:
            os.fsync(descriptor)
        except OSError:
            pass
    finally:
        os.close(descriptor)


def _flush_file(path: Path) -> None:
    with path.open("r+b") as handle:
        os.fsync(handle.fileno())


def _atomic_write_bytes(destination: Path, data: bytes) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(f".{destination.name}.tmp-{uuid.uuid4().hex}")
    descriptor: int | None = None
    try:
        descriptor = os.open(str(temporary), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            descriptor = None
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, destination)
        _fsync_parent(destination.parent)
        temporary = None
    finally:
        if descriptor is not None:
            os.close(descriptor)
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def _atomic_copy(source: Path, destination: Path) -> None:
    """Copy bytes through an exclusive, flushed same-directory temporary."""
    if _is_reparse_or_symlink(source):
        raise InstallError(f"refusing to copy a symlink/reparse source: {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(f".{destination.name}.install-{uuid.uuid4().hex}.tmp")
    descriptor: int | None = None
    try:
        descriptor = os.open(str(temporary), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with source.open("rb") as source_handle, os.fdopen(descriptor, "wb") as target_handle:
            descriptor = None
            shutil.copyfileobj(source_handle, target_handle, length=1024 * 1024)
            target_handle.flush()
            os.fsync(target_handle.fileno())
        os.replace(temporary, destination)
        _fsync_parent(destination.parent)
        temporary = None
    finally:
        if descriptor is not None:
            os.close(descriptor)
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def _exclusive_copy(source: Path, destination: Path) -> None:
    """Create a private backup blob with O_EXCL and durable bytes."""
    if _is_reparse_or_symlink(source):
        raise InstallError(f"refusing to back up a symlink/reparse source: {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor: int | None = None
    created = False
    complete = False
    try:
        descriptor = os.open(str(destination), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        created = True
        with source.open("rb") as source_handle, os.fdopen(descriptor, "wb") as target_handle:
            descriptor = None
            shutil.copyfileobj(source_handle, target_handle, length=1024 * 1024)
            target_handle.flush()
            os.fsync(target_handle.fileno())
        _fsync_parent(destination.parent)
        complete = True
    finally:
        if descriptor is not None:
            os.close(descriptor)
        # Only remove a blob THIS call created. An O_EXCL collision raises before
        # `created` is set, so a pre-existing foreign file is never unlinked.
        if created and not complete:
            try:
                destination.unlink()
            except FileNotFoundError:
                pass


def _atomic_json(destination: Path, value: dict[str, Any]) -> bytes:
    data = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    _atomic_write_bytes(destination, data)
    return data


def _sha256_dir(directory: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        if not path.is_file() or _ignored_runtime_path(path):
            continue
        relative = path.relative_to(directory).as_posix()
        digest.update(relative.encode("utf-8"))
        digest.update(b"\x00")
        digest.update(_sha256(path).encode("ascii"))
        digest.update(b"\x00")
    return digest.hexdigest()


def _ignored_runtime_path(path: Path) -> bool:
    return "__pycache__" in path.parts or path.suffix.lower() in {".pyc", ".pyo", ".pyd"}


def _enumerate_package_files(directory: Path, label: str) -> dict[str, str]:
    """Return the sorted, regular-file membership of a package directory."""
    try:
        if not directory.is_dir() or _is_reparse_or_symlink(directory):
            raise InstallError(f"{label} is not a regular non-reparse directory: {directory}")
    except OSError as exc:
        raise InstallError(f"{label} cannot be accessed: {directory}: {exc}") from exc
    members: dict[str, str] = {}
    for current, dirs, files in os.walk(directory, topdown=True, followlinks=False):
        current_path = Path(current)
        kept_dirs: list[str] = []
        for name in sorted(dirs):
            child = current_path / name
            if name == "__pycache__":
                continue
            if _is_reparse_or_symlink(child):
                raise InstallError(f"{label} contains a symlink/reparse directory: {child}")
            if not child.is_dir():
                raise InstallError(f"{label} contains a non-directory entry: {child}")
            kept_dirs.append(name)
        dirs[:] = kept_dirs
        for name in sorted(files):
            path = current_path / name
            if _ignored_runtime_path(path):
                continue
            if _is_reparse_or_symlink(path) or not path.is_file():
                raise InstallError(f"{label} contains a non-regular file: {path}")
            relative = path.relative_to(directory).as_posix()
            _safe_relative(relative, f"{label} member", posix=True)
            members[relative] = _sha256(path)
            if len(members) > _MAX_PACKAGE_FILES:
                raise InstallError(f"{label} contains more than {_MAX_PACKAGE_FILES} source files")
    return dict(sorted(members.items()))


def _validate_package_entry(repository_root: Path, name: str, entry: Any) -> tuple[Path, dict[str, str]]:
    label = f"package {name}"
    if not isinstance(entry, dict):
        raise InstallError(f"{label} is not an object")
    directory_relative = _safe_relative(entry.get("repository_directory"), label)
    raw_files = entry.get("files")
    if not isinstance(raw_files, dict) or len(raw_files) > _MAX_PACKAGE_FILES:
        raise InstallError(f"{label} files must be an object with at most {_MAX_PACKAGE_FILES} members")
    expected: dict[str, str] = {}
    for raw_relative, raw_hash in raw_files.items():
        relative = _safe_relative(raw_relative, f"{label} member", posix=True).as_posix()
        if relative != raw_relative:
            raise InstallError(f"{label} member is not a normalized POSIX path: {raw_relative}")
        if not isinstance(raw_hash, str) or _SHA256_PATTERN.fullmatch(raw_hash) is None:
            raise InstallError(f"{label} member {raw_relative} has no valid recorded sha256")
        expected[relative] = raw_hash.lower()
    if list(raw_files) != sorted(raw_files):
        raise InstallError(f"{label} files are not sorted")
    directory = repository_root / directory_relative
    try:
        resolved_root = repository_root.resolve()
        resolved = directory.resolve()
        resolved.relative_to(resolved_root)
    except (OSError, RuntimeError, ValueError) as exc:
        raise InstallError(f"{label} repository directory escapes the repository root") from exc
    actual = _enumerate_package_files(resolved, label)
    if actual != expected:
        missing = sorted(set(expected) - set(actual))
        extra = sorted(set(actual) - set(expected))
        changed = sorted(name for name in set(actual) & set(expected) if actual[name] != expected[name])
        detail = []
        if missing:
            detail.append(f"missing={missing[:3]}")
        if extra:
            detail.append(f"extra={extra[:3]}")
        if changed:
            detail.append(f"hash_mismatch={changed[:3]}")
        hint = _REPOSITORY_HASH_HINT if changed else ""
        raise InstallError(f"{label} membership mismatch: {'; '.join(detail)}{hint}")
    return resolved, expected


def _hermes_home() -> Path:
    configured = os.environ.get("HERMES_HOME")
    if configured and configured.strip():
        return Path(configured).expanduser()
    local_app_data = os.environ.get("LOCALAPPDATA")
    base = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
    return base / "hermes"


def _confined_live_path(hermes_home: Path, relative: str | Path, label: str = "live path") -> Path:
    """Resolve a live relative path while rejecting traversal and reparse binds."""
    rel = _safe_relative(relative.as_posix() if isinstance(relative, Path) else relative, label)
    try:
        root = Path(hermes_home).expanduser().resolve()
        candidate = root / rel
        # Inspect every existing component before returning authority.
        current = root
        for component in rel.parts:
            current = current / component
            if current.exists() and _is_reparse_or_symlink(current):
                raise InstallError(f"{label} contains a symlink/reparse component: {current}")
        resolved = candidate.resolve(strict=False)
        resolved.relative_to(root)
    except InstallError:
        raise
    except (OSError, RuntimeError, ValueError) as exc:
        raise InstallError(f"{label} cannot be confined: {relative}: {exc}") from exc
    return resolved


def _relative_live_path(hermes_home: Path, path: Path, label: str) -> str:
    try:
        relative = path.resolve(strict=False).relative_to(Path(hermes_home).resolve()).as_posix()
    except (OSError, RuntimeError, ValueError) as exc:
        raise InstallError(f"{label} is outside Hermes home: {path}") from exc
    _safe_relative(relative, label)
    return relative


def _git_head(repository_root: Path) -> str | None:
    try:
        result = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=str(repository_root), capture_output=True, text=True, timeout=15
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    value = result.stdout.strip()
    return value if value else None


def _git_dirty(repository_root: Path) -> bool:
    try:
        result = subprocess.run(
            ["git", "status", "--porcelain"], cwd=str(repository_root), capture_output=True, text=True, timeout=15
        )
    except (OSError, subprocess.SubprocessError):
        return True
    return bool(result.stdout.strip())


def _load_baseline(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise InstallError(f"recorded baseline is missing: {path}") from exc
    except (OSError, RuntimeError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InstallError(f"recorded baseline is unreadable: {path}: {exc}") from exc
    if not isinstance(value, dict):
        raise InstallError(f"recorded baseline must contain a JSON object: {path}")
    return value


def _confined_repository_path(root: Path, relative: Path, label: str) -> Path:
    try:
        root_resolved = root.resolve()
        path = (root_resolved / relative).resolve()
        path.relative_to(root_resolved)
    except (OSError, RuntimeError, ValueError) as exc:
        raise InstallError(f"{label} escapes the repository root: {relative}") from exc
    if _is_reparse_or_symlink(path):
        raise InstallError(f"{label} is a symlink/reparse path: {path}")
    return path


def _require_dashboard_manifest(repository_root: Path, sources: dict[str, Any]) -> None:
    """The host discovery door is mandatory even with an existing install manifest."""
    relative = "backend/film-suite/dashboard/manifest.json"
    if (repository_root / relative).exists():
        entry = sources.get("dashboard_manifest")
        if (not isinstance(entry, dict) or entry.get("repository_path") != relative
                or entry.get("live_path_relative_to_hermes_home") != "plugins/film-suite/dashboard/manifest.json"):
            raise InstallError("dashboard manifest is missing from the recorded baseline; refresh it before install")


def _require_routes_package(repository_root: Path, packages: dict[str, Any]) -> None:
    """Never install the thin API without its membership-pinned route area files."""
    relative = "backend/film-suite/dashboard/routes"
    if (repository_root / relative).exists():
        entry = packages.get("routes")
        if not isinstance(entry, dict) or entry.get("repository_directory") != relative:
            raise InstallError("routes package is missing from the recorded baseline; refresh it before install")
    # Any other Python package under dashboard/ is loaded by path too; installing without it
    # leaves the plugin unable to import (dashboard/voice was missing in install83).
    dashboard = repository_root / "backend/film-suite/dashboard"
    if dashboard.is_dir():
        for child in sorted(dashboard.iterdir()):
            if child.is_dir() and (child / "__init__.py").is_file():
                entry = packages.get(child.name)
                expected = f"backend/film-suite/dashboard/{child.name}"
                if not isinstance(entry, dict) or entry.get("repository_directory") != expected:
                    raise InstallError(f"dashboard package {child.name} is missing from the recorded baseline; refresh it before install")


def _check_repository_matches_baseline(repository_root: Path, baseline_path: Path) -> None:
    baseline = _load_baseline(baseline_path)
    sources = baseline.get("sources")
    workflows = baseline.get("workflows")
    packages = baseline.get("packages", {})
    if not isinstance(sources, dict) or not isinstance(workflows, dict) or not isinstance(packages, dict):
        raise InstallError("recorded baseline must contain sources, workflows, and packages objects")
    _require_dashboard_manifest(repository_root, sources)
    _require_routes_package(repository_root, packages)
    entries = {**{f"source {name}": entry for name, entry in sources.items()}, **{f"workflow {name}": entry for name, entry in workflows.items()}}
    for label, entry in entries.items():
        if not isinstance(entry, dict):
            raise InstallError(f"{label} is not an object")
        relative = _safe_relative(entry.get("repository_path"), label)
        expected = _recorded_hash(entry, label)
        path = _confined_repository_path(repository_root, relative, label)
        if not path.is_file():
            raise InstallError(f"repository {label} is missing: {relative}")
        actual = _sha256(path)
        if actual != expected:
            raise InstallError(
                f"repository {label} hash mismatch: {relative}\n"
                f"  expected recorded sha256={expected}\n  actual sha256={actual}{_REPOSITORY_HASH_HINT}"
            )
    for name, entry in packages.items():
        _validate_package_entry(repository_root, name, entry)


def _live_path(hermes_home: Path, entry: dict[str, Any], label: str) -> Path:
    return _confined_live_path(hermes_home, entry.get("live_path_relative_to_hermes_home"), f"live {label}")


def _check_live_not_drifted(hermes_home: Path, entry: dict[str, Any], label: str, installed_manifest: dict[str, Any] | None) -> None:
    live = _live_path(hermes_home, entry, label)
    if not live.exists():
        return
    if live.is_dir():
        raise InstallError(f"live {label} is a directory, expected a file")
    expected = _recorded_hash(entry, label)
    actual = _sha256(live)
    if actual == expected:
        return
    if installed_manifest:
        recorded = installed_manifest.get("files", {}).get(label)
        if isinstance(recorded, str) and recorded.lower() == actual:
            return
    raise InstallError(
        f"live {label} drifted from the recorded baseline: {live}\n"
        f"  expected sha256={expected}\n  actual sha256={actual}\n"
        "Refusing to overwrite an unexpected live change."
    )


def _installed_manifest(hermes_home: Path) -> dict[str, Any] | None:
    path = _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/{INSTALL_MANIFEST_NAME}", "install manifest")
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    return value if isinstance(value, dict) else None


def _manifest_payload(
    head: str | None,
    installed: dict[str, str],
    packages: dict[str, dict[str, Any]],
    *,
    installed_at: str,
    rolled_back_from: str | None = None,
    rolled_back_from_commit: str | None = None,
) -> dict[str, Any]:
    value: dict[str, Any] = {
        "schema": "studio.local-install/2",
        "source_commit": head,
        "installed_at": installed_at,
        "plugin_id": INSTALLED_PLUGIN_ID,
        "files": dict(sorted(installed.items())),
        "packages": {
            name: {
                "repository_directory": entry["repository_directory"],
                "owned_files": dict(sorted(entry["owned_files"].items())),
            }
            for name, entry in sorted(packages.items())
        },
    }
    if rolled_back_from is not None:
        value["rolled_back_from"] = rolled_back_from
        # BCK-248: the commit that was live before the rollback; source_commit names the one it went back to.
        value["rolled_back_from_commit"] = rolled_back_from_commit
    return value


def _write_install_manifest(
    hermes_home: Path,
    head: str,
    installed: dict[str, str],
    *,
    packages: dict[str, dict[str, Any]] | None = None,
    installed_at: str | None = None,
    rolled_back_from: str | None = None,
) -> None:
    manifest_path = _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/{INSTALL_MANIFEST_NAME}", "install manifest")
    payload = _manifest_payload(
        head,
        installed,
        packages or {},
        installed_at=installed_at or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        rolled_back_from=rolled_back_from,
    )
    _atomic_json(manifest_path, payload)


def _backup_dir(hermes_home: Path) -> Path:
    return _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/backups", "backup directory")


def _record_backup(
    hermes_home: Path,
    before: dict[str, Path],
    head: str,
    *,
    package_surfaces: dict[str, dict[str, Any]] | None = None,
    previous_source_commit: str | None = None,
) -> Path:
    """Create a bounded, durable backup record with only Hermes-relative paths.

    ``source_commit`` is the commit this install brings; ``previous_source_commit`` the one the backed-up files came
    from (the install manifest before it), which is what a rollback to this record restores (BCK-248)."""
    backup_dir = _backup_dir(hermes_home)
    backup_dir.mkdir(parents=True, exist_ok=True)
    tx_name = f"{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}-{time.time_ns()}"
    tx_dir = _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/backups/{tx_name}", "backup transaction directory")
    tx_dir.mkdir(parents=True, exist_ok=True)
    record: dict[str, Any] = {
        "schema": "studio.install-backup/1",
        "created_at": tx_name,
        "source_commit": head,
        "previous_source_commit": previous_source_commit,
        "previous_manifest": _installed_manifest(hermes_home),
        "files": {},
        "package_surfaces": package_surfaces or {},
        "blob_dir": _relative_live_path(hermes_home, tx_dir, "backup blob directory"),
    }
    for label, live_path in sorted(before.items()):
        live = _confined_live_path(hermes_home, _relative_live_path(hermes_home, live_path, label), label)
        safe_label = re.sub(r"[^A-Za-z0-9_.-]+", "-", label)
        if live.is_dir():
            for file_path in sorted(live.rglob("*")):
                if not file_path.is_file() or _is_reparse_or_symlink(file_path):
                    continue
                relative = file_path.relative_to(live).as_posix()
                blob = _confined_live_path(
                    hermes_home,
                    f"plugins/{INSTALLED_PLUGIN_ID}/backups/{tx_name}/{safe_label}-{relative.replace('/', '-')}.bak",
                    "backup blob",
                )
                blob.parent.mkdir(parents=True, exist_ok=True)
                _exclusive_copy(file_path, blob)
                _flush_file(blob)
                _fsync_parent(blob.parent)
                record["files"][f"{label}:{relative}"] = {
                    "path": _relative_live_path(hermes_home, file_path, "backup live path"),
                    "blob": _relative_live_path(hermes_home, blob, "backup blob path"),
                    "sha256": _sha256(blob),
                    "surface_kind": "directory",
                }
            record["files"][f"{label}__dir"] = {
                "path": _relative_live_path(hermes_home, live, "backup directory root"),
                "blob": None,
                "sha256": None,
                "surface_kind": "directory_root",
            }
        elif live.exists():
            blob = _confined_live_path(
                hermes_home,
                f"plugins/{INSTALLED_PLUGIN_ID}/backups/{tx_name}/{safe_label}.bak",
                "backup blob",
            )
            blob.parent.mkdir(parents=True, exist_ok=True)
            _exclusive_copy(live, blob)
            _flush_file(blob)
            _fsync_parent(blob.parent)
            record["files"][label] = {
                "path": _relative_live_path(hermes_home, live, "backup live path"),
                "blob": _relative_live_path(hermes_home, blob, "backup blob path"),
                "sha256": _sha256(blob),
                "surface_kind": "file",
            }
        else:
            # Missing workflow roots are directory surfaces; package roots are
            # never swept during restore.
            kind = "directory_root" if label.startswith(("workflow:", "package:")) else "file"
            record["files"][label] = {
                "path": _relative_live_path(hermes_home, live, "backup live path"),
                "blob": None,
                "sha256": None,
                "surface_kind": kind,
                "previous_present": False,
            }
    record_path = _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/backups/{BACKUP_PREFIX}{tx_name}.json", "backup record")
    data = (json.dumps(record, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if len(data) > _MAX_BACKUP_RECORD_BYTES:
        raise InstallError("backup record exceeds 4 MiB")
    _atomic_write_bytes(record_path, data)
    return record_path


def _recovery_path(hermes_home: Path) -> Path:
    return _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/backups/{RECOVERY_NAME}", "install recovery marker")


def _marker_hash(value: Any, label: str, *, allow_none: bool = False) -> str | None:
    if allow_none and value is None:
        return None
    if not isinstance(value, str) or _SHA256_PATTERN.fullmatch(value) is None:
        raise InstallError(f"recovery marker has invalid {label} hash")
    return value.lower()


def _validate_marker(hermes_home: Path, marker_path: Path) -> dict[str, Any]:
    try:
        if marker_path.stat().st_size > _MAX_MARKER_BYTES:
            raise InstallError("recovery marker is oversize")
        marker = json.loads(marker_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise InstallError("recovery marker is missing")
    except InstallError:
        raise
    except (OSError, RuntimeError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InstallError(f"recovery marker is corrupt: {exc}") from exc
    if not isinstance(marker, dict) or marker.get("schema") != "studio.install-recovery/1":
        raise InstallError("recovery marker is corrupt: unknown schema")
    phase = marker.get("phase")
    if phase not in {"applying", "rolling_back", "committed"}:
        raise InstallError(f"recovery marker has unknown phase: {phase}")
    if not isinstance(marker.get("tx_id"), str) or not marker["tx_id"] or len(marker["tx_id"]) > 128:
        raise InstallError("recovery marker is corrupt: invalid transaction id")
    if not isinstance(marker.get("source_commit"), str) or len(marker["source_commit"]) > 256:
        raise InstallError("recovery marker is corrupt: invalid source commit")
    _marker_hash(marker.get("previous_manifest_sha256"), "previous manifest", allow_none=True)
    _marker_hash(marker.get("new_manifest_sha256"), "new manifest")
    entries = marker.get("entries")
    if not isinstance(entries, list) or len(entries) > 8192:
        raise InstallError("recovery marker is corrupt: invalid entries")
    completed = marker.get("completed_steps")
    if not isinstance(completed, int) or isinstance(completed, bool) or completed < 0 or completed > len(entries):
        raise InstallError("recovery marker is corrupt: invalid completed_steps")
    seen: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise InstallError("recovery marker is corrupt: entry is not an object")
        label = entry.get("label")
        if not isinstance(label, str) or not label or label in seen:
            raise InstallError("recovery marker is corrupt: duplicate/invalid label")
        seen.add(label)
        live_relative = _safe_relative(entry.get("live_relative"), f"recovery live path {label}")
        backup_raw = entry.get("backup_relative")
        if backup_raw is not None:
            backup_relative = _safe_relative(backup_raw, f"recovery backup path {label}")
            if not backup_relative.as_posix().startswith(f"plugins/{INSTALLED_PLUGIN_ID}/backups/"):
                raise InstallError(f"recovery backup path {label} is outside the backup directory")
        previous_present = entry.get("previous_present")
        if not isinstance(previous_present, bool):
            raise InstallError("recovery marker is corrupt: previous_present is not boolean")
        previous_hash = _marker_hash(entry.get("previous_sha256"), f"previous {label}", allow_none=True)
        new_hash = _marker_hash(entry.get("new_sha256"), f"new {label}", allow_none=True)
        if previous_present != (previous_hash is not None):
            raise InstallError(f"recovery marker hash/presence mismatch for {label}")
        if previous_present:
            if backup_raw is None:
                raise InstallError(f"recovery marker missing blob for {label}")
            blob = _confined_live_path(hermes_home, backup_raw, f"recovery blob {label}")
            if not blob.is_file():
                raise InstallError(f"recovery missing blob for {label}: {backup_raw}")
            if _sha256(blob) != previous_hash:
                raise InstallError(f"recovery blob hash mismatch for {label}")
        # Validate confinement even for a not-yet-created live path.
        _confined_live_path(hermes_home, live_relative, f"recovery live path {label}")
    return marker


def _remove_recovery(hermes_home: Path) -> None:
    marker = _recovery_path(hermes_home)
    try:
        marker.unlink()
        _fsync_parent(marker.parent)
    except FileNotFoundError:
        return


def _replay_recovery(hermes_home: Path) -> None:
    marker_path = _recovery_path(hermes_home)
    if not marker_path.exists():
        return
    marker = _validate_marker(hermes_home, marker_path)
    phase = marker["phase"]
    if phase == "committed":
        _remove_recovery(hermes_home)
        return
    # Reverse order is important: a package prune/copy can be interrupted after
    # earlier files have already become visible.
    for entry in reversed(marker["entries"]):
        live = _confined_live_path(hermes_home, entry["live_relative"], f"recovery live path {entry['label']}")
        previous_present = entry["previous_present"]
        new_hash = entry.get("new_sha256")
        if previous_present:
            if live.exists() and live.is_file():
                current_hash = _sha256(live)
                previous_hash = entry["previous_sha256"]
                if current_hash == previous_hash:
                    continue
                if new_hash is None or current_hash != new_hash:
                    raise InstallError(f"recovery live hash mismatch for {entry['label']}; refusing to overwrite drift")
            blob = _confined_live_path(hermes_home, entry["backup_relative"], f"recovery blob {entry['label']}")
            _atomic_copy(blob, live)
        elif live.exists():
            if live.is_dir():
                raise InstallError(f"recovery target is a directory for {entry['label']}")
            if new_hash is not None and _sha256(live) != new_hash:
                raise InstallError(f"recovery new-file hash mismatch for {entry['label']}; refusing to delete drift")
            live.unlink()
            _fsync_parent(live.parent)
    _remove_recovery(hermes_home)


def _update_marker(hermes_home: Path, marker: dict[str, Any], *, phase: str | None = None, completed_steps: int | None = None) -> None:
    updated = dict(marker)
    if phase is not None:
        updated["phase"] = phase
    if completed_steps is not None:
        updated["completed_steps"] = completed_steps
    path = _recovery_path(hermes_home)
    data = (json.dumps(updated, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if len(data) > _MAX_MARKER_BYTES:
        raise InstallError("recovery marker is oversize")
    _atomic_write_bytes(path, data)
    marker.clear()
    marker.update(updated)


def _manifest_packages(manifest: dict[str, Any] | None) -> dict[str, dict[str, str]]:
    if not manifest or manifest.get("schema") != "studio.local-install/2":
        return {}
    raw = manifest.get("packages")
    if not isinstance(raw, dict):
        return {}
    result: dict[str, dict[str, str]] = {}
    for name, entry in raw.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("owned_files"), dict):
            continue
        owned: dict[str, str] = {}
        for raw_relative, value in entry["owned_files"].items():
            relative = _safe_relative(raw_relative, f"installed package {name}", posix=True).as_posix()
            if not isinstance(value, str) or _SHA256_PATTERN.fullmatch(value) is None:
                raise InstallError(f"installed package {name} has invalid owned hash")
            owned[relative] = value.lower()
        result[name] = dict(sorted(owned.items()))
    return result


def _package_live_root(home: Path, package_source: Path, label: str) -> Path:
    return _confined_live_path(
        home,
        f"plugins/{INSTALLED_PLUGIN_ID}/dashboard/{package_source.name}",
        f"live {label} package",
    )


def _package_drift(
    home: Path,
    package_name: str,
    source_dir: Path,
    expected: dict[str, str],
    previous_owned: dict[str, str],
    *,
    dry_run: bool,
    drift: list[str],
    accept_live_drift: bool,
    previous_overlay: dict[str, str] | None = None,
) -> None:
    destination = _package_live_root(home, source_dir, f"package {package_name}")
    if not destination.exists():
        return
    if not destination.is_dir() or _is_reparse_or_symlink(destination):
        raise InstallError(f"live package {package_name} is not a regular directory")
    actual = _enumerate_package_files(destination, f"live package {package_name}")
    overlaid = previous_overlay or {}
    plugin_relative_root = f"dashboard/{source_dir.name}/"
    messages: list[str] = []
    for relative, actual_hash in sorted(actual.items()):
        if overlaid.get(plugin_relative_root + relative) == actual_hash:
            # Written by the private overlay of the last install and unchanged since.
            continue
        if relative in previous_owned:
            if actual_hash != previous_owned[relative]:
                messages.append(f"live package {package_name}/{relative} drifted from the install manifest")
        elif relative in expected:
            if actual_hash != expected[relative]:
                messages.append(f"live package {package_name}/{relative} drifted from the baseline")
        else:
            messages.append(f"live package {package_name}/{relative} is unknown drift")
    for message in messages:
        if dry_run or accept_live_drift:
            drift.append(message)
        else:
            raise InstallError(message + "; refusing to overwrite or delete it")


# --- Private overlay ---------------------------------------------------------
# A maintainer can keep files that are not part of the public source (for
# example the full Image Builder catalog and its thumbnails) in a folder outside
# the repository. The folder mirrors the installed plugin tree
# (``plugins/film-suite/``); its files are copied over the installed tree after
# the normal install and recorded in the install manifest as ``overlay:<path>``.
# An overlay may only write inside a package directory the install owns
# (``dashboard/<package>/``); anything else is refused. There is no default
# folder: it is given with --overlay or the CONTINUO_PRIVATE_OVERLAY variable.


def _overlay_dir(raw: str | Path | None) -> Path | None:
    if raw is None:
        configured = os.environ.get(OVERLAY_ENV_NAME)
        raw = configured if configured and configured.strip() else None
    if raw is None:
        return None
    directory = Path(raw).expanduser()
    if not directory.is_dir() or _is_reparse_or_symlink(directory):
        raise InstallError(f"overlay is not a regular directory: {directory}")
    return directory.resolve()


def _overlay_members(directory: Path) -> dict[str, Path]:
    """Plugin-relative POSIX path -> source file for every regular file of the overlay."""
    members: dict[str, Path] = {}
    for current, dirs, files in os.walk(directory, topdown=True, followlinks=False):
        current_path = Path(current)
        kept: list[str] = []
        for name in sorted(dirs):
            child = current_path / name
            if _is_reparse_or_symlink(child):
                raise InstallError(f"overlay contains a symlink/reparse directory: {child}")
            if name != "__pycache__":
                kept.append(name)
        dirs[:] = kept
        for name in sorted(files):
            path = current_path / name
            if _ignored_runtime_path(path):
                continue
            if _is_reparse_or_symlink(path) or not path.is_file():
                raise InstallError(f"overlay contains a non-regular file: {path}")
            relative = path.relative_to(directory).as_posix()
            _safe_relative(relative, "overlay member", posix=True)
            members[relative] = path
            if len(members) > _MAX_OVERLAY_FILES:
                raise InstallError(f"overlay contains more than {_MAX_OVERLAY_FILES} files")
    return dict(sorted(members.items()))


def _overlay_destination(home: Path, relative: str, package_dirs: set[str]) -> Path:
    """The live path of one overlay member; refuses anything outside an owned package directory."""
    rel = _safe_relative(relative, f"overlay member {relative}", posix=True)
    parts = rel.parts
    if len(parts) < 3 or parts[0] != "dashboard" or parts[1] not in package_dirs:
        raise InstallError(
            f"overlay member {relative} is outside the plugin's package directories "
            f"(allowed: dashboard/<package>/...); refusing it"
        )
    plugin_root = _confined_live_path(home, f"plugins/{INSTALLED_PLUGIN_ID}", "plugin root")
    destination = _confined_live_path(home, f"plugins/{INSTALLED_PLUGIN_ID}/{rel.as_posix()}", f"overlay member {relative}")
    try:
        destination.relative_to(plugin_root)
    except ValueError as exc:
        raise InstallError(f"overlay member {relative} resolves outside the plugin tree") from exc
    return destination


def _previous_overlay(manifest: dict[str, Any] | None) -> dict[str, str]:
    """Plugin-relative path -> sha256 of every overlay file the last install recorded."""
    if not manifest or not isinstance(manifest.get("files"), dict):
        return {}
    result: dict[str, str] = {}
    for label, value in manifest["files"].items():
        if not isinstance(label, str) or not label.startswith(OVERLAY_LABEL_PREFIX):
            continue
        relative = _safe_relative(label[len(OVERLAY_LABEL_PREFIX):], f"installed {label}", posix=True).as_posix()
        if not isinstance(value, str) or _SHA256_PATTERN.fullmatch(value) is None:
            raise InstallError(f"installed {label} has an invalid hash")
        result[relative] = value.lower()
    return result


def _overlay_plan(
    home: Path,
    overlay: Path | None,
    package_dirs: set[str],
    previous: dict[str, str],
    written: set[Path],
) -> list[dict[str, Any]]:
    """Copy items for the overlay, then prune items for overlay files of the last install the new one drops."""
    plan: list[dict[str, Any]] = []
    current: set[str] = set()
    if overlay is not None:
        for relative, source in _overlay_members(overlay).items():
            destination = _overlay_destination(home, relative, package_dirs)
            current.add(relative)
            plan.append({"kind": "overlay", "label": OVERLAY_LABEL_PREFIX + relative, "source": source,
                         "destination": destination, "source_sha256": _sha256(source)})
    for relative, recorded in sorted(previous.items()):
        if relative in current:
            continue
        destination = _confined_live_path(home, f"plugins/{INSTALLED_PLUGIN_ID}/{relative}", f"previous overlay {relative}")
        if destination in written or not destination.is_file():
            continue  # a package file of the public install takes that place again, or it is already gone
        if _sha256(destination) != recorded:
            raise InstallError(f"previous overlay file changed since the last install: {destination}; refusing to remove it")
        plan.append({"kind": "overlay_prune", "label": "overlay-prune:" + relative, "source": destination,
                     "destination": destination, "source_sha256": recorded})
    return plan


def _check_directory_surface_drift(
    home: Path,
    plugin_id: str,
    directory_entries: dict[str, Any],
    repository_root: Path,
    installed_manifest: dict[str, Any] | None,
    dry_run: bool,
    drift: list[str],
    accept_live_drift: bool,
    *,
    section_label: str,
    destination_subdir: Path,
) -> None:
    dirs: set[Path] = set()
    for label, entry in directory_entries.items():
        if not isinstance(entry, dict):
            continue
        relative = _safe_relative(entry.get("repository_path"), f"{section_label} {label}")
        source = _confined_repository_path(repository_root, relative, f"{section_label} {label}")
        dirs.add(source.parent)
    for source_dir in sorted(dirs):
        destination_dir = _confined_live_path(
            home,
            f"plugins/{plugin_id}/dashboard/{destination_subdir.as_posix()}/{source_dir.name}",
            f"live {section_label} {source_dir.name}",
        )
        if not destination_dir.is_dir():
            continue
        if installed_manifest:
            recorded_dir = installed_manifest.get("files", {}).get(f"{section_label}:{source_dir.name}")
            if isinstance(recorded_dir, str) and recorded_dir:
                if recorded_dir.lower() == _sha256_dir(destination_dir):
                    continue
                message = f"live {section_label} {source_dir.name} drifted from the last installed manifest: {destination_dir}"
                if dry_run or accept_live_drift:
                    drift.append(message)
                    continue
                raise InstallError(message + "; refusing to overwrite an unexpected live change")
        for label, entry in directory_entries.items():
            if not isinstance(entry, dict):
                continue
            relative = _safe_relative(entry.get("repository_path"), f"{section_label} {label}")
            source = _confined_repository_path(repository_root, relative, f"{section_label} {label}")
            if source.parent != source_dir:
                continue
            destination = _confined_live_path(home, _relative_live_path(home, destination_dir / source.name, label), f"live {section_label} {label}")
            if not destination.exists():
                continue
            expected = _recorded_hash(entry, f"{section_label} {label}")
            actual = _sha256(destination)
            if actual == expected:
                continue
            message = f"live {section_label} {label} drifted from the recorded baseline: {destination}"
            if dry_run or accept_live_drift:
                drift.append(message)
            else:
                raise InstallError(message)


def _delete_owned_package_files(home: Path, source_dir: Path, previous: dict[str, str], current: dict[str, str], marker: dict[str, Any]) -> None:
    destination = _package_live_root(home, source_dir, f"package {source_dir.name}")
    for relative in sorted(set(previous) - set(current)):
        live = _confined_live_path(home, _relative_live_path(home, destination / relative, "package prune"), "package prune")
        if not live.exists():
            continue
        if live.is_dir() or _is_reparse_or_symlink(live):
            raise InstallError(f"package prune target is not a regular file: {live}")
        if _sha256(live) != previous[relative]:
            raise InstallError(f"package prune target drifted: {live}")
        live.unlink()
        _fsync_parent(live.parent)
        # The marker entry already describes this delete; this helper only
        # exists to keep the operation visibly separate from copy publication.


def _build_marker_entries(
    home: Path,
    plan: list[dict[str, Any]],
    previous_packages: dict[str, dict[str, str]],
    manifest_path: Path,
    previous_manifest_hash: str | None,
    new_manifest_hash: str,
    tx_name: str,
) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    blob_index = 0

    def add(label: str, live: Path, new_hash: str | None) -> None:
        nonlocal blob_index
        relative_live = _relative_live_path(home, live, label)
        previous_present = live.exists()
        previous_hash = None
        backup_relative = None
        if previous_present:
            if live.is_dir() or _is_reparse_or_symlink(live):
                raise InstallError(f"live target is not a regular file: {live}")
            previous_hash = _sha256(live)
            backup_relative = f"plugins/{INSTALLED_PLUGIN_ID}/backups/{tx_name}/marker-{blob_index:05d}.bak"
            blob = _confined_live_path(home, backup_relative, "recovery blob")
            blob.parent.mkdir(parents=True, exist_ok=True)
            _exclusive_copy(live, blob)
            _flush_file(blob)
            _fsync_parent(blob.parent)
            blob_index += 1
        entries.append(
            {
                "label": label,
                "live_relative": relative_live,
                "backup_relative": backup_relative,
                "previous_present": previous_present,
                "previous_sha256": previous_hash,
                "new_sha256": new_hash,
            }
        )

    for item in plan:
        if item["kind"] in {"file", "bytes", "overlay"}:
            add(item["label"], item["destination"], item["source_sha256"])
        elif item["kind"] == "overlay_prune":
            add(item["label"], item["destination"], None)
        elif item["kind"] == "retire":
            add(item["label"], item["destination"], None)
            add(item["label"] + ":preserved", item["retired_to"], item["source_sha256"])
        elif item["kind"] == "workflow":
            for source_file in sorted(item["source"].rglob("*")):
                if not source_file.is_file() or _ignored_runtime_path(source_file):
                    continue
                relative = source_file.relative_to(item["source"]).as_posix()
                add(f"{item['label']}:{relative}", item["destination"] / relative, _sha256(source_file))
        elif item["kind"] == "package":
            previous = previous_packages.get(item["package"], {})
            for relative in sorted(set(previous) | set(item["owned_files"])):
                add(
                    f"package:{item['package']}:{relative}",
                    item["destination"] / relative,
                    item["owned_files"].get(relative),
                )
    add("install-manifest", manifest_path, new_manifest_hash)
    if previous_manifest_hash is not None:
        # The manifest entry's backup was copied by add(); its old hash is
        # checked against this value before publication.
        if entries[-1]["previous_sha256"] != previous_manifest_hash:
            raise InstallError("previous install manifest changed while preparing recovery")
    return entries


def _rewrite_manifest_from_backup(hermes_home: Path, record_path: Path, rolled_back_from_commit: str | None = None) -> str | None:
    """Write the install manifest of the restored files; returns the source commit it names (None when unknown)."""
    try:
        record = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InstallError(f"backup record is corrupt: {record_path}: {exc}") from exc
    if not isinstance(record, dict) or record.get("schema") != "studio.install-backup/1":
        raise InstallError(f"backup record is not a valid install backup: {record_path}")
    files: dict[str, str] = {}
    raw_files = record.get("files")
    if isinstance(raw_files, dict):
        directory_roots: dict[str, Path] = {}
        for label, entry in raw_files.items():
            if not isinstance(entry, dict):
                continue
            if entry.get("surface_kind") == "directory_root" and isinstance(entry.get("path"), str):
                directory_roots[label] = _confined_live_path(hermes_home, entry["path"], "manifest restore directory")
        for label, root in directory_roots.items():
            surface = label[:-5] if label.endswith("__dir") else label
            if root.is_dir():
                files[surface] = _sha256_dir(root)
        for label, entry in raw_files.items():
            if not isinstance(entry, dict) or entry.get("surface_kind") != "file":
                continue
            blob_raw = entry.get("blob")
            expected = entry.get("sha256")
            if isinstance(blob_raw, str) and isinstance(expected, str) and _SHA256_PATTERN.fullmatch(expected):
                files[label] = expected.lower()
    package_payload: dict[str, dict[str, Any]] = {}
    raw_packages = record.get("package_surfaces")
    if isinstance(raw_packages, dict):
        for name, entry in sorted(raw_packages.items()):
            if not isinstance(entry, dict) or not isinstance(entry.get("repository_directory"), str):
                continue
            owned = entry.get("previous_owned")
            if isinstance(owned, dict):
                package_payload[name] = {
                    "repository_directory": entry["repository_directory"],
                    "owned_files": dict(sorted(owned.items())),
                }
    # BCK-248: the restored files are those of the install BEFORE this record's one. The record's own source_commit
    # is the newer install, which the manifest named after a rollback until now. A record written before the
    # previous commit was kept names none, never the newer one.
    previous_manifest = record.get("previous_manifest")
    if isinstance(previous_manifest, dict) and isinstance(previous_manifest.get("files"), dict) and isinstance(previous_manifest.get("packages"), dict):
        files = previous_manifest["files"]
        package_payload = previous_manifest["packages"]
    previous = record.get("previous_source_commit")
    source_commit = previous if isinstance(previous, str) and previous else None
    manifest_path = _confined_live_path(hermes_home, f"plugins/{INSTALLED_PLUGIN_ID}/{INSTALL_MANIFEST_NAME}", "install manifest")
    payload = _manifest_payload(
        source_commit,
        files,
        package_payload,
        installed_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        rolled_back_from=record_path.name,
        rolled_back_from_commit=rolled_back_from_commit,
    )
    _atomic_json(manifest_path, payload)
    return source_commit


def _restore_backup(record_path: Path, hermes_home: Path | None = None) -> None:
    """Validate and restore one backup record without deleting foreign files."""
    home = hermes_home or _hermes_home()
    try:
        record = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InstallError(f"backup record is corrupt: {record_path}: {exc}") from exc
    if not isinstance(record, dict) or record.get("schema") != "studio.install-backup/1":
        raise InstallError(f"backup record is not a valid install backup: {record_path}")
    files = record.get("files")
    if not isinstance(files, dict):
        raise InstallError(f"backup record has no files map: {record_path}")
    directory_roots: dict[Path, str] = {}
    recorded_paths: set[Path] = set()
    for label, entry in files.items():
        if not isinstance(entry, dict):
            raise InstallError(f"backup record file {label} is not an object")
        raw_destination = entry.get("path")
        if not isinstance(raw_destination, str) or not raw_destination.strip():
            raise InstallError(f"backup record file {label} has no path")
        destination = _confined_live_path(home, raw_destination, f"backup destination {label}")
        recorded_paths.add(destination)
        blob_raw = entry.get("blob")
        expected = entry.get("sha256")
        kind = entry.get("surface_kind")
        if kind == "directory_root":
            directory_roots[destination] = str(label)
        if blob_raw is None:
            if kind == "directory_root" and entry.get("previous_present") is False:
                if destination.is_dir():
                    shutil.rmtree(destination)
                    _fsync_parent(destination.parent)
            elif kind != "directory_root":
                if destination.is_dir():
                    raise InstallError(f"backup restore would remove a directory: {destination}")
                if destination.exists():
                    destination.unlink()
                    _fsync_parent(destination.parent)
            continue
        if not isinstance(expected, str) or _SHA256_PATTERN.fullmatch(expected) is None:
            raise InstallError(f"backup record for {label} has no valid sha256")
        blob = _confined_live_path(home, blob_raw, f"backup blob {label}")
        if not blob.is_file():
            raise InstallError(f"backup blob missing for {label}: {blob}")
        if _sha256(blob) != expected.lower():
            raise InstallError(f"backup blob corrupt for {label}: {blob} (sha256 mismatch)")
        destination.parent.mkdir(parents=True, exist_ok=True)
        _atomic_copy(blob, destination)
    for directory, directory_label in directory_roots.items():
        if not directory.is_dir():
            continue
        # Directory roots are only used for legacy workflow surfaces.  Package
        # roots are restored by their membership map below and never swept.
        if directory_label.startswith("package:"):
            continue
        for file_path in sorted(directory.rglob("*")):
            if not file_path.is_file() or _ignored_runtime_path(file_path):
                continue
            if file_path not in recorded_paths:
                file_path.unlink()
                _fsync_parent(file_path.parent)
    raw_packages = record.get("package_surfaces")
    if isinstance(raw_packages, dict):
        for name, entry in raw_packages.items():
            if not isinstance(entry, dict):
                continue
            root_raw = entry.get("live_root")
            if not isinstance(root_raw, str):
                continue
            root = _confined_live_path(home, root_raw, f"package restore {name}")
            previous = entry.get("previous_owned") if isinstance(entry.get("previous_owned"), dict) else {}
            new = entry.get("new_owned") if isinstance(entry.get("new_owned"), dict) else {}
            for relative in sorted(set(new) - set(previous)):
                target = _confined_live_path(home, _relative_live_path(home, root / relative, "package rollback"), "package rollback")
                if target.is_file() and _sha256(target) == new[relative]:
                    target.unlink()
                    _fsync_parent(target.parent)
            for relative, expected in sorted(previous.items()):
                target = _confined_live_path(home, _relative_live_path(home, root / relative, "package restore"), "package restore")
                blob_raw = entry.get("blobs", {}).get(relative) if isinstance(entry.get("blobs"), dict) else None
                if isinstance(blob_raw, str):
                    blob = _confined_live_path(home, blob_raw, "package restore blob")
                    if not blob.is_file() or _sha256(blob) != expected:
                        raise InstallError(f"package restore blob corrupt for {name}/{relative}")
                    _atomic_copy(blob, target)


def _rmtree(path: Path) -> None:
    """Remove a backup folder; blobs are written 0o600, so a read-only one is made writable and tried once more."""
    def retry_writable(function: Any, target: str, _exc: Any) -> None:
        os.chmod(target, stat.S_IWRITE)
        function(target)
    if sys.version_info >= (3, 12):
        shutil.rmtree(path, onexc=retry_writable)
    else:
        shutil.rmtree(path, onerror=retry_writable)


def keep_backups_setting(value: Any = None) -> int:
    """The number of install backups kept: the argument, else CONTINUO_INSTALL_BACKUPS_KEPT, else the default (5)."""
    raw = value if value is not None else os.environ.get(KEEP_BACKUPS_VARIABLE) or DEFAULT_KEEP_BACKUPS
    try:
        number = int(raw)
    except (TypeError, ValueError):
        number = 0
    if isinstance(raw, bool) or number < 1 or number > 1000:
        raise InstallError(f"keep backups is {raw!r}; it is a whole number from 1 to 1000")
    return number


def _backups_beyond(hermes_home: Path, keep: int) -> list[tuple[Path, Path | None]]:
    """(record, blob folder) of every install backup older than the newest ``keep``, oldest first."""
    folder = _backup_dir(hermes_home)
    if not folder.is_dir():
        return []
    records = sorted(path for path in folder.glob(f"{BACKUP_PREFIX}*.json")
                     if _BACKUP_TX_RE.fullmatch(path.name[len(BACKUP_PREFIX):-len(".json")]))
    old = []
    for record in records[:max(len(records) - keep, 0)]:
        blobs = folder / record.name[len(BACKUP_PREFIX):-len(".json")]
        old.append((record, blobs if blobs.is_dir() and not _is_reparse_or_symlink(blobs) else None))
    return old


def _stale_marker_blobs(hermes_home: Path) -> list[Path]:
    """Blob folders of finished install transactions (``tx-*``): only a pending recovery marker reads them."""
    folder = _backup_dir(hermes_home)
    if not folder.is_dir() or _recovery_path(hermes_home).exists():
        return []
    return sorted(path for path in folder.iterdir()
                  if _MARKER_TX_RE.fullmatch(path.name) and path.is_dir() and not _is_reparse_or_symlink(path))


def prune_backups(hermes_home: Path, keep: int) -> dict[str, Any]:
    """BCK-247: keep the newest ``keep`` install backups; remove older records with their blob folders and the blob
    folders of finished transactions. Files the installer did not write are never touched."""
    removed: list[str] = []
    kept_back: list[str] = []
    for record, blobs in _backups_beyond(hermes_home, keep):
        try:
            if blobs is not None:
                _rmtree(_confined_live_path(hermes_home, _relative_live_path(hermes_home, blobs, "old backup"), "old backup"))
            record.unlink()
            removed.append(record.name)
        except (OSError, InstallError) as exc:
            kept_back.append(f"{record.name}: {exc}")
    for blobs in _stale_marker_blobs(hermes_home):
        try:
            _rmtree(_confined_live_path(hermes_home, _relative_live_path(hermes_home, blobs, "finished transaction"), "finished transaction"))
        except (OSError, InstallError) as exc:
            kept_back.append(f"{blobs.name}: {exc}")
    _fsync_parent(_backup_dir(hermes_home))
    return {"kept": keep, "removed": len(removed), "not_removed": kept_back}


def _latest_backup(hermes_home: Path) -> Path | None:
    backup_dir = _backup_dir(hermes_home)
    if not backup_dir.is_dir():
        return None
    records = sorted(backup_dir.glob(f"{BACKUP_PREFIX}*.json"))
    return records[-1] if records else None


# tools/build.cjs exits with this code when tools/node-packages.cjs finds no folder holding its packages.
NODE_PACKAGES_MISSING_EXIT = 3


def _check_desktop_bundle(repository_root: Path) -> None:
    """Refuse stale generated renderer bytes before any live-state operation."""
    build_script = repository_root / "tools" / "build.cjs"
    if not build_script.is_file():
        raise InstallError(f"Film Suite build checker is missing: {build_script}; refusing to install.")
    node = os.environ.get("NODE_EXE") or shutil.which("node")
    if not node:
        # Hermes keeps its own Node under hermes/tools/node-<version>-win32-x64 (26.7.0, and 26.12.1 since
        # its pnpm switch, commit 7062229090); the newest one present.
        tools = Path.home() / "AppData" / "Local" / "hermes" / "tools"
        found = sorted(
            (p for p in tools.glob("node-*-win32-x64/node.exe") if p.is_file()),
            key=lambda p: tuple(int(x) for x in re.findall(r"\d+", p.parent.name.split("-")[1])),
        ) if tools.is_dir() else []
        if found:
            node = str(found[-1])
    if not node:
        raise InstallError("Node is required to verify the Film Suite bundle; set NODE_EXE or add node to PATH.")
    try:
        result = subprocess.run(
            [node, str(build_script.resolve()), "--check"],
            cwd=str(repository_root), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise InstallError(f"Cannot verify Film Suite bundle; refusing to install: {exc}") from exc
    if result.returncode == NODE_PACKAGES_MISSING_EXIT:
        # tools/node-packages.cjs (the one lookup of build, checks and installer) names the missing packages and
        # every folder it looked in.
        detail = (result.stderr or result.stdout).strip()
        raise InstallError(
            "The Film Suite bundle cannot be verified without its Node packages; refusing to install. "
            "HERMES_NODE_MODULES names a folder that holds them.\n" + detail
        )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise InstallError(
            "Stale or unverifiable Film Suite bundle; refusing to install. "
            "Run node tools/build.cjs, verify checks, and commit the generated plugin.js.\n" + detail
        )


def install_local(
    *,
    repository_root: Path = REPOSITORY_ROOT,
    hermes_home: Path | None = None,
    baseline_path: Path | None = None,
    plugin_id: str = INSTALLED_PLUGIN_ID,
    dry_run: bool = False,
    include_workflows: bool = True,
    accept_live_drift: bool = False,
    overlay: Path | str | None = None,
    keep_backups: int | None = None,
) -> dict[str, Any]:
    if plugin_id != INSTALLED_PLUGIN_ID:
        raise InstallError(f"unsupported plugin id: {plugin_id}; expected {INSTALLED_PLUGIN_ID}")
    home = hermes_home or _hermes_home()
    keep = keep_backups_setting(keep_backups)
    baseline = baseline_path or (repository_root / "docs" / "references" / "baseline.json")
    legacy_recovery = _confined_live_path(
        home, f"plugins/{LEGACY_PLUGIN_ID}/backups/{RECOVERY_NAME}", "legacy install recovery"
    )
    if legacy_recovery.exists():
        raise InstallError(
            "legacy install recovery is pending; complete or roll back using its original source commit first. "
            "No legacy recovery authority was modified."
        )
    _check_desktop_bundle(repository_root)
    overlay_dir = _overlay_dir(overlay)
    if not dry_run:
        _replay_recovery(home)
    head = _git_head(repository_root)
    if head is None:
        if dry_run:
            _check_repository_matches_baseline(repository_root, baseline)
            return {"dry_run": True, "head": None, "drift": [], "surfaces": []}
        raise InstallError("The repository has no committed HEAD. A no-commit repository is a hard failure")
    if not dry_run and _git_dirty(repository_root):
        raise InstallError("The repository has uncommitted changes; refusing to install from dirty state.")
    installed_manifest = _installed_manifest(home)
    if installed_manifest is None:
        _check_repository_matches_baseline(repository_root, baseline)
    baseline_data = _load_baseline(baseline)
    sources = baseline_data.get("sources", {})
    workflows = baseline_data.get("workflows", {})
    packages = baseline_data.get("packages", {})
    if not isinstance(sources, dict) or not isinstance(workflows, dict) or not isinstance(packages, dict):
        raise InstallError("recorded baseline must contain sources, workflows, and packages objects")
    _require_dashboard_manifest(repository_root, sources)
    _require_routes_package(repository_root, packages)
    package_info: dict[str, tuple[Path, dict[str, str]]] = {}
    for name, entry in packages.items():
        package_info[name] = _validate_package_entry(repository_root, name, entry)
    previous_packages = _manifest_packages(installed_manifest)
    previous_overlay = _previous_overlay(installed_manifest)
    drift: list[str] = []
    for label, entry in sources.items():
        try:
            _check_live_not_drifted(home, entry, label, installed_manifest)
        except InstallError as exc:
            if dry_run or accept_live_drift:
                drift.append(str(exc))
            else:
                raise
    if include_workflows:
        _check_directory_surface_drift(home, plugin_id, workflows, repository_root, installed_manifest, dry_run, drift, accept_live_drift, section_label="workflow", destination_subdir=Path("workflows"))
    for name, (source_dir, owned_files) in package_info.items():
        _package_drift(home, name, source_dir, owned_files, previous_packages.get(name, {}), dry_run=dry_run, drift=drift, accept_live_drift=accept_live_drift, previous_overlay=previous_overlay)

    plan: list[dict[str, Any]] = []
    for label, entry in sorted(sources.items()):
        source = _confined_repository_path(repository_root, _safe_relative(entry.get("repository_path"), label), label)
        destination = _live_path(home, entry, label)
        plan.append({"kind": "file", "label": label, "source": source, "destination": destination, "source_sha256": _sha256(source)})
    if include_workflows:
        workflow_dirs: dict[Path, Path] = {}
        for wf_name, entry in sorted(workflows.items()):
            relative = _safe_relative(entry.get("repository_path"), f"workflow {wf_name}")
            source = _confined_repository_path(repository_root, relative, f"workflow {wf_name}")
            target_dir = source.parent
            if target_dir.parent.name != "workflows" or target_dir.name.startswith("."):
                raise InstallError(f"workflow {wf_name} is not inside an approved workflows/<target>/ directory")
            workflow_dirs[target_dir] = _confined_live_path(home, f"plugins/{plugin_id}/dashboard/workflows/{target_dir.name}", f"workflow {wf_name} destination")
        for source_dir, destination_dir in sorted(workflow_dirs.items()):
            if not source_dir.is_dir():
                raise InstallError(f"approved workflow directory is missing: {source_dir}")
            plan.append({"kind": "workflow", "label": f"workflow:{source_dir.name}", "source": source_dir, "destination": destination_dir, "source_sha256": _sha256_dir(source_dir)})
    # Packages are deliberately outside the workflow flag: --no-workflows does
    # not change the pinned backend package set.
    package_payload: dict[str, dict[str, Any]] = {}
    for name, (source_dir, owned_files) in sorted(package_info.items()):
        destination = _package_live_root(home, source_dir, f"package {name}")
        package_payload[name] = {"repository_directory": Path(packages[name]["repository_directory"]).as_posix(), "owned_files": owned_files}
        plan.append({"kind": "package", "label": f"package:{name}", "package": name, "source": source_dir, "destination": destination, "source_sha256": _sha256_dir(source_dir), "owned_files": owned_files})
    # The private overlay goes over the normal install: after every package copy.
    written = {item["destination"] / relative for item in plan if item["kind"] == "package" for relative in item["owned_files"]}
    written |= {item["destination"] for item in plan if item["kind"] == "file"}
    package_dirs = {source_dir.name for source_dir, _ in package_info.values()}
    plan.extend(_overlay_plan(home, overlay_dir, package_dirs, previous_overlay, written))
    # Config is in the same durable backup/recovery transaction as the code.
    # No reserialization: update only plugin-list tokens and preserve BOM/CRLF.
    config = _confined_live_path(home, "config.yaml", "config")
    if config.is_file():
        before_config = config.read_bytes()
        try:
            after_config = config_bytes(before_config)
        except Exception as exc:
            raise InstallError("cannot safely migrate plugin config") from exc
        if after_config != before_config:
            plan.append({"kind": "bytes", "label": "config", "source": config,
                         "destination": config, "bytes": after_config,
                         "source_sha256": hashlib.sha256(after_config).hexdigest()})
    # The old Python package is gated off by config. Retire each desktop door
    # by preserving its entry file under a name the host does not discover.
    for relative in (f"desktop-plugins/{LEGACY_PLUGIN_ID}/plugin.js",
                     f"plugins/{LEGACY_PLUGIN_ID}/desktop/plugin.js"):
        old = _confined_live_path(home, relative, "legacy desktop")
        if old.is_file():
            retained = old.with_name("plugin.js.film-suite-disabled")
            if retained.exists():
                raise InstallError("legacy desktop retirement destination already exists; no overwrite")
            plan.append({"kind": "retire", "label": "retire:" + relative,
                         "source": old, "destination": old, "retired_to": retained,
                         "source_sha256": _sha256(old)})
    retirement_note = (
        "Legacy plugin directories are retained, not loaded after gateway restart/desktop reload. "
        "Desktop code can be archived later; do not remove Python plugin directories containing "
        "legacy image-bridge/music-bridge data, or legacy state/cache roots used by read-fallback."
    )
    if dry_run:
        surfaces = [
            {"label": item["label"], "source": str(item["source"]), "destination": str(item["destination"]), "sha256": item["source_sha256"]}
            for item in plan
        ]
        old = _backups_beyond(home, keep - 1)  # the install adds one record, then keeps the newest ``keep``
        return {"dry_run": True, "head": head, "drift": drift, "surfaces": surfaces, "legacy_retirement": retirement_note,
                "backups": {"kept": keep, "would_remove": len(old), "finished_transactions": len(_stale_marker_blobs(home))}}

    installed: dict[str, str] = {}
    for item in plan:
        if item["kind"] == "overlay_prune":
            continue
        installed[item["label"]] = item["source_sha256"]
    installed_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    manifest_payload = _manifest_payload(head, installed, package_payload, installed_at=installed_at)
    manifest_bytes = (json.dumps(manifest_payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    manifest_path = _confined_live_path(home, f"plugins/{INSTALLED_PLUGIN_ID}/{INSTALL_MANIFEST_NAME}", "install manifest")
    previous_manifest_hash = _sha256(manifest_path) if manifest_path.is_file() else None
    tx_name = f"tx-{time.time_ns()}-{uuid.uuid4().hex}"
    backup_record = _record_backup(
        home,
        {item["label"]: item["destination"] for item in plan},
        head,
        package_surfaces={
            name: {
                "repository_directory": package_payload[name]["repository_directory"],
                "live_root": _relative_live_path(home, _package_live_root(home, source_dir, f"package {name}"), "package root"),
                "previous_owned": previous_packages.get(name, {}),
                "new_owned": package_payload[name]["owned_files"],
            }
            for name, (source_dir, _) in sorted(package_info.items())
        },
        previous_source_commit=(installed_manifest or {}).get("source_commit")
        if isinstance((installed_manifest or {}).get("source_commit"), str) else None,
    )
    # Keep marker blobs in the same backup transaction namespace.  The marker
    # itself is written before any live target changes.
    recovery_marker = {
        "schema": "studio.install-recovery/1",
        "tx_id": tx_name,
        "phase": "applying",
        "source_commit": head,
        "previous_manifest_sha256": previous_manifest_hash,
        "new_manifest_sha256": hashlib.sha256(manifest_bytes).hexdigest(),
        "entries": [],
        "completed_steps": 0,
    }
    recovery_marker["entries"] = _build_marker_entries(home, plan, previous_packages, manifest_path, previous_manifest_hash, recovery_marker["new_manifest_sha256"], tx_name)
    marker_path = _recovery_path(home)
    marker_data = (json.dumps(recovery_marker, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if len(marker_data) > _MAX_MARKER_BYTES:
        raise InstallError("recovery marker is oversize")
    _atomic_write_bytes(marker_path, marker_data)

    step = 0
    try:
        for item in plan:
            if item["kind"] == "bytes":
                # Verify no concurrent config edit occurred after its backup.
                entry = next(e for e in recovery_marker["entries"] if e["label"] == item["label"])
                if _sha256(item["destination"]) != entry["previous_sha256"]:
                    raise InstallError("config changed while preparing installation")
                _atomic_write_bytes(item["destination"], item["bytes"])
                step += 1
                _update_marker(home, recovery_marker, completed_steps=step)
            elif item["kind"] == "retire":
                if _sha256(item["source"]) != item["source_sha256"]:
                    raise InstallError("legacy desktop changed while preparing retirement")
                _exclusive_copy(item["source"], item["retired_to"])
                item["destination"].unlink()
                _fsync_parent(item["destination"].parent)
                step += 2
                _update_marker(home, recovery_marker, completed_steps=step)
            elif item["kind"] in {"file", "overlay"}:
                _atomic_copy(item["source"], item["destination"])
                step += 1
                _update_marker(home, recovery_marker, completed_steps=step)
            elif item["kind"] == "overlay_prune":
                if _sha256(item["destination"]) != item["source_sha256"]:
                    raise InstallError("previous overlay file changed while installing")
                item["destination"].unlink()
                _fsync_parent(item["destination"].parent)
                step += 1
                _update_marker(home, recovery_marker, completed_steps=step)
            elif item["kind"] == "workflow":
                for source_file in sorted(item["source"].rglob("*")):
                    if not source_file.is_file() or _ignored_runtime_path(source_file):
                        continue
                    relative = source_file.relative_to(item["source"])
                    _atomic_copy(source_file, item["destination"] / relative)
                    step += 1
                    _update_marker(home, recovery_marker, completed_steps=step)
            else:
                _delete_owned_package_files(home, item["source"], previous_packages.get(item["package"], {}), item["owned_files"], recovery_marker)
                for relative in sorted(item["owned_files"]):
                    _atomic_copy(item["source"] / relative, item["destination"] / relative)
                    step += 1
                    _update_marker(home, recovery_marker, completed_steps=step)
        _write_install_manifest(home, head, installed, packages=package_payload, installed_at=installed_at)
        if not manifest_path.is_file() or _sha256(manifest_path) != recovery_marker["new_manifest_sha256"]:
            raise InstallError("durable install manifest commit hash mismatch")
        _update_marker(home, recovery_marker, phase="committed", completed_steps=len(recovery_marker["entries"]))
        _remove_recovery(home)
    except Exception as exc:
        try:
            if marker_path.exists():
                _update_marker(home, recovery_marker, phase="rolling_back")
                _replay_recovery(home)
        except Exception as restore_exc:
            raise InstallError(f"install failed and automatic restore also failed: {exc}; restore error: {restore_exc}") from exc
        raise InstallError(f"install failed; all changed surfaces were restored. {exc}") from exc
    # BCK-247: only after the install is committed; a failure here never undoes it.
    try:
        pruned = prune_backups(home, keep)
    except Exception as exc:  # noqa: BLE001 - the install stands; the old backups stay for the next install
        pruned = {"kept": keep, "removed": 0, "not_removed": [f"{type(exc).__name__}: {exc}"]}
    return {
        "installed": True,
        "legacy_retirement": retirement_note,
        "head": head,
        "backup_record": str(backup_record),
        "backups": pruned,
        "surfaces": [{"label": item["label"], "destination": str(item["destination"])} for item in plan],
    }


def rollback_local(*, repository_root: Path = REPOSITORY_ROOT, hermes_home: Path | None = None) -> dict[str, Any]:
    home = hermes_home or _hermes_home()
    _replay_recovery(home)
    record = _latest_backup(home)
    if record is None:
        raise InstallError("no install backup exists to roll back to")
    live = (_installed_manifest(home) or {}).get("source_commit")
    live = live if isinstance(live, str) and live else None
    _restore_backup(record, home)
    restored = _rewrite_manifest_from_backup(home, record, rolled_back_from_commit=live)
    return {"rolled_back": True, "backup_record": str(record), "source_commit": restored, "rolled_back_from_commit": live}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="print planned operations and change nothing")
    parser.add_argument("--rollback", action="store_true", help="restore the previous install backup")
    parser.add_argument("--no-workflows", action="store_true", help="skip the workflows surface")
    parser.add_argument("--accept-live-drift", action="store_true", help="explicitly acknowledge live drift")
    parser.add_argument("--repo", type=Path, default=REPOSITORY_ROOT)
    parser.add_argument("--keep-backups", type=int, default=None,
                        help=f"install backups kept after an install (1-1000; else ${KEEP_BACKUPS_VARIABLE}, else {DEFAULT_KEEP_BACKUPS})")
    parser.add_argument("--overlay", type=Path, default=None,
                        help=f"private overlay folder copied over the installed plugin tree (else ${OVERLAY_ENV}; no default)")
    args = parser.parse_args(argv)
    try:
        if args.rollback:
            result = rollback_local(repository_root=args.repo)
        else:
            result = install_local(repository_root=args.repo, dry_run=args.dry_run, include_workflows=not args.no_workflows, accept_live_drift=args.accept_live_drift, overlay=args.overlay, keep_backups=args.keep_backups)
    except InstallError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    if not args.dry_run:
        print("Required: restart the Hermes gateway and reload desktop plugins; the installer never does this.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
