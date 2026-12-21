from __future__ import annotations

# --- Work folders of a project: derived files kept out of the library, never out of reach ----------------------------
# A project can name folders that hold its own work files (passes, tiles, caches a tool writes). The role is saved in
# <project>/media_roles.json, so it travels with the project folder; a project without that file has no work folders
# and reads exactly as before (reading never writes it). A folder inside the project folder is saved relative to it,
# any other as its real path, so a moved or copied project resolves its roles in its new place and an alias spelling
# (junction, 8.3 short name) is one role.
#   PUT  /projects/settings/work-folders       add or remove ONE folder, guarded by expected_revision (artist and
#                                              Hermes: the role only hides files from the library, it approves nothing)
#   POST /projects/settings/work-folders/read  the list with each folder's status, read now
# A folder is accepted only inside the project's approved folders (revoked ones excluded) and never when it holds the
# project folder, its output folder or its media/ folder. Every read checks that again (the output folder can be set
# into a marked folder later): such a role reads "holds_project", stays saved and removable and is not applied, so the
# output never leaves the library; a role inside the output stays the artist's choice. Only an "active" role (inside
# an approved folder, holding none of them, there now) is applied: Start's count and cover and /media/list for the
# project read it on the server (_scan_media_roots excluded_dirs), the request never sends a filter. Rights, file access, references, the cut and export are unchanged.

WORK_FOLDERS_FILE = "media_roles.json"
WORK_FOLDERS_SCHEMA = "studio.media-roles/1"
WORK_FOLDERS_MAX = 64
_WORK_FOLDERS_FILE_MAX_BYTES = 256 * 1024
_WORK_FOLDERS_LOCK = _thread.allocate_lock()


class _WorkFoldersUnreadable(Exception):
    """The role file exists but is not a role list this version reads; it is never overwritten."""


class ProjectWorkFoldersReadRequest(_ProjectRequest):
    project_ref: ProjectReference


class ProjectWorkFoldersWriteRequest(_ProjectRequest):
    project_ref: ProjectReference
    expected_revision: int = Field(ge=0)
    action: Literal["add", "remove"]
    folder: str = Field(min_length=1, max_length=32767)


def _work_folders_stored(directory: str) -> dict[str, Any]:
    """{revision, work_folders: [{path, by}]} as saved; revision 0 and no folders without the file."""
    path = Path(directory) / WORK_FOLDERS_FILE
    if not path.exists():
        return {"revision": 0, "work_folders": []}
    try:
        if not path.is_file() or path.stat().st_size > _WORK_FOLDERS_FILE_MAX_BYTES:
            raise ValueError("not a role file")
        value = json.loads(_win_io.read_text(path, encoding="utf-8"))
        revision, entries = value["revision"], value["work_folders"]
        if value.get("schema") != WORK_FOLDERS_SCHEMA or type(revision) is not int or revision < 0 \
                or not isinstance(entries, list) or len(entries) > WORK_FOLDERS_MAX:
            raise ValueError("not a role file")
        folders = [{"path": e["path"], "by": e.get("by") if e.get("by") in ("artist", "hermes") else "artist"}
                   for e in entries]
        if not all(isinstance(f["path"], str) and f["path"].strip() for f in folders):
            raise ValueError("not a role file")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise _WorkFoldersUnreadable(str(exc)) from None
    return {"revision": revision, "work_folders": folders}


def _work_folder_path(directory: str, saved: str) -> tuple[str, bool]:
    """(absolute folder, saved relative) of one saved role; a relative role is resolved inside the project folder."""
    if os.path.isabs(saved) and (os.name != "nt" or os.path.splitdrive(saved)[0]):
        return os.path.realpath(saved), False
    return os.path.realpath(os.path.join(os.path.realpath(directory), *saved.split("/"))), True


def _work_folder_project_roots(directory: str, project_id: str) -> list[str]:
    """The project's server folders (approved, output, media/) without revoked ones, as comparable real paths."""
    reference = ProjectReference(project_id=project_id, directory=str(directory))
    roots = _approved_roots_module.without_revoked(_manifest_roots_of(reference), _folder_grants().revoked())
    return [c for c in (_approved_roots_module.canonical(r) for r in roots if isinstance(r, str)) if c]


