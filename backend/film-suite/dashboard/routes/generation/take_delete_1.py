from __future__ import annotations

import asyncio
import contextlib
import hashlib
import importlib.util
import json
import os
import stat
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# --- Delete a take (Video take strip, Media: right click > Delete...; Hermes: continuo_suite_action delete_take) ------
# A take's own files go to the trash of the computer they are on and the take is recorded as removed; nothing is erased.
# One service for the artist and Hermes: the page's confirmation (a person decides) calls POST /takes/delete, which does
# all of it in one call, in an order that keeps every stop recoverable:
#   1. The plan (also POST /takes/delete/plan, for the confirmation) names the take's own files (only what Continuo
#      published for this take, inside the folder it was published to and, for a project, inside the project's output
#      folder; no link between that folder and the file; the take file by its recorded sha256, the recipe by its job
#      id, the H3 context by the take it pairs with), where the take is used, and what stops a delete.
#   2. The backend moves the files to the trash itself (studio_core/os_trash.py: the Recycle Bin, the Finder's Trash or
#      the XDG trash; never a delete). It knows and checks the path, so no folder grant is needed. The take file goes
#      first: when it cannot go to a trash, nothing has changed and the reason is answered. Then its companions.
#   3. Then the mark. If the backend stops between 2 and 3 the take stays listed (its file in the trash) and Delete
#      again finishes: a file already gone is skipped, the mark is written once.
# The ledger row is never changed: its published fields are write-once, and a new column would make the ledger
# unreadable for every build without it (one unreadable record closes a whole store). The mark is one small file per
# take beside the ledger; an unreadable or missing mark removes nothing (the take shows again, without its file), and
# it never blocks another take or store. Readers leave a removed take out by id: the Jobs list, the Media feed, the
# take resolver behind Cut, posters and finish/upscale, comparisons, the H3 lineage, Swap take. The Video page keeps
# the take's place in its own list, so no other take is renumbered.
# A direct agent call of POST /takes/delete is refused: Hermes asks through the page, where the artist decides.

# Lane-free helper, loaded by path like the other studio_core leaves: moves one file to its computer's trash.
_os_trash_spec = importlib.util.spec_from_file_location("film_suite_os_trash", Path(__file__).with_name("studio_core") / "os_trash.py")
_os_trash = importlib.util.module_from_spec(_os_trash_spec)
_os_trash_spec.loader.exec_module(_os_trash)

_TAKE_DELETE_SCHEMA = "studio.take-removal/1"
_TAKE_DELETE_ID_PATTERN = r"^(" + _take_ids_module.STUDIO_JOB_ID_BODY + r"|local-[A-Za-z0-9_.:-]{1,90})$"
_TAKE_DELETE_LOCK = threading.Lock()
_TAKE_DELETE_ACTIVE = ("submitting", "queued", "running")
_TAKE_DELETE_DERIVED_WINDOW = 200
_TAKE_DELETE_PROJECTS_MAX = 50  # known projects whose cuts are read for the take's bytes as footage


class TakeDeletePlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    owner_scope: str = Field(pattern=_OWNER_SCOPE_PATTERN, min_length=18, max_length=47)
    take_id: str = Field(pattern=_TAKE_DELETE_ID_PATTERN, max_length=100)

    @property
    def project_id(self) -> str | None:
        leaf = self.owner_scope[len("film_owner:"):]
        return None if leaf == "scratch" else leaf


class TakeDeleteRequest(TakeDeletePlanRequest):
    pass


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
    entry.update(present=True, bytes=st.st_size, mtime_ms=st.st_mtime_ns / 1e6, file_id=[st.st_dev, st.st_ino])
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


