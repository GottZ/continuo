"""A place cannot be forged through the whole-document write, and a swap the retarget kernel refuses
reaches Hermes with its code and the kernel's bounds.

The same synthetic project as test_r4_place_route.py (real files made with ffmpeg; A and C takes of the legacy Video
shot, B registered footage; B and C bound with three alternatives each). Every write goes through the real
/projects/timeline/write (continuo_timeline_write: the renderer's edits, Undo and Hermes use it):
* forged membership, a clip naming a missing place, a kind that is not the ref's, a path, an unregistered, unknown,
  another project's or sound source in a place, and timing memory written while it is off are refused, with the file
  byte for byte as before;
* legitimate writes pass: Undo and Redo to kept revisions (also when a place's original went offline since), an
  unrelated edit of a cut whose original is offline, and a new registered alternative written whole;
* a stale revision is answered timeline_conflict before anything else is looked at;
* swap_take on a place answers needs_entry / entry_not_exact / take_too_short with ``error.choice`` from the kernel;
  nothing is chosen for the caller and no confirmation argument exists while timing memory is off.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from tests.backend.test_r4_place_route import (B2, C2, FOREIGN, UNKNOWN, _apply, _ff, _file, _footage, _read, _two_places, _v1, _video,
                                               api, env)  # noqa: F401 - shared fixtures and helpers
from tests.backend.test_agent_route_tools import load_tools


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    folder = tmp_path_factory.mktemp("place-write") / "Footage"
    folder.mkdir()
    out = {"b": _video(folder / "b.mp4", 121, "320x176"), "b3": _video(folder / "b3.mp4", 121, "352x192", "testsrc"),
           "c3": _video(folder / "c3.mp4", 96, "320x176", "smptebars"), "gone": _video(folder / "gone.mp4", 121, "320x176", "rgbtestsrc"),
           "short": _video(folder / "short.mp4", 40, "320x176", "rgbtestsrc"), "take": _video(folder.parent / "take.mp4", 121, "256x144")}
    out["r25"] = folder / "r25.mp4"
    _ff("-f", "lavfi", "-i", "testsrc2=s=320x176:r=25", "-frames:v", "121", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(out["r25"]))
    _ff("-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-t", "2", str(folder / "tone.wav"))
    out["tone"] = folder / "tone.wav"
    return out


def _bound(env):
    p = _two_places(env)
    out = _apply(env, p.revision, p.ops)
    assert out["ok"], out
    p.revision, p.state = _read(env)
    return p


def _write(env, revision, state, label="Edit", by="artist"):
    return env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label=label, by=by)


def _refused_write(env, revision, state, code, by="artist"):
    before = _file(env)
    out = _write(env, revision, state, by=by)
    assert out["ok"] is False, out
    assert out["data"]["error"]["code"] == code, out["data"]["error"]
    assert _file(env) == before, f"{code}: a refused write leaves the file byte for byte"
    assert _read(env)[0] == revision
    return out["data"]["error"]


def _copy(state):
    return json.loads(json.dumps(state))


def _slot(state, ident):
    return next(s for s in state["slots"] if s["id"] == ident)


def _forgeries(env, p, tone):
    def membership(s):
        _v1(s)["B"]["source"].update({"kind": "take", "ref": C2})  # C's alternative played on B's place

    def join(s):
        _v1(s)["C"]["source"]["slot"] = "place_1"  # C names B's place

    def orphan(s):
        _v1(s)["B"]["source"]["slot"] = "place_9"

    def kind(s):
        _v1(s)["B"]["source"]["kind"] = "take"  # file:<sha> played as a take

    def adds(ref):
        return lambda s: _slot(s, "place_1")["takes"].append(ref)

    def memory(s):
        _v1(s)["B"]["sync"] = {"offsets": {B2: {"num": 1, "den": 2}}, "base": None, "motion": None}

    return [("membership", membership, "not_an_alternative"), ("join", join, "not_an_alternative"), ("orphan", orphan, "invalid_timeline"),
            ("kind", kind, "unverified_ref"), ("path", adds(str(env.media["b3"])), "unverified_ref"),
            ("relative path", adds("clips/b3.mp4"), "unverified_ref"),
            ("unregistered", adds("file:" + hashlib.sha256(b"never added").hexdigest()), "source_offline"),
            ("unknown take", adds(UNKNOWN), "source_offline"), ("foreign take", adds(FOREIGN), "source_offline"),
            ("sound file", adds(tone), "source_mismatch"), ("timing memory while off", memory, "timing_memory_off")]


def test_a_whole_write_cannot_forge_a_place_or_inject_timing_memory(env):
    p = _bound(env)
    audio = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.media["tone"])])
    tone = audio["data"]["audio"][0]["ref"]
    seen = {}
    for name, forge, code in _forgeries(env, p, tone):
        forged = _copy(p.state)
        forge(forged)
        for by in ("artist", "hermes"):
            seen[(name, by)] = _refused_write(env, p.revision, forged, code, by=by)["code"]
        # A stale revision is answered first, whatever the document holds.
        before = _file(env)
        stale = _write(env, p.revision - 1, forged)
        assert stale["data"]["error"]["code"] == "timeline_conflict" and _file(env) == before, name
    assert len(seen) == 22


def test_apply_cannot_join_a_place_by_naming_it(env):
    p = _bound(env)
    before = _file(env)
    out = _apply(env, p.revision, [{"op": "append", "clip": {"source": {"kind": "take", "ref": UNKNOWN, "slot": "place_1"}, "duration_frames": 24,
                                                             "media_info": {"frames": 121, "width": 1, "height": 1, "has_audio": False}}}])
    assert out["ok"] is False and out["data"]["error"]["code"] == "not_an_alternative", out
    assert _file(env) == before


def test_legitimate_writes_pass_undo_redo_offline_original_and_a_registered_alternative(env):
    p = _bound(env)
    unbound_revision = p.revision - 1
    (r25,) = _footage(env, "r25")
    # A new alternative written whole is verified in the project and kept.
    added = _copy(p.state)
    _slot(added, "place_1")["takes"].append(r25)
    out = _write(env, p.revision, added, label="Another alternative for B")
    assert out["ok"], out
    revision = out["data"]["revision"]
    # B's original goes offline (moved out of the approved folder): history and unrelated edits still save.
    moved = env.media["b"].parent.parent / "b moved.mp4"
    env.media["b"].rename(moved)
    try:
        sources = {s["ref"]: s for s in env.call("continuo_timeline_read", project_ref=env.ref, resolve=True)["data"]["sources"]}
        assert sources[p.fb]["status"] == "offline"
        edited = _copy(_read(env)[1])
        _v1(edited)["A"]["label"] = "A (opening)"
        out = _write(env, revision, edited, label="Rename A", by="hermes")
        assert out["ok"], out
        revision = out["data"]["revision"]
        for target in (p.revision, unbound_revision, p.revision):  # Undo twice, then Redo to the bound cut
            previous = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=target)["data"]["state"]
            out = _write(env, revision, previous, label="Undo")
            assert out["ok"], (target, out)
            revision = out["data"]["revision"]
            stored = json.loads((env.directory / "state" / "timeline.json").read_text(encoding="utf-8"))["state"]
            assert json.dumps(stored, sort_keys=True) == json.dumps(previous, sort_keys=True)
        assert _slot(_read(env)[1], "place_1")["takes"] == [p.fb, B2, p.b3], "Redo brings the offline original's place back"
    finally:
        moved.rename(env.media["b"])


def test_kernel_refusals_reach_hermes_with_the_choice_bounds(env):
    p = _bound(env)
    r25, short = _footage(env, "r25", "short")
    c = p.clips["C"]["id"]
    out = _apply(env, p.revision, [{"op": "add_alternative", "clip": c, "ref": r25}, {"op": "add_alternative", "clip": c, "ref": short}])
    assert out["ok"], out
    revision = out["data"]["revision"]
    expected = [(r25, "entry_not_exact", {"below": 10, "above": 11, "min": 0, "max": 71}),  # 10/24 s at 25 fps is frame 10 5/12
                (short, "take_too_short", {"frames": 40, "needs": 48})]
    for ref, code, choice in expected:
        before = _file(env)
        refused = _apply(env, revision, [{"op": "swap_take", "clip": c, "ref": ref}])
        error = refused["data"]["error"]
        assert (error["code"], error["retryable"], error["choice"], error["op_index"]) == (code, False, choice, 0), error
        assert str(env.media["b"].parent) not in json.dumps(error) and _file(env) == before
    slipped = _apply(env, revision, [{"op": "slip", "clip": c, "delta": 60}])
    assert slipped["ok"], slipped
    revision = slipped["data"]["revision"]
    before = _file(env)
    error = _apply(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3}], dry_run=True)["data"]["error"]
    assert (error["code"], error["choice"]) == ("needs_entry", {"min": 0, "max": 48}), error  # in 70 + 48 > 96 frames
    assert _file(env) == before
    # No confirmation while timing memory is off: an in point is not an argument of swap_take.
    confirm = _apply(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "source_in_frame": 40}])["data"]["error"]
    assert confirm["code"] == "invalid_op" and "choice" not in confirm and _file(env) == before


def test_the_agent_tool_says_what_a_refused_swap_answers():
    description = next(d for name, _m, _p, d in load_tools().ROUTE_TOOLS if name == "continuo_timeline_apply")
    assert "error.choice" in description and "needs_entry" in description and "entry_not_exact" in description
