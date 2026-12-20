"""A place id is never issued again inside a project's history, so an old job result cannot land in a
new place that only looks like the old one (same id, same original) after Undo and binding again.

Same synthetic project and fake job ledger as test_r4_place_jobs.py (B on place_1, C on place_2, three alternatives
each). The route hands the model every place id its kept revisions and job records ever held (``reserved``):
* Undo to the cut before the places, bind B and C again in the same order: new ids, the old job of C is place_gone;
* Undo then Redo (the bound revision written back): the very same place returns, the old job attaches once;
* a copied cut (duplicate_timeline) shares the place: the old job is place_changed;
* split forks after an Undo never get a former fork's id;
* a whole write may bring back a former place only exactly as a kept revision held it (Undo / Redo); a different place
  under a former id is refused with place_reserved, the file unchanged.
"""
from __future__ import annotations

import json
from unittest import mock

from tests.backend.test_r4_place_jobs import J, R, _bind, _finished, _jobs_read, _ledger, _slot, jobs  # noqa: F401
from tests.backend.test_r4_place_route import _apply, _file, _read, api, env, media  # noqa: F401


def _write(env, revision, state, label="Undo"):
    return env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label=label)


def _revision_state(env, revision):
    return env.call("continuo_timeline_revisions", project_ref=env.ref, revision=revision)["data"]["state"]


def _places(state):
    return sorted(s["id"] for s in state["slots"] if s["id"].startswith("place_"))


def test_undo_and_binding_again_never_reissues_an_id_and_the_old_job_is_refused(jobs):
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    assert _bind(env, J[0], c)["ok"]
    unbound = _revision_state(env, p.revision - 1)
    assert _places(unbound) == []
    undone = _write(env, p.revision, unbound)
    assert undone["ok"], undone
    again = _apply(env, undone["data"]["revision"], p.ops)  # the same edits as before, in the same order
    assert again["ok"], again
    state = _read(env)[1]
    assert _places(state) == ["place_3", "place_4"], "never place_1 / place_2 again"
    assert _slot(state, "place_4")["takes"] == _slot(p.state, "place_2")["takes"], "it looks exactly like the old place"
    before = _file(env)
    late = _finished(env, J[0], R[0])
    assert late["job"]["status"] == "refused" and late["job"]["refused"]["code"] == "place_gone", late
    assert _file(env) == before and R[0] not in json.dumps(_read(env)[1]["slots"])


def test_undo_then_redo_brings_the_same_place_back_and_the_old_job_lands_once(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[1], p.clips["C"]["id"])["ok"]
    undone = _write(env, p.revision, _revision_state(env, p.revision - 1))
    redone = _write(env, undone["data"]["revision"], _revision_state(env, p.revision), label="Redo")
    assert redone["ok"], redone
    done = _finished(env, J[1], R[1])
    assert done["job"]["status"] == "attached", done
    assert _slot(_read(env)[1], "place_2")["takes"].count(R[1]) == 1


def test_a_copied_cut_shares_the_place_and_the_old_job_is_refused(jobs):
    env, p = jobs.env, jobs.p
    assert _bind(env, J[2], p.clips["C"]["id"])["ok"]
    out = _apply(env, p.revision, [{"op": "duplicate_timeline", "name": "Cut 2"}])
    assert out["ok"], out
    refused = _finished(env, J[2], R[2])
    assert refused["job"]["refused"]["code"] == "place_changed", refused


def test_split_forks_after_undo_get_fresh_ids(jobs):
    env, p = jobs.env, jobs.p
    b = p.clips["B"]["id"]
    forked = _apply(env, p.revision, [{"op": "split", "at_frame": 60}, {"op": "bind_place", "clip": b}])
    assert forked["ok"], forked
    first_fork = forked["data"]["results"][1]["place"]
    assert first_fork == "place_3"
    undone = _write(env, forked["data"]["revision"], _revision_state(env, p.revision))
    again = _apply(env, undone["data"]["revision"], [{"op": "split", "at_frame": 60}, {"op": "bind_place", "clip": b}])
    assert again["ok"] and again["data"]["results"][1]["place"] == "place_4", again


def test_a_whole_write_cannot_put_another_place_under_a_former_id(jobs):
    env, p = jobs.env, jobs.p
    unbound = _revision_state(env, p.revision - 1)
    undone = _write(env, p.revision, unbound)
    revision = undone["data"]["revision"]
    forged = json.loads(json.dumps(unbound))
    clip = next(i for i in forged["timelines"][0]["tracks"][0]["items"] if i["id"] == p.clips["C"]["id"])
    clip["source"]["slot"] = "place_2"
    forged["slots"].append({"id": "place_2", "name": "C", "shot_id": None, "takes": [clip["source"]["ref"]], "selected": clip["source"]["ref"]})
    before = _file(env)
    out = _write(env, revision, forged, label="Bind C (renderer)")
    assert out["ok"] is False and out["data"]["error"]["code"] == "place_reserved", out
    assert _file(env) == before
    clip["source"]["slot"] = "place_9"
    forged["slots"][-1]["id"] = "place_9"
    assert _write(env, revision, forged, label="Bind C (renderer)")["ok"], "a never used id is fine"


def test_a_place_only_a_job_record_still_names_is_not_issued_again(jobs):
    """When the kept revisions no longer hold the old place (history pruned), the job records still reserve its id."""
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    assert _bind(env, J[3], c)["ok"]
    undone = _write(env, p.revision, _revision_state(env, p.revision - 1))
    with mock.patch.object(env.api, "_timeline_place_history", return_value={}):
        again = _apply(env, undone["data"]["revision"], p.ops)
    assert again["ok"], again
    assert "place_2" not in _places(_read(env)[1])
    late = _finished(env, J[3], R[3])
    assert late["job"]["status"] == "refused" and late["job"]["refused"]["code"] == "place_gone", late
