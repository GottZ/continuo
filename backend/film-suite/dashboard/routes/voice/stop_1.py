from __future__ import annotations


_VOICE_STOPPED: dict[str, dict[str, Any]] = {}


class VoiceStopRequest(VoiceProjectRequest):
    take_id: str = Field(pattern=rf"^(?:voice-[0-9a-f]{{32}}|{_take_ids_module.STUDIO_JOB_ID_BODY})$")


def _voice_stop(reference: ProjectReference, take_id: str) -> dict[str, Any]:
    _directory, project_id, _roots = _voice_project(reference)
    store = _comfy_store()

    def terminal() -> dict[str, Any]:
        with _VOICE_QUEUE_LOCK:
            prior = _VOICE_STOPPED.get(take_id)
        if prior and prior["project_id"] == project_id:
            return _audio_stop_receipt("cancelled", prior["reason"])
        try:
            row = store.get_by_client_request_id(take_id) if take_id.startswith("voice-") else store.get_job(take_id)
        except _comfy_job_store_module.JobNotFoundError:
            row = None
        if row is None or row.request.get("project_id") != project_id or row.connection_id != _VOICE_CONNECTION:
            raise _voice_store_module.VoiceStoreError("take_unknown", "That take is not in this project")
        if not row.is_terminal:
            return {"state": "not_stopped", "message": "The take runs in another Hermes on this computer. Stop it there"}
        return _audio_stop_receipt(row.state, row.reason_code)

    with _VOICE_QUEUE_LOCK:
        item = next((entry for entry in _VOICE_QUEUE if entry["project_id"] == project_id
                     and take_id in (entry["client_request_id"], entry["studio_job_id"])), None)
    if item is None:
        return terminal()

    def stopped(reason: str) -> None:
        if item.get("studio_job_id"):
            _audio_cancel_row(store, item["studio_job_id"], reason)
            _VOICE_PROGRESS.pop(item["studio_job_id"], None)
        else:
            with _VOICE_QUEUE_LOCK:
                _VOICE_STOPPED[item["client_request_id"]] = {
                    **{k: item[k] for k in ("project_id", "line_id", "target_id", "seed", "client_request_id")},
                    "state": "cancelled", "reason": reason, "error": _audio_stop_receipt("cancelled", reason)["message"],
                }
                for key in list(_VOICE_STOPPED)[:-_VOICE_REQUESTS_KEEP]:
                    _VOICE_STOPPED.pop(key)

    return item["stop"].stop(stopped, terminal)


@router.post("/voice/stop")
async def voice_stop(request: VoiceStopRequest):
    """Stop one voice take in this project, or report its existing terminal state."""
    try:
        return await asyncio.to_thread(_voice_stop, request.project_ref, request.take_id)
    except Exception as exc:  # noqa: BLE001
        return _voice_error(exc)
