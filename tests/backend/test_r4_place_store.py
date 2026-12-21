"""Places through the project store and the timeline routes (synthetic project, no live app).

The place model (timeline/ops_place.py, tests/backend/test_r4_place_model.py) is not a route verb yet, so the edits
go through the artist's whole-document write, the path the renderer's own edits and Undo use:
* a legacy cut (two takes of the Video shot linked on read, one registered footage clip) reads without a write;
* binding B and C and selecting one alternative each is one revision per edit; a restart (a new store) reads the
  same document; Undo (the previous revision written back) returns it byte for byte, and reading a bound cut writes
  nothing and leaves its places alone (the read link only touches unbound takes);
* a job result that arrives while the cut moved on is refused by the stale revision and writes nothing; taken
  again on the current cut it joins its place once.
"""
from __future__ import annotations

import json
from unittest import mock

import pytest

from tests.backend.test_r4_place_model import B2, B3, C2, C3, FB, TA, TC, canonical, info, place, v1
from tests.backend.test_timeline_routes import api, env  # noqa: F401 - shared fixtures

RATE = {"num": 24, "den": 1}


@pytest.fixture
def registered(env):
    """The synthetic sources as this project's resolver would find them: a whole write that lists a new alternative
    has it resolved in the project (R2, projects/timeline_1.py _timeline_write_check), so the fake ledger answers."""
    resolver = env.api._timeline_module("resolver")
    real = resolver.resolve_ref
    known = {TA, TC, FB, B2, B3, C2, C3, "studio:" + "d" * 32}

    def resolve(ref, **lookups):
        if ref not in known:
            return real(ref, **lookups)
        kind = place.ref_kind(ref)
        return {"ref": ref, "kind": kind, "status": "online", "reason": None, "path": None,
                "source_rate": None if kind == "picture" else dict(RATE), "media_info": info() if kind != "picture" else {**info(), "frames": None}}

    with mock.patch.object(resolver, "resolve_ref", resolve):
        yield


def _clip(kind, ref, label):
    return {"source": {"kind": kind, "ref": ref}, "label": label, "duration_frames": 48, "source_in_frame": 10,
            "media_info": info(), "source_rate": dict(RATE)}


def _legacy_cut(env):
    pid = env.ref["project_id"]
    current = env.store.read_shoot_state(env.directory, project_id=pid)
    media = str(env.directory / "take.mp4")
    env.store.write_shoot_state(env.directory, project_id=pid, expected_revision=current["revision"],
                                state={**current["state"], "jobs": [{"id": TC, "savedPath": media}, {"id": TA, "savedPath": media}]})
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0, label="A B C",
                   ops=[{"op": "append", "clip": _clip("take", TA, "A")}, {"op": "append", "clip": _clip("media", FB, "B")},
                        {"op": "append", "clip": _clip("take", TC, "C")}])
    assert out["ok"], out
    return out["data"]["revision"]


def _file(env):
    path = env.directory / "state" / "timeline.json"
    return path.read_bytes(), path.stat().st_mtime_ns


def _read(env):
    data = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    return data["revision"], data["state"]


def _write(env, revision, state, label):
    return env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label=label)


