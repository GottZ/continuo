from __future__ import annotations

# --- A take made FOR a place (CUT-129) -------------------------------------------------------------------------------
#
# /submit (generation/lifecycle_1.py) and the Image submits take an optional for_place {clip, timeline?,
# expected_revision} with a project. Then the server, not the caller, ties the job to the clip's own place:
# 1. replace_take binds the place when the clip has none (one revision "Own alternatives", nothing visible, nothing
#    chosen) and registers the job id the server mints NOW as pending, with its request {id, kind}. Every refusal of
#    this step (stale revision, locked lane, unknown clip, a place shared after a split) answers before any job exists:
#    nothing is submitted.
# 2. The generation runs under exactly that id: a Video take's ledger row or line row takes it from
#    _place_job_reserved_for (managed_submit_1.py, video_line_order_1.py); an Image picture's id is the pure hash of
#    its request (image_job_store._make_job), so it is worked out before the submit and compared after it.
# 3. A submit that made no job, or whose job failed at once, withdraws the registration (no pending binding is left).
#    Should the generation answer another id after all, that id is registered for the place instead.
# The job then finishes through the real completion paths (poll / _announce_image_jobs) and its result joins the place
# once, never selected. A replay of the same request id answers the same job and binds nothing again; the same request
# id for another clip, or a request id first used without for_place, is request_id_conflict. A crash between 1 and 2
# leaves a pending job whose id no ledger knows: reconcile withdraws it (_place_submit_orphans), never a read.

_PLACE_JOB_RESERVED: Any = __import__("contextvars").ContextVar("film_suite_place_job_reserved", default=None)
_PLACE_SUBMITS_IN_FLIGHT: set[str] = set()


def _place_job_reserved_for(client_request_id: Any) -> str | None:
    """The job id a take for a place was registered under, while its submit runs (managed_submit / the line use it)."""
    held = _PLACE_JOB_RESERVED.get()
    return held[1] if isinstance(held, tuple) and held[0] == client_request_id else None


# The refusals of a submit for a place that are not timeline errors: never retryable as sent, with what to send instead.
_PLACE_NEXT = {"for_place_project_missing": "Send the take with its project (project_id and project_ref; for a picture the project's owner_scope).",
               "for_place_one_take": "Send one take or picture for the place; a run of several goes without for_place.",
               "request_id_conflict": "Use a new request id for this clip; the old one belongs to another request."}


def _place_refusal(code: str, message: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": f"Generation submission failed: {message}", "reason_code": code,
            "place_refused": body or {"code": code, "message": message, "retryable": False, "next": _PLACE_NEXT.get(code, "")}}


# A submit for an unbound clip binds it (one revision) before it sends; when the send then fails, the bind stays
# (nothing visible) and the caller's retry still names its old expected_revision; a parallel submit for the same clip
# saw the same revision. Revisions after expected_revision that do nothing but bind THIS clip are taken: each is
# compared by content with the revision before it (the clip's slot moved to a new place holding only its own take,
# nothing else changed) - never by its reason, which a caller can write. At most _PLACE_BIND_GAP of them.
_PLACE_BIND_GAP = 4


def _place_bind_only(prev: dict[str, Any], cur: dict[str, Any], clip_id: str) -> bool:
    place = _timeline_module("ops_place")

    def clip_of(state: dict[str, Any]) -> dict[str, Any] | None:
        return next((i for t in state["timelines"] for tr in t["tracks"] for i in tr.get("items") or () if i.get("id") == clip_id), None)
    before, after = copy.deepcopy(prev), copy.deepcopy(cur)
    old, new = clip_of(before), clip_of(after)
    if old is None or new is None:
        return False
    slot = new["source"].get("slot")
    if not place.is_place(slot) or slot == old["source"].get("slot") or any(s["id"] == slot for s in before["slots"]):
        return False
    own = next((s for s in after["slots"] if s["id"] == slot), None)
    if own is None or own["takes"] != [new["source"]["ref"]] or own["selected"] != new["source"]["ref"]:
        return False
    if "slot" in old["source"]:
        new["source"]["slot"] = old["source"]["slot"]
    else:
        new["source"].pop("slot")
    after["slots"] = [s for s in after["slots"] if s["id"] != slot]
    return json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True)


