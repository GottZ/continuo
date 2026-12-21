"""CUT-129: a Video take submitted FOR a place lands at that place, with no job id by hand.

Real code end to end, offline: the A-B-C project of test_r4_place_jobs_real (B and C on their own places), the real
/submit route (line, ledger, private operation), a fake ComfyUI engine (prompt ids, history, /view bytes; nothing
reaches an engine), the real delivery through /poll and the real completion hook.

Order a submit with for_place keeps (stated in timeline_place_submit_1.py):
1. the place is bound (replace_take: one revision only when the clip had none) and the job id the server mints is
   registered as pending with its request {id, kind} - BEFORE any job exists; a refusal here (stale revision, locked
   lane, unknown clip) answers with nothing submitted;
2. the take is submitted under exactly that id (the ledger row or the line row carries it);
3. a submit that made no job (or one failed at once) withdraws the registration: no pending binding is left.
A replay of the same request id answers the same job and binds nothing again; the same request id for another clip is
request_id_conflict. Without for_place the route answers as before.
"""
from __future__ import annotations

import asyncio
import hashlib
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.test_r4_place_jobs_real import _jobs, _slot, real  # noqa: F401
from tests.backend.test_r4_place_route import _file, _read, _v1, _video, api, env, media  # noqa: F401

ARGS = {"prompt": "b again", "duration_seconds": 5, "seed": 1, "aspect_ratio": "16:9 (Widescreen)", "megapixels": 1.0}


@pytest.fixture
def engine(real, tmp_path):
    """A fake local engine: every prompt gets an id; finish(job) makes its history name one mp4 and /view stream it."""
    import tests.backend.test_comfyui_provider as provider_tests
    api = real.env.api
    fake = provider_tests.LifecycleFakeClient()
    original = fake.submit

    async def numbered(prompt, *, client_id=None, extra_data=None):
        fake.submit_result = {"prompt_id": f"comfy-p-{len(fake.submit_bodies) + 1}", "number": 1, "node_errors": []}
        return await original(prompt, client_id=client_id, extra_data=extra_data)
    fake.submit = numbered
    fake.history_result = {}
    fake.queue_result = {"queue_running": [], "queue_pending": []}
    files: dict[str, bytes] = {}

    async def stream_view_to_sink(ref, *, sink, min_bytes, max_bytes):
        data = files[ref["filename"]]
        sink.write(data)
        sink.flush_and_close()
        sink.worker_finished()
        return SimpleNamespace(sha256=hashlib.sha256(data).hexdigest(), bytes_written=len(data))
    fake.stream_view_to_sink = stream_view_to_sink
    health = api.generation.StaticHealth(provider_id="comfyui-local", target_id="minimax-h3-t2v", state="ready_static",
                                         checks={n: True for n in api.generation.contract.STATIC_HEALTH_CHECKS}, inference_tested=False)
    state = {"health": health}

    async def static_health(**kwargs):
        return state["health"]
    patches = [mock.patch.object(api._comfy_client_module, "ComfyUIClient", return_value=fake),
               mock.patch.object(api._comfy_provider_module, "static_health", new=static_health),
               mock.patch.object(api, "_vq_wake", lambda: None),
               mock.patch.object(api, "_comfy_job_store", real.videos)]  # the video line lives beside this temp ledger
    for patch in patches:
        patch.start()
    made = tmp_path / "made"
    made.mkdir()

    def finish(job_id, pattern="testsrc2"):
        """The engine finished the take: history names it, /view streams it; the real /poll delivers and publishes."""
        name = job_id.split(":")[1] + ".mp4"
        files[name] = _video(made / name, 121, "640x360", pattern).read_bytes()
        prompt = api._read_ledger_row(job_id).provider_job_id
        fake.history_result[prompt] = {"status": {"status_str": "success", "completed": True},
                                       "outputs": {"93": {"text": [f"C:/ComfyUI/output/studio-h3/{name}"]}}}
        return asyncio.run(api.poll(api.PollRequest(id=job_id, expected_project_id=real.env.ref["project_id"])))

    yield SimpleNamespace(fake=fake, finish=finish, state=state, health=health)
    for patch in reversed(patches):
        patch.stop()
    api._vq_stop()


def submit(env, crid, *, for_place=None, args=None, by=None, target_id="minimax-h3-t2v", **fields):
    api = env.api
    body = dict(schema="studio.generation-request/1", provider_id="comfyui-local", target_id=target_id,
                args=dict(ARGS if args is None else args), client_request_id=crid, project_id=env.ref["project_id"],
                project_ref=api.ProjectReference(**env.ref), **fields)
    if for_place is not None:
        body["for_place"] = api.PlaceTarget(**for_place)
    model = api.SubmitRequestForPlace if for_place is not None else api.SubmitRequest

    async def run():
        token = api._FILM_CALLER.set(by) if by else None
        try:
            return await api.submit(model(**body))
        finally:
            if token is not None:
                api._FILM_CALLER.reset(token)
    return asyncio.run(run())