def _work_folder_held(directory: str, project_id: str) -> list[str]:
    """The folders no work folder may hold, read now: the project folder, its current output folder and media/.

    Comparable real paths; nothing is created (the default output may not exist yet)."""
    held = (str(directory), str(_project_output_resolve(directory, project_id)[0]), str(_project_media_dir(directory)))
    return [c for c in (_approved_roots_module.canonical(p) for p in held) if c]


def _work_folder_status(folder: str, relative: bool, project_real: str, roots: list[str], held: list[str]) -> str:
    key = _approved_roots_module.canonical(folder)
    holders = [r for r in roots if key and _approved_roots_module.within(key, r)]
    if not holders or (relative and not _approved_roots_module.within(key, project_real)):
        return "outside_project"  # e.g. a root removed later, or a hand-edited ../ or drive root: reported, not applied
    if any(_approved_roots_module.within(h, key) for h in held):
        return "holds_project"  # e.g. the output folder set into it later: reported, kept, not applied
    if not any(os.path.isdir(r) for r in holders):
        return "offline"
    return "active" if os.path.isdir(folder) else "missing"


def _project_work_folders_view(directory: str, project_id: str) -> dict[str, Any]:
    """{revision, work_folders: [{folder, status, by}]} of one project, read now (raises for a foreign project)."""
    _project_store_factory().read_project(directory, expected_project_id=project_id)
    stored = _work_folders_stored(directory)
    roots = _work_folder_project_roots(directory, project_id)
    held = _work_folder_held(directory, project_id) if stored["work_folders"] else []
    project_real = _approved_roots_module.canonical(str(directory)) or os.path.normcase(str(directory))
    folders = []
    for entry in stored["work_folders"]:
        folder, relative = _work_folder_path(directory, entry["path"])
        folders.append({"folder": folder, "status": _work_folder_status(folder, relative, project_real, roots, held),
                        "by": entry["by"]})
    return {"revision": stored["revision"], "work_folders": folders}


def _project_work_dirs(directory: str, project_id: str) -> list[str]:
    """The project's active work folders, the exclusions its listings apply; nothing when unreadable (hide nothing)."""
    if not (Path(directory) / WORK_FOLDERS_FILE).exists():
        return []  # no role file (every old project): no manifest or grants read, Start asks this per recent project
    try:
        view = _project_work_folders_view(directory, project_id)
    except Exception:  # noqa: BLE001 - an unreadable role file or project hides no media
        return []
    return [entry["folder"] for entry in view["work_folders"] if entry["status"] == "active"]


def _project_work_dirs_of(project_ref: Any) -> list[str]:
    """/media/list: the saved work folders of the request's project; Loose work has none."""
    if project_ref is None:
        return []
    try:
        return _project_work_dirs(_project_reference_directory(project_ref), project_ref.project_id)
    except Exception:  # noqa: BLE001 - an unknown project hides no media
        return []


def _work_folders_refusal(code: str, message: str, revision: int | None = None) -> dict[str, Any]:
    answer: dict[str, Any] = {"ok": False, "reason_code": code, "message": message}
    if revision is not None:
        answer["revision"] = revision
    return answer