def _place_bind_gap(store: Any, directory: str, project_id: str, expected: int, clip_id: str) -> int | None:
    """The current revision when every revision after ``expected`` only binds ``clip_id`` (else None)."""
    revision, state = _timeline_current(store, directory, project_id)
    if not expected < revision <= expected + _PLACE_BIND_GAP:
        return None
    try:
        states = [store.read_timeline_revision(directory, project_id=project_id, revision=n)["state"] for n in range(expected, revision)] + [state]
    except (studio_core.ProjectError, ValueError, OSError, KeyError):
        return None
    return revision if all(_place_bind_only(a, b, clip_id) for a, b in zip(states, states[1:])) else None


def _place_submit_context(store: Any, directory: str, project_id: str, target: Any, job_id: str, by: str,
                          request: dict[str, Any], submitting: str | None = None) -> dict[str, Any]:
    """Step 1: bind (if needed) and register ``job_id`` for the place; raises the refusal."""
    expected = target.expected_revision
    for _attempt in range(3):
        replace = TimelineReplaceTakeRequest(project_ref=ProjectReference(project_id=project_id), expected_revision=expected,
                                             clip=target.clip, timeline=target.timeline, job_id=job_id, by="artist" if by == "artist" else "hermes")
        try:
            return _timeline_replace_take(store, directory, project_id, replace, by, job_request=request, refuse_locked=True,
                                          submitting=submitting)
        except studio_core.ProjectError as exc:
            if exc.code != "timeline_conflict":
                raise
            accepted = _place_bind_gap(store, directory, project_id, target.expected_revision, target.clip)
            if accepted is None or accepted == expected:
                raise
            expected = accepted
    raise studio_core.ProjectError("timeline_conflict", "the timeline kept changing")


def _place_submit_owner() -> str:
    """This process's token (pid:start): the owner of the in-flight mark (generation/take_owner.py)."""
    return _take_owner_module().process_token()


def _place_submit_done(store: Any, directory: str, project_id: str, job_id: str) -> None:
    """L2: the submit answered or ended: the registration's in-flight mark goes (no-op when withdrawn)."""
    jobs = _timeline_module("place_jobs")
    _timeline_place_job_save(store, directory, project_id, lambda l: jobs.submitted(l, job_id))


def _place_submit_withdraw(store: Any, directory: str, project_id: str, job_id: str) -> None:
    jobs = _timeline_module("place_jobs")
    _timeline_place_job_save(store, directory, project_id, lambda l: jobs.withdraw(l, job_id))


def _place_submit_replay(store: Any, directory: str, project_id: str, target: Any, request: dict[str, Any], job_id: str) -> dict[str, Any] | None:
    """The place job a replayed request made, or None when the request id cannot be this place's (a conflict)."""
    jobs = _timeline_module("place_jobs")
    entry = next((e for e in store.read_place_jobs(directory, project_id=project_id)["jobs"] if e["job_id"] == job_id), None)
    if entry is None or entry.get(jobs.REQUEST_KEY) != request or entry["binding"]["clip"] != target.clip:
        return None
    if target.timeline is not None and entry["binding"]["timeline"] != target.timeline:
        return None
    return jobs.public(entry)


def _place_submit_answer(context: dict[str, Any] | None, job: dict[str, Any] | None, bound: dict[str, Any] | None,
                         revision: int | None) -> dict[str, Any]:
    out: dict[str, Any] = {"job": job, "bound": bound, "revision": revision}
    if context is not None:
        out.update(place=context["place"], clip=context["clip"], timeline=context["timeline"], context=context)
    elif job is not None:
        out.update(place=job["place"], clip=job["clip"], timeline=job["timeline"])
    return out


def _place_job_of(store: Any, directory: str, project_id: str, job_id: str) -> dict[str, Any] | None:
    jobs = _timeline_module("place_jobs")
    entry = next((e for e in store.read_place_jobs(directory, project_id=project_id)["jobs"] if e["job_id"] == job_id), None)
    return jobs.public(entry) if entry is not None else None