def _state_of(env):
    """Timeline bytes, place jobs and the ledger/line rows: what a refused submit must leave as it was."""
    jobs = env.directory / "state" / "timeline.place-jobs.json"
    return _file(env)[0], jobs.read_bytes() if jobs.exists() else None


def _place(env, revision, clip, **extra):
    return {"clip": clip, "expected_revision": revision, **extra}


def test_a_take_submitted_for_a_place_is_registered_before_it_exists_and_lands_there_once(real, engine):
    env, p = real.env, real.p
    b = p.clips["B"]["id"]
    seen = {}
    inner = env.api._v4_submit_route

    async def watching(request):
        ledger = env.store.read_place_jobs(env.directory, project_id=env.ref["project_id"])
        seen["jobs"] = {j["job_id"]: env.api._timeline_module("place_jobs").public(j) for j in ledger["jobs"]}
        seen["reserved"] = env.api._place_job_reserved_for(request.client_request_id)
        return await inner(request)
    revision = _read(env)[0]
    before_cut = _file(env)[0]
    with mock.patch.object(env.api, "_v4_submit_route", watching):
        out = submit(env, "loop-b-1", for_place=_place(env, revision, b))
    job = out["details"]["id"]
    assert out["details"]["status"] == "queued" and out["place"]["job"]["job_id"] == job, out
    assert seen["reserved"] == job and seen["jobs"][job]["status"] == "pending", "registered under its own id before the job existed"
    assert seen["jobs"][job]["request"] == {"id": "loop-b-1", "kind": "video"}
    assert out["place"]["place"] == "place_1" and out["place"]["bound"] == {"place": "place_1", "created": False}
    assert _read(env)[0] == revision and _file(env)[0] == before_cut, "B was bound already: the cut is not written"

    receipt = engine.finish(job)
    assert receipt["details"]["status"] == "ready", receipt
    state = _read(env)[1]
    assert _read(env)[0] == revision + 1 and _slot(state, "place_1")["takes"].count(job) == 1
    assert _slot(state, "place_1")["selected"] == p.fb and _v1(state)["B"]["source"]["ref"] == p.fb, "never selected"
    assert _jobs(env)[job]["status"] == "attached"
    asyncio.run(env.api.poll(env.api.PollRequest(id=job, expected_project_id=env.ref["project_id"])))
    assert _read(env)[0] == revision + 1, "a second poll adds nothing"


def test_an_unbound_clip_is_bound_in_one_revision_and_nothing_is_selected(real, engine):
    env, p = real.env, real.p
    a = p.clips["A"]["id"]
    revision = _read(env)[0]
    out = submit(env, "loop-a-1", for_place=_place(env, revision, a))
    assert out["place"]["bound"]["created"] is True and _read(env)[0] == revision + 1, out
    assert _v1(_read(env)[1])["A"]["source"]["ref"] == _v1(p.state)["A"]["source"]["ref"]


def test_a_second_take_waits_in_the_line_under_its_registered_id(real, engine):
    env, p = real.env, real.p
    first = submit(env, "loop-c-1", for_place=_place(env, _read(env)[0], p.clips["C"]["id"]))
    second = submit(env, "loop-b-2", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]))
    assert first["details"]["status"] == "queued" and second["details"]["status"] == "waiting", second
    assert _jobs(env)[second["details"]["id"]]["status"] == "pending" and _jobs(env)[second["details"]["id"]]["clip"] == p.clips["B"]["id"]


@pytest.mark.parametrize("case", ["stale", "locked", "unknown_clip", "gone_project_ref"])
def test_a_binding_that_fails_refuses_the_submit_before_a_job_exists(real, engine, case):
    env, p = real.env, real.p
    revision = _read(env)[0]
    target = _place(env, revision, p.clips["B"]["id"])
    expected = {"stale": "timeline_conflict", "locked": "locked", "unknown_clip": "not_found", "gone_project_ref": "for_place_project_missing"}[case]
    fields = {}
    if case == "stale":
        target["expected_revision"] = revision - 1
    elif case == "locked":
        import json
        state = json.loads(json.dumps(_read(env)[1]))
        state["timelines"][0]["tracks"][0]["locked"] = True
        assert env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label="Lock")["ok"]
        target["expected_revision"] = revision + 1
    elif case == "unknown_clip":
        target["clip"] = "clip_nope"
    before = _state_of(env)
    if case == "gone_project_ref":
        api = env.api
        out = asyncio.run(api.submit(api.SubmitRequestForPlace(schema="studio.generation-request/1", provider_id="comfyui-local",
                                                               target_id="minimax-h3-t2v", args=dict(ARGS), client_request_id="loop-x",
                                                               for_place=api.PlaceTarget(**target), **fields)))
    else:
        out = submit(env, "loop-x", for_place=target)
    assert out.get("reason_code") == expected and "details" not in out, out
    assert _state_of(env) == before, "nothing written"
    assert env.api._read_client_row("loop-x") is None and env.api._vq_get_by_request("loop-x") is None, "no job"
    assert engine.fake.submit_bodies == []


