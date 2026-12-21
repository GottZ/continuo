"""Sound files as cut sources (lane fs-a2 item 2): file:<sha256> audio from the approved folders.

* /projects/timeline/audio/add (agent tool continuo_timeline_audio_add) confines each path to the
  project's approved folders as the manifest holds them, hashes once in the same private index as
  footage, probes (sample rate, channels, exact decoded samples, codec) and measures loudness once
  (ffmpeg ebur128: integrated LUFS, true peak dBTP, LRA), cached with the facts by content hash.
  It answers by id, never by path; wav, mp3, flac, opus, ogg, m4a and aac are sound files.
* With ``place`` it is "Add to cut": the files land one after another on the sound track of the
  chosen role (A1 dialogue / A2 music / A3 effects, made when missing) at ``at_frame``, through the
  same algebra and revision history as every edit (one apply, one undo step).
* place_audio through continuo_timeline_apply with only {source} gets its facts from the resolver
  (frames at the timeline rate, sample rate, channels); a take's own sound too.
* read(resolve) answers a sound file online (stream URL, no path); a moved / changed / never-added /
  no-longer-approved file is offline with its reason and stays in the cut.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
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
TAKE = "studio:" + "ab12cd34" * 4


def _ff(*args: str) -> None:
    subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=300)


def make_sounds(folder: Path) -> dict[str, Path]:
    """Six formats: a voice-like 2 s stereo 48 kHz WAV and its encodes, a 44.1 kHz mono MP3, ..."""
    folder.mkdir(parents=True, exist_ok=True)
    out = {"wav": folder / "line 1 take 2.wav", "mp3": folder / "mono-44k.mp3", "flac": folder / "room.flac",
           "opus": folder / "whoosh.opus", "ogg": folder / "door.ogg", "m4a": folder / "song.m4a", "aac": folder / "hit.aac"}
    tone = "sine=f=1000:sample_rate=48000:d=2"
    _ff("-f", "lavfi", "-i", tone, "-af", "volume=-12dB", "-ac", "2", "-c:a", "pcm_s24le", str(out["wav"]))
    _ff("-f", "lavfi", "-i", "sine=f=440:sample_rate=44100:d=3.217", "-af", "volume=-10dB", str(out["mp3"]))
    _ff("-i", str(out["wav"]), str(out["flac"]))
    _ff("-f", "lavfi", "-i", "sine=f=660:sample_rate=48000:d=1.5", "-ac", "2", str(out["opus"]))
    _ff("-f", "lavfi", "-i", "sine=f=330:sample_rate=48000:d=1", "-c:a", "libvorbis", str(out["ogg"]))
    _ff("-f", "lavfi", "-i", "sine=f=220:sample_rate=48000:d=4", "-ac", "2", str(out["m4a"]))
    _ff("-f", "lavfi", "-i", "sine=f=880:sample_rate=48000:d=0.5", str(out["aac"]))
    (folder / "notes.txt").write_text("not a sound", encoding="utf-8")
    return out


def decoded_samples(path: Path) -> tuple[int, int, int]:
    """(samples per channel, sample rate, channels) by an independent decode to raw PCM."""
    info = json.loads(subprocess.run([str(FFPROBE), "-v", "error", "-select_streams", "a:0", "-show_entries",
                                      "stream=sample_rate,channels", "-of", "json", str(path)],
                                     capture_output=True, text=True, check=True).stdout)["streams"][0]
    raw = subprocess.run([str(FFMPEG), "-v", "error", "-i", str(path), "-map", "0:a:0", "-f", "s16le", "-acodec", "pcm_s16le", "-"],
                         capture_output=True, check=True).stdout
    channels = int(info["channels"])
    return len(raw) // (2 * channels), int(info["sample_rate"]), channels


def ebur128(path: Path) -> tuple[float, float]:
    """(integrated LUFS, true peak dBTP) printed by ffmpeg's own ebur128 summary."""
    text = subprocess.run([str(FFMPEG), "-hide_banner", "-nostats", "-i", str(path), "-map", "0:a:0", "-af",
                           "ebur128=peak=true:framelog=quiet", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    summary = text[text.rindex("Summary:"):]
    return float(re.search(r"I:\s+(-?[\d.]+) LUFS", summary).group(1)), float(re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", summary).group(1))


@pytest.fixture(scope="module")
def api():
    return load_repository_plugin_api()


@pytest.fixture(scope="module")
def sounds(tmp_path_factory):
    return make_sounds(tmp_path_factory.mktemp("sounds") / "My Sounds")


@pytest.fixture
def env(api, tmp_path, sounds, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    store = api.studio_core.RecentProjectStore(hermes_home=tmp_path / "home")
    directory = tmp_path / "project"
    directory.mkdir()
    folder = sounds["wav"].parent
    created = store.create_project(directory, name="Sound", approved_roots=[str(folder)])
    ref = {"project_id": created["project"]["project_id"]}
    take_file = tmp_path / "take.mp4"
    _ff("-f", "lavfi", "-i", "testsrc=s=320x176:r=24", "-f", "lavfi", "-i", "sine=f=500:sample_rate=48000",
        "-frames:v", "48", "-t", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(take_file))
    take = SimpleNamespace(project_id=ref["project_id"], state="ready", published_path=str(take_file), request={})
    handlers = load_tools().handlers_for(api)
    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=store),
               mock.patch.object(api, "_project_store_factory", return_value=store.project_store),
               mock.patch.object(api, "_comfy_store", return_value=SimpleNamespace(get_job=lambda r: take if r == TAKE else (_ for _ in ()).throw(KeyError(r)))),
               mock.patch.object(api, "FFMPEG_PATH", FFMPEG), mock.patch.object(api, "FFPROBE_PATH", FFPROBE)]
    for patch in patches:
        patch.start()

    def call(name, **args):
        return json.loads(asyncio.run(handlers[name](args)))

    yield SimpleNamespace(api=api, ref=ref, call=call, directory=directory, folder=folder, files=sounds, store=store.project_store, tmp=tmp_path)
    for patch in patches:
        patch.stop()


def add(env, *keys, **extra):
    out = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.files[k]) for k in keys], **extra)
    assert out["ok"] and "error" not in out["data"], out
    return out["data"]


