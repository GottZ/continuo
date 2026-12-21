"""Lane w16-mus item 2: /music/gen/targets|generate|takes and their agent tools (AUD-068, AUD-069, AUD-073, AUD-071).

Offline: a real project store, the REAL generation JobStore, real ffmpeg, and a fake local engine that
records every call (GET /queue before each submit, the compiled graph) and answers what the graph asks:
text for the YuE2 notes stage, a FLAC of the graph's length for audio stages (in ComfyUI temp/).
Every route is called through its agent tool (agent parity: the page reads the same answers).
"""
from __future__ import annotations

import asyncio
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
NOTES = "X:1\nM:4/4\nL:1/8\nQ:1/4=96\nK:G\nV: Vocal\nGABc d2B2|\n"


def _ff(*args):
    subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=300)


class FakeEngine:
    """The local engine.  ``busy`` answers a non-empty queue that many times before it is empty."""

    def __init__(self, scratch: Path):
        self.calls: list[str] = []
        self.graphs: list[dict] = []
        self.scratch = scratch
        self.busy = 0
        self.fail_next = False
        self.loud = False

    def queue(self):
        self.calls.append("queue")
        if self.busy:
            self.busy -= 1
            return {"queue_running": [[0, "artist-job"]], "queue_pending": []}
        return {"queue_running": [], "queue_pending": []}

    def submit(self, graph):
        assert self.calls and self.calls[-1] == "queue", "every submit follows an empty GET /queue"
        self.calls.append("submit")
        self.graphs.append(graph)
        return f"prompt-{len(self.graphs)}"

    def history(self, prompt_id):
        graph = self.graphs[int(prompt_id.split("-")[1]) - 1]
        if self.fail_next:
            self.fail_next = False
            return {"status": {"status_str": "error", "messages": [["execution_error", {"exception_message": "CUDA out of memory\nmore"}]]}}
        if any(n["class_type"] == "PreviewAny" for n in graph.values()):
            node = next(k for k, n in graph.items() if n["class_type"] == "PreviewAny")
            return {"status": {"status_str": "success", "completed": True}, "outputs": {node: {"text": [NOTES]}}}
        node = next(k for k, n in graph.items() if n["class_type"] == "PreviewAudio")
        return {"status": {"status_str": "success", "completed": True},
                "outputs": {node: {"audio": [{"filename": f"{prompt_id}.flac", "subfolder": "", "type": "temp"}]}}}

    def progress(self, prompt_id):
        return 0.5

    def view(self, ref):
        graph = self.graphs[int(ref["filename"].split("-")[1].split(".")[0]) - 1]
        trim = next((n["inputs"]["duration"] for n in graph.values() if n["class_type"] == "TrimAudioDuration"), None)
        latent = next((n["inputs"]["seconds"] for n in graph.values() if n["class_type"] == "EmptyLatentAudio"), None)
        seconds = trim or latent or 3.0
        gain = next(n["inputs"]["volume"] for n in graph.values() if n["class_type"] == "AudioAdjustVolume")
        out = self.scratch / f"engine-{len(self.calls)}.flac"
        level = (0.0 if self.loud else -12.0) + gain
        _ff("-f", "lavfi", "-i", f"sine=f=220:sample_rate=44100:d={seconds}", "-af", f"volume={level}dB", "-ac", "2", "-c:a", "flac", str(out))
        return out.read_bytes()


@pytest.fixture(scope="module")
def api():
    return load_repository_plugin_api()


@pytest.fixture
def env(api, tmp_path, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    store = api.studio_core.RecentProjectStore(hermes_home=tmp_path / "home")
    directory = tmp_path / "project"
    directory.mkdir()
    folder = tmp_path / "Film"
    folder.mkdir()
    created = store.create_project(directory, name="Harbour", approved_roots=[str(folder)])
    ref = {"project_id": created["project"]["project_id"]}
    jobs = api._comfy_job_store_module.JobStore(tmp_path / "gen.sqlite3")
    engine = FakeEngine(tmp_path)
    sleeps: list[float] = []
    handlers = load_tools().handlers_for(api)

    def no_hub():
        raise RuntimeError("no preview hub in tests")

    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=store),
               mock.patch.object(api, "_project_store_factory", return_value=store.project_store),
               mock.patch.object(api, "_comfy_store", return_value=jobs),
               mock.patch.object(api, "_music_gen_comfy", return_value=engine),
               mock.patch.object(api, "_music_gen_sleep", side_effect=sleeps.append),
               mock.patch.object(api, "_image_preview_hub", side_effect=no_hub),
               mock.patch.object(api, "FFMPEG_PATH", FFMPEG), mock.patch.object(api, "FFPROBE_PATH", FFPROBE)]
    for patch in patches:
        patch.start()

    def call(name, **args):
        return json.loads(asyncio.run(handlers[name](args)))

    def settle():
        for _ in range(3):
            for thread in list(api._MUSIC_GEN_THREADS):
                thread.join(120)

    yield SimpleNamespace(api=api, ref=ref, call=call, engine=engine, jobs=jobs, settle=settle, tmp=tmp_path, sleeps=sleeps,
                          directory=directory)
    for patch in patches:
        patch.stop()
    jobs.close()