# --- Defaults from the place -----------------------------------------------------------------------------------------
# Derived only where the target has the setting and the caller did not set it; the prompt is never touched:
# * length (targets with a duration_seconds control): the shortest length on the target's own grid that holds the
#   clip's shown source range (take_length.py, the rules /generation/take-length answers); wanted and actual named.
# * source (H3 continuation targets): extend continues the PREVIOUS clip's take from its last shown frame, prepend
#   leads into the NEXT clip's take from its first shown frame, bridge fills from the previous to the next take. A
#   neighbour that is not a take of this project with a finished file is left to the caller, with the reason.
# Everything else (prompt, seed, aspect, references, a picture's size) is the caller's.

def _place_neighbour(state: dict[str, Any], context: dict[str, Any], clip_id: Any, project_id: str, first: bool) -> tuple[dict[str, Any] | None, str]:
    if clip_id is None:
        return None, "the clip has no neighbour on that side"
    timeline = next(t for t in state["timelines"] if t["id"] == context["timeline"])
    item = next(i for tr in timeline["tracks"] for i in tr.get("items") or () if i.get("id") == clip_id)
    if item["source"]["kind"] != "take":
        return None, f"the neighbour {clip_id} is {item['source']['kind']}, not a take with continuation data"
    try:
        path = _shoot_take(item["source"]["ref"], project_id).published_path
    except Exception:  # noqa: BLE001 - an unknown or unreadable take is left to the caller
        path = None
    if not path:
        return None, f"the take of {clip_id} has no finished file"
    # The frame the cut SHOWS first / last (speed_curve.source_map: speed, reverse, ramps, holds), not the
    # first / last frame the clip reads.
    shown = _timeline_module("speed_curve").source_map(item, timeline["rate"])
    frame = int(shown[0] if first else shown[-1])
    return {"clip": clip_id, "ref": item["source"]["ref"], "frame": frame, "path": str(path)}, ""


def _place_submit_defaults(request: SubmitRequest, context: dict[str, Any], state: dict[str, Any]) -> tuple[SubmitRequest, dict[str, Any]]:
    args = dict(request.args or {})
    added: dict[str, Any] = {}
    left: list[dict[str, str]] = []
    rate = context["source_rate"]
    wanted = {"wanted_frames": context["source_frames"], "wanted_seconds": round(context["source_frames"] * rate["den"] / rate["num"], 3)}
    length = None
    target = _take_length_module.catalog_target(_generation_registry.catalog(), request.target_id)
    if target is not None and _take_length_module.has_length(target):
        if "duration_seconds" in args:
            length = {"set_by": "caller", **wanted, "args": {"duration_seconds": args["duration_seconds"]}}
        else:
            answer = _take_length_answer({"target_id": request.target_id, "seconds": wanted["wanted_seconds"]})
            if answer.get("known") and isinstance(answer.get("args"), dict):
                length = {"set_by": "place", **wanted, "take_frames": answer["frames"], "take_seconds": answer["seconds"],
                          "holds_shot": answer["holds_shot"], "args": dict(answer["args"]), "note": answer.get("note", "")}
                added.update({k: v for k, v in answer["args"].items() if k not in args})
            else:
                left.append({"arg": "duration_seconds", "reason": str(answer.get("message") or "the target's length rules are not known")})
    continuation = None
    role = _h3x_module.ROLES.get(request.target_id)
    if role is not None:
        sides = {"extend": (("source", context["previous_clip"], False),), "prepend": (("source", context["next_clip"], True),),
                 "bridge": (("source", context["previous_clip"], False), ("target", context["next_clip"], True))}[role]
        found: dict[str, Any] = {}
        for arg, clip_id, first in sides:
            if arg in args:
                continue
            neighbour, why = _place_neighbour(state, context, clip_id, request.project_id, first)
            if neighbour is None:
                left.append({"arg": arg, "reason": why})
                continue
            found[arg] = neighbour
        if found and len(found) == len([s for s in sides if s[0] not in args]):
            for arg, neighbour in found.items():
                added[arg] = neighbour["path"]
            if role in ("extend", "prepend") and "source_frame" not in args:
                added["source_frame"] = found["source"]["frame"]
            continuation = {"role": role, **{arg: {k: n[k] for k in ("clip", "ref", "frame")} for arg, n in found.items()}}
    defaults = {"length": length, "continuation": continuation, "derived_args": sorted(added), "left_to_caller": left}
    if added:
        request = request.model_copy(update={"args": {**args, **added}})
    return request, defaults


