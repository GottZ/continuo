"""A generation job for a bound clip carries its binding and its result joins that place once.

Synthetic and offline: no ComfyUI, no GPU, no generation. The project of test_r4_place_route.py (real files made with
ffmpeg; A and C takes of the legacy Video shot, B registered footage), B and C bound with three alternatives. A
"job" is a take id the fake ledger knows (its file is a real probed video); its result is reported by job id through
_timeline_place_job_finished, the hook the job layer calls, exactly as the Video page would also list it in
state/shoot.json. Hand and Hermes use the same tools (continuo_timeline_place_job_bind / _reconcile).
* the binding records project, timeline, clip, place, revision and source take; a stale revision is refused;
* a finished job attaches once (one revision, never selected), a repeated completion is a no-op;
* a late result after delete, split (shared place) or rebind is refused visibly and the take stays in the shot list;
* one result through two bindings lands once, the second is refused (result_bound_elsewhere);
* a crash between job end and apply is shown by read without any write and recovered by reconcile, once;
* a conflicting save is retried a bounded number of times, then answered timeline_conflict with nothing lost.
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.test_r4_place_route import B2, C2, FOREIGN, TA, TC, _apply, _ff, _file, _read, _two_places, _v1, api, env, media  # noqa: F401
from tests.backend.test_agent_route_tools import load_tools

J = ["studio:" + format(n, "x") * 32 for n in (1, 2, 3, 4, 5, 6, 7, 8)]  # job ids = their result take ids here
R = ["studio:" + "b" + format(n, "x") * 31 for n in (1, 2, 3, 4, 5, 6, 7, 8)]


_RESULT_FILES: dict[str, dict[str, Path]] = {}


def _result_files(take: Path, tmp_path_factory) -> dict[str, Path]:
    """Each result take has its own file: the synthetic take remuxed with its own comment (other bytes, the same media
    facts), made once per synthetic take. A result with exactly the bytes of an alternative already at its place is no
    new take (duplicate_of), so the results must not share the original's file."""
    if str(take) not in _RESULT_FILES:
        folder = tmp_path_factory.mktemp("results")
        for n in range(len(R)):
            _ff("-i", str(take), "-c", "copy", "-metadata", f"comment=result {n}", str(folder / f"r{n}.mp4"))
        _RESULT_FILES[str(take)] = {ref: folder / f"r{n}.mp4" for n, ref in enumerate(R)}
    return _RESULT_FILES[str(take)]


@pytest.fixture
def jobs(env, tmp_path_factory):
    """The fake ledger also knows the jobs' result takes (real files); the shoot state lists them like the Video page."""
    result_files = _result_files(env.media["take"], tmp_path_factory)
    own = {t: SimpleNamespace(project_id=env.ref["project_id"], state="ready", published_path=str(result_files.get(t, env.media["take"])), request={})
           for t in (TA, TC, B2, C2, *R)}
    own[FOREIGN] = SimpleNamespace(project_id="another-project", state="ready", published_path=str(env.media["take"]), request={})

    def get_job(job_id):
        if job_id not in own:
            raise KeyError(job_id)
        return own[job_id]

    with mock.patch.object(env.api, "_comfy_store", return_value=SimpleNamespace(get_job=get_job)):
        p = _two_places(env)
        out = _apply(env, p.revision, p.ops)
        assert out["ok"], out
        p.revision, p.state = _read(env)
        yield SimpleNamespace(env=env, p=p)


def _ledger(env):
    path = env.directory / "state" / "timeline.place-jobs.json"
    return path.read_bytes() if path.exists() else None


def _shot_lists(env, *refs):
    pid = env.ref["project_id"]
    current = env.store.read_shoot_state(env.directory, project_id=pid)
    rows = [{"id": ref, "savedPath": str(env.media["take"])} for ref in refs] + current["state"]["jobs"]
    env.store.write_shoot_state(env.directory, project_id=pid, expected_revision=current["revision"], state={**current["state"], "jobs": rows})


def _bind(env, job, clip, by="hermes", revision=None):
    revision = _read(env)[0] if revision is None else revision
    return env.call("continuo_timeline_place_job_bind", project_ref=env.ref, expected_revision=revision, clip=clip, job_id=job, by=by)


def _finished(env, job, ref):
    return env.api._timeline_place_job_finished(env.ref["project_id"], job, ref)


def _slot(state, ident):
    return next(s for s in state["slots"] if s["id"] == ident)


def _jobs_read(env):
    return {j["job_id"]: j for j in env.call("continuo_timeline_read", project_ref=env.ref)["data"].get("place_jobs", [])}