def test_every_sound_format_gets_an_id_exact_samples_and_loudness_never_a_path(env):
    keys = ["wav", "mp3", "flac", "opus", "ogg", "m4a", "aac"]
    data = add(env, *keys)
    assert data["errors"] == [] and len(data["audio"]) == 7
    for key, fact in zip(keys, data["audio"]):
        path = env.files[key]
        assert fact["ref"] == "file:" + hashlib.sha256(path.read_bytes()).hexdigest()
        assert fact["name"] == path.name and fact["kind"] == "audio"
        samples, rate, channels = decoded_samples(path)
        assert (fact["samples"], fact["sample_rate"], fact["channels"]) == (samples, rate, channels), key
        assert fact["duration_seconds"] == round(samples / rate, 3)
        lufs, peak = ebur128(path)
        assert abs(fact["loudness"]["integrated_lufs"] - lufs) <= 0.1, (key, fact["loudness"], lufs)
        assert abs(fact["loudness"]["true_peak_dbtp"] - peak) <= 0.1, (key, fact["loudness"], peak)
        assert isinstance(fact["loudness"]["lra_lu"], float)
    by = {f["name"]: f for f in data["audio"]}
    assert (by["line 1 take 2.wav"]["samples"], by["line 1 take 2.wav"]["channels"], by["line 1 take 2.wav"]["codec"]) == (96000, 2, "pcm_s24le")
    assert by["mono-44k.mp3"]["sample_rate"] == 44100 and by["mono-44k.mp3"]["channels"] == 1
    text = json.dumps(data)
    assert str(env.folder) not in text and env.folder.as_posix() not in text


def test_add_is_confined_to_the_manifest_folders_and_takes_only_sound(env, tmp_path):
    stray = tmp_path / "stray.wav"
    stray.write_bytes(env.files["wav"].read_bytes())
    data = env.call("continuo_timeline_audio_add", project_ref=env.ref,
                    paths=[str(stray), str(env.folder / ".." / "x.wav"), str(env.folder / "missing.wav"), str(env.folder / "notes.txt")])["data"]
    assert data["audio"] == [] and [e["code"] for e in data["errors"]] == ["outside_roots", "outside_roots", "file_missing", "unsupported"]
    widened = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(stray)], approved_roots=[str(tmp_path)])
    assert widened["ok"] is False, widened