def _project_work_folders_change(directory: str, project_id: str, request: ProjectWorkFoldersWriteRequest,
                                 by: str) -> dict[str, Any]:
    _project_store_factory().read_project(directory, expected_project_id=project_id)
    forms, unusable = _media_exclusions([request.folder])
    if unusable or not forms:
        return _work_folders_refusal("folder_invalid", "Name the folder by its full path.")
    target = forms[0]
    with _WORK_FOLDERS_LOCK:
        stored = _work_folders_stored(directory)
        if stored["revision"] != request.expected_revision:
            return _work_folders_refusal("stale_revision", "The work folders changed; read them again.", stored["revision"])
        entries = stored["work_folders"]
        keys = [_approved_roots_module.canonical(_work_folder_path(directory, e["path"])[0]) for e in entries]
        if request.action == "remove":
            if target not in keys:
                return _work_folders_refusal("folder_not_marked", "That folder is not a work folder of this project.")
            kept = [e for e, key in zip(entries, keys) if key != target]
        else:
            if target in keys:
                return {"changed": False}
            real = os.path.realpath(os.path.expanduser(request.folder.strip()))
            if not os.path.isdir(real):
                return _work_folders_refusal("folder_missing", "That folder does not exist.")
            if not any(_approved_roots_module.within(target, root) for root in _work_folder_project_roots(directory, project_id)):
                return _work_folders_refusal("folder_not_in_project", "Only a folder inside this project's approved folders can be a work folder.")
            if any(_approved_roots_module.within(h, target) for h in _work_folder_held(directory, project_id)):
                return _work_folders_refusal("folder_holds_project", "A work folder cannot hold the project, its output or its media folder.")
            if len(entries) >= WORK_FOLDERS_MAX:
                return _work_folders_refusal("work_folders_full", f"A project has at most {WORK_FOLDERS_MAX} work folders.")
            project_real = os.path.realpath(str(directory))
            inside = _approved_roots_module.within(target, _approved_roots_module.canonical(project_real) or "")
            saved = os.path.relpath(real, project_real).replace(os.sep, "/") if inside else real
            kept = [*entries, {"path": saved, "by": by}]
        path = Path(directory) / WORK_FOLDERS_FILE
        temporary = path.with_name(f".{WORK_FOLDERS_FILE}.{uuid.uuid4().hex}.tmp")
        try:
            temporary.write_text(json.dumps({"schema": WORK_FOLDERS_SCHEMA, "revision": stored["revision"] + 1,
                                             "work_folders": kept}, ensure_ascii=False, indent=1), encoding="utf-8")
            _win_io.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
    return {"changed": True}


def _work_folders_project_failure(exc: BaseException) -> dict[str, Any]:
    if isinstance(exc, _WorkFoldersUnreadable):
        return _work_folders_refusal("work_folders_unreadable", "The project's work-folder file cannot be read; it was left as it is.")
    return {"ok": False, **_project_error_response(exc)}


@project_router.post("/projects/settings/work-folders/read")
async def projects_work_folders_read(request: ProjectWorkFoldersReadRequest) -> dict[str, Any]:
    """The project's work folders with their status (active, missing, offline, outside_project, holds_project), each
    checked now. Never writes."""
    try:
        directory = _project_reference_directory(request.project_ref)
        view = await asyncio.to_thread(_project_work_folders_view, directory, request.project_ref.project_id)
    except (_WorkFoldersUnreadable, studio_core.ProjectError) as exc:
        return _work_folders_project_failure(exc)
    return {"ok": True, "reason_code": None, "message": None, **view}


@project_router.put("/projects/settings/work-folders")
async def projects_work_folders_write(request: ProjectWorkFoldersWriteRequest) -> dict[str, Any]:
    """Add or remove ONE work folder of the project (artist and Hermes); the answer is the list read after it."""
    project_id = request.project_ref.project_id
    try:
        directory = _project_reference_directory(request.project_ref)
        done = await asyncio.to_thread(_project_work_folders_change, directory, project_id, request, _film_caller())
        if done.get("ok") is False:
            return done
        view = await asyncio.to_thread(_project_work_folders_view, directory, project_id)
    except (_WorkFoldersUnreadable, studio_core.ProjectError) as exc:
        return _work_folders_project_failure(exc)
    except OSError:
        return _work_folders_refusal("work_folders_write_failed", "The work folders could not be saved; nothing changed.")
    if done.get("changed"):
        try:
            film_events.media_changed("film_owner:" + project_id)  # Media, Start and Hermes read the listing again
        except Exception:  # noqa: BLE001 - an event never fails a route
            pass
    return {"ok": True, "reason_code": None, "message": None, "changed": bool(done.get("changed")), **view}