def _place_submit_derive(store: Any, directory: str, project_id: str, target: Any, request: SubmitRequest) -> tuple[SubmitRequest, dict[str, Any]]:
    """The defaults on the cut as it is now (read only)."""
    revision, state = _timeline_current(store, directory, project_id)
    state = _timeline_shot_link(state, store, directory, project_id)
    args = {"clip": target.clip, **({"timeline": target.timeline} if target.timeline is not None else {})}
    return _place_submit_defaults(request, _timeline_replace_context(state, args, project_id, revision), state)


def _place_video_existing(client_request_id: str) -> str | None:
    """The job id a Video request id already made (its ledger row, else its line row), or None."""
    row = _read_client_row(client_request_id)
    if row is not None:
        return row.studio_job_id
    held = _vq_get_by_request(client_request_id)
    return held["studio_job_id"] if held else None


async def _place_submit_video(request: SubmitRequest, target: Any) -> dict[str, Any]:
    if not request.project_id or request.project_ref is None:
        return _place_refusal("for_place_project_missing", "a take for a place needs its project (project_id and project_ref)")
    if not request.client_request_id:
        return _v4_named("request_id_missing", None)
    if _h3k_fans_out(request):
        return _place_refusal("for_place_one_take", "a take for a place is one take; Generate x N is sent without for_place")
    project_id = request.project_id
    request_key = {"id": request.client_request_id, "kind": "video"}
    try:
        directory = _project_reference_directory(request.project_ref)
        store = _project_store_factory()
        existing = await asyncio.to_thread(_place_video_existing, request.client_request_id)
        if existing is not None:
            job = await asyncio.to_thread(_place_submit_replay, store, directory, project_id, target, request_key, existing)
            if job is None:
                return _v4_named("request_id_conflict", None)
            request, defaults = await asyncio.to_thread(_place_submit_derive, store, directory, project_id, target, request)
            result = await _submit_plain(request)
            return {**result, "place": {**_place_submit_answer(None, job, None, None), "defaults": defaults}} if isinstance(result, dict) else result
        job_id = "studio:" + uuid.uuid4().hex
        by = _film_caller()
    except (studio_core.ProjectError, ValueError) as exc:
        body = _timeline_error(exc)["error"]
        return _place_refusal(body["code"], body["message"], body)
    _PLACE_SUBMITS_IN_FLIGHT.add(job_id)  # in flight before the registration exists
    try:
        return await _place_submit_video_fresh(request, target, store, directory, project_id, job_id, by, request_key)
    finally:
        _PLACE_SUBMITS_IN_FLIGHT.discard(job_id)


async def _place_submit_video_fresh(request: SubmitRequest, target: Any, store: Any, directory: str, project_id: str, job_id: str,
                                    by: str, request_key: dict[str, Any]) -> dict[str, Any]:
    try:
        prepared = await asyncio.to_thread(_place_submit_context, store, directory, project_id, target, job_id, by, request_key,
                                           _place_submit_owner())
        try:
            request, defaults = await asyncio.to_thread(_place_submit_derive, store, directory, project_id, target, request)
        except BaseException:
            await asyncio.to_thread(_place_submit_withdraw, store, directory, project_id, job_id)
            raise
    except (studio_core.ProjectError, ValueError) as exc:
        body = _timeline_error(exc)["error"]
        return _place_refusal(body["code"], body["message"], body)
    token = _PLACE_JOB_RESERVED.set((request.client_request_id, job_id))
    try:
        result = await _submit_plain(request)
    except BaseException:
        await _place_submit_abort(store, directory, project_id, job_id, "video")
        raise
    finally:
        _PLACE_JOB_RESERVED.reset(token)
        await asyncio.shield(asyncio.to_thread(_place_submit_done, store, directory, project_id, job_id))
    details = result.get("details") if isinstance(result, dict) else None
    made = details.get("id") if isinstance(details, dict) else None
    status = details.get("status") if isinstance(details, dict) else None
    if made != job_id or status in ("failed", "cancelled"):
        await asyncio.to_thread(_place_submit_withdraw, store, directory, project_id, job_id)
        if type(made) is str and made != job_id and status not in ("failed", "cancelled"):
            moved = await asyncio.to_thread(_place_submit_context, store, directory, project_id,
                                            target.model_copy(update={"expected_revision": prepared["revision"]}), made, _film_caller(), request_key)
            return {**result, "place": {**_place_submit_answer(moved["context"], moved.get("job"), prepared["bound"], moved["revision"]), "defaults": defaults}}
        return {**result, "place": {**_place_submit_answer(prepared["context"], None, prepared["bound"], prepared["revision"]), "defaults": defaults}}
    return {**result, "place": {**_place_submit_answer(prepared["context"], prepared.get("job"), prepared["bound"], prepared["revision"]), "defaults": defaults}}


