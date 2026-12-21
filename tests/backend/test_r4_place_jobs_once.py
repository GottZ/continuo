"""A job result attached once stays attached once, durably and independent of the place's
current list: a crash between the timeline write and the job record, then the artist's Undo, then reconcile does not
add it again; Redo brings it back without a second copy. Same synthetic project as test_r4_place_jobs.py."""
from __future__ import annotations

import json
from unittest import mock

from tests.backend.test_r4_place_jobs import J, R, _bind, _finished, _finished_code, _slot, jobs  # noqa: F401
from tests.backend.test_r4_place_route import _read, api, env, media  # noqa: F401


def _write(env, revision, state, label="Edit"):
    return env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label=label)


def _copy(state):
    return json.loads(json.dumps(state))


def test_f2_an_attach_survives_a_lost_record_and_the_artists_undo_is_kept(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[3], p.clips["B"]["id"])["ok"]
    real = env.store.write_place_jobs

    def fail_on_settle(*args, **kwargs):
        if any(e["status"] == "attached" for e in kwargs["ledger"]["jobs"]):
            raise OSError("crash")
        return real(*args, **kwargs)

    with mock.patch.object(env.store, "write_place_jobs", side_effect=fail_on_settle):
        assert _finished_code(env, J[3], R[3]) != "accepted"
    landed, state = _read(env)
    assert R[3] in _slot(state, "place_1")["takes"]
    undo = _write(env, landed, _copy(p.state), label="Undo")  # the artist takes it out again
    assert undo["ok"], undo
    fixed = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)
    assert fixed["ok"], fixed
    job = fixed["data"]["jobs"][0]
    assert job["status"] == "attached" and job["attached_revision"] == landed, job
    assert R[3] not in _slot(_read(env)[1], "place_1")["takes"], "the artist's Undo is kept"
    assert _read(env)[0] == undo["data"]["revision"], "reconcile wrote no timeline revision"
    assert env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"] == []
    redo_state = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=landed)["data"]["state"]
    redo = _write(env, undo["data"]["revision"], redo_state, label="Redo")
    assert redo["ok"] and _slot(_read(env)[1], "place_1")["takes"].count(R[3]) == 1
    assert _finished(env, J[3], R[3])["job"]["status"] == "attached" and _slot(_read(env)[1], "place_1")["takes"].count(R[3]) == 1


def test_f2_a_lost_record_whose_revision_is_no_longer_kept_is_never_added_again(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[4], p.clips["C"]["id"])["ok"]
    real_jobs, real_rev = env.store.write_place_jobs, env.store.read_timeline_revision

    def fail_on_settle(*args, **kwargs):
        if any(e["status"] == "attached" for e in kwargs["ledger"]["jobs"]):
            raise OSError("crash")
        return real_jobs(*args, **kwargs)

    with mock.patch.object(env.store, "write_place_jobs", side_effect=fail_on_settle):
        assert _finished_code(env, J[4], R[4]) != "accepted"
    landed = _read(env)[0]
    undo = _write(env, landed, _copy(p.state), label="Undo")
    pruned = env.api.studio_core.ProjectError("revision_unknown", "not kept")
    with mock.patch.object(env.store, "read_timeline_revision", side_effect=lambda *a, **k: (_ for _ in ()).throw(pruned) if k.get("revision") == landed else real_rev(*a, **k)):
        job = env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"][0]
    assert job["status"] == "refused" and job["refused"]["code"] == "attach_unknown", job
    assert R[4] not in _slot(_read(env)[1], "place_2")["takes"] and _read(env)[0] == undo["data"]["revision"]
