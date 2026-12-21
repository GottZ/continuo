"""The place mark (state/timeline.place-mark.json), the stored only-increasing high-water mark of
place ids that replaces the per-verb history scan. Same project and fake ledger as test_r4_place_jobs.py.
* a project from before the mark: derived once in memory from the kept revisions, a read writes nothing, the next
  explicit write stores it;
* it survives Undo to before the places, the loss of the whole kept history and of the job records;
* a hand-lowered or broken file: corrected upward by the current document's ids / refused (invalid_timeline);
* the timeline document and its envelope are unchanged (no new key, same schema).
"""
from __future__ import annotations

import json

from tests.backend.test_r4_place_jobs import jobs  # noqa: F401
from tests.backend.test_r4_place_route import _apply, _file, _read, api, env, media  # noqa: F401


def _mark_path(env):
    return env.directory / "state" / "timeline.place-mark.json"


def _mark(env):
    return json.loads(_mark_path(env).read_text(encoding="utf-8"))["mark"]


def _places(state):
    return sorted(s["id"] for s in state["slots"] if s["id"].startswith("place_"))


def _undo_to(env, revision):
    state = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=revision)["data"]["state"]
    out = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=_read(env)[0], state=state, label="Undo")
    assert out["ok"], out
    return out["data"]["revision"]


def test_the_mark_is_stored_with_the_binding_write_and_the_envelope_is_unchanged(jobs):
    env, p = jobs.env, jobs.p
    assert _mark(env) == 2
    envelope = json.loads((env.directory / "state" / "timeline.json").read_text(encoding="utf-8"))
    assert set(envelope) <= {"schema", "project_id", "revision", "updated_at", "label", "by", "state", "changes", "reason"}
    assert envelope["schema"] == "studio.timeline/1"


def test_a_project_without_the_mark_derives_it_reads_nothing_and_stores_it_with_the_next_write(jobs):
    env, p = jobs.env, jobs.p
    undone = _undo_to(env, p.revision - 1)  # no place in the document any more
    _mark_path(env).unlink()  # as written before the mark existed
    before = _file(env)
    env.call("continuo_timeline_read", project_ref=env.ref)
    assert env.store.read_place_mark(env.directory, project_id=env.ref["project_id"]) == 2, "derived from the kept revisions"
    assert not _mark_path(env).exists() and _file(env) == before, "reads never write"
    out = _apply(env, undone, p.ops)
    assert out["ok"] and _places(_read(env)[1]) == ["place_3", "place_4"], out
    assert _mark(env) == 4, "stored with the next explicit write"


def test_the_mark_survives_undo_and_the_loss_of_history_and_job_records(jobs):
    env, p = jobs.env, jobs.p
    undone = _undo_to(env, p.revision - 1)
    for kept in (env.directory / "state").glob("timeline.json.r*"):
        kept.unlink()  # the whole kept history pruned
    jobs_file = env.directory / "state" / "timeline.place-jobs.json"
    if jobs_file.exists():
        jobs_file.unlink()
    out = _apply(env, undone, p.ops)
    assert out["ok"] and _places(_read(env)[1]) == ["place_3", "place_4"], out


def test_a_hand_lowered_mark_is_corrected_upward_and_a_broken_one_refused(jobs):
    env, p = jobs.env, jobs.p
    _mark_path(env).write_text(json.dumps({"schema": "studio.place-mark/1", "project_id": env.ref["project_id"], "mark": 0}), encoding="utf-8")
    assert env.store.read_place_mark(env.directory, project_id=env.ref["project_id"]) == 2, "the current document's places count"
    out = _apply(env, p.revision, [{"op": "split", "at_frame": 60}, {"op": "bind_place", "clip": p.clips["B"]["id"]}])
    assert out["ok"] and out["data"]["results"][1]["place"] == "place_3", out
    assert _mark(env) == 3
    _mark_path(env).write_text("{\"mark\": -1}", encoding="utf-8")
    before = _file(env)
    refused = _apply(env, _read(env)[0], [{"op": "bind_place", "clip": p.clips["A"]["id"]}])
    assert refused["ok"] is False and refused["data"]["error"]["code"] == "invalid_timeline" and _file(env) == before


def test_without_mark_and_history_the_job_records_still_count(jobs):
    """A project from before the mark whose kept history is gone: the place ids its job records name stay reserved."""
    env, p = jobs.env, jobs.p
    bound = env.call("continuo_timeline_place_job_bind", project_ref=env.ref, expected_revision=p.revision, clip=p.clips["C"]["id"],
                     job_id="studio:" + "1" * 32)
    assert bound["ok"], bound
    undone = _undo_to(env, p.revision - 1)
    _mark_path(env).unlink()
    for kept in (env.directory / "state").glob("timeline.json.r*"):
        kept.unlink()
    out = _apply(env, undone, p.ops)
    assert out["ok"] and "place_2" not in _places(_read(env)[1]), out