def test_a_submit_that_makes_no_job_or_fails_at_once_leaves_no_pending_binding(real, engine, tmp_path):
    env, p = real.env, real.p
    b = p.clips["B"]["id"]
    nowhere = {"save_to": str(tmp_path / "nowhere"), "requested_basename": "b.mp4", "approved_roots": [str(tmp_path)]}
    refused = submit(env, "loop-bad", for_place=_place(env, _read(env)[0], b), **nowhere)
    assert refused.get("reason_code") and not refused.get("details"), refused
    assert refused["place"]["job"] is None and _jobs(env) == {}, "no job: the registration is withdrawn"
    assert env.api._read_client_row("loop-bad") is None
    api = env.api
    engine.state["health"] = api.generation.StaticHealth(provider_id="comfyui-local", target_id="minimax-h3-t2v", state="incompatible",
                                                         checks={n: n != "required_classes" for n in api.generation.contract.STATIC_HEALTH_CHECKS},
                                                         inference_tested=False, reason_code="missing_classes")
    failed = submit(env, "loop-fail", for_place=_place(env, _read(env)[0], b))
    assert failed["details"]["status"] == "failed" and failed["place"]["job"] is None, failed
    assert failed["details"]["id"] not in _jobs(env), "a job that failed at once leaves no pending binding"
    assert engine.fake.submit_bodies == []


def test_a_replay_binds_once_and_another_clip_under_the_same_request_id_is_a_conflict(real, engine):
    env, p = real.env, real.p
    revision = _read(env)[0]
    target = _place(env, revision, p.clips["A"]["id"])
    named = {"requested_basename": "a-again.mp4"}  # a rule-named project take answers no exact retry
    first = submit(env, "loop-r", for_place=target, **named)
    after = _state_of(env)
    again = submit(env, "loop-r", for_place=target, **named)
    assert again["details"]["id"] == first["details"]["id"] and again["place"]["job"]["job_id"] == first["details"]["id"], again
    assert _state_of(env) == after and len(engine.fake.submit_bodies) == 1, "the replay binds and sends nothing again"
    assert again["place"]["bound"] is None and _read(env)[0] == first["place"]["revision"]
    other = submit(env, "loop-r", for_place=_place(env, _read(env)[0], p.clips["C"]["id"]), **named)
    assert other.get("reason_code") == "request_id_conflict" and _state_of(env) == after, other
    plain = submit(env, "loop-r", **named)
    assert plain["details"]["id"] == first["details"]["id"] and "place" not in plain


def test_without_for_place_the_answer_and_the_stored_request_are_as_before(real, engine):
    env = real.env
    out = submit(env, "loop-plain")
    assert "place" not in out and set(out) == {"result", "details", "reason_code", "retry_after"}, out
    row = env.api._read_ledger_row(out["details"]["id"])
    assert "for_place" not in (row.request or {}) and _jobs(env) == {}


def test_a_fanned_out_batch_is_refused_for_a_place(real, engine):
    env, p = real.env, real.p
    with mock.patch.object(env.api, "_h3k_fans_out", return_value=True):
        before = _state_of(env)
        out = submit(env, "loop-batch", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]))
    assert out.get("reason_code") == "for_place_one_take" and _state_of(env) == before, out



def test_reconcile_withdraws_a_registration_whose_submit_never_made_a_job(real, engine):
    """A crash between step 1 and step 2: pending, with its request, and no ledger or line row. Reads keep it; the
    explicit reconcile withdraws it; a job really in flight (or one that exists) is kept."""
    env, p = real.env, real.p
    api = env.api
    ghost, live = "studio:" + "7" * 32, "studio:" + "8" * 32
    for job_id, crid in ((ghost, "lost-1"), (live, "live-1")):
        context = api._place_submit_context(env.store, str(env.directory), env.ref["project_id"], api.PlaceTarget(clip=p.clips["C"]["id"], expected_revision=_read(env)[0]),
                                            job_id, "hermes", {"id": crid, "kind": "video"})
        assert context["job"]["status"] == "pending"
    real_job = submit(env, "loop-real", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]))["details"]["id"]
    before = _state_of(env)
    assert set(_jobs(env)) == {ghost, live, real_job} and _state_of(env) == before, "a read keeps them"
    api._PLACE_SUBMITS_IN_FLIGHT.add(live)
    try:
        out = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)
    finally:
        api._PLACE_SUBMITS_IN_FLIGHT.discard(live)
    assert out["ok"] and set(_jobs(env)) == {live, real_job}, out


def test_a_tool_submit_without_for_place_stores_the_request_as_before(real, engine):
    """Through the HTTP body (SubmitRequestForPlace), a submit without for_place reaches the line and the ledger with
    the very fields it always had: for_place never enters the stored request or its hash."""
    env = real.env
    out = env.call("continuo_video_submit", schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
                   client_request_id="loop-tool-plain", args=dict(ARGS), project_id=env.ref["project_id"], project_ref=env.ref)
    assert out["ok"] and "place" not in out["data"], out
    held = env.api._vq_get_by_request("loop-tool-plain")
    assert held is not None and "for_place" not in held["request_json"], held["request_json"]
    assert "for_place" not in (env.api._read_ledger_row(out["data"]["details"]["id"]).request or {})
