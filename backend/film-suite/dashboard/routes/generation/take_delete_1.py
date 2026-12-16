from __future__ import annotations

import asyncio
import hashlib
import json
import os
import secrets
import re
import stat
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# --- Delete a take (Video take strip, Media: right click > Delete...) ---------------------------------------------
# A take's own files go to the operating system's trash and the take is recorded as removed; nothing is erased.
# AGENT-TOOLS.md ruled out a delete faked with ledger or file deletion: the service is shared, and its order keeps
# every stop recoverable:
#   1. POST /takes/delete/plan names the take's own files (only what Continuo published for this take, inside the
#      folder it was published to and, for a project, inside the project's output folder; never a link; the take file
#      by its recorded sha256, the recipe by its job id, the H3 context by the take it pairs with), where the take is
#      used, and what stops a delete (running, used in a cut, a file that changed or lies elsewhere).
#   2. The page moves those files to the trash itself (the host's ctx.files.trash, on the machine that shows the
#      page). Without a trash, a folder grant or with the files on another machine nothing is moved: the take stays.
#      The plan writes a short-lived check file beside the take that the page must read back through its grant: only
#      then are the page's folder and the backend's the same one (a same-named copy on another computer, even with the
#      same sizes and times, has no such file). The backend removes it again after a short time.
#   3. POST /takes/delete records the take as removed once its take file is gone; it refuses while the file is still
#      in place, so a mark never stands for a file that was not moved. Until then the take is listed as it is (its
#      file gone once the trash took it), and Delete again finishes the run: a file already in the trash is skipped.
# The ledger row is never changed: its published fields are write-once, and a new column would make the ledger
# unreadable for every build without it (one unreadable record closes a whole store). The mark is one small file per
# take beside the ledger; an unreadable or missing mark removes nothing (the take shows again, without its file), and
# it never blocks another take or store. Readers leave a removed take out by id: the Jobs list, the Media feed, the
# take resolver behind Cut, posters and finish/upscale, comparisons and the H3 lineage. The Video page keeps the take's
# place in its own list, so no other take is renumbered.
# Only the artist deletes: an agent call is refused like a folder decision. Hermes sees the result through the
# existing reads, which leave the take out.

_TAKE_DELETE_SCHEMA = "studio.take-removal/1"
_TAKE_DELETE_ID_PATTERN = r"^(" + _take_ids_module.STUDIO_JOB_ID_BODY + r"|local-[A-Za-z0-9_.:-]{1,90})$"
_TAKE_DELETE_LOCK = threading.Lock()
_TAKE_DELETE_ACTIVE = ("submitting", "queued", "running")
_TAKE_DELETE_DERIVED_WINDOW = 200
_TAKE_PROBE_PREFIX = ".continuo-check-"
_TAKE_PROBE_NAME = re.compile(r"^\.continuo-check-[0-9a-f]{16}\.tmp$")
_TAKE_PROBE_TEXT = re.compile(r"^[0-9a-f]{32}$")
_TAKE_DELETE_PROJECTS_MAX = 50  # known projects whose cuts are read for the take's bytes as footage
_TAKE_PROBE_SECONDS = 30.0


class TakeDeletePlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    owner_scope: str = Field(pattern=_OWNER_SCOPE_PATTERN, min_length=18, max_length=47)
    take_id: str = Field(pattern=_TAKE_DELETE_ID_PATTERN, max_length=100)

    @property
    def project_id(self) -> str | None:
        leaf = self.owner_scope[len("film_owner:"):]
        return None if leaf == "scratch" else leaf