def test_hash_probe_and_loudness_run_once_per_file(env):
    footage = env.api._timeline_module("footage")
    measured = []
    original = footage.measure_loudness
    with mock.patch.object(footage, "measure_loudness", side_effect=lambda *a, **k: measured.append(a[0]) or original(*a, **k)):
        first = add(env, "wav")["audio"][0]
        again = add(env, "wav")["audio"][0]
    assert first == again and len(measured) == 1
    # The same bytes under another name are the same source (content id), measured once.
    copy = env.folder / "copy of line.wav"
    copy.write_bytes(env.files["wav"].read_bytes())
    try:
        with mock.patch.object(footage, "measure_loudness", side_effect=lambda *a, **k: measured.append(a[0]) or original(*a, **k)):
            twin = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(copy)])["data"]["audio"][0]
        assert twin["ref"] == first["ref"] and twin["loudness"] == first["loudness"] and len(measured) == 1
    finally:
        copy.unlink()


def _read(env, resolve=False):
    return env.call("continuo_timeline_read", project_ref=env.ref, resolve=resolve)["data"]


def test_add_to_cut_places_the_files_on_the_role_track_in_one_undo_step(env):
    data = add(env, "wav", "mp3", place={"expected_revision": 0, "role": "dialogue", "at_frame": 24})
    placed = data["placed"]
    assert placed["track"] == "A1" and placed["revision"] == 1 and len(placed["created"]) == 2
    read = _read(env)
    assert read["revision"] == 1 and read["label"] == "Add 2 sounds to A1"
    a1 = next(t for t in read["state"]["timelines"][0]["tracks"] if t["id"] == "A1")
    assert a1["role"] == "dialogue" and [t["id"] for t in read["state"]["timelines"][0]["tracks"]][-1] == "A1"
    first, second = a1["items"]
    assert first["source"] == {"kind": "media", "ref": data["audio"][0]["ref"]}
    assert first["source_rate"] == {"num": 24, "den": 1} and first["record_start_frame"] == 24
    assert first["media_info"] == {"frames": 48, "sample_rate": 48000, "channels": 2}  # 96000 samples at 24 fps
    mp3 = data["audio"][1]
    assert second["record_start_frame"] == 72 and second["media_info"]["frames"] == mp3["samples"] * 24 // 44100
    assert first["label"] == "line 1 take 2.wav" and first["gain_db"] == 0
    more = add(env, "aac", place={"expected_revision": 1, "role": "effects", "at_frame": 0})["placed"]
    assert more["track"] == "A2" and more["revision"] == 2
    roles = {t["id"]: t["role"] for t in _read(env)["state"]["timelines"][0]["tracks"] if t["kind"] == "audio"}
    assert roles == {"A1": "dialogue", "A2": "effects"}
    stale = env.call("continuo_timeline_audio_add", project_ref=env.ref, paths=[str(env.files["ogg"])],
                     place={"expected_revision": 1, "role": "music", "at_frame": 0})["data"]
    assert stale["error"]["code"] == "timeline_conflict" and _read(env)["revision"] == 2


def test_place_audio_through_apply_gets_the_facts_from_the_resolver(env):
    ref = add(env, "flac")["audio"][0]["ref"]
    out = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0, ops=[
        {"op": "place_audio", "role": "music", "at_frame": 10, "clip": {"source": {"kind": "media", "ref": ref}}},
        {"op": "place_audio", "role": "dialogue", "at_frame": 0, "clip": {"source": {"kind": "take", "ref": TAKE}, "duration_frames": 24}},
    ])
    assert out["ok"] and "error" not in out["data"], out
    tracks = {t["id"]: t for t in _read(env)["state"]["timelines"][0]["tracks"] if t["kind"] == "audio"}
    music, take = tracks["A1"]["items"][0], tracks["A2"]["items"][0]
    assert tracks["A1"]["role"] == "music" and music["media_info"] == {"frames": 48, "sample_rate": 48000, "channels": 2}
    assert take["source"] == {"kind": "take", "ref": TAKE} and take["media_info"]["frames"] == 48 and take["source_rate"] == {"num": 24, "den": 1}
    unknown = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=1, ops=[
        {"op": "place_audio", "role": "effects", "at_frame": 0, "clip": {"source": {"kind": "media", "ref": "file:" + "0" * 64}}}])["data"]
    assert unknown["error"]["code"] == "source_offline" and unknown["error"]["op_index"] == 0


