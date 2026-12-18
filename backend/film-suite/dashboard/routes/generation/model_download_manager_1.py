from __future__ import annotations


# --- Model downloads for ComfyUI on another computer: its ComfyUI-Manager -----------------------------------------------
# The routes of generation/model_download_1.py hand each file to the engine's built-in ComfyUI-Manager (comfyui_manager
# 4.x, ComfyUI started with --enable-manager): POST /v2/manager/queue/install_model with the pinned address and save_path
# folder[/subfolder] of workflows/model-sources.json, then POST /v2/manager/queue/start without a body, one file at a
# time on the download line. The Manager checks no hash, keeps any file of that name (also a part a restart left under
# the final name) and reports "success", and a file it has started loads to its end there; so the engine's own list
# decides before a file is sent and after its task ended, and only "size matches" is claimed. A refusal comes only as
# history result "failed" without a reason; it is stated with what the Manager requires. Continuo deletes nothing on
# that computer.

_DL_MANAGER_POLL_S = 2.0
_DL_MANAGER_QUIET_S = 1800.0  # an engine that answers nothing this long ends the wait for its file
_DL_MANAGER_CONFIG = "user/__manager/config.ini"
# comfyui_manager 4.4 (in ComfyUI from v0.47.0) loads a model only when its address, folder and name are on the Manager's
# own model list (do_install_model -> check_whitelist_for_model); the pinned addresses of workflows/model-sources.json
# are not on it, so only a built-in Manager from 4.0 to 4.3 can take them.
_DL_MANAGER_VERSIONS = ((4, 0), (4, 4))
_DL_MANAGER_ANSWERS = ("Model installation error", "Invalid model install request is detected", "A security error has occurred")


def _dl_size(count: Any) -> str:
    """As the page writes a size: GB from 1 GB, MB from 1 MB, else KB."""
    count = count if isinstance(count, int) else 0
    if count >= 1e9:
        return f"{count / 1e9:.1f} GB"
    return f"{count / 1e6:.0f} MB" if count >= 1e6 else f"{count / 1e3:.0f} KB"


def _dl_save_path(entry: dict[str, Any]) -> tuple[str, str]:
    """(save_path, filename) for the Manager: the folder, or folder/subfolder, of the pinned list; never typed."""
    name = str(entry["name"])
    parts = name.split("/")
    if (name.startswith("/") or "\\" in name or ":" in name or any(part in ("", ".", "..") for part in parts) or len(parts) > 2
            or not re.fullmatch(r"[a-z0-9_]+", str(entry["folder"]))):
        raise ValueError("model file name")
    return "/".join([entry["folder"], *parts[:-1]]), parts[-1]


def _dl_left_text(name: str, folder: str, host: str | None, size: Any, total: Any, *, part: bool) -> str:
    where, _, base = f"{folder}/{name}".rpartition("/")
    what = f"A part of {base} ({_dl_size(size)} of {_dl_size(total)})" if part else (
        f"Another file named {base} ({_dl_size(size)}, {_dl_size(total)} on record)")
    return (f"{what} is in {where} on {host}; a download through the Manager can only work once it is removed there. "
            "Continuo does not delete on that computer")


def _dl_manager_why(entry: dict[str, Any], on: str | None, manager: dict[str, Any] | None) -> tuple[str, str] | None:
    """Why the engine's Manager on another computer cannot load this file (pinned and not gated already), or None."""
    if not isinstance(entry.get("bytes"), int):
        return "no_check", "No size is on record, so the download could not be checked"
    if not manager or not manager.get("ready"):
        return "no_manager", (manager or {}).get("reason") or f"The ComfyUI-Manager on {on} does not answer"
    try:
        _dl_plain(entry)  # the same rule as on this computer: only into a model folder, as a model file
    except ValueError:
        return "name", "The folder and name on record are not a model file in a model folder"
    try:
        _dl_save_path(entry)
    except ValueError:
        return "name", "The Manager takes a file only into its folder or one subfolder below it"
    return None