def _take_delete_place_jobs(store: Any, directory: Any, project_id: str, take_id: str, state: Any, unchecked: list[str]) -> list[dict[str, str]]:
    """1.3.0 takes per place: a place job whose result is this take and not yet among its place's takes (pending, or
    finished and not attached: once deleted it is not added), and an open place job asked for while this take played."""
    try:
        entries = store.read_place_jobs(directory, project_id=project_id)["jobs"]
    except Exception:  # noqa: BLE001 - said, not guessed
        unchecked.append("The place jobs of this project could not be read.")
        return []
    names = {slot.get("id"): slot.get("name") or "Shot" for slot in state.get("slots") or ()}
    open_jobs = [(entry, entry.get("binding") or {}, take_id in (entry.get("job_id"), entry.get("result"))) for entry in entries
                 if entry.get("status") in ("pending", "finished")]
    return [{"place": names.get(binding.get("place"), "Shot"), "role": "result" if result else "source", "status": entry["status"]}
            for entry, binding, result in open_jobs if result or binding.get("source_ref") == take_id]


def _take_delete_usage(take_id: str, project_id: str | None, sha256: str | None, path: Path | None = None) -> tuple[dict[str, Any], dict[str, str] | None]:
    # A cut names a take by its id, or its very bytes as footage from a folder (file:<sha256 of the content>).
    refs = {take_id, "file:" + sha256} if isinstance(sha256, str) and sha256 else {take_id}
    used: dict[str, Any] = {"cuts": [], "slots": [], "alternatives": [], "comparisons": 0, "decided": 0, "references": [], "chains": [],
                            "made_from_it": [], "running_from_it": 0, "unchecked": [], "place_jobs": []}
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
        used["place_jobs"] = _take_delete_place_jobs(store, directory, project_id, take_id, state, used["unchecked"])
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
        # What this check never reads, said every time: other projects' footage outside their cuts, and projects that are
        # not in Recent (the start screen's list of known projects).
        used["unchecked"] += ["Footage of other projects that is not in a cut.", "Projects that are not in Recent."]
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


def _take_delete_plan(request: TakeDeletePlanRequest) -> dict[str, Any]:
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
                              "files": [], "folder": None, "path_reused": False, "used": None, "blocked": None}
    if row is not None and row.state in _TAKE_DELETE_ACTIVE:
        answer["blocked"] = {"reason_code": "take_running", "message": "The take is still running."}
        return answer
    try:
        files, folder, blocked, reused = _take_delete_files(take_id, row, project_id)
    except Exception:  # noqa: BLE001 - a record or folder that cannot be read: nothing is offered
        return _take_delete_refusal("take_unreadable", "The take's record or folder cannot be read.")
    answer.update(files=files, folder=folder, blocked=blocked, path_reused=reused)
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
    return answer


@project_router.post("/takes/delete/plan")
async def takes_delete_plan(request: TakeDeletePlanRequest) -> dict[str, Any]:
    """What deleting this take does: its own files, where it is used, what stops it. Changes nothing."""
    return await asyncio.to_thread(_take_delete_plan, request)


def _take_trash(path: Path) -> None:
    """Move one file to the trash of its computer (studio_core/os_trash.py); FileNotFoundError when it is gone already,
    TrashRefused when it cannot go to a trash (it stays)."""
    _os_trash.move_to_trash(path)


_TAKE_DELETE_RUNNING: dict[str, list[Any]] = {}  # scope and take id -> [lock, deletes holding or waiting for it]
_TAKE_DELETE_RUNNING_GUARD = threading.Lock()


@contextlib.contextmanager
def _take_delete_one_at_a_time(owner_scope: str, take_id: str) -> Any:
    """One delete of a take at a time: a second one (the artist's and Hermes' at once, two windows) waits for the first
    and then finds the take recorded, "already deleted", instead of a file that changed under it."""
    key = owner_scope + "\n" + take_id
    with _TAKE_DELETE_RUNNING_GUARD:
        entry = _TAKE_DELETE_RUNNING.setdefault(key, [threading.Lock(), 0])
        entry[1] += 1
    try:
        with entry[0]:
            yield
    finally:
        with _TAKE_DELETE_RUNNING_GUARD:
            entry[1] -= 1
            if not entry[1]:
                del _TAKE_DELETE_RUNNING[key]


