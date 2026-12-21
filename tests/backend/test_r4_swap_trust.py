"""Every swap_take through the route resolves its ref in the project.

Same synthetic project as test_r4_place_route.py (real files made with ffmpeg). A and C are takes of the legacy Video
shot, B registered footage; no clip is bound to a place here, so every swap is a legacy swap:
* online: a caller's kind / media_info / source_rate must equal the source's own (else source_mismatch); what is stored
  are the derived facts, also when the caller sends none;
* offline: only a ref the clip already plays or its legacy slot already lists (the Video shot list) may be swapped to
  with the caller's facts (a ref the clip plays must keep the facts the cut holds for it); anything else is
  source_offline, a path or other text unverified_ref;
* Deliver's Locate body (built exactly as deliver-page.js builds it from the footage/add answer) relinks an offline
  clip on the real route; the same body with invented facts is refused;
* every refusal leaves the file, its mtime and the revision as they were.
"""
from __future__ import annotations

import json

from tests.backend.test_r4_place_route import (TA, UNKNOWN, _abc, _apply, _file, _footage, _read, _refused, _v1, api, env,  # noqa: F401
                                               media)

GHOST = "studio:" + "7" * 32  # a take the shot lists whose file is gone (not in the ledger): offline


def _locate_body(clip, found):
    """deliver-page.js `locate`: swap_take kind media with the facts of the footage/add answer (and its rate)."""
    op = {"op": "swap_take", "clip": clip, "ref": found["ref"], "kind": "media",
          "media_info": {"frames": found["frames"], "width": found["width"], "height": found["height"], "has_audio": bool(found["has_audio"])}}
    if found.get("rate"):
        op["source_rate"] = found["rate"]
    return op


def _shot_lists_ghost(env):
    pid = env.ref["project_id"]
    current = env.store.read_shoot_state(env.directory, project_id=pid)
    jobs = current["state"]["jobs"] + [{"id": GHOST, "savedPath": str(env.directory / "gone.mp4")}]
    env.store.write_shoot_state(env.directory, project_id=pid, expected_revision=current["revision"], state={**current["state"], "jobs": jobs})


def test_locate_with_the_true_facts_relinks_an_offline_clip_and_invented_facts_are_refused(env):
    fb = _abc(env)
    moved = env.media["b"].parent.parent / "b moved out.mp4"
    env.media["b"].rename(moved)
    try:
        revision, state = _read(env)
        sources = {s["ref"]: s for s in env.call("continuo_timeline_read", project_ref=env.ref, resolve=True)["data"]["sources"]}
        assert sources[fb]["status"] == "offline"
        b = _v1(state)["B"]["id"]
        added = env.call("continuo_timeline_footage_add", project_ref=env.ref, paths=[str(env.media["b3"])])["data"]["footage"][0]
        body = _locate_body(b, added)
        lying = {**body, "media_info": {**body["media_info"], "frames": 9999, "width": 1}}
        _refused(env, revision, [lying], "source_mismatch")
        _refused(env, revision, [{**body, "kind": "take"}], "source_mismatch")
        _refused(env, revision, [{**body, "source_rate": {"num": 25, "den": 1}}], "source_mismatch")
        out = _apply(env, revision, [body], label="Locate B", by="artist")
        assert out["ok"], out
        now = _v1(_read(env)[1])["B"]
        assert (now["source"], now["media_info"], now["source_rate"]) == (
            {"kind": "media", "ref": added["ref"]}, {"frames": 121, "width": 352, "height": 192, "has_audio": False}, {"num": 24, "den": 1})
    finally:
        moved.rename(env.media["b"])


def test_an_online_swap_stores_the_derived_facts_also_without_caller_facts(env):
    _abc(env)
    (b3,) = _footage(env, "b3")
    revision, state = _read(env)
    out = _apply(env, revision, [{"op": "swap_take", "clip": _v1(state)["B"]["id"], "ref": b3}])
    assert out["ok"], out
    now = _v1(_read(env)[1])["B"]
    assert now["media_info"] == {"frames": 121, "width": 352, "height": 192, "has_audio": False} and now["source"]["kind"] == "media"
    # A partial caller fact that agrees is completed from the source, never stored as given.
    revision, state = _read(env)
    out = _apply(env, revision, [{"op": "swap_take", "clip": _v1(state)["A"]["id"], "ref": b3, "media_info": {"frames": 121}}])
    assert out["ok"], out
    assert _v1(_read(env)[1])["A"]["media_info"] == {"frames": 121, "width": 352, "height": 192, "has_audio": False}