def _takes(env, ids=None):
    out = env.call("continuo_music_gen_takes", project_ref=env.ref, **({"take_ids": ids} if ids else {}))
    assert out["ok"], out
    return out["data"]["takes"]


def test_targets_list_three_with_controls_and_unchecked_health(env):
    out = env.call("continuo_music_gen_targets", check=False)
    assert out["ok"], out
    targets = out["data"]["targets"]
    # ACE Music V1 Flash is listed fourth (its own tests: test_ace129_routes.py).
    assert [t["id"] for t in targets] == ["sa3-small-music-v1", "yue2-song-v1", "foundation1-loop-v1", "ace-music-flash-v1"]
    assert all(t["headroom_db"] == -6 and t["health"] == {"ready": None, "reasons": ["Not checked"]} for t in targets)
    assert [s["id"] for s in targets[1]["stages"]] == ["notes", "song"]
    assert "pointer" not in json.dumps(targets)


def test_targets_health_fails_closed_when_the_engine_is_down(env):
    async def down(_manifests):
        return None, {}
    with mock.patch.object(env.api, "_music_gen_engine_facts", side_effect=down):
        targets = env.call("continuo_music_gen_targets")["data"]["targets"]
    assert all(t["health"] == {"ready": False, "reasons": ["The local engine is not running"]} for t in targets)


def test_sa3_take_waits_for_an_empty_queue_and_is_measured(env):
    env.engine.busy = 2  # the artist's job runs: two polls, then empty
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1",
                   values={"prompt": "Calm acoustic guitar at a lakeside boat rental", "length": 5, "bpm": 96, "key": "D minor"})
    assert out["ok"], out
    data = out["data"]
    assert data["stages"] == ["main"] and data["by"] == "hermes" and len(data["takes"]) == 1
    env.settle()
    assert env.engine.calls[:4] == ["queue", "queue", "queue", "submit"]
    assert env.sleeps == [60.0, 60.0]
    take = _takes(env)[0]
    assert take["state"] == "ready", take
    assert take["seconds"] == 5.0 and take["expected_seconds"] == 5.0 and take["length_exact"] is True
    assert 0 < take["peak"] < 1.0 and take["clipped_samples"] == 0 and take["sample_rate"] == 44100
    assert take["recipe"]["sampler"] == {"sampler_name": "lcm", "scheduler": "simple", "steps": 8, "cfg": 1.0, "seed": 1004}
    assert take["recipe"]["prompt"] == "TrackType: Music, VocalType: Instrumental, Calm acoustic guitar at a lakeside boat rental, D minor. BPM: 96."
    assert take["recipe"]["headroom_db"] == -6
    path = Path(take["file"])
    assert path.is_file() and path.parent.parent.name == "Music" and str(path).startswith(str(env.directory))
    sidecar = json.loads(env.api._sidecar_path(path).read_text(encoding="utf-8"))
    assert sidecar["entry"]["args"]["music_recipe"]["sampler"]["steps"] == 8, sidecar
    assert env.jobs.get_job(take["studio_job_id"]).state == "ready"


def test_loud_engine_output_is_still_stored_with_headroom(env):
    """AUD-071: a full-scale engine answer passes AudioAdjustVolume -6 dB: stored peak ~0.5, no clipped sample."""
    env.engine.loud = True
    env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1",
             values={"prompt": "Loud synth", "length": 2, "bpm": 120})
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "ready", (take["code"], take["error"])
    assert take["peak"] < 0.51 and take["clipped_samples"] == 0


@pytest.mark.parametrize("values,code", [
    ({"prompt": "Calm piano", "length": 30.5, "bpm": 96}, "length_whole_seconds"),
    ({"prompt": "Calm piano", "length": 30, "bpm": 96, "steps": 20}, "unknown_setting"),
    ({"prompt": "", "length": 30, "bpm": 96}, "text_required"),
    ({"prompt": "Calm piano", "length": 30, "bpm": 999}, "out_of_range"),
])
def test_sa3_refusals_queue_nothing(env, values, code):
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1", values=values)
    assert not out["ok"] and out["data"]["error"]["code"] == code, out
    assert env.engine.calls == [] and _takes(env) == []


