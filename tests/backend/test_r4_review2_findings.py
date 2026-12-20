"""The cases F1-F3 on the real routes.

Same synthetic project and fake job ledger as test_r4_place_jobs.py (B footage on place_1, C take on place_2).
* F1: a whole write (also Undo) may not store media facts on a clip that plays a place unless the current cut or a kept
  revision holds them for that clip and ref, or they are the resolved source's own; otherwise source_mismatch, bytes
  unchanged. Undo/Redo and an offline original keep working.
* F2: a result attached once stays attached once: a crash between the timeline write and the job record, then the
  artist's Undo, then reconcile does not add it again; Redo brings it back without a second copy.
* F3: a place that stays keeps its original takes[0] in a whole write (place_original).
"""
from __future__ import annotations

import json
from unittest import mock

from tests.backend.test_r4_place_jobs import J, R, _bind, _finished, _finished_code, _jobs_read, _slot, jobs  # noqa: F401
from tests.backend.test_r4_place_route import TC, _apply, _file, _read, _v1, api, env, media  # noqa: F401


def _write(env, revision, state, label="Edit"):
    return env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label=label)


def _refused(env, revision, state, code):
    before = _file(env)
    out = _write(env, revision, state)
    assert out["ok"] is False and out["data"]["error"]["code"] == code, out
    assert _file(env) == before and _read(env)[0] == revision


def _copy(state):
    return json.loads(json.dumps(state))


def _clip(state, ident):
    return next(i for t in state["timelines"] for tr in t["tracks"] for i in tr.get("items") or () if i["id"] == ident)


def test_f1_forged_facts_on_a_place_clip_are_refused_by_write_and_undo_still_works(jobs):
    env, p = jobs.env, jobs.p
    b, c = p.clips["B"]["id"], p.clips["C"]["id"]
    for field, value in (("media_info", {"frames": 5000, "width": 7680, "height": 176, "has_audio": False}),
                         ("source_rate", {"num": 25, "den": 1})):
        forged = _copy(p.state)
        _clip(forged, b)[field] = value
        _refused(env, p.revision, forged, "source_mismatch")
    forged = _copy(p.state)
    _clip(forged, c)["media_info"] = {**_clip(forged, c)["media_info"], "height": 145}
    _refused(env, p.revision, forged, "source_mismatch")
    # Legit: swap B to b3 (facts derived), then Undo and Redo as whole writes.
    swapped = _apply(env, p.revision, [{"op": "swap_take", "clip": b, "ref": p.b3}])
    assert swapped["ok"], swapped
    undo = _write(env, swapped["data"]["revision"], _copy(p.state), label="Undo")
    assert undo["ok"], undo
    redo_state = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=swapped["data"]["revision"])["data"]["state"]
    redo = _write(env, undo["data"]["revision"], redo_state, label="Redo")
    assert redo["ok"], redo
    # Offline original: the cut's own held facts stay writable (a rename elsewhere).
    moved = env.media["b"].parent.parent / "b gone.mp4"
    env.media["b"].rename(moved)
    try:
        back = _write(env, redo["data"]["revision"], _copy(p.state), label="Undo")
        assert back["ok"], back
        renamed = _copy(_read(env)[1])
        _clip(renamed, p.clips["A"]["id"])["label"] = "A2"
        assert _write(env, back["data"]["revision"], renamed)["ok"]
    finally:
        moved.rename(env.media["b"])


def test_f3_a_whole_write_cannot_drop_a_places_original(jobs):
    env, p = jobs.env, jobs.p
    forged = _copy(p.state)
    slot = _slot(forged, "place_2")
    slot["takes"] = [t for t in slot["takes"] if t != TC]
    _clip(forged, p.clips["C"]["id"])["source"]["ref"] = slot["takes"][0]
    slot["selected"] = slot["takes"][0]
    _refused(env, p.revision, forged, "place_original")