def test_unknown_foreign_unregistered_paths_and_sound_are_refused_on_a_legacy_swap(env):
    _abc(env)
    revision, state = _read(env)
    a, b = _v1(state)["A"]["id"], _v1(state)["B"]["id"]
    facts = {"frames": 121, "width": 1, "height": 1, "has_audio": False}
    audio = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.media["tone"])])["data"]["audio"][0]["ref"]
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": UNKNOWN, "media_info": facts}], "source_offline")
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": "studio:" + "f" * 32, "media_info": facts}], "source_offline")
    _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": "file:" + "0" * 64, "kind": "media", "media_info": facts}], "source_offline")
    _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": str(env.media["b3"]), "kind": "media", "media_info": facts}], "unverified_ref")
    _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": "t6", "media_info": facts}], "unverified_ref")
    _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": audio}], "source_mismatch")


def test_offline_only_what_the_clip_plays_or_its_shot_lists(env):
    fb = _abc(env)
    _shot_lists_ghost(env)
    revision, state = _read(env)
    shot = next(s for s in state["slots"] if s["id"] == "video-shot")
    assert GHOST in shot["takes"]
    a, b, c = (_v1(state)[k]["id"] for k in "ABC")
    facts = {"frames": 121, "width": 256, "height": 144, "has_audio": False}
    # Listed by A's Video shot but played by no clip: the cut holds no facts for it, so the caller's are not taken.
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": GHOST}], "source_offline")
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": GHOST, "media_info": facts}], "source_offline")
    _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": GHOST, "media_info": facts}], "source_offline")  # B has no shot slot
    # The clip's own offline source: only with the facts the cut already holds for it.
    moved = env.media["b"].parent.parent / "b offline.mp4"
    env.media["b"].rename(moved)
    try:
        held = _v1(state)["B"]
        _refused(env, revision, [{"op": "swap_take", "clip": b, "ref": fb, "kind": "media", "media_info": {**held["media_info"], "frames": 500}}], "source_mismatch")
        _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": fb, "kind": "media", "media_info": held["media_info"]}], "source_offline")
        same = _apply(env, revision, [{"op": "swap_take", "clip": b, "ref": fb, "kind": "media", "media_info": held["media_info"],
                                       "source_rate": held["source_rate"]}], dry_run=True)
        assert same["ok"], same
    finally:
        moved.rename(env.media["b"])
    assert json.dumps(_read(env)[1], sort_keys=True) == json.dumps(state, sort_keys=True)
    assert TA in shot["takes"]


def test_an_offline_take_the_shot_lists_takes_the_facts_the_cut_holds_for_it(env):
    """A legacy offline swap derives its facts from a clip of the cut that plays that ref, never the caller's."""
    _abc(env)
    _shot_lists_ghost(env)
    revision, state = _read(env)
    held = {"frames": 121, "width": 256, "height": 144, "has_audio": False}
    placed = _apply(env, revision, [{"op": "append", "clip": {"source": {"kind": "take", "ref": GHOST}, "label": "Ghost", "duration_frames": 24,
                                                               "media_info": held, "source_rate": {"num": 24, "den": 1}}}])
    assert placed["ok"], placed
    revision, state = _read(env)
    a = _v1(state)["A"]["id"]
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": GHOST, "media_info": {**held, "frames": 900}}], "source_mismatch")
    _refused(env, revision, [{"op": "swap_take", "clip": a, "ref": GHOST, "source_rate": {"num": 25, "den": 1}}], "source_mismatch")
    out = _apply(env, revision, [{"op": "swap_take", "clip": a, "ref": GHOST}])
    assert out["ok"], out
    now = _v1(_read(env)[1])["A"]
    assert (now["source"]["ref"], now["media_info"], now["source_rate"]) == (GHOST, held, {"num": 24, "den": 1})