def test_a_sound_file_reads_online_with_a_stream_and_offline_with_its_reason(env):
    data = add(env, "wav", "m4a", place={"expected_revision": 0, "role": "music", "at_frame": 0})
    wav, m4a = data["audio"]
    facts = {s["ref"]: s for s in _read(env, resolve=True)["sources"]}
    assert facts[wav["ref"]]["status"] == "online" and facts[wav["ref"]]["stream_url"].startswith("hermes-media://stream/")
    assert facts[wav["ref"]]["audio"]["samples"] == 96000 and "path" not in facts[wav["ref"]]
    # p5d-med (CUT-079): moved inside the approved folders it is relinked by its bytes; out of them file_missing.
    moved = env.tmp / "song-moved.m4a"
    os.replace(env.files["m4a"], moved)
    try:
        facts = {s["ref"]: s for s in _read(env, resolve=True)["sources"]}
        assert facts[m4a["ref"]]["status"] == "offline" and facts[m4a["ref"]]["reason"] == "file_missing"
    finally:
        os.replace(moved, env.files["m4a"])
    assert len(next(t for t in _read(env)["state"]["timelines"][0]["tracks"] if t["id"] == "A1")["items"]) == 2  # nothing dropped


def test_the_deliver_answer_states_loudness_before_and_after_and_lists_the_stems(env):
    """The film export through the agent tool: a take, a voice on A1, the song on A2, an effect on A3."""
    rev = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=0,
                   ops=[{"op": "append", "clip": {"source": {"kind": "take", "ref": TAKE}, "label": "Take"}}])["data"]["revision"]
    rev = add(env, "wav", place={"expected_revision": rev, "role": "dialogue", "at_frame": 0})["placed"]["revision"]
    rev = add(env, "m4a", place={"expected_revision": rev, "role": "music", "at_frame": 0})["placed"]["revision"]
    rev = add(env, "aac", place={"expected_revision": rev, "role": "effects", "at_frame": 30})["placed"]["revision"]
    read = _read(env)
    document = {"schema": "studio.timeline/1", "project_id": env.ref["project_id"], "revision": read["revision"], "state": read["state"]}
    job = env.call("continuo_timeline_export", project_ref=env.ref, schema="studio.timeline-export-request/1", kind="film",
                   document=document, wait_ms=20000)["data"]
    while job["state"] in ("waiting", "running"):
        job = env.call("continuo_timeline_export_status", job_id=job["job_id"], wait_ms=20000)["data"]
    assert job["state"] == "done", job
    result = job["result"]
    # Changed by owner merge W-22 (CUT-178, w22-dlv): the extent is the timeline end (the 4 s song on A2 = 96 f), not the picture (48 f).
    assert result["total_frames"] == 96
    assert {result["files"][f"audio:{n}"] for n in ("mix", "dialogue", "music", "effects")} == {
        "audio/mix.wav", "audio/dialogue.wav", "audio/music.wav", "audio/effects.wav"}
    audio = result["audio"]
    assert (audio["sample_rate"], audio["bit_depth"], audio["samples"]) == (48000, 24, 192000)
    loud = audio["loudness"]
    assert loud["target"] == {"integrated_lufs": -14.0, "true_peak_dbtp": -1.0} and loud["normalization"] == "loudnorm two-pass"
    assert abs(loud["after"]["integrated_lufs"] + 14) <= 0.5 and loud["after"]["true_peak_dbtp"] <= -1.0
    assert loud["before"]["integrated_lufs"] < loud["after"]["integrated_lufs"]
    assert str(env.directory) not in json.dumps(job)


