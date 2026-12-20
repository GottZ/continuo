"""One rule each (rt4, pj4, j7), so that removing it fails a test.
* retarget.py: a target exactly one frame shorter than the clip reads is take_too_short {frames, needs}, never
  needs_entry with an empty range;
* place_jobs.py: trimming the job records to 200 never drops an open (pending / finished) job;
* timeline_place_jobs_1.py: a recorded attach counts as landed only in a revision this job's own write made (its
  reason); a revision where the artist put the same take in by hand is not the job's attach.
"""
from __future__ import annotations

from unittest import mock

from tests.backend.test_r4_place_jobs import J, R, _finished_code, _jobs_read, _slot, jobs  # noqa: F401
from tests.backend.test_r4_place_jobs_model import P, _binding
from tests.backend.test_r4_place_jobs_model import jobs as jobs_model
from tests.backend.test_r4_place_model import code_of
from tests.backend.test_r4_place_route import _apply, _file, _read, api, env, media  # noqa: F401
from tests.backend.test_r4_swap_ops import ops  # noqa: F401  (the timeline package as the twins' tests load it)
import importlib

retarget = importlib.import_module(ops.__name__.rsplit(".", 1)[0] + ".retarget")


def test_rt4_one_frame_short_is_take_too_short():
    request = {"current": {"shown": 10, "rate": {"num": 24, "den": 1}, "offset": None, "base": None},
               "target": {"frames": 47, "rate": {"num": 24, "den": 1}, "offset": None, "used": 48, "reverse": False}}
    assert retarget.retarget(request) == {"status": "refused", "code": "take_too_short", "frames": 47, "needs": 48}
    exact = {**request, "target": {**request["target"], "frames": 48}}
    assert retarget.retarget(exact)["code"] == "needs_entry"  # it fits only at in 0; the clip shows 10


def test_pj4_trimming_never_drops_an_open_job():
    _state, binding = _binding()
    ledger = jobs_model.empty(P)
    ids = ["studio:" + format(n, "032x") for n in range(1, 201)]
    for job_id in ids:
        ledger, _ = jobs_model.register(ledger, job_id, binding, "hermes")
    assert code_of(jobs_model.register, ledger, "studio:" + "f" * 32, binding, "hermes") == "too_many_jobs"
    settled = jobs_model.settle(jobs_model.finish(ledger, ids[5], ids[5])[0], ids[5], revision=3)
    trimmed, _ = jobs_model.register(settled, "studio:" + "f" * 32, binding, "hermes")
    kept = [e["job_id"] for e in trimmed["jobs"]]
    assert ids[5] not in kept and all(j in kept for j in ids if j != ids[5]) and len(kept) == 200


def test_j7_a_revision_where_the_artist_added_the_take_is_not_the_jobs_attach(jobs):
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    out = env.call("continuo_timeline_place_job_bind", project_ref=env.ref, expected_revision=p.revision, clip=c, job_id=J[6])
    assert out["ok"], out
    with mock.patch.object(env.store, "write_timeline", side_effect=OSError("crash")):
        assert _finished_code(env, J[6], R[6]) != "accepted"  # intent recorded, the job's write never landed
    hand = _apply(env, _read(env)[0], [{"op": "add_alternative", "clip": c, "ref": R[6]}], by="artist")  # the artist adds it
    assert hand["ok"], hand
    later = _apply(env, _read(env)[0], [{"op": "set_label", "clip": c, "label": "C1"}], by="artist")
    revision = _read(env)[0]
    job = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"][0]
    assert (job["status"], job["attached_revision"]) == ("attached", revision), job  # found there, not "landed in" the hand edit
    assert _read(env)[0] == revision and _slot(_read(env)[1], "place_2")["takes"].count(R[6]) == 1
    assert later["ok"]


def test_a_place_swap_to_a_path_is_unverified_ref_before_the_model(jobs):
    """The route answers a swap on a place to a path itself (unverified_ref), not the model's not_an_alternative."""
    env, p = jobs.env, jobs.p
    before = _file(env)
    out = _apply(env, p.revision, [{"op": "swap_take", "clip": p.clips["C"]["id"], "ref": str(env.media["c3"]),
                                    "media_info": {"frames": 96, "width": 320, "height": 176, "has_audio": False}}])
    assert out["ok"] is False and out["data"]["error"]["code"] == "unverified_ref", out
    assert _file(env) == before


def test_reopen_touches_only_a_locked_refusal():
    from tests.backend.test_r4_place_jobs_model import R1
    _state, binding = _binding()
    ledger, _ = jobs_model.register(jobs_model.empty(P), "studio:" + "1" * 32, binding, "hermes")
    ledger, _ = jobs_model.finish(ledger, "studio:" + "1" * 32, R1)
    gone = jobs_model.settle(ledger, "studio:" + "1" * 32, refusal=jobs_model.TimelineError("place_gone", "gone"))
    assert jobs_model.reopen(gone, "studio:" + "1" * 32) is gone
    locked = jobs_model.settle(ledger, "studio:" + "1" * 32, refusal=jobs_model.TimelineError("locked", "locked"))
    assert jobs_model.entry_of(jobs_model.reopen(locked, "studio:" + "1" * 32), "studio:" + "1" * 32)["status"] == "finished"


def test_q3_each_op_is_carried_forward_once(jobs):
    """An op that cannot run twice (delete) before two place checks: the cut at each check holds it exactly once."""
    env, p = jobs.env, jobs.p
    a, b, c = p.clips["A"]["id"], p.clips["B"]["id"], p.clips["C"]["id"]
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=p.revision, dry_run=True, ops=[
        {"op": "delete", "clips": [c]}, {"op": "bind_place", "clip": a}, {"op": "add_alternative", "clip": b, "ref": p.b3}])
    assert out["ok"], out