class TakeDeleteLeft(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    name: str = Field(min_length=1, max_length=255)
    reason: str = Field(default="", max_length=200)


class TakeDeleteRequest(TakeDeletePlanRequest):
    trashed: list[str] = Field(default_factory=list, max_length=8)
    left: list[TakeDeleteLeft] = Field(default_factory=list, max_length=8)


class TakesRemovedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    owner_scope: str = Field(pattern=_OWNER_SCOPE_PATTERN, min_length=18, max_length=47)


def _take_delete_refusal(code: str, message: str) -> dict[str, Any]:
    return {"ok": False, "reason_code": code, "message": message}


# --- The removed marks: <ledger folder>/take-removals/<scope>/<sha256 of the take id>.json ---------------------------

def _take_removals_dir(owner_scope: str) -> Path:
    leaf = owner_scope[len("film_owner:"):]
    return Path(_comfy_store().path).parent / "take-removals" / leaf


def _take_removal_file(owner_scope: str, take_id: str) -> Path:
    return _take_removals_dir(owner_scope) / (hashlib.sha256(take_id.encode("utf-8")).hexdigest() + ".json")


def _take_removal_read(path: Path) -> dict[str, Any] | None:
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 64 * 1024:
            return None
        document = json.loads(_win_io.read_text(path, encoding="utf-8"))
    except Exception:  # noqa: BLE001 - unreadable, cut, nested too deep: no mark
        return None
    if not isinstance(document, dict) or document.get("schema") != _TAKE_DELETE_SCHEMA or not isinstance(document.get("take_id"), str):
        return None
    return document


def _take_removed(take_id: Any, owner_scope: Any) -> bool:
    """Whether the take carries a readable removed mark in this scope (one stat and one small read)."""
    if not isinstance(take_id, str) or not isinstance(owner_scope, str) or not owner_scope.startswith("film_owner:"):
        return False
    try:
        document = _take_removal_read(_take_removal_file(owner_scope, take_id))
    except Exception:  # noqa: BLE001 - an unavailable ledger folder removes nothing
        return False
    return document is not None and document.get("take_id") == take_id and document.get("owner_scope") == owner_scope


_TAKE_REMOVED_NAMES: dict[str, str] = {}  # mark file path -> take id: each mark is read once per process


def _takes_removed(owner_scope: str) -> set[str]:
    """Every removed take id of the scope; an unreadable mark is left out (that take shows again)."""
    try:
        folder = _take_removals_dir(owner_scope)
        names = [name for name in os.listdir(folder) if name.endswith(".json") and len(name) == 69]
    except Exception:  # noqa: BLE001 - no ledger folder, none readable: nothing is removed, every list stays as it was
        return set()
    found: set[str] = set()
    for name in names:
        key = str(folder / name)
        take_id = _TAKE_REMOVED_NAMES.get(key)
        if take_id is None:
            document = _take_removal_read(folder / name)
            if document is None or document.get("owner_scope") != owner_scope:
                continue
            take_id = document["take_id"]
            try:
                if hashlib.sha256(take_id.encode("utf-8")).hexdigest() + ".json" != name:
                    continue
            except UnicodeError:  # a hand-made mark: never a take id
                continue
            if len(_TAKE_REMOVED_NAMES) >= 20_000:
                _TAKE_REMOVED_NAMES.pop(next(iter(_TAKE_REMOVED_NAMES)))
            _TAKE_REMOVED_NAMES[key] = take_id
        found.add(take_id)
    return found


def _take_removal_write(owner_scope: str, take_id: str, trashed: list[str], left: list[dict[str, str]]) -> None:
    """Atomic: a temp file in the same folder, fsync, replace. A second delete of the same take keeps the first mark."""
    path = _take_removal_file(owner_scope, take_id)
    with _TAKE_DELETE_LOCK:
        if _take_removed(take_id, owner_scope):
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        document = {"schema": _TAKE_DELETE_SCHEMA, "take_id": take_id, "owner_scope": owner_scope, "removed_at": time.time(),
                    "by": "artist", "trashed": trashed, "left": left}
        fd, temp = tempfile.mkstemp(prefix=".removal-", suffix=".json", dir=str(path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(document, handle)
                handle.flush()
                os.fsync(handle.fileno())
            _win_io.replace(temp, path)
        except BaseException:
            try:
                os.unlink(temp)
            except OSError:
                pass
            raise


# --- The ledger beyond one scope: other takes at the same path, work in flight ---------------------------------------

def _take_path_key(path: Any) -> str:
    """A path as the file system compares it: case-insensitive on Windows (normcase) and on macOS' default volumes."""
    key = os.path.normcase(os.path.abspath(str(path)))
    return key.casefold() if sys.platform == "darwin" else key


_TAKE_DELETE_ROW_FIELDS = ("studio_job_id", "client_request_id", "provider_id", "target_id", "destination_identity",
                           "requested_basename", "request_hash", "project_id", "row_contract", "published_path", "state",
                           "created_at")


def _take_delete_ledger(where: str, params: tuple[Any, ...], keep: Any, *, fields: tuple[str, ...] = _TAKE_DELETE_ROW_FIELDS) -> list[Any]:
    """Rows of the whole ledger (every scope, both contracts) as plain fields, read-only; ``keep`` is the same filter in
    Python. A row is never validated as a whole here, so one unreadable row never hides the others."""
    store = _comfy_store()
    connector = getattr(store, "_connect", None)
    if callable(connector):
        connection = connector()
        try:
            cursor = connection.execute(f"SELECT {', '.join(fields)} FROM studio_jobs WHERE {where}", params)
            names = [column[0] for column in cursor.description]
            rows = [SimpleNamespace(**dict(zip(names, values))) for values in cursor.fetchall()]
        finally:
            connection.close()
    else:  # a stand-in ledger without SQL
        rows = list(store.all_records())
    return [row for row in rows if keep(row)]


def _take_delete_path_owners(take_id: str, path: Path) -> list[tuple[Any, bool]]:
    """Other takes, not deleted, whose file is at this path: (row, path known). A Contract-3 row names its file; a
    Contract-4 row whose requested name can lead to this name is read from its private record (an unreadable one is a
    possible owner). Only rows that published a file or still may (ready, or in flight)."""
    key, name_key = _take_path_key(path), _take_path_key(path.name)

    def candidate(row: Any) -> bool:
        if row.studio_job_id == take_id or row.state not in ("ready",) + _TAKE_DELETE_ACTIVE:
            return False
        if getattr(row, "row_contract", None) == 4:
            stem, suffix = os.path.splitext(str(getattr(row, "requested_basename", "") or ""))
            return any(_take_path_key(stem + (f"-{index}" if index else "") + suffix) == name_key for index in range(50))
        published = getattr(row, "published_path", None)
        return isinstance(published, str) and bool(published) and _take_path_key(published) == key

    owners: list[tuple[Any, bool]] = []
    for light in _take_delete_ledger("studio_job_id != ? AND state IN ('ready', 'submitting', 'queued', 'running')"
                                     " AND (published_path IS NOT NULL OR row_contract = 4)", (take_id,), candidate):
        try:
            row = _read_ledger_row(light.studio_job_id)
        except Exception:  # noqa: BLE001 - a row that cannot be read may own the file
            owners.append((light, False))
            continue
        if _take_removed(row.studio_job_id, _take_scope_of(_take_delete_owner(row))):
            continue
        if getattr(row, "row_contract", None) == 4:
            try:
                ops = _private_ops()
                if _take_path_key(ops.destination_of(ops.load_for_job(row))) != key:
                    continue
            except Exception:  # noqa: BLE001 - its record cannot be read: it may own the file
                owners.append((row, False))
                continue
        owners.append((row, True))
    return owners


def _take_delete_mentions(request_json: Any, take_id: str, path_key: str | None) -> bool:
    """Whether a request names the take: by its id, or by its file's path (a continuation names its source by path)."""
    try:
        value = json.loads(request_json) if isinstance(request_json, str) else request_json
    except ValueError:
        return isinstance(request_json, str) and take_id in request_json
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
        elif isinstance(item, str):
            if item == take_id or (path_key and ("/" in item or "\\" in item) and len(item) < 4096 and _take_path_key(item) == path_key):
                return True
    return False


# --- The take's own files ------------------------------------------------------------------------------------------

def _take_delete_row(take_id: str) -> Any | None:
    if take_id.startswith("local-"):
        return None  # refused before it was sent: the page's own row, no ledger row and no file
    try:
        return _read_ledger_row(take_id)
    except _comfy_job_store_module.JobNotFoundError:
        return None


def _take_delete_owner(row: Any) -> str | None:
    owner = getattr(row, "project_id", None)
    if owner is None:  # Contract-3 rows carry their project only inside the frozen request
        try:
            requested = row.request.get("project_id")
        except Exception:  # noqa: BLE001 - an unreadable request owns nothing
            requested = None
        owner = requested if isinstance(requested, str) and requested else None
    return owner


def _take_delete_main(row: Any) -> tuple[Path, str | None, int | None] | None:
    """The take file Continuo published for this take with its recorded sha256 and size; None before a file was
    published. Read from the record, never from the folder: a take whose file is already in the trash still names it."""
    if row is None or getattr(row, "state", None) != "ready":
        return None
    if getattr(row, "row_contract", None) == 4:
        ops = _private_ops()
        path, sha256, size = ops.published_output(ops.load_for_job(row))
        return Path(path), sha256, size
    path = getattr(row, "published_path", None)
    if not isinstance(path, str) or not path:
        return None
    return Path(path), getattr(row, "published_file_sha256", None), None


def _take_delete_inside(path: Path, folder: Path) -> bool:
    """The path lies inside the folder with no link between the folder and it (the file itself included): its real path
    is the folder's real path plus the same relative path. A link above the folder (a system's own /home or /tmp) is fine."""
    try:
        rel = os.path.relpath(os.path.abspath(path), os.path.abspath(folder))
        if rel in (os.curdir, os.pardir) or rel.startswith(os.pardir + os.sep) or os.path.isabs(rel):
            return False
        return os.path.normcase(os.path.realpath(path)) == os.path.normcase(os.path.join(os.path.realpath(folder), rel))
    except (OSError, ValueError):
        return False


class _TakeFolderUnavailable(Exception):
    """The take's folder cannot be read (a drive that is not connected, no permission): never taken for "file gone"."""


def _take_delete_entry(path: Path, role: str) -> dict[str, Any]:
    entry: dict[str, Any] = {"path": str(path), "name": path.name, "role": role, "present": False, "bytes": None, "mtime_ms": None}
    try:
        st = path.lstat()
    except FileNotFoundError:
        if not path.parent.is_dir():
            raise _TakeFolderUnavailable() from None
        return entry
    except OSError:
        raise _TakeFolderUnavailable() from None
    entry.update(present=True, bytes=st.st_size, mtime_ms=st.st_mtime_ns / 1e6)
    return entry


def _take_delete_files(take_id: str, row: Any, project_id: str | None) -> tuple[list[dict[str, Any]], str | None, dict[str, str] | None, bool]:
    """(files, folder, blocked, reused): the take file first, then its recipe and its H3 context, each only when it is
    this take's own; the folder they may be deleted from; a refusal when a file is not Continuo's own or lies elsewhere;
    whether the path now belongs to a newer take (then no file is offered and only the record is finished)."""
    main = _take_delete_main(row)
    if main is None:
        return [], None, None, False
    path, sha256, size = main
    folder = path.parent
    if project_id is not None:
        directory = _recent_directory(_recent_project_store_factory(), project_id)
        output = Path(_project_output_dir(directory, project_id))
        if not _take_delete_inside(path, output):
            return [], str(output), {"reason_code": "file_outside_output", "message": "The take's file is outside the project's output folder."}, False
        folder = output
    # Another take, of any scope, whose record names the same file. A newer one got the name after this take's file had
    # left (an earlier run moved it and stopped before the record): the file there is that take's and stays, and Delete
    # only finishes this take's record. An older one: two records name one file, nothing is offered.
    owners = _take_delete_path_owners(take_id, path)
    if owners:
        mine = float(getattr(row, "created_at", 0) or 0)
        if any(known and float(getattr(other, "created_at", 0) or 0) > mine for other, known in owners):
            return [], str(folder), None, True
        return [], str(folder), {"reason_code": "file_shared", "message": "Another take's record names the same file."}, False
    try:
        files = [_take_delete_entry(path, "take")]
    except _TakeFolderUnavailable:
        return [], str(folder), {"reason_code": "folder_unavailable", "message": "The take's folder cannot be reached."}, False
    if files[0]["present"]:
        if not _take_delete_inside(path, path.parent) or path.is_symlink() or not path.is_file():
            return files, str(folder), {"reason_code": "file_link", "message": "The take's file is a link or not a plain file."}, False
        if (size is not None and files[0]["bytes"] != size) or not isinstance(sha256, str) or _take_sha256(path) != sha256:
            return files, str(folder), {"reason_code": "file_changed", "message": "The take's file changed after Continuo made it."}, False
    recipe = path.with_suffix(".flux3.json")
    try:
        if recipe.is_file() and not recipe.is_symlink() and _take_delete_inside(recipe, path.parent) and recipe.stat().st_size <= (1 << 20):
            document = json.loads(_win_io.read_text(recipe, encoding="utf-8"))
            if isinstance(document, dict) and document.get("job_id") == take_id:
                files.append(_take_delete_entry(recipe, "recipe"))
    except (OSError, ValueError):
        pass
    context = _h3_mctx_module.sidecar_path(path)
    try:
        if context.is_file() and not context.is_symlink() and _take_delete_inside(context, path.parent) and isinstance(sha256, str) \
                and _h3_mctx_module.read_header(context).get("self_id") == sha256:
            files.append(_take_delete_entry(context, "context"))
    except Exception:  # noqa: BLE001 - an unreadable header pairs with nothing: the file is not this take's
        pass
    return files, str(folder), None, False


# --- The check file: the page reads it back through its grant, so both sides see the same folder ---------------------

def _take_probe_remove(path: Path, nonce: str) -> None:
    try:
        if not path.is_symlink() and path.is_file() and path.stat().st_size == len(nonce) and path.read_text(encoding="ascii") == nonce:
            path.unlink()
    except (OSError, UnicodeError):
        pass


def _take_probe_sweep(folder: Path) -> None:
    """Check files a backend that stopped early left behind: exactly the names it writes (16 hex characters) holding
    exactly what it writes (32 hex characters), older than a minute. Any other file is never touched."""
    try:
        names = os.listdir(folder)
    except OSError:
        return
    now = time.time()
    for name in names:
        if not _TAKE_PROBE_NAME.fullmatch(name):
            continue
        try:
            path = folder / name
            info = path.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_size == 32 and now - info.st_mtime > 60 \
                    and _TAKE_PROBE_TEXT.fullmatch(path.read_text(encoding="ascii")):
                path.unlink()
        except (OSError, UnicodeError):
            pass


def _take_delete_probe(folder: Path) -> dict[str, str]:
    """Write the check file (exclusive create, 32 random hex characters) and remove it again after a short time."""
    _take_probe_sweep(folder)
    nonce = secrets.token_hex(16)
    path = folder / f"{_TAKE_PROBE_PREFIX}{secrets.token_hex(8)}.tmp"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o644)
    with os.fdopen(fd, "w", encoding="ascii") as handle:
        handle.write(nonce)
    timer = threading.Timer(_TAKE_PROBE_SECONDS, _take_probe_remove, args=(path, nonce))
    timer.daemon = True
    timer.start()
    return {"path": str(path), "nonce": nonce}


# --- Where the take is used ----------------------------------------------------------------------------------------

def _take_delete_label(row: Any) -> str:
    try:
        prompt = (row.request.get("args") or {}).get("prompt")
    except Exception:  # noqa: BLE001
        prompt = None
    return _job_label(prompt or getattr(row, "requested_basename", "")) or "Take"


def _take_delete_cut_use(state: Any, refs: set[str]) -> tuple[list[dict[str, Any]], list[str], list[str]]:
    """(cuts, selected, alternatives): clips of each cut that name one of the refs; the shots' places (slots) where it is
    the selected take, the one that plays; the places where it is only one of the other takes (Swap take). A selected
    take is used; an alternative may be deleted and stays listed at its place as deleted, no longer selectable."""
    cuts = []
    for timeline in state.get("timelines") or ():
        clips = sum(1 for track in timeline.get("tracks") or () for item in track.get("items") or ()
                    if item.get("type") == "clip" and (item.get("source") or {}).get("ref") in refs)
        if clips:
            cuts.append({"name": timeline.get("name") or "Cut", "clips": clips})
    selected, alternatives = [], []
    for slot in state.get("slots") or ():
        if slot.get("selected") in refs:
            selected.append(slot.get("name") or "Shot")
        elif any(ref in refs for ref in slot.get("takes") or ()):
            alternatives.append(slot.get("name") or "Shot")
    return cuts, selected, alternatives


def _take_delete_usage(take_id: str, project_id: str | None, sha256: str | None, path: Path | None = None) -> tuple[dict[str, Any], dict[str, str] | None]:
    # A cut names a take by its id, or its very bytes as footage from a folder (file:<sha256 of the content>).
    refs = {take_id, "file:" + sha256} if isinstance(sha256, str) and sha256 else {take_id}
    used: dict[str, Any] = {"cuts": [], "slots": [], "alternatives": [], "comparisons": 0, "decided": 0, "references": [], "chains": [],
                            "made_from_it": [], "running_from_it": 0, "unchecked": []}
    blocked: dict[str, str] | None = None
    # Work in flight that reads this take, in every scope: a take of the ledger that is still submitting, waiting or
    # running (an upscale or finish names its source by id, a continuation by its file's path) and a take still waiting
    # in the video line before the ledger.
    path_key = _take_path_key(path) if path is not None else None
    try:
        active = _take_delete_ledger("state IN ('submitting', 'queued', 'running')", (), lambda row: row.studio_job_id != take_id
                                     and row.state in _TAKE_DELETE_ACTIVE, fields=("studio_job_id", "state", "request_json"))
        waiting = [row for row in _vq_read("SELECT * FROM video_line WHERE state IN ('waiting', 'starting')", ())
                   if row.get("studio_job_id") != take_id]
    except Exception:  # noqa: BLE001 - work in flight that cannot be read may read this take: never delete blind
        return used, {"reason_code": "work_unreadable", "message": "The takes in flight cannot be read."}
    used["running_from_it"] = sum(1 for row in active if _take_delete_mentions(getattr(row, "request_json", None), take_id, path_key)) \
        + sum(1 for row in waiting if _take_delete_mentions(row.get("request_json"), take_id, path_key))
    rows: list[Any] = []
    try:
        rows = _comfy_store().list_recent(project_id=project_id, limit=_TAKE_DELETE_DERIVED_WINDOW)
    except Exception:  # noqa: BLE001 - no window: nothing derived is known
        rows = []
    root = None
    try:
        root = _h3_facts_root()
    except Exception:  # noqa: BLE001
        root = None
    for other in rows:
        if other.studio_job_id == take_id or other.state != "ready" or root is None:
            continue
        try:
            facts = _h3m_module.read_take_facts(root, other.studio_job_id) or {}
        except Exception:  # noqa: BLE001
            facts = {}
        if not facts:
            continue
        mctx = facts.get("mctx") if facts.get("mctx_state") == "paired" else None
        sources = [(facts.get(key) or {}).get("source_job") for key in ("upscale", "finish") if isinstance(facts.get(key), dict)]
        if take_id in sources or (sha256 and isinstance(mctx, dict) and sha256 in (mctx.get("parents") or [])):
            used["made_from_it"].append({"take_id": other.studio_job_id, "label": _take_delete_label(other)})
    if used["running_from_it"]:
        blocked = {"reason_code": "take_in_use", "message": "A take made from this take is still running."}
    store = _project_store_factory()
    directory = None
    if project_id is not None:
        directory = _recent_directory(_recent_project_store_factory(), project_id)
        try:
            _revision, state = _timeline_current(store, directory, project_id)
            cuts, slots, alternatives = _take_delete_cut_use(state, refs)
            used["cuts"] += cuts
            used["slots"] += slots
            used["alternatives"] += alternatives
        except Exception:  # noqa: BLE001 - a cut that cannot be read may use the take: never delete blind
            return used, {"reason_code": "cuts_unreadable", "message": "The project's cuts cannot be read."}
    # The same bytes as footage in the cuts of the other known projects (a loose take in Downloads, a folder approved in
    # two projects). Only the recent projects are known here; what could not be read is said, not guessed.
    if isinstance(sha256, str) and sha256:
        try:
            entries, _snapshot = _recent_project_store_factory()._read_entries()
        except Exception:  # noqa: BLE001
            entries = None
        if entries is None:
            used["unchecked"].append("The list of known projects could not be read.")
        else:
            others = [entry for entry in entries if isinstance(entry, dict) and entry.get("project_id") != project_id]
            unread = 0
            for entry in others[:_TAKE_DELETE_PROJECTS_MAX]:
                try:
                    _revision, state = _timeline_current(store, entry["directory"], entry["project_id"])
                    cuts, slots, alternatives = _take_delete_cut_use(state, {"file:" + sha256})
                except Exception:  # noqa: BLE001 - said below, never guessed
                    unread += 1
                    continue
                name = entry.get("name") or "Project"
                used["cuts"] += [{"name": f"{name} › {cut['name']}", "clips": cut["clips"]} for cut in cuts]
                used["slots"] += [f"{name} › {slot}" for slot in slots]
                used["alternatives"] += [f"{name} › {slot}" for slot in alternatives]
            if unread:
                used["unchecked"].append(f"The cuts of {unread} project{'' if unread == 1 else 's'} could not be read.")
            if len(others) > _TAKE_DELETE_PROJECTS_MAX:
                used["unchecked"].append(f"The cuts of {len(others) - _TAKE_DELETE_PROJECTS_MAX} older projects were not read.")
    if used["cuts"] or used["slots"]:
        blocked = {"reason_code": "take_in_cut", "message": "The take is used in a cut."}
    if project_id is None:
        return used, blocked
    try:
        for record in _review_store().records(project_id):
            if record.get("kind") == "comparison" and take_id in ((record.get("a") or {}).get("id"), (record.get("b") or {}).get("id")):
                used["comparisons"] += 1
            elif record.get("kind") == "decision" and take_id in (record.get("take_ids") or ()):
                used["decided"] += 1
    except Exception:  # noqa: BLE001 - history only: an unreadable record names nothing
        pass
    try:
        for reference in _references_document(directory).get("references") or ():
            if any(isinstance(item, dict) and item.get("id") == take_id for item in reference.get("items") or ()):
                used["references"].append(reference.get("name") or "")
    except Exception:  # noqa: BLE001
        pass
    try:
        for envelope in store.list_chains(directory, project_id=project_id):
            chain = envelope.get("chain") or {}
            if any(isinstance(take, dict) and take.get("studio_job_id") == take_id for take in chain.get("takes") or ()):
                used["chains"].append(chain.get("label") or "Shot chain")
    except Exception:  # noqa: BLE001
        pass
    return used, blocked


def _take_delete_plan(request: TakeDeletePlanRequest, *, probe: bool = True) -> dict[str, Any]:
    scope, take_id, project_id = request.owner_scope, request.take_id, request.project_id
    if _take_removed(take_id, scope):
        return _take_delete_refusal("take_removed", "The take is already deleted.")
    row = _take_delete_row(take_id)
    # A take id without a ledger row here (a project copied from another computer) names no file Continuo can vouch for:
    # nothing is offered rather than a mark that would hide the take and leave its files. A page-only failure (local-)
    # never had a row or a file.
    if (row is None and not take_id.startswith("local-")) or (row is not None and _take_delete_owner(row) != project_id):
        return _take_delete_refusal("take_not_found", "That take has no record in this scope on this computer.")
    state = _VIDEO_JOB_STATE_VIEW.get(getattr(row, "state", None), "queued") if row is not None else "failed"
    answer: dict[str, Any] = {"ok": True, "reason_code": None, "message": None, "owner_scope": scope, "take_id": take_id,
                              "state": state, "label": _take_delete_label(row) if row is not None else "Take",
                              "files": [], "folder": None, "path_reused": False, "probe": None, "engine_copy": None, "used": None,
                              "blocked": None}
    if row is not None and row.state in _TAKE_DELETE_ACTIVE:
        answer["blocked"] = {"reason_code": "take_running", "message": "The take is still running."}
        return answer
    try:
        files, folder, blocked, reused = _take_delete_files(take_id, row, project_id)
    except Exception:  # noqa: BLE001 - a record or folder that cannot be read: nothing is offered
        return _take_delete_refusal("take_unreadable", "The take's record or folder cannot be read.")
    answer.update(files=files, folder=folder, blocked=blocked, path_reused=reused)
    # ComfyUI writes every result into its own output folder first and Continuo copies it from there; that copy (on
    # the engine's machine, local or remote) is ComfyUI's and is never touched.
    if row is not None and getattr(row, "provider_id", None) == "comfyui-local" and files:
        answer["engine_copy"] = "comfyui"
    sha256, main_path = None, None
    try:
        main = _take_delete_main(row)
        sha256, main_path = (main[1], main[0]) if main and not answer["path_reused"] else (None, None)
    except Exception:  # noqa: BLE001
        sha256 = None
    # With the path reused by a newer take the bytes and the path there are that take's: only this take's id is looked for.
    try:
        used, refused = _take_delete_usage(take_id, project_id, sha256, main_path)
    except Exception:  # noqa: BLE001 - where it is used cannot be read: never delete blind
        return _take_delete_refusal("take_unreadable", "The project cannot be read.")
    answer["used"] = used
    if answer["blocked"] is None and refused is not None:
        answer["blocked"] = refused
    present = [entry for entry in files if entry["present"]]
    if probe and answer["blocked"] is None and present:
        try:
            answer["probe"] = _take_delete_probe(Path(present[0]["path"]).parent)
        except OSError:
            answer["blocked"] = {"reason_code": "folder_not_writable", "message": "The take's folder cannot be written, so nothing can go to the trash."}
    return answer


@project_router.post("/takes/delete/plan")
async def takes_delete_plan(request: TakeDeletePlanRequest) -> dict[str, Any]:
    """What deleting this take does: its own files, where it is used, what stops it. Changes nothing."""
    return await asyncio.to_thread(_take_delete_plan, request)


@project_router.post("/takes/delete")
async def takes_delete(request: TakeDeleteRequest) -> dict[str, Any]:
    """Record a take as removed after the page moved its files to the trash (the artist's hand only)."""
    if _film_caller() == "hermes":
        return _take_delete_refusal("artist_decision", "Only the artist deletes a take, in the page (right click > Delete...).")

    def work() -> dict[str, Any]:
        plan = _take_delete_plan(request, probe=False)
        if not plan.get("ok"):
            if plan.get("reason_code") == "take_removed":  # a repeated call: the first one already recorded it
                return {"ok": True, "reason_code": None, "message": None, "owner_scope": request.owner_scope, "take_id": request.take_id, "removed": True}
            return plan
        if plan["blocked"] is not None:
            return _take_delete_refusal(plan["blocked"]["reason_code"], plan["blocked"]["message"])
        present = [entry for entry in plan["files"] if entry["present"]]
        if any(entry["role"] == "take" for entry in present):
            return _take_delete_refusal("files_present", "The take's file is still in place; nothing was recorded.")
        # Only the take's own file names are recorded: the planned ones and, after an interrupted run, the names its
        # sidecars have next to the take file. What is still on disk is left, with the page's reason when it gave one.
        names = {entry["name"] for entry in plan["files"]}
        for entry in plan["files"]:
            if entry["role"] == "take":
                names |= {Path(entry["path"]).with_suffix(".flux3.json").name, _h3_mctx_module.sidecar_path(entry["path"]).name}
        trashed = list(dict.fromkeys(name for name in request.trashed if name in names))
        reasons = {item.name: item.reason for item in request.left}
        left = [{"name": entry["name"], "reason": reasons.get(entry["name"], "")} for entry in present]
        try:
            _take_removal_write(request.owner_scope, request.take_id, trashed, left)
        except OSError:
            return _take_delete_refusal("removal_io_failed", "The deletion could not be recorded.")
        try:
            film_events.jobs_changed([request.take_id], "state", request.owner_scope)
            film_events.media_changed(request.owner_scope)
        except Exception:  # noqa: BLE001 - an event never fails a route
            pass
        return {"ok": True, "reason_code": None, "message": None, "owner_scope": request.owner_scope, "take_id": request.take_id,
                "removed": True, "left": [item["name"] for item in left]}

    return await asyncio.to_thread(work)


@project_router.post("/takes/removed")
async def takes_removed(request: TakesRemovedRequest) -> dict[str, Any]:
    """The removed take ids of one scope (the Video page keeps their places so no take is renumbered)."""
    ids = await asyncio.to_thread(_takes_removed, request.owner_scope)
    return {"owner_scope": request.owner_scope, "take_ids": sorted(ids)}



# --- Every reader leaves a removed take out --------------------------------------------------------------------------

def _take_scope_of(project_id: Any) -> str:
    return "film_owner:" + (project_id if isinstance(project_id, str) and project_id else "scratch")


_take_delete_base_video_jobs = _video_jobs_for_scope


def _video_jobs_for_scope(project_id: str | None, limit: int) -> list[dict[str, Any]]:
    """The Jobs list (and Dismiss, which reads it) without removed takes."""
    listed = _take_delete_base_video_jobs(project_id, limit)
    removed = _takes_removed(_take_scope_of(project_id))
    return [job for job in listed if job.get("job_id") not in removed] if removed else listed


_take_delete_base_video_media = _video_media_for_scope


def _video_media_for_scope(project_id: str | None, limit: int, window: dict[str, int] | None = None) -> list[dict[str, Any]]:
    """The Media feed without removed takes (Show rejected included: a removed take is not a rejected one)."""
    items = _take_delete_base_video_media(project_id, limit, window)
    removed = _takes_removed(_take_scope_of(project_id))
    return [item for item in items if item.get("item_id") not in removed] if removed else items


_take_delete_base_shoot_take = _shoot_take


def _shoot_take(studio_job_id: str, project_id: str | None = None) -> Any:
    """The take resolver behind Cut, posters, recipes and control layers: a removed take is not found."""
    record = _take_delete_base_shoot_take(studio_job_id, project_id)
    owner = project_id if project_id is not None else _take_delete_owner(record)
    if _take_removed(studio_job_id, _take_scope_of(owner)):
        raise _comfy_job_store_module.JobNotFoundError()
    return record


_take_delete_base_review_file = _review_take_file


def _review_take_file(take: Any, project_id: str, roots: list[str]) -> Path:
    """A removed take is not compared again (its earlier comparisons stay as history)."""
    if isinstance(getattr(take, "id", None), str) and _take_removed(take.id, _take_scope_of(project_id)):
        raise _review_module().ReviewError("take_removed", "That take was deleted.")
    return _take_delete_base_review_file(take, project_id, roots)


_take_delete_base_timeline_enrich = _timeline_enrich


def _timeline_enrich(ops: list[dict[str, Any]], project_id: str, state: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """A deleted take is no longer selected at a place (Swap take) nor put into a cut, by hand or by Hermes (the same
    route): it stays listed among a place's other takes as deleted. The one question asked is _take_removed."""
    scope = _take_scope_of(project_id)
    for index, op in enumerate(ops or ()):
        if not isinstance(op, dict):
            continue
        name = op.get("op")
        target = op if name == "swap_take" else op.get("clip") if name in {"append", "insert", "overwrite"} else op.get("take") if name == "place_with_parent" else None
        ref = target.get("ref") if name == "swap_take" and isinstance(target, dict) else ((target or {}).get("source") or {}).get("ref") if isinstance(target, dict) else None
        if isinstance(ref, str) and _take_removed(ref, scope):
            error = studio_core.ProjectError("source_offline", f"ops[{index}]: {ref} is offline (deleted)")
            error.op_index = index
            raise error
    return _take_delete_base_timeline_enrich(ops, project_id, state)