async def _dl_manager(client: Any, on: str | None) -> dict[str, Any]:
    """Whether the engine's ComfyUI-Manager can take a pinned file: the built-in one from 4.0 to 4.3, without its legacy
    UI. The legacy UI, the custom-node Manager (3.x) and the built-in one from 4.4 on take only files on their own model
    list. Only a version Continuo can read is quoted back (whatever answers at that address writes these answers)."""
    try:
        version = _dl_manager_version(await client.manager_version())
    except _comfy_client_module.ComfyClientError as exc:
        if exc.http_status is None:
            raise
        try:
            old = await client.manager_legacy_version()
        except _comfy_client_module.ComfyClientError:
            old = ""
        if old:
            what = f"is {_dl_manager_version(old)}" if _dl_manager_version(old) else "is the custom-node one"
            return {"ready": False, "version": _dl_manager_version(old), "reason": f"The ComfyUI-Manager on {on} {what}; it loads only files on its own model list"}
        return {"ready": False, "version": None, "reason": f"ComfyUI on {on} answers no ComfyUI-Manager route; the Manager is there when ComfyUI starts with --enable-manager"}
    if version is None:
        return {"ready": False, "version": None, "reason": f"ComfyUI on {on} answers the ComfyUI-Manager's version route with no version Continuo can read"}
    try:
        legacy = (await client.manager_legacy_ui()).get("is_legacy_manager_ui") is True
    except (_comfy_client_module.ComfyClientError, AttributeError):
        legacy = False
    if legacy:
        return {"ready": False, "version": version, "reason": f"The ComfyUI-Manager on {on} runs its legacy UI, which loads only files on its own model list"}
    major, minor = (int(part) for part in version.lstrip("V").split(".")[:2])
    if not _DL_MANAGER_VERSIONS[0] <= (major, minor) < _DL_MANAGER_VERSIONS[1]:
        return {"ready": False, "version": version, "reason": f"The ComfyUI-Manager on {on} is {version}; from 4.4 on it loads only files on its own "
                "model list, and the pinned addresses of workflows/model-sources.json are not on it"}
    return {"ready": True, "version": version, "reason": None}


def _dl_manager_version(text: str) -> str | None:
    """A Manager's version as it answers it (V4.2.2), or None for anything else."""
    return text if re.fullmatch(r"V?\d{1,3}\.\d{1,3}(?:\.\d{1,3}){0,2}", text) else None