# --- Image (continuo_image_submit / workflow submit) ----------------------------------------------------------------
# A picture's job id is the pure hash of its request (image_job_store._make_job): worked out before the coordinator
# accepts it, registered for the place, then compared with the job the coordinator answers. Nothing is derived for a
# picture: prompt, size and controls are the caller's; the answer names the size of the still the clip shows.

def _place_image_project(owner_scope: str) -> str | None:
    suffix = owner_scope[len("film_owner:"):] if owner_scope.startswith("film_owner:") else ""
    return suffix if suffix.startswith("prj_") else None


def _place_image_still(store: Any, directory: str, project_id: str, context: dict[str, Any]) -> dict[str, Any]:
    _revision, state = _timeline_current(store, directory, project_id)
    timeline = next(t for t in state["timelines"] if t["id"] == context["timeline"])
    item = next(i for tr in timeline["tracks"] for i in tr.get("items") or () if i.get("id") == context["clip"])
    info = item.get("media_info") or {}
    return {"length": None, "continuation": None, "derived_args": [],
            "left_to_caller": [{"arg": "width/height", "reason": f"a picture's size is the caller's; the clip shows {info.get('width')}x{info.get('height')}"}],
            "still": {"width": info.get("width"), "height": info.get("height"), "kind": context["kind"]}}


def _place_image_refusal(code: str, message: str, body: dict[str, Any] | None = None) -> Any:
    extra = {} if body else {"retryable": False, "next": _PLACE_NEXT.get(code, "")}
    return JSONResponse(status_code=409, content={"error": {**(body or {}), "code": code, "message": message, **extra}})


async def _place_submit_image(owner_scope: str, operation_id: str, target: Any, jobs_store: Any, key: str, snapshot: Any,
                              submit: Any) -> tuple[Any, Any]:
    """(job, place answer) for a picture made for a place, or (None, refusal response). ``submit`` sends it."""
    project_id = _place_image_project(owner_scope)
    if project_id is None:
        return None, _place_image_refusal("for_place_project_missing", "a picture for a place is made in its project's scope")
    request_key = {"id": operation_id, "kind": "image"}
    job_id = jobs_store._make_job(key, key, dict(snapshot))["image_producer_job_id"]
    try:
        directory = _project_reference_directory(ProjectReference(project_id=project_id))
        store = _project_store_factory()
        try:
            await asyncio.to_thread(jobs_store.get_job, job_id)
            known = True
        except Exception:  # noqa: BLE001 - not accepted yet: a fresh request
            known = False
        if known:
            job_entry = await asyncio.to_thread(_place_submit_replay, store, directory, project_id, target, request_key, job_id)
            if job_entry is None:
                return None, _place_image_refusal("request_id_conflict", "this operation id already made a picture that is not for this place")
            job = await submit()
            return job, _place_submit_answer(None, job_entry, None, None)
    except (studio_core.ProjectError, ValueError) as exc:
        body = _timeline_error(exc)["error"]
        return None, _place_image_refusal(body["code"], body["message"], body)
    _PLACE_SUBMITS_IN_FLIGHT.add(job_id)  # in flight before the registration exists
    try:
        try:
            prepared = await asyncio.to_thread(_place_submit_context, store, directory, project_id, target, job_id, _film_caller(),
                                               request_key, _place_submit_owner())
            defaults = await asyncio.to_thread(_place_image_still, store, directory, project_id, prepared["context"])
        except (studio_core.ProjectError, ValueError) as exc:
            body = _timeline_error(exc)["error"]
            return None, _place_image_refusal(body["code"], body["message"], body)
        try:
            job = await submit()
        except BaseException:
            await _place_submit_abort(store, directory, project_id, job_id, "image")
            raise
        finally:
            await asyncio.shield(asyncio.to_thread(_place_submit_done, store, directory, project_id, job_id))
    finally:
        _PLACE_SUBMITS_IN_FLIGHT.discard(job_id)
    made, state = job.get("image_producer_job_id"), job.get("state")
    answer = {**_place_submit_answer(prepared["context"], prepared.get("job"), prepared["bound"], prepared["revision"]), "defaults": defaults}
    if made != job_id or state in ("failed", "cancelled", "quarantined"):
        await asyncio.to_thread(_place_submit_withdraw, store, directory, project_id, job_id)
        answer["job"] = None
    return job, answer