def _take_delete_still_planned(entry: dict[str, Any]) -> bool:
    """The file is the one the plan measured (the same file by device and number, size and modification time), right
    before it moves."""
    try:
        info = os.lstat(entry["path"])
    except OSError:
        return False
    return stat.S_ISREG(info.st_mode) and [info.st_dev, info.st_ino] == entry.get("file_id") and info.st_size == entry["bytes"] \
        and abs(info.st_mtime_ns / 1e6 - entry["mtime_ms"]) < 0.001


@project_router.post("/takes/delete")
async def takes_delete(request: TakeDeleteRequest) -> dict[str, Any]:
    """Delete a take: its own files to the trash of their computer (the take file first), then the mark. Called by the
    page's confirmation, where the artist decides (also when Hermes asked, continuo_suite_action delete_take)."""
    if _film_caller() == "hermes":
        return _take_delete_refusal("artist_decision", "Only the artist deletes a take, in the page's confirmation.")

    already = {"ok": True, "reason_code": None, "message": None, "owner_scope": request.owner_scope, "take_id": request.take_id,
               "removed": True, "already": True, "trashed": [], "left": [], "notes": []}

    def work() -> dict[str, Any]:
        with _take_delete_one_at_a_time(request.owner_scope, request.take_id):
            return deleting()

    def refused(code: str, message: str) -> dict[str, Any]:
        # The mark is read again first: a delete of this take that finished meanwhile is the answer.
        return dict(already) if _take_removed(request.take_id, request.owner_scope) else _take_delete_refusal(code, message)

    def deleting() -> dict[str, Any]:
        plan = _take_delete_plan(request)
        if not plan.get("ok"):
            if plan.get("reason_code") == "take_removed":  # a repeated call: the first one already recorded it
                return dict(already)
            return plan
        if plan["blocked"] is not None:
            return _take_delete_refusal(plan["blocked"]["reason_code"], plan["blocked"]["message"])
        trashed: list[str] = []
        left: list[dict[str, str]] = []
        notes: list[str] = []
        for entry in [entry for entry in plan["files"] if entry["present"]]:  # the take file first (plan order)
            take_file = entry["role"] == "take"
            if not _take_delete_still_planned(entry):
                if take_file:
                    return refused("file_changed", "The take's file changed after Continuo made it.")
                left.append({"name": entry["name"], "reason": "The file changed."})
                continue
            try:
                _take_trash(Path(entry["path"]))
            except FileNotFoundError:
                if os.path.lexists(entry["path"]):  # something else was missing: the file is still here
                    if take_file:
                        return refused("not_moved", "The file could not be moved to the trash.")
                    left.append({"name": entry["name"], "reason": "The file could not be moved to the trash."})
                    continue
            except _os_trash.TrashRefused as exc:
                if os.path.lexists(entry["path"]):
                    if take_file:  # nothing has changed: the take stays as it was
                        return refused(exc.code, exc.message)
                    left.append({"name": entry["name"], "reason": exc.message})
                    continue
                notes.append(f"{entry['name']}: {exc.message}")  # gone although the trash answered otherwise: said, not hidden
            trashed.append(entry["name"])
        try:
            _take_removal_write(request.owner_scope, request.take_id, trashed, left)
        except OSError:
            return _take_delete_refusal("removal_io_failed", "The files are in the trash; the deletion could not be recorded.")
        try:
            film_events.jobs_changed([request.take_id], "state", request.owner_scope)
            film_events.media_changed(request.owner_scope)
        except Exception:  # noqa: BLE001 - an event never fails a route
            pass
        return {"ok": True, "reason_code": None, "message": None, "owner_scope": request.owner_scope, "take_id": request.take_id,
                "removed": True, "trashed": trashed, "left": [item["name"] for item in left], "notes": notes}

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


def _shoot_take(studio_job_id: str, project_id: str | None = None, *, clip_digest=None) -> Any:
    """The take resolver behind Cut, posters, recipes and control layers: a removed take is not found."""
    record = (_take_delete_base_shoot_take(studio_job_id, project_id) if clip_digest is None else
              _take_delete_base_shoot_take(studio_job_id, project_id, clip_digest=clip_digest))
    owner = project_id if project_id is not None else _take_delete_owner(record)
    if _take_removed(studio_job_id, _take_scope_of(owner)):
        error = _comfy_job_store_module.JobNotFoundError()
        error.take_removed = True  # timeline/resolver.py: offline with the reason "deleted" (Undo across a delete)
        raise error
    return record