def test_two_places_save_reload_undo_and_read_without_a_write(env, registered, tmp_path):
    _legacy_cut(env)
    before_file = _file(env)
    revision, state = _read(env)
    assert _file(env) == before_file, "reading the legacy cut writes nothing"
    assert v1(state)["A"]["source"]["slot"] == "video-shot" and "slot" not in v1(state)["B"]["source"]
    legacy = next(s for s in state["slots"] if s["id"] == "video-shot")
    clips = v1(state)
    for clip_id, alternatives in ((clips["B"]["id"], (B2, B3)), (clips["C"]["id"], (C2, C3))):
        for ref in alternatives:
            state, _ = place.add_alternative(state, {"clip": clip_id, "ref": ref})
    saved = _write(env, revision, state, "Alternatives for B and C")
    assert saved["ok"], saved
    bound_revision = saved["data"]["revision"]
    state, _ = place.select(state, {"clip": clips["B"]["id"], "ref": B3, "media_info": info()})
    state, _ = place.select(state, {"clip": clips["C"]["id"], "ref": C2, "media_info": info()})
    chosen = _write(env, bound_revision, state, "B and C each on another alternative")
    assert chosen["ok"], chosen
    chosen_revision = chosen["data"]["revision"]
    chosen_file = _file(env)

    # Read back by route and after a restart (a new store on the same home): the same document, nothing written.
    read_revision, read_state = _read(env)
    restarted = env.api.studio_core.ProjectStore(hermes_home=tmp_path / "home").read_timeline(env.directory, project_id=env.ref["project_id"])
    assert read_revision == restarted["revision"] == chosen_revision
    assert canonical(read_state) == canonical(restarted["state"]) == canonical(state)
    assert _file(env) == chosen_file, "reading a bound cut writes nothing"
    after = v1(read_state)
    assert after["B"]["source"]["ref"] == B3 and after["C"]["source"]["ref"] == C2 and after["A"]["source"]["ref"] == TA
    assert next(s for s in read_state["slots"] if s["id"] == "video-shot") == legacy
    assert {s["id"]: s["selected"] for s in read_state["slots"]} == {"video-shot": legacy["selected"], "place_1": B3, "place_2": C2}

    # Undo: the previous revision written back, byte for byte; the alternatives stay.
    previous = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=bound_revision)["data"]["state"]
    undone = _write(env, chosen_revision, previous, "Undo")
    assert undone["ok"], undone
    stored = json.loads((env.directory / "state" / "timeline.json").read_text(encoding="utf-8"))["state"]
    assert canonical(stored) == canonical(previous)
    assert v1(stored)["B"]["source"]["ref"] == FB and v1(stored)["C"]["source"]["ref"] == TC
    assert [s["takes"] for s in stored["slots"] if s["id"].startswith("place_")] == [[FB, B2, B3], [TC, C2, C3]]


def test_a_job_result_between_completion_and_save_writes_nothing_on_a_stale_cut(env, registered):
    _legacy_cut(env)
    revision, state = _read(env)
    state, _ = place.bind(state, {"clip": v1(state)["C"]["id"]})
    saved = _write(env, revision, state, "C gets its own alternatives")
    assert saved["ok"], saved
    revision = saved["data"]["revision"]
    binding = place.binding(state, {"clip": v1(state)["C"]["id"]}, project_id=env.ref["project_id"], revision=revision)
    # The artist edits on while the job runs.
    moved = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=revision,
                     ops=[{"op": "set_label", "clip": v1(state)["A"]["id"], "label": "A (opening)"}])
    assert moved["ok"], moved
    fresh = "studio:" + "d" * 32
    stale_doc, _ = place.accept(state, binding, fresh, project_id=env.ref["project_id"])
    before = _file(env)
    refused = _write(env, revision, stale_doc, "Video take for C")
    assert refused["ok"] is False and refused["data"]["error"]["code"] == "timeline_conflict"
    assert _file(env) == before, "a refused save leaves the last valid cut"
    now_revision, now_state = _read(env)
    landed, result = place.accept(now_state, binding, fresh, project_id=env.ref["project_id"])
    assert result["added"] is True
    ok = _write(env, now_revision, landed, "Video take for C")
    assert ok["ok"], ok
    final_revision, final_state = _read(env)
    again, repeat = place.accept(final_state, binding, fresh, project_id=env.ref["project_id"])
    assert repeat["added"] is False and again is final_state, "a repeated completion has nothing to save"
    assert v1(final_state)["A (opening)"]["source"]["ref"] == TA and v1(final_state)["C"]["source"]["ref"] == TC
    assert next(s for s in final_state["slots"] if s["id"] == binding["place"])["takes"] == [TC, fresh]
    assert final_revision == now_revision + 1
