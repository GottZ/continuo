"""The cases S1, S3 and the small items S2 / S5 on the real routes (synthetic project, no ComfyUI).

Same project and fake ledger as test_r4_place_jobs.py (A and C takes of the Video shot, B footage; B and C bound).
* S1: a refused replace_take writes nothing: the job registration is checked before the binding is written
  (replace_take(C, J0), then replace_take(unbound A, J0) -> job_bound_elsewhere, revision kept);
* S3: a stale revision is answered before a malformed job_id.
"""
from __future__ import annotations

from tests.backend.test_r4_place_jobs import J, R, _finished, _jobs_read, _ledger, _slot, jobs  # noqa: F401
from tests.backend.test_r4_place_route import _file, _read, api, env, media  # noqa: F401


def _replace(env, clip, revision=None, **extra):
    revision = _read(env)[0] if revision is None else revision
    return env.call("continuo_timeline_replace_take", project_ref=env.ref, expected_revision=revision, clip=clip, **extra)


def test_s1_a_refused_replace_take_writes_no_revision(jobs):
    env, p = jobs.env, jobs.p
    assert _replace(env, p.clips["C"]["id"], job_id=J[0])["ok"]
    revision = _read(env)[0]
    files = (_file(env), _ledger(env))
    out = _replace(env, p.clips["A"]["id"], job_id=J[0])
    assert out["ok"] is False and out["data"]["error"]["code"] == "job_bound_elsewhere", out
    assert _read(env)[0] == revision and (_file(env), _ledger(env)) == files, "a refused replace_take writes nothing"


def test_s3_a_stale_revision_is_answered_before_a_bad_job_id(jobs):
    env, p = jobs.env, jobs.p
    files = (_file(env), _ledger(env))
    out = _replace(env, p.clips["A"]["id"], revision=p.revision - 1, job_id="C:/x.mp4")
    assert out["data"]["error"]["code"] == "timeline_conflict", out
    assert (_file(env), _ledger(env)) == files


def test_q3_a_refusal_in_a_batch_keeps_its_op_index(jobs):
    """The cut carried forward op by op answers the same op_index as the replay from the start did."""
    env, p = jobs.env, jobs.p
    a, c = p.clips["A"]["id"], p.clips["C"]["id"]
    files = (_file(env), _ledger(env))
    late = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=p.revision, ops=[
        {"op": "bind_place", "clip": a}, {"op": "set_label", "clip": a, "label": "A1"}, {"op": "swap_take", "clip": c, "ref": "C:/x.mp4"}])
    assert (late["data"]["error"]["code"], late["data"]["error"]["op_index"]) == ("unverified_ref", 2), late
    early = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=p.revision, ops=[
        {"op": "set_label", "clip": a, "label": "A1"}, {"op": "split", "at_frame": 0}, {"op": "add_alternative", "clip": a, "ref": "studio:" + "e" * 32}])
    assert (early["data"]["error"]["code"], early["data"]["error"]["op_index"]) == ("invalid_op", 1), early
    assert (_file(env), _ledger(env)) == files


def test_s2_the_context_states_direction_speed_and_curve(jobs):
    env, p = jobs.env, jobs.p
    a = p.clips["A"]["id"]
    plain = _replace(env, p.clips["C"]["id"])["data"]["context"]
    assert (plain["reverse"], plain["speed"], plain["speed_curve"], plain["retime"]) == (False, {"num": 1, "den": 1}, None, None)
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=_read(env)[0],
                   ops=[{"op": "set_retime", "clip": a, "percent": 50, "reverse": True}])
    assert out["ok"], out
    ctx = _replace(env, a)["data"]["context"]
    assert (ctx["reverse"], ctx["speed"], ctx["speed_curve"]) == (True, {"num": 1, "den": 2}, None), ctx
    assert ctx["retime"]["reverse"] is True and ctx["retime"]["speed"] == {"num": 1, "den": 2}
    keys = [{"frame": 0, "percent": 100, "ease": "linear"}, {"frame": 20, "percent": 150, "ease": "smooth"}]
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=_read(env)[0],
                   ops=[{"op": "set_retime", "clip": a, "percent": 100, "reverse": False}, {"op": "set_speed_curve", "clip": a, "keys": keys}])
    assert out["ok"], out
    ramp = _replace(env, a)["data"]["context"]
    assert ramp["speed_curve"] is not None and ramp["speed_curve"] == ramp["retime"]["curve"] and ramp["reverse"] is False, ramp


def _lock(env, locked):
    import json
    revision, state = _read(env)
    state = json.loads(json.dumps(state))
    state["timelines"][0]["tracks"][0]["locked"] = locked
    out = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label="Lock" if locked else "Unlock")
    assert out["ok"], out


def test_s5_a_result_refused_for_a_locked_lane_is_attached_by_reconcile_once_unlocked(jobs):
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    assert _replace(env, c, job_id=J[5])["ok"]
    _lock(env, True)
    refused = _finished(env, J[5], R[5])
    assert refused["job"]["status"] == "refused" and refused["job"]["refused"]["code"] == "locked", refused
    files = (_file(env), _ledger(env))
    still = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)
    assert still["ok"] and still["data"]["jobs"] == [] and (_file(env), _ledger(env)) == files, "still locked: nothing written"
    _lock(env, False)
    revision = _read(env)[0]
    fixed = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"]
    assert [(j["job_id"], j["status"], j["attached_revision"]) for j in fixed] == [(J[5], "attached", revision + 1)], fixed
    state = _read(env)[1]
    assert _slot(state, "place_2")["takes"].count(R[5]) == 1 and _slot(state, "place_2")["selected"] != R[5]
    files = (_file(env), _ledger(env))
    assert env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"] == []
    assert (_file(env), _ledger(env)) == files