def _place_job_known(kind: str, job_id: str, project_id: str) -> bool | None:
    """Does the generation layer hold this job? True / False only when verified (a ledger or line row, an image job
    record; or their verified absence); None when it cannot be read now (busy store, error): then nothing is withdrawn."""
    try:
        if kind == "image":
            try:
                _timeline_lookups(project_id)["image_job"](job_id)
            except Exception as exc:  # noqa: BLE001 - only the store's own "not found" is a verified absence
                if type(exc).__name__ == "ImageJobNotFoundError":
                    return False
                raise
            return True
        if _vq_get(job_id) is not None:
            return True
        try:
            _read_ledger_row(job_id)
        except _comfy_job_store_module.JobNotFoundError:
            return False
        return True
    except Exception:  # noqa: BLE001 - unknown, never taken for absent
        return None


def _place_submit_job_exists(entry: dict[str, Any], project_id: str) -> bool | None:
    """Whether the generation layer knows the job a submit for a place registered (None: cannot be told now)."""
    return _place_job_known(entry["request"]["kind"], entry["job_id"], project_id)


async def _place_submit_abort(store: Any, directory: str, project_id: str, job_id: str, kind: str) -> None:
    """L1: the submit ended by an exception (client gone, error). Its registration is withdrawn only when the job
    verifiably does not exist; a job that exists (it keeps running) or an unknown answer keeps it pending."""
    def decide() -> None:
        if _place_job_known(kind, job_id, project_id) is False:
            _place_submit_withdraw(store, directory, project_id, job_id)
    await asyncio.shield(asyncio.to_thread(decide))


def _place_submit_orphans(store: Any, directory: str, project_id: str) -> None:
    """Reconcile (never a read): a pending job registered by a submit for a place whose job no generation store knows
    and whose submit is not running in this process (a crash between registering and submitting) is withdrawn."""
    # A submit is in flight while its process lives: here, while its id is in _PLACE_SUBMITS_IN_FLIGHT; elsewhere,
    # while the mark's owner token is alive (take_owner.token_alive: pid and start time). A mark of a dead process, or
    # this process's own mark no longer in flight here (the clear did not land), is stale and checked like no mark.
    me = _place_submit_owner()
    owner_module = _take_owner_module()
    for entry in store.read_place_jobs(directory, project_id=project_id)["jobs"]:
        if entry["status"] != "pending" or "request" not in entry or entry["job_id"] in _PLACE_SUBMITS_IN_FLIGHT:
            continue
        mark = (entry.get("submitting") or {}).get("owner")
        if mark is not None and mark != me and owner_module.token_alive(mark):
            continue
        known = _place_submit_job_exists(entry, project_id)
        if known is False:
            _place_submit_withdraw(store, directory, project_id, entry["job_id"])
        elif known is True and mark is not None:
            _place_submit_done(store, directory, project_id, entry["job_id"])


