"""Lane p7-cut item 3 (VID-099): takes placed from Video keep their shot.

A take of the project's Video shot (a finished job of state/shoot.json) that goes into the cut by
Hermes' append (the body Video's Add to Cut sends) carries source.slot, the slot lists the shot's
takes in submission order, and swap_take to another take of the shot works by Hermes. An existing
cut whose take clip has no link gets it on read; a take that is not the shot's stays unlinked.

The shot's takes are real finished takes of the project (a ready row of state/shoot.json, the file in the
project folder and its recipe naming the id, as the Video page leaves them), so swap_take resolves T2 itself and
stores its probed facts; the swap sends no media_info (before: the caller's INFO for a take that resolved offline).
"""
from __future__ import annotations

import json
import subprocess

import pytest

from tests.backend.helpers import ffmpeg_path
from tests.backend.test_timeline_routes import api, env  # noqa: F401 - shared fixtures

T1 = "studio:" + "1" * 32
T2 = "studio:" + "2" * 32
FOREIGN = "studio:" + "9" * 32
INFO = {"frames": 121, "width": 1280, "height": 704, "has_audio": True}
RATE = {"num": 24, "den": 1}


def _shoot(env, jobs):
    pid = env.ref["project_id"]
    current = env.store.read_shoot_state(env.directory, project_id=pid)
    state = {**current["state"], "jobs": jobs}
    env.store.write_shoot_state(env.directory, project_id=pid, expected_revision=current["revision"], state=state)


def _take(ref, label):
    return {"source": {"kind": "take", "ref": ref}, "label": label, "media_info": dict(INFO), "source_rate": dict(RATE)}


def _finished_take(env, ident, name):
    """A finished take as the Video page leaves it: the file in the project, its recipe naming the job id."""
    ffmpeg = ffmpeg_path()
    if not ffmpeg.is_file():
        pytest.skip("ffmpeg is required for a real take file")
    path = env.directory / name
    if not path.exists():
        subprocess.run([str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x704:r=24",
                        "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-frames:v", "121", "-t", "5.0417",
                        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", str(path)], check=True, timeout=300)
        path.with_name(path.stem + ".flux3.json").write_text(json.dumps({"job_id": ident}), encoding="utf-8")
    return str(path)


def _jobs(env):
    # The Video page keeps jobs newest first: Take 2, then Take 1.
    return [{"id": T2, "savedPath": _finished_take(env, T2, "take2.mp4"), "status": "ready"},
            {"id": T1, "savedPath": _finished_take(env, T1, "take1.mp4"), "status": "ready"}]


def _v1(state):
    return next(t for t in state["timelines"][0]["tracks"] if t["id"] == "V1")["items"]


def test_a_take_appended_from_video_carries_its_shot_and_swaps(env):
    _shoot(env, _jobs(env))
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0,
                   ops=[{"op": "append", "clip": _take(T1, "Take 1")}, {"op": "append", "clip": _take(FOREIGN, "Other")}])
    assert out["ok"], out
    read = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    stored = env.store.read_timeline(env.directory, project_id=env.ref["project_id"])["state"]
    for state in (read["state"], stored):
        clip, other = _v1(state)
        assert clip["source"] == {"kind": "take", "ref": T1, "slot": "video-shot"}
        assert "slot" not in other["source"]
        assert state["slots"] == [{"id": "video-shot", "name": "Video shot", "shot_id": None, "takes": [T1, T2], "selected": T1}]
    swap = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=read["revision"],
                    ops=[{"op": "swap_take", "clip": _v1(read["state"])[0]["id"], "ref": T2}])
    assert swap["ok"], swap
    after = env.store.read_timeline(env.directory, project_id=env.ref["project_id"])["state"]
    assert _v1(after)[0]["source"] == {"kind": "take", "ref": T2, "slot": "video-shot"}
    assert after["slots"][0]["takes"] == [T1, T2] and after["slots"][0]["selected"] == T2
    # The facts are T2's own, probed from its file (the caller sent none).
    assert _v1(after)[0]["media_info"] == INFO and _v1(after)[0]["source_rate"] == RATE
    # The old body (the caller's facts) still lands when they are T2's facts, and is refused when they are not.
    rev = env.store.read_timeline(env.directory, project_id=env.ref["project_id"])["revision"]
    clip = _v1(after)[0]["id"]
    same = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=rev, dry_run=True,
                    ops=[{"op": "swap_take", "clip": clip, "ref": T1, "media_info": dict(INFO)}])
    assert same["ok"], same
    wrong = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=rev,
                     ops=[{"op": "swap_take", "clip": clip, "ref": T1, "media_info": {**INFO, "frames": 361}}])
    assert wrong["ok"] is False and wrong["data"]["error"]["code"] == "source_mismatch", wrong


def test_an_existing_cut_without_the_link_gets_it_on_read_without_a_write(env):
    pid = env.ref["project_id"]
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0, ops=[{"op": "append", "clip": _take(T2, "Take 2")}])
    assert out["ok"], out
    before = env.store.read_timeline(env.directory, project_id=pid)
    assert "slot" not in _v1(before["state"])[0]["source"] and before["state"]["slots"] == []
    _shoot(env, _jobs(env))
    read = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    assert _v1(read["state"])[0]["source"]["slot"] == "video-shot"
    assert read["state"]["slots"][0]["takes"] == [T1, T2] and read["state"]["slots"][0]["selected"] == T2
    assert read["revision"] == before["revision"]
    assert env.store.read_timeline(env.directory, project_id=pid)["state"] == before["state"]


def test_without_shot_jobs_nothing_is_linked(env):
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0, ops=[{"op": "append", "clip": _take(T1, "Take 1")}])
    assert out["ok"], out
    read = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    assert "slot" not in _v1(read["state"])[0]["source"] and read["state"]["slots"] == []
