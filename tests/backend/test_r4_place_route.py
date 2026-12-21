"""Public place verbs through the real apply route and the agent tool (part of VID-222/VID-223, not the job layer).

A synthetic project with real files (ffmpeg): A and C are Shoot takes of the legacy Video shot (linked on read), B is
the artist's registered footage. Hermes binds B and C and gives each three alternatives through
continuo_timeline_apply; the server derives and verifies every ref and its media facts from the project itself:
* a path, an unknown or another project's take, unregistered or offline footage and a sound file are refused, a
  caller's kind or media_info for a place swap is checked against the source's own and never trusted, and every
  refusal writes nothing;
* adding never selects; swap_take selects per clip from its own alternatives only; the Video shot slot and A stay;
* reading writes nothing, a restart reads the same document, Undo (the previous revision written back) is byte for
  byte, a stale revision is refused before any source is looked at, a locked track refuses.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.helpers import ffmpeg_path, load_repository_plugin_api
from tests.backend.test_agent_route_tools import load_tools

FFMPEG = ffmpeg_path()
FFPROBE = FFMPEG.with_name("ffprobe.exe" if FFMPEG.suffix.lower() == ".exe" else "ffprobe")
pytestmark = pytest.mark.skipif(not FFMPEG.is_file() or not FFPROBE.is_file(), reason="ffmpeg is required")

TA, TC, B2, C2 = ("studio:" + c * 32 for c in "acde")
FOREIGN = "studio:" + "f" * 32
UNKNOWN = "studio:" + "9" * 32
X264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]


def _ff(*args: str) -> None:
    subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=300)


def _video(path: Path, frames: int, size: str, pattern: str = "testsrc2") -> Path:
    _ff("-f", "lavfi", "-i", f"{pattern}=s={size}:r=24", "-frames:v", str(frames), *X264, str(path))
    return path


@pytest.fixture(scope="module")
def api():
    return load_repository_plugin_api()


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    folder = tmp_path_factory.mktemp("place") / "Footage"
    folder.mkdir()
    out = {"b": _video(folder / "b.mp4", 121, "320x176"), "b3": _video(folder / "b3.mp4", 121, "352x192", "testsrc"),
           "c3": _video(folder / "c3.mp4", 96, "320x176", "smptebars"), "gone": _video(folder / "gone.mp4", 121, "320x176", "rgbtestsrc"),
           "take": _video(folder.parent / "take.mp4", 121, "256x144")}
    _ff("-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-t", "2", str(folder / "tone.wav"))
    out["tone"] = folder / "tone.wav"
    return out


@pytest.fixture
def env(api, tmp_path, media, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    store = api.studio_core.RecentProjectStore(hermes_home=tmp_path / "home")
    directory = tmp_path / "project"
    directory.mkdir()
    created = store.create_project(directory, name="Places", approved_roots=[str(media["b"].parent)])
    ref = {"project_id": created["project"]["project_id"]}
    own = {t: SimpleNamespace(project_id=ref["project_id"], state="ready", published_path=str(media["take"]), request={}) for t in (TA, TC, B2, C2)}
    own[FOREIGN] = SimpleNamespace(project_id="another-project", state="ready", published_path=str(media["take"]), request={})

    def get_job(job_id):
        if job_id not in own:
            raise KeyError(job_id)
        return own[job_id]

    handlers = load_tools().handlers_for(api)
    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=store),
               mock.patch.object(api, "_project_store_factory", return_value=store.project_store),
               mock.patch.object(api, "_comfy_store", return_value=SimpleNamespace(get_job=get_job)),
               mock.patch.object(api, "FFMPEG_PATH", FFMPEG), mock.patch.object(api, "FFPROBE_PATH", FFPROBE)]
    for patch in patches:
        patch.start()

    def call(name, **args):
        return json.loads(asyncio.run(handlers[name](args)))

    yield SimpleNamespace(api=api, ref=ref, call=call, directory=directory, store=store.project_store, media=media, home=tmp_path / "home")
    for patch in patches:
        patch.stop()


def _footage(env, *keys):
    out = env.call("continuo_timeline_footage_add", project_ref=env.ref, paths=[str(env.media[k]) for k in keys])
    assert out["ok"] and out["data"]["errors"] == [], out
    return [f["ref"] for f in out["data"]["footage"]]


def _file(env):
    path = env.directory / "state" / "timeline.json"
    return path.read_bytes(), path.stat().st_mtime_ns


def _read(env):
    data = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    return data["revision"], data["state"]


def _v1(state):
    return {i["label"]: i for i in state["timelines"][0]["tracks"][0]["items"]}


def _canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def _apply(env, revision, ops, **extra):
    return env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=revision, ops=ops, **extra)


def _abc(env):
    """The legacy cut: A and C takes of the Video shot (shoot.json jobs), B registered footage, added by the route."""
    pid = env.ref["project_id"]
    current = env.store.read_shoot_state(env.directory, project_id=pid)
    saved = str(env.media["take"])
    env.store.write_shoot_state(env.directory, project_id=pid, expected_revision=current["revision"],
                                state={**current["state"], "jobs": [{"id": TC, "savedPath": saved}, {"id": TA, "savedPath": saved}]})
    (fb,) = _footage(env, "b")
    out = _apply(env, 0, [{"op": "append", "clip": {"source": {"kind": kind, "ref": ref}, "label": label, "duration_frames": 48, "source_in_frame": 10}}
                          for kind, ref, label in (("take", TA, "A"), ("media", fb, "B"), ("take", TC, "C"))], by="artist")
    assert out["ok"], out
    return fb


def _two_places(env):
    fb = _abc(env)
    b3, c3 = _footage(env, "b3", "c3")
    revision, state = _read(env)
    clips = _v1(state)
    ops = [{"op": "bind_place", "clip": clips["B"]["id"]}, {"op": "add_alternative", "clip": clips["B"]["id"], "ref": B2},
           {"op": "add_alternative", "clip": clips["B"]["id"], "ref": b3}, {"op": "add_alternative", "clip": clips["C"]["id"], "ref": C2},
           {"op": "add_alternative", "clip": clips["C"]["id"], "ref": c3}]
    return SimpleNamespace(fb=fb, b3=b3, c3=c3, revision=revision, state=state, clips=clips, ops=ops)


def _refused(env, revision, ops, code, **extra):
    before = _file(env)
    out = _apply(env, revision, ops, **extra)
    assert out["ok"] is False, out
    error = out["data"]["error"]
    assert error["code"] == code, error
    assert _file(env) == before, f"{code}: a refusal writes nothing"
    assert _read(env)[0] == revision
    return error


def test_hermes_gives_b_and_c_three_alternatives_each_selects_per_clip_restarts_and_undoes(env):
    p = _two_places(env)
    legacy = next(s for s in p.state["slots"] if s["id"] == "video-shot")
    assert _v1(p.state)["A"]["source"]["slot"] == "video-shot" and _v1(p.state)["C"]["source"]["slot"] == "video-shot"

    dry = _apply(env, p.revision, p.ops, dry_run=True)
    assert dry["ok"] and dry["data"]["dry_run"] is True and _read(env)[0] == p.revision, "a dry run writes nothing"
    out = _apply(env, p.revision, p.ops)
    assert out["ok"], out
    assert out["data"]["label"] == "Hermes: Own alternatives, Add alternative"
    assert out["data"]["results"] == [{"op": "bind_place", "place": "place_1", "created": True}] + [
        {"op": "add_alternative", "place": place, "added": True} for place in ("place_1", "place_1", "place_2", "place_2")]
    bound_revision, bound = _read(env)
    assert bound_revision == p.revision + 1
    slots = {s["id"]: s for s in bound["slots"]}
    assert slots["video-shot"] == legacy, "the legacy Video shot keeps its takes and selection"
    assert (slots["place_1"]["takes"], slots["place_1"]["selected"]) == ([p.fb, B2, p.b3], p.fb)
    assert (slots["place_2"]["takes"], slots["place_2"]["selected"]) == ([TC, C2, p.c3], TC)
    after = _v1(bound)
    assert after["A"] == _v1(p.state)["A"]
    assert {k: after[k]["source"]["ref"] for k in "ABC"} == {"A": TA, "B": p.fb, "C": TC}, "adding never selects"
    assert all("sync" not in item for item in after.values()), "timing memory stays off"

    # swap_take on a place: the server derives the media facts of the alternative (none given by the caller).
    picked = _apply(env, bound_revision, [{"op": "swap_take", "clip": after["B"]["id"], "ref": p.b3},
                                          {"op": "swap_take", "clip": after["C"]["id"], "ref": C2}])
    assert picked["ok"], picked
    chosen_revision, chosen = _read(env)
    now = _v1(chosen)
    assert (now["B"]["source"]["ref"], now["B"]["source"]["kind"], now["B"]["media_info"]["width"], now["B"]["media_info"]["frames"]) == (p.b3, "media", 352, 121)
    assert (now["C"]["source"]["ref"], now["C"]["source"]["kind"], now["C"]["media_info"]["width"]) == (C2, "take", 256)
    assert {s["id"]: s["selected"] for s in chosen["slots"]} == {"video-shot": legacy["selected"], "place_1": p.b3, "place_2": C2}
    assert now["A"] == after["A"]

    # Read and restart: the same document, nothing written.
    chosen_file = _file(env)
    restarted = env.api.studio_core.ProjectStore(hermes_home=env.home).read_timeline(env.directory, project_id=env.ref["project_id"])
    assert restarted["revision"] == chosen_revision and _canonical(restarted["state"]) == _canonical(chosen)
    assert _read(env)[1] == chosen and _file(env) == chosen_file, "reading a bound cut writes nothing"

    # Undo of the swaps, then of the alternatives: previous revisions written back, byte for byte.
    for target in (bound_revision, p.revision):
        previous = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=target)["data"]["state"]
        current_revision = _read(env)[0]
        undone = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=current_revision, state=previous, label="Undo")
        assert undone["ok"], undone
        stored = json.loads((env.directory / "state" / "timeline.json").read_text(encoding="utf-8"))["state"]
        assert _canonical(stored) == _canonical(previous)
    assert [s["id"] for s in stored["slots"]] == ["video-shot"]


def test_refs_and_facts_are_derived_and_verified_by_the_server(env):
    p = _two_places(env)
    b, c = p.clips["B"]["id"], p.clips["C"]["id"]
    (gone,) = _footage(env, "gone")
    audio = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.media["tone"])])
    assert audio["ok"] and audio["data"]["errors"] == [], audio
    tone = audio["data"]["audio"][0]["ref"] if "audio" in audio["data"] else audio["data"]["footage"][0]["ref"]
    revision = p.revision
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": str(env.media["b3"])}], "unverified_ref")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": "C:/clips/b3.mp4"}], "unverified_ref")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": UNKNOWN}], "source_offline")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": FOREIGN}], "source_offline")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": "file:" + hashlib.sha256(b"never added").hexdigest()}], "source_offline")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": tone}], "source_mismatch")
    _refused(env, revision, [{"op": "add_alternative", "clip": b, "ref": B2, "kind": "take", "media_info": {"frames": 9999}}], "invalid_op")
    _refused(env, revision, [{"op": "bind_place", "clip": b}, {"op": "add_alternative", "clip": b, "ref": UNKNOWN}], "source_offline")

    # A place swap: the caller's facts must be the source's own; an offline alternative is refused even with facts.
    out = _apply(env, revision, p.ops + [{"op": "add_alternative", "clip": c, "ref": gone}])
    assert out["ok"], out
    revision = out["data"]["revision"]
    _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "media_info": {"frames": 9999, "width": 320, "height": 176, "has_audio": False}}],
             "source_mismatch")
    _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "kind": "take"}], "source_mismatch")
    _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "source_rate": {"num": 25, "den": 1}}], "source_mismatch")
    _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": B2}], "not_an_alternative")
    outside = env.media["gone"].parent.parent / "moved out.mp4"  # out of the approved folder: no relink by content
    env.media["gone"].rename(outside)
    try:
        _refused(env, revision, [{"op": "swap_take", "clip": c, "ref": gone, "kind": "media",
                                  "media_info": {"frames": 121, "width": 320, "height": 176, "has_audio": False}, "source_rate": {"num": 24, "den": 1}}],
                 "source_offline")
    finally:
        outside.rename(env.media["gone"])
    # The caller's facts that are the source's own are accepted (the Deliver page's Locate sends them).
    same = _apply(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "kind": "media",
                                   "media_info": {"frames": 96, "width": 320, "height": 176, "has_audio": False}, "source_rate": {"num": 24, "den": 1}}],
                  dry_run=True)
    assert same["ok"], same
    # A caller's partial facts that agree are completed from the source, never stored as given.
    partial = _apply(env, revision, [{"op": "swap_take", "clip": c, "ref": p.c3, "media_info": {"frames": 96}}])
    assert partial["ok"], partial
    stored = _v1(_read(env)[1])["C"]
    assert stored["media_info"] == {"frames": 96, "width": 320, "height": 176, "has_audio": False} and stored["source"]["kind"] == "media"


def test_a_stale_revision_wins_over_every_source_check_and_a_locked_track_refuses(env):
    p = _two_places(env)
    b = p.clips["B"]["id"]
    before = _file(env)
    stale = _apply(env, p.revision - 1, [{"op": "add_alternative", "clip": b, "ref": UNKNOWN}])
    assert stale["data"]["error"]["code"] == "timeline_conflict" and _file(env) == before
    locked = json.loads(json.dumps(p.state))
    locked["timelines"][0]["tracks"][0]["locked"] = True
    written = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=p.revision, state=locked, label="Lock V1")
    assert written["ok"], written
    _refused(env, written["data"]["revision"], [{"op": "bind_place", "clip": b}], "locked")
    _refused(env, written["data"]["revision"], [{"op": "add_alternative", "clip": b, "ref": B2}], "locked")


def test_a_place_forged_by_a_whole_document_write_cannot_play_a_path(env):
    """A place listing a path is refused by the whole-document write itself (R2, schema rule of places), so the
    route's own guard on a place swap (unverified_ref) is a second line that no public write reaches any more."""
    p = _two_places(env)
    forged = json.loads(json.dumps(p.state))
    b = _v1(forged)["B"]
    b["source"]["slot"] = "place_9"
    path = str(env.media["b3"])
    forged["slots"].append({"id": "place_9", "name": "B", "shot_id": None, "takes": [p.fb, path], "selected": p.fb})
    before = _file(env)
    written = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=p.revision, state=forged, label="Forged")
    assert written["ok"] is False and written["data"]["error"]["code"] == "unverified_ref", written
    assert _file(env) == before and _read(env)[0] == p.revision


def test_the_agent_tool_names_both_verbs_with_their_arguments():
    description = next(d for name, _m, _p, d in load_tools().ROUTE_TOOLS if name == "continuo_timeline_apply")
    assert "bind_place {clip}" in description and "add_alternative {clip, ref}" in description