def test_swap_music_source_changes_one_use_and_keeps_undo_and_replay(env):
    old_ref, new_ref, short_ref = (row["ref"] for row in add(env, "wav", "mp3", "aac")["audio"])
    apply = lambda **args: env.call("continuo_timeline_apply", project_ref=env.ref, **args)["data"]
    picture = {"op": "append", "clip": {"source": {"kind": "take", "ref": TAKE}, "label": "Picture"}}
    placed = apply(expected_revision=0, ops=[picture, *[
        {"op": "place_audio", "role": "music", "at_frame": at, "clip": {
            "source": {"kind": "media", "ref": old_ref}, "source_in_frame": 4, "duration_frames": 24,
            "label": "Theme", "gain_db": -3, "fade_in_frames": 2, "fade_out_frames": 5}}
        for at in (0, 30)]])
    assert placed["revision"] == 1, placed

    def music(state):
        return next(t for t in state["timelines"][0]["tracks"] if t.get("role") == "music")

    seeded = _read(env)["state"]
    a, b = music(seeded)["items"]
    a["volume_keys"] = [{"source_frame": 8, "gain_db": -4, "auto": False}]
    a["map_id"] = b["map_id"] = "a" * 64
    write = lambda revision, state: env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision,
                                            state=state, label="Edit Cut", by="artist")["data"]
    assert write(1, seeded)["revision"] == 2
    before = _read(env)["state"]
    a, b = music(before)["items"]
    swap = {"op": "swap_music_source", "clip": a["id"], "ref": new_ref}
    dry = apply(expected_revision=2, ops=[swap], dry_run=True)
    assert dry.get("dry_run") is True, dry
    assert _read(env)["revision"] == 2

    for revision, op, code in (
        (1, swap, "timeline_conflict"),
        (2, {**swap, "clip": "missing"}, "not_found"),
        (2, {**swap, "ref": TAKE}, "no_sound"),
        (2, {**swap, "ref": short_ref}, "out_of_range"),
        (2, {**swap, "media_info": {"frames": 1000}}, "invalid_op"),
    ):
        # A refusal rolls back preceding verbs in the same request too.
        refused = apply(expected_revision=revision, ops=[{"op": "set_gain", "clip": b["id"], "gain_db": 3}, op])["error"]
        assert refused["code"] == code, refused
        if code == "out_of_range":
            assert re.search(r"12 frames.*28 frames", refused["message"]), refused
        read = _read(env)
        assert read["revision"] == 2 and read["state"] == before

    locked = json.loads(json.dumps(before))
    music(locked)["locked"] = True
    assert write(2, locked)["revision"] == 3
    assert apply(expected_revision=3, ops=[swap])["error"]["code"] == "locked"
    read = _read(env)
    assert read["revision"] == 3 and read["state"] == locked
    assert write(3, before)["revision"] == 4

    request = {"expected_revision": 4, "ops": [swap], "request_id": "music-source-0001"}
    answer = apply(**request)
    assert answer["revision"] == 5 and not answer["replayed"], answer
    assert apply(**request) == {**answer, "replayed": True}
    reopened = type(env.store)().read_timeline(str(env.directory), project_id=env.ref["project_id"])
    assert reopened["revision"] == 5 and reopened["state"] == _read(env)["state"]
    after_a, after_b = music(reopened["state"])["items"]
    assert json.dumps(after_b, separators=(",", ":")) == json.dumps(b, separators=(",", ":"))
    expected = {**a, "source": {"kind": "media", "ref": new_ref},
                "media_info": {"frames": 77, "sample_rate": 44100, "channels": 1}}
    del expected["map_id"]  # The old recording's analysis is not the replacement's.
    assert after_a == expected

    document = {"schema": "studio.timeline/1", "project_id": env.ref["project_id"],
                "revision": 5, "state": reopened["state"]}
    package = env.api._timeline_export_package()
    resolver, _ = env.api._timeline_export_bound_resolver(document, env.ref["project_id"], FFPROBE)
    plan = package.build_plan(document, resolver)
    assert {clip.id: Path(clip.info.path) for track in plan.sound_tracks for clip in track.clips} == {
        a["id"]: env.files["mp3"], b["id"]: env.files["wav"]}

    kept = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=4)["data"]
    assert kept["state"] == before
    assert write(5, kept["state"])["revision"] == 6 and _read(env)["state"] == before