async def _place_image_send(request: Any, coordinator: Any, key: str, snapshot: Any, spec: Any = None) -> tuple[Any, Any]:
    """The Image routes' submit: coordinator.submit as before, or for_place through _place_submit_image.
    (job, place answer or None) - job None means the place answer is the refusal to return. A Krea 2 run of several
    pictures (``spec``) is refused for a place at its first member, before anything is accepted."""
    send = lambda: coordinator.submit(key, snapshot, client_request_id=key)  # noqa: E731
    if getattr(request, "for_place", None) is None:
        return await send(), None
    if spec is not None and (refused := _place_image_one(request, spec)) is not None:
        return None, refused
    return await _place_submit_image(request.owner_scope, request.operation_id, request.for_place, coordinator.store, key, snapshot, send)


def _place_image_one(request: Any, spec: Any) -> Any:
    """A Krea 2 run of several pictures is not made for a place (refusal), else None."""
    if getattr(request, "for_place", None) is not None and spec.get("schema") == "studio.krea2-render-spec/2" and spec.get("batch_size") != 1:
        return _place_image_refusal("for_place_one_take", "a picture for a place is one picture; a run of several is sent without for_place")
    return None


# --- A job that ends without a result ----------------------------------------------------------------------------
# Recorded from the job's real status: the Video /poll receipt (failed, cancelled, moderated), the Image job state
# reported through _announce_image_jobs (failed, cancelled, quarantined), and reconcile reading the ledger, the line and
# the image job record. The place job becomes refused job_failed / job_cancelled with the reason (visible in
# place_jobs), is never attached, and no longer counts as open.
_PLACE_VIDEO_ENDED = {"failed": "job_failed", "moderated": "job_failed", "cancelled": "job_cancelled", "removed": "job_cancelled"}
_PLACE_IMAGE_ENDED = {"failed": "job_failed", "quarantined": "job_failed", "cancelled": "job_cancelled"}


def _place_job_ended(project_id: Any, job_id: Any, code: str, message: str) -> None:
    if type(project_id) is not str or not project_id or type(job_id) is not str:
        return
    directory = _project_reference_directory(ProjectReference(project_id=project_id))
    store = _project_store_factory()
    entry = next((e for e in store.read_place_jobs(directory, project_id=project_id)["jobs"] if e["job_id"] == job_id), None)
    if entry is not None and entry["status"] == "pending":
        jobs = _timeline_module("place_jobs")
        _timeline_place_job_save(store, directory, project_id, lambda l: jobs.ended(l, job_id, code, message))


def _place_job_end_of(entry: dict[str, Any], project_id: str) -> tuple[str, str] | None:
    """(code, message) when the job of a pending place job ended without a result, else None (read only)."""
    job_id = entry["job_id"]
    try:
        if _timeline_module("ops_place").ref_kind(job_id) == "picture":
            job, _path = _timeline_lookups(project_id)["image_job"](job_id)
            state = job.get("state")
            if state in _PLACE_IMAGE_ENDED:
                return _PLACE_IMAGE_ENDED[state], f"the picture job ended {state}: {job.get('failure_reason') or job.get('quarantine_reason') or state}"
            return None
        held = _vq_get(job_id)
        if held is not None and held.get("state") in _PLACE_VIDEO_ENDED:
            return _PLACE_VIDEO_ENDED[held["state"]], f"the take ended {held['state']} in the line: {held.get('reason_code') or held['state']}"
        row = _read_ledger_row(job_id)
        if row.state in _PLACE_VIDEO_ENDED:
            return _PLACE_VIDEO_ENDED[row.state], f"the take ended {row.state}: {getattr(row, 'reason_code', None) or row.state}"
    except Exception:  # noqa: BLE001 - unknown or unreadable: nothing recorded now
        return None
    return None


def _place_jobs_ended_catch_up(store: Any, directory: str, project_id: str) -> None:
    """Reconcile (never a read): every pending place job whose job ended without a result is recorded as such."""
    jobs = _timeline_module("place_jobs")
    for entry in store.read_place_jobs(directory, project_id=project_id)["jobs"]:
        if entry["status"] != "pending" or entry["job_id"] in _PLACE_SUBMITS_IN_FLIGHT:
            continue
        end = _place_job_end_of(entry, project_id)
        if end is not None:
            _timeline_place_job_save(store, directory, project_id, lambda l, j=entry["job_id"], e=end: jobs.ended(l, j, e[0], e[1]))