def test_a_job_for_a_bound_clip_records_its_binding_and_attaches_once_never_selected(jobs):
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    bound = _bind(env, J[0], c)
    assert bound["ok"], bound
    assert bound["data"]["binding"] == {"project_id": env.ref["project_id"], "timeline": "tl_1", "clip": c, "place": "place_2",
                                        "revision": p.revision, "source_ref": TC}
    assert bound["data"]["job"]["status"] == "pending" and bound["data"]["job"]["by"] == "hermes"
    again = _bind(env, J[0], c)
    assert again["ok"] and again["data"]["job"] == bound["data"]["job"], "the same request again is a no-op"
    assert _bind(env, J[0], p.clips["B"]["id"])["data"]["error"]["code"] == "job_bound_elsewhere"
    assert _bind(env, J[1], p.clips["A"]["id"])["data"]["error"]["code"] == "not_bound"
    assert _bind(env, J[1], c, revision=p.revision - 1)["data"]["error"]["code"] == "timeline_conflict"
    assert _jobs_read(env)[J[0]]["status"] == "pending"
    timeline_before = _file(env)

    done = _finished(env, J[0], R[0])
    assert done["job"]["status"] == "attached" and done["job"]["attached_revision"] == p.revision + 1, done
    revision, state = _read(env)
    assert revision == p.revision + 1
    place = _slot(state, "place_2")
    assert place["takes"] == [TC, C2, p.c3, R[0]] and place["selected"] == TC, "attached once, never selected"
    assert _v1(state)["C"]["source"]["ref"] == TC and _v1(state)["C"]["source"]["slot"] == "place_2"
    rows = env.call("continuo_timeline_revisions", project_ref=env.ref)["data"]["revisions"]
    assert rows[0]["label"] == "Hermes: Add alternative" and rows[0]["by"] == "hermes"
    # A repeated completion is a no-op: no revision, the files byte for byte.
    files = (_file(env), _ledger(env))
    assert _finished(env, J[0], R[0])["job"]["status"] == "attached"
    assert (_file(env), _ledger(env)) == files and _read(env)[0] == revision
    assert _finished_code(env, J[0], R[1]) == "job_result_differs"
    assert _finished_code(env, J[7], R[7]) == "job_unknown"
    assert timeline_before != _file(env)


def _finished_code(env, job, ref):
    try:
        _finished(env, job, ref)
    except Exception as exc:  # noqa: BLE001 - the coded refusal
        return getattr(exc, "code", repr(exc))
    return "accepted"


def test_hand_and_hermes_bind_alike(jobs):
    """The page posts to the same route (its by is kept); a tool call is always Hermes', whatever by it sends."""
    env, p = jobs.env, jobs.p
    forged = _bind(env, J[0], p.clips["B"]["id"], by="artist")
    assert forged["ok"] and forged["data"]["job"]["by"] == "hermes"
    request = env.api.TimelinePlaceJobBindRequest(project_ref=env.ref, expected_revision=_read(env)[0], clip=p.clips["B"]["id"], job_id=J[1], by="artist")
    artist = {"ok": True, "data": asyncio.run(env.api.projects_timeline_place_job_bind(request))}
    assert artist["data"]["job"]["by"] == "artist", artist
    assert {k: v for k, v in artist["data"]["binding"].items()} == {k: v for k, v in forged["data"]["binding"].items()}, "the same binding"
    done = _finished(env, J[1], R[1])
    assert done["job"]["status"] == "attached"
    rows = env.call("continuo_timeline_revisions", project_ref=env.ref)["data"]["revisions"]
    assert rows[0]["label"] == "Add alternative" and rows[0]["by"] == "artist"


def test_late_results_after_delete_split_or_rebind_are_refused_visibly_and_stay_in_the_shot_list(jobs):
    env, p = jobs.env, jobs.p
    b, c = p.clips["B"]["id"], p.clips["C"]["id"]
    assert _bind(env, J[2], c)["ok"] and _bind(env, J[3], b)["ok"]
    # C deleted, B split (its place now shared by both parts) while the jobs ran.
    revision = _read(env)[0]
    out = _apply(env, revision, [{"op": "split", "at_frame": 72}, {"op": "delete", "clips": [c]}])
    assert out["ok"], out
    _shot_lists(env, R[2], R[3])
    before = (_file(env), _read(env)[0])
    gone = _finished(env, J[2], R[2])
    split = _finished(env, J[3], R[3])
    assert gone["job"]["status"] == "refused" and gone["job"]["refused"]["code"] == "place_gone", gone
    assert split["job"]["status"] == "refused" and split["job"]["refused"]["code"] == "place_changed", split
    assert (_file(env), _read(env)[0]) == before, "a refused result writes no timeline revision"
    seen = _jobs_read(env)
    assert seen[J[2]]["refused"]["code"] == "place_gone" and seen[J[3]]["result"] == R[3]
    shot = _slot(_read(env)[1], "video-shot")
    assert R[2] in shot["takes"] and R[3] in shot["takes"], "the take still lands in the shot's list: nothing is lost"