def _dl_manager_one(engine_key: str, key: str, job: dict[str, Any], task: dict[str, Any], progress: Any, stop: Any = None) -> dict[str, Any]:
    """One file through the engine's Manager: look, send, follow its size and the task's end, look again. Every look
    goes to the engine at the address in use, so each first asks whether that is still the address the file was sent
    to; once it is not, the file's end is not read from another engine."""
    host = _dl_place(engine_key)
    folder, name, total = job["folder"], job["name"], job["bytes"]
    client = _comfy_client_module.ComfyUIClient()
    unreachable = {"state": "failed", "code": "engine_unreachable", "reason": f"ComfyUI on {host} does not answer"}
    no_size = {"state": "failed", "code": "no_size", "reason": f"ComfyUI on {host} lists no sizes of its model files, so a file loaded "
               "there through the Manager could not be checked"}

    class Moved(Exception):
        pass

    def size_now() -> Any:
        """The file's size as the engine lists it (GET /experiment/models/<folder>), "absent", or None when the engine
        lists no sizes there (then nothing can be checked)."""
        try:
            moved = _comfy_endpoint_module.comfy_label() != engine_key
        except ValueError:
            moved = True
        if moved:
            raise Moved()
        try:
            rows = asyncio.run(client.model_files(folder))
        except _comfy_client_module.ComfyClientError as exc:
            if exc.http_status != 404:
                raise
            return None
        rows = rows if isinstance(rows, list) else []
        listed = {str(row["name"]).replace("\\", "/"): row.get("size") for row in rows if isinstance(row, dict) and isinstance(row.get("name"), str)}
        size = listed.get(name, "absent")
        return size if size == "absent" or (isinstance(size, int) and not isinstance(size, bool) and size >= 0) else None

    try:
        size = size_now()
    except Moved:
        return {"state": "failed", "code": "engine_changed", "reason": "The engine address changed before this file was sent"}
    except _comfy_client_module.ComfyClientError:
        return unreachable
    if size is None:
        return no_size
    if size == total:
        return {"state": "done", "done_bytes": total, "checked": "size"}
    if size != "absent":
        return {"state": "failed", "code": "left", "reason": _dl_left_text(name, folder, host, size, total, part=isinstance(size, int) and size < total)}
    try:
        moved_before = _comfy_endpoint_module.comfy_label() != engine_key
    except ValueError:
        moved_before = True
    if moved_before:  # changed while the engine was looked at: nothing was sent
        return {"state": "failed", "code": "engine_changed", "reason": "The engine address changed before this file was sent"}
    if stop is not None and stop.is_set():
        return {"state": "stopped", "done_bytes": 0}  # Stop came while the engine was looked at: nothing was sent
    ui_id = f"continuo-{uuid.uuid4().hex}"
    body = {"client_id": "continuo", "ui_id": ui_id, "name": name, "type": folder, "base": "other",
            "save_path": job["save_path"], "url": job["url"], "filename": job["filename"]}
    try:
        asyncio.run(client.manager_install_model(body))
        with _DL_LOCK:
            _dl_put(engine_key, key, {**task, "ui_id": ui_id, "updated": time.time()})
        asyncio.run(client.manager_queue_start())
    except _comfy_client_module.ComfyClientError as exc:
        if exc.http_status is None:
            return unreachable
        return {"state": "failed", "code": "manager_refused", "reason": f"The ComfyUI-Manager on {host} refused the request (HTTP {exc.http_status})"}
    quiet_since: float | None = None
    result: Any = None
    moved = {"state": "stopped", "code": "engine_changed", "reason": f"The engine address changed while the file was loading; the "
             f"Manager on {host} may have loaded it on, and Continuo no longer looks there"}
    while True:
        time.sleep(_DL_MANAGER_POLL_S)
        try:
            size = size_now()
            item = (asyncio.run(client.manager_history(ui_id)) or {}).get("history")
            status = asyncio.run(client.manager_queue_status()) or {}
        except Moved:
            return moved
        except _comfy_client_module.ComfyClientError:
            quiet_since = quiet_since or time.monotonic()
            _DL_LINE["quiet"] = True
            if time.monotonic() - quiet_since > _DL_MANAGER_QUIET_S:
                return {**unreachable, "reason": f"ComfyUI on {host} did not answer for {int(_DL_MANAGER_QUIET_S // 60)} minutes while the file was loading"}
            continue
        quiet_since = None
        _DL_LINE["quiet"] = False
        if isinstance(size, int):
            progress(size)
        if isinstance(item, dict) and item.get("result") is not None:
            result = item.get("result")
            break
        if not item and not status.get("pending_count") and not status.get("in_progress_count") and not status.get("is_processing"):
            break  # the Manager no longer knows the task: ComfyUI restarted
    try:
        size = size_now()
    except Moved:
        return moved
    except _comfy_client_module.ComfyClientError:
        return unreachable
    if size is None:
        return no_size
    done = isinstance(size, int) and size == total
    left = "" if done or size == "absent" else _dl_left_text(name, folder, host, size, total, part=isinstance(size, int) and size < total)
    if result == "success" and done:
        return {"state": "done", "done_bytes": total, "checked": "size"}
    if result == "success":
        reason = left or f"The Manager on {host} reported the file as loaded; ComfyUI does not list it in {folder}"
        return {"state": "failed", "code": "left" if left else "not_listed", "reason": reason}
    if result == "failed":
        reason = (f"The Manager on {host} ended the download as failed without a reason. It loads model files only when "
                  "ComfyUI listens on loopback or network_mode is personal_cloud, and security_level is normal or below, in "
                  f"{_DL_MANAGER_CONFIG} on that computer (read when ComfyUI starts); one of these may be set otherwise")
        return {"state": "failed", "code": "manager_refused", "reason": reason + (f". {left}" if left else "")}
    if result is None:
        if done:
            return {"state": "done", "done_bytes": total, "checked": "size"}
        reason = "ComfyUI restarted while the file was loading" + (f". {left}" if left else "")
        return {"state": "failed", "code": "left" if left else "engine_restarted", "reason": reason}
    # Only an answer the Manager is known to give is quoted (whatever answers at that address writes it).
    known = next((text for text in _DL_MANAGER_ANSWERS if str(result).startswith(text)), None)
    reason = (f"The Manager on {host} could not load the file" + (f" (its answer: {known})" if known else "")
              + "; ComfyUI's log on that computer names the cause")
    return {"state": "failed", "code": "manager_failed", "reason": reason + (f". {left}" if left else "")}