def test_unknown_target_and_notes_refusals(env):
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="suno-v9", values={})
    assert out["data"]["error"]["code"] == "unknown_target"
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1",
                   values={"prompt": "folk", "lyrics": "[Verse]\nla", "stages": "song"})
    assert out["data"]["error"]["code"] == "notes_required"
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1",
                   values={"prompt": "x", "length": 3, "bpm": 90}, notes_from="mtake_0123456789ab")
    assert out["data"]["error"]["code"] == "notes_not_used"
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1",
                   values={"prompt": "folk", "lyrics": "[Verse]\nla", "stages": "song"}, notes_from="mtake_0123456789ab")
    assert out["data"]["error"]["code"] == "notes_missing"
    out = env.call("continuo_music_gen_takes", project_ref=env.ref, take_ids=["mtake_0123456789ab"])
    assert out["data"]["error"]["code"] == "take_unknown"
    assert env.engine.calls == []


def test_yue2_notes_then_song_from_edited_notes(env):
    """AUD-068: stage 1 answers notes as text; the artist or Hermes edits them; stage 2 sings the given notes."""
    values = {"prompt": "English, folk, female vocal, guitar, calm, 96 BPM", "lyrics": "[Verse]\nThe boats are waiting\n", "stages": "notes"}
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1", values=values)
    assert out["ok"] and out["data"]["stages"] == ["notes"], out
    env.settle()
    notes_take = _takes(env)[0]
    assert notes_take["state"] == "ready" and notes_take["notes"] == NOTES and notes_take["file"] is None
    edited = notes_take["notes"].replace("GABc", "GABd")
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1",
                   values={**values, "stages": "song", "notes": edited, "max_length": 4.0})
    assert out["ok"], out
    env.settle()
    song = _takes(env, [out["data"]["takes"][0]["take_id"]])[0]
    assert song["state"] == "ready", song
    sent = env.engine.graphs[-1]
    music = next(n for n in sent.values() if n["class_type"] == "YuE2GenerateMusic")["inputs"]
    assert music["abc"] == edited.strip() and music["max_duration"] == 4.0
    assert song["peak"] < 1.0 and song["expected_seconds"] is None and song["length_exact"] is None
    # notes_from: the song sings the notes stored on another take.
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1",
                   values={**values, "stages": "song", "max_length": 3.0}, notes_from=notes_take["take_id"])
    assert out["ok"], out
    env.settle()
    assert next(n for n in env.engine.graphs[-1].values() if n["class_type"] == "YuE2GenerateMusic")["inputs"]["abc"] == NOTES.strip()


def test_yue2_both_stages_in_one_take(env):
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="yue2-song-v1",
                   values={"prompt": "folk", "lyrics": "[Verse]\nla la", "max_length": 2.0})
    assert out["ok"] and out["data"]["stages"] == ["notes", "song"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "ready" and take["notes"] == NOTES and take["file"]
    assert env.engine.calls == ["queue", "submit", "queue", "submit"]
    assert next(n for n in env.engine.graphs[1].values() if n["class_type"] == "YuE2GenerateMusic")["inputs"]["abc"] == NOTES.strip()


def test_foundation1_loop_is_exactly_four_bars(env):
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="foundation1-loop-v1",
                   values={"instrument": "Acoustic Guitar", "timbre": "Warm", "fx": "Low Reverb", "key": "D minor", "bpm": 100, "bars": 4}, count=2)
    assert out["ok"] and [t["seed"] for t in out["data"]["takes"]] == [2002, 2003], out
    env.settle()
    takes = _takes(env)
    assert [t["state"] for t in takes] == ["ready", "ready"]
    assert all(t["seconds"] == 9.6 and t["length_exact"] is True and t["peak"] < 1.0 for t in takes)
    assert takes[0]["recipe"]["sampler"]["steps"] == 250 and takes[0]["recipe"]["model"] == "Foundation-1.2-Samples.safetensors"
    assert env.engine.calls == ["queue", "submit", "queue", "submit"]


def test_engine_error_fails_the_take_with_a_code(env):
    env.engine.fail_next = True
    env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1", values={"prompt": "x", "length": 2, "bpm": 90})
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "failed" and take["code"] == "engine_error" and take["error"] == "The engine stopped: CUDA out of memory"
    assert env.jobs.get_job(take["studio_job_id"]).state == "failed"


def test_page_call_is_the_artist(env):
    """Without the agent marker the same route records by artist (Hermes = hand, same route)."""
    request = env.api.MusicGenGenerateRequest(project_ref=env.api.ProjectReference(**env.ref), target_id="sa3-small-music-v1",
                                              values={"prompt": "x", "length": 2, "bpm": 90})
    answer = env.api._music_gen_generate(request)
    env.settle()
    assert answer["by"] == "artist" and _takes(env)[0]["by"] == "artist"