def test_a_rebound_clip_refuses_the_old_binding(jobs):
    env, p = jobs.env, jobs.p
    b = p.clips["B"]["id"]
    assert _bind(env, J[4], b)["ok"]
    revision = _read(env)[0]
    out = _apply(env, revision, [{"op": "split", "at_frame": 60}, {"op": "bind_place", "clip": b}])  # left part forks
    assert out["ok"], out
    left = next(i for i in _read(env)[1]["timelines"][0]["tracks"][0]["items"] if i["id"] == b)
    assert left["source"]["slot"] not in (None, "place_1"), left["source"]
    refused = _finished(env, J[4], R[4])
    assert refused["job"]["refused"]["code"] == "place_changed"


def test_one_result_through_two_bindings_lands_once(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[5], p.clips["B"]["id"])["ok"] and _bind(env, J[6], p.clips["C"]["id"])["ok"]
    assert _finished(env, J[5], R[5])["job"]["status"] == "attached"
    second = _finished(env, J[6], R[5])
    assert second["job"]["status"] == "refused" and second["job"]["refused"]["code"] == "result_bound_elsewhere"
    state = _read(env)[1]
    assert R[5] in _slot(state, "place_1")["takes"] and R[5] not in _slot(state, "place_2")["takes"]


def test_a_crash_between_job_end_and_apply_is_shown_by_read_without_a_write_and_reconciled_once(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[0], p.clips["C"]["id"])["ok"]
    with mock.patch.object(env.store, "write_timeline", side_effect=OSError("crash")):
        assert _finished_code(env, J[0], R[0]) != "accepted"
    files = (_file(env), _ledger(env))
    seen = _jobs_read(env)
    assert seen[J[0]]["status"] == "finished" and seen[J[0]]["result"] == R[0]
    assert (_file(env), _ledger(env)) == files, "reading writes nothing"
    fixed = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)
    assert fixed["ok"], fixed
    assert [j["status"] for j in fixed["data"]["jobs"]] == ["attached"]
    assert _slot(_read(env)[1], "place_2")["takes"].count(R[0]) == 1
    files = (_file(env), _ledger(env))
    again = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)
    assert again["ok"] and again["data"]["jobs"] == [] and (_file(env), _ledger(env)) == files


def test_a_crash_after_the_save_before_the_job_record_attaches_without_a_second_revision(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[1], p.clips["C"]["id"])["ok"]
    real = env.store.write_place_jobs
    calls = []

    def fail_on_settle(*args, **kwargs):
        calls.append(kwargs["ledger"])
        if any(e["status"] == "attached" for e in kwargs["ledger"]["jobs"]):
            raise OSError("crash")
        return real(*args, **kwargs)

    with mock.patch.object(env.store, "write_place_jobs", side_effect=fail_on_settle):
        assert _finished_code(env, J[1], R[1]) != "accepted"
    revision = _read(env)[0]
    assert R[1] in _slot(_read(env)[1], "place_2")["takes"] and _jobs_read(env)[J[1]]["status"] == "finished"
    fixed = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"]
    assert fixed[0]["status"] == "attached" and fixed[0]["attached_revision"] == revision and _read(env)[0] == revision


def test_a_conflicting_save_is_retried_then_answered_with_nothing_lost(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[2], p.clips["C"]["id"])["ok"] and _bind(env, J[3], p.clips["B"]["id"])["ok"]
    real = env.store.write_timeline
    hits = []

    def once(*args, **kwargs):
        hits.append(1)
        if len(hits) == 1:  # the artist saved in between: the first try is stale
            current = env.store.read_timeline(env.directory, project_id=env.ref["project_id"])
            real(env.directory, project_id=env.ref["project_id"], expected_revision=current["revision"], state=current["state"], label="Artist")
        return real(*args, **kwargs)

    with mock.patch.object(env.store, "write_timeline", side_effect=once):
        assert _finished(env, J[2], R[2])["job"]["status"] == "attached"
    assert len(hits) == 2
    conflict = env.api.studio_core.ProjectError("timeline_conflict", "timeline revision conflict")
    with mock.patch.object(env.store, "write_timeline", side_effect=conflict) as always:
        assert _finished_code(env, J[3], R[3]) == "timeline_conflict"
    assert always.call_count == 3, "bounded retry"
    assert _jobs_read(env)[J[3]]["status"] == "finished", "nothing lost: reconcile attaches it later"


def test_the_tools_are_described_for_hermes():
    names = {name: d for name, _m, _p, d in load_tools().ROUTE_TOOLS}
    assert "continuo_timeline_place_job_bind" in names and "continuo_timeline_place_job_reconcile" in names
    assert "place_jobs" in names["continuo_timeline_read"]