_take_delete_base_review_file = _review_take_file


def _review_take_file(take: Any, project_id: str, roots: list[str]) -> Path:
    """A removed take is not compared again (its earlier comparisons stay as history)."""
    if isinstance(getattr(take, "id", None), str) and _take_removed(take.id, _take_scope_of(project_id)):
        raise _review_module().ReviewError("take_removed", "That take was deleted.")
    return _take_delete_base_review_file(take, project_id, roots)


_take_delete_base_vsr_source = _vsr_source


def _vsr_source(take: str, project_id: str | None) -> tuple[Any, Path]:
    """Upscale (RelayVSR, SeedVR2): a removed take is no source, also once its file is back from the trash."""
    if _take_removed(take, _take_scope_of(project_id)):
        raise _vsr_module.VideoUpscaleError("That take was deleted", "take_removed")
    return _take_delete_base_vsr_source(take, project_id)


_take_delete_base_h3f_source = _h3f_source


def _h3f_source(request: Any, plan: Any) -> tuple[Any, Path, dict[str, Any]]:
    """Finish and the H3 upscale: a removed take is no source."""
    if _take_removed(plan.get("take"), _take_scope_of(request.project_id)):
        raise _h3f_module.H3FinishError("That take was deleted", "take_removed")
    return _take_delete_base_h3f_source(request, plan)


_take_delete_base_scene_file = _scene_file


def _scene_file(project_ref: Any, take_id: str | None, media_id: str | None, path: str | None) -> tuple[Path, str, dict[str, Any]]:
    """Scene analysis: a removed take is not read."""
    if take_id is not None and _take_removed(take_id, _take_scope_of(project_ref.project_id)):
        raise _SceneError("take_removed", "That take was deleted.")
    return _take_delete_base_scene_file(project_ref, take_id, media_id, path)


_take_delete_base_timeline_enrich = _timeline_enrich


def _take_delete_clip_ref(state: Any, op: dict[str, Any]) -> Any:
    """The ref the named clip plays in the cut the op names (bind_place); None when there is no such clip."""
    wanted = op.get("timeline", state.get("active")) if isinstance(state, dict) else None
    return None if wanted is None else next((((item.get("source") or {}).get("ref")) for timeline in state.get("timelines") or () if timeline.get("id") == wanted
                 for track in timeline.get("tracks") or () for item in track.get("items") or ()
                 if item.get("type") == "clip" and item.get("id") == op.get("clip")), None)


def _timeline_enrich(ops: list[dict[str, Any]], project_id: str, state: dict[str, Any] | None = None, *rest: Any, **named: Any) -> list[dict[str, Any]]:
    """A deleted take is no longer selected at a place (Swap take), added to one (add_alternative), bound as a clip's
    place (bind_place: the take the clip plays) nor put into a cut, by hand or by Hermes (the same route): it stays
    listed among a place's other takes as deleted. The one question asked is _take_removed. Any further argument of the
    wrapped function (1.3.0 adds ``reserved``) is passed through as it came."""
    scope = _take_scope_of(project_id)
    for index, op in enumerate(ops or ()):
        if not isinstance(op, dict):
            continue
        name = op.get("op")
        target = op if name == "swap_take" else op.get("clip") if name in {"append", "insert", "overwrite"} else op.get("take") if name == "place_with_parent" else None
        ref = target.get("ref") if name == "swap_take" and isinstance(target, dict) else ((target or {}).get("source") or {}).get("ref") if isinstance(target, dict) else None
        ref = op.get("ref") if name == "add_alternative" else _take_delete_clip_ref(state, op) if name == "bind_place" else ref
        if isinstance(ref, str) and _take_removed(ref, scope):
            error = studio_core.ProjectError("source_offline", f"ops[{index}]: {ref} is offline (deleted)")
            error.op_index = index
            raise error
    return _take_delete_base_timeline_enrich(ops, project_id, state, *rest, **named)
