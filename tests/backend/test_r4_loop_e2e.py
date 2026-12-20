"""ONE caller (Hermes, through its tools) replaces shot B end to end, offline.

A-B-C cut (A and C Video takes, B footage on its own place), dissolves A|B and B|C, a song on the music lane. Hermes:
continuo_video_submit with for_place B (no job id by hand) -> the engine finishes, the real /poll delivers and the hook
attaches -> the result is an alternative, not selected, nothing else in the cut changed -> continuo_timeline_apply
swap_take -> only B differs (A, C, transitions, music, length unchanged) -> a restart reads the same -> swap back ->
the document is byte for byte the one before the swap -> Undo and Redo (revisions written back) are exact too.
Negative paths of the same loop: test_r4_loop_video.py (stale revision, locked lane, duplicate submit) and below
(clip deleted before completion).
"""
from __future__ import annotations

import copy
import json

from tests.backend.test_r4_loop_video import engine  # noqa: F401
from tests.backend.test_r4_place_jobs_real import _jobs, _slot, real  # noqa: F401
from tests.backend.test_r4_place_route import _apply, _canonical, _file, _read, _v1, api, env, media  # noqa: F401


def _cut(env, p):
    """Dissolves and the song, as the artist would have them before B is replaced."""
    b, c = p.clips["B"]["id"], p.clips["C"]["id"]
    a = p.clips["A"]["id"]
    out = _apply(env, _read(env)[0], [{"op": "add_transition", "left": a, "kind": "dissolve", "duration_frames": 8},
                                     {"op": "add_transition", "left": b, "kind": "dissolve", "duration_frames": 8}], by="artist")
    assert out["ok"], out
    song = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.media["tone"])],
                    place={"expected_revision": _read(env)[0], "role": "music", "at_frame": 0})
    assert song["ok"] and not song["data"].get("errors"), song
    return _read(env)


def _hermes_submit(env, crid, clip, revision):
    return env.call("continuo_video_submit", schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
                    client_request_id=crid, args={"prompt": "B, once more", "seed": 7, "aspect_ratio": "16:9 (Widescreen)", "megapixels": 1.0},
                    project_id=env.ref["project_id"], project_ref=env.ref, for_place={"clip": clip, "expected_revision": revision})


def _without(state, *drop):
    out = copy.deepcopy(state)
    out["slots"] = [s for s in out["slots"] if s["id"] not in drop]
    return out


def _tracks(state):
    timeline = state["timelines"][0]
    return {"transitions": timeline["transitions"], "music": [t for t in timeline["tracks"] if t.get("kind") != "video"],
            "picture": timeline["tracks"][0]["items"]}


def test_hermes_replaces_b_through_submit_completion_swap_and_back(real, engine):
    env, p = real.env, real.p
    b = p.clips["B"]["id"]
    revision, before = _cut(env, p)
    assert any(t.get("kind") == "audio" or t.get("role") == "music" for t in before["timelines"][0]["tracks"][1:]), before["timelines"][0]["tracks"]

    sent = _hermes_submit(env, "hermes-b-1", b, revision)
    assert sent["ok"], sent
    job = sent["data"]["details"]["id"]
    assert sent["data"]["place"]["job"] == {**sent["data"]["place"]["job"], "job_id": job, "status": "pending", "by": "hermes"}
    assert sent["data"]["place"]["defaults"]["length"]["args"] == {"duration_seconds": 4}
    assert _read(env) == (revision, before), "submitting changes nothing in the cut"

    assert engine.finish(job)["details"]["status"] == "ready"
    attached_revision, attached = _read(env)
    assert attached_revision == revision + 1 and _jobs(env)[job]["status"] == "attached"
    assert _slot(attached, "place_1")["takes"][-1] == job and _slot(attached, "place_1")["selected"] == p.fb, "an alternative, not selected"
    assert _without(attached, "place_1") == _without(before, "place_1") and _tracks(attached) == _tracks(before), "nothing else changed"
    pre_swap_bytes = _file(env)[0]

    swapped = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=attached_revision, ops=[{"op": "swap_take", "clip": b, "ref": job}])
    assert swapped["ok"], swapped
    swap_revision, after = _read(env)
    new, old = _v1(after), _v1(attached)
    assert new["A"] == old["A"] and new["C"] == old["C"]
    assert _tracks(after)["transitions"] == _tracks(attached)["transitions"] and _tracks(after)["music"] == _tracks(attached)["music"]
    assert {k: new["B"][k] for k in ("id", "duration_frames", "type")} == {k: old["B"][k] for k in ("id", "duration_frames", "type")}
    assert [i["id"] for i in after["timelines"][0]["tracks"][0]["items"]] == [i["id"] for i in attached["timelines"][0]["tracks"][0]["items"]]
    assert (new["B"]["source"]["ref"], new["B"]["source"]["kind"], new["B"]["media_info"]["width"]) == (job, "take", 640)
    assert sum(i["duration_frames"] for i in after["timelines"][0]["tracks"][0]["items"]) == \
        sum(i["duration_frames"] for i in attached["timelines"][0]["tracks"][0]["items"]), "the cut keeps its length"

    reopened = env.api.studio_core.ProjectStore(hermes_home=env.home).read_timeline(env.directory, project_id=env.ref["project_id"])
    assert reopened["revision"] == swap_revision and _canonical(reopened["state"]) == _canonical(after), "a restart reads the same cut"

    back = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=swap_revision, ops=[{"op": "swap_take", "clip": b, "ref": p.fb}])
    assert back["ok"], back
    back_revision, restored = _read(env)
    assert _canonical(restored) == _canonical(attached), "swapped back: the document is the one before the swap"

    for revision_no, expected in ((swap_revision, after), (back_revision, restored)):  # Undo of the swap back, then Redo
        held = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=revision_no)["data"]["state"]
        undo = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=_read(env)[0], state=held, label="Undo")
        assert undo["ok"], undo
        assert _canonical(_read(env)[1]) == _canonical(expected)
    assert json.loads(pre_swap_bytes)["state"] == attached, "the attach revision on disk is the state read"


def test_a_clip_deleted_before_completion_refuses_the_result_visibly(real, engine):
    env, p = real.env, real.p
    b = p.clips["B"]["id"]
    sent = _hermes_submit(env, "hermes-b-gone", b, _read(env)[0])
    job = sent["data"]["details"]["id"]
    assert env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=_read(env)[0], ops=[{"op": "delete", "clips": [b]}])["ok"]
    revision = _read(env)[0]
    assert engine.finish(job)["details"]["status"] == "ready"
    assert _jobs(env)[job]["refused"]["code"] == "place_gone" and _read(env)[0] == revision
    feed = env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope=f"film_owner:{env.ref['project_id']}")
    assert job in {i.get("item_id") for i in feed["data"].get("items", [])}, "the take stays in Media"
