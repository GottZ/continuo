"""Voice V1 items 2-4 (lane fs-voice): voices of the characters, speak one line x N, takes, loudness.

Offline: a real project store, the REAL generation JobStore, real ffmpeg, and a fake local engine that
records every call (GET /queue before each submit, the compiled graph) and answers a FLAC made by ffmpeg.
Every route is called through its agent tool (agent parity: the page reads the same answers).
"""
from __future__ import annotations

import asyncio
import importlib
import json
import subprocess
import threading
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.helpers import ffmpeg_path, load_repository_plugin_api
from tests.backend.test_agent_route_tools import load_tools

FFMPEG = ffmpeg_path()
FFPROBE = FFMPEG.with_name("ffprobe.exe" if FFMPEG.suffix.lower() == ".exe" else "ffprobe")
pytestmark = pytest.mark.skipif(not FFMPEG.is_file() or not FFPROBE.is_file(), reason="ffmpeg is required")


def _ff(*args):
    subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=300)


class FakeEngine:
    """The local engine: answers each prompt with a FLAC whose level follows the seed (to test loudness)."""

    def __init__(self, scratch: Path):
        self.calls: list[tuple[str, object]] = []
        self.scratch = scratch
        self.graphs: list[dict] = []
        self.fail_next = False

    def queue(self):
        self.calls.append(("queue", None))
        return {"queue_running": [], "queue_pending": []}

    def upload(self, data, filename):
        self.calls.append(("upload", filename))
        return f"{filename} [temp]"

    def submit(self, graph):
        self.calls.append(("submit", None))
        self.graphs.append(graph)
        return f"prompt-{len(self.graphs)}"

    def history(self, prompt_id):
        index = int(prompt_id.split("-")[1]) - 1
        graph = self.graphs[index]
        if self.fail_next:
            self.fail_next = False
            return {"status": {"status_str": "error", "messages": [["execution_error", {"exception_message": "CUDA out of memory\nmore"}]]}}
        save = next(k for k, n in graph.items() if n["class_type"] == "SaveAudio")
        return {"status": {"status_str": "success", "completed": True}, "outputs": {save: {"audio": [{"filename": f"{prompt_id}.flac", "subfolder": "fs-voice", "type": "output"}]}}}

    def progress(self, prompt_id):
        return 0.5

    def view(self, ref):
        index = int(ref["filename"].split("-")[1].split(".")[0]) - 1
        seed = next(n["inputs"]["seed"] for n in self.graphs[index].values() if "seed" in n["inputs"])
        out = self.scratch / f"engine-{index}.flac"
        level = -30 + (seed % 3) * 6  # three different levels
        _ff("-f", "lavfi", "-i", f"anoisesrc=d=1.6:c=pink:r=44100:a=0.5", "-af", f"volume={level}dB", "-ac", "1", str(out))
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
    refs = tmp_path / "stimmen"
    refs.mkdir()
    _ff("-f", "lavfi", "-i", "sine=f=220:sample_rate=48000:d=6", "-ac", "2", str(refs / "Fisher_Ref.wav"))
    _ff("-f", "lavfi", "-i", "sine=f=330:sample_rate=48000:d=24", "-ac", "2", str(refs / "Long_Narrator.wav"))
    (refs / "notes.txt").write_text("no", encoding="utf-8")
    package = importlib.import_module(api._comfy_job_store_module.__name__.rsplit(".", 1)[0]) if "." in api._comfy_job_store_module.__name__ else None
    jobs = api._comfy_job_store_module.JobStore(tmp_path / "gen.sqlite3")
    engine = FakeEngine(tmp_path)
    handlers = load_tools().handlers_for(api)
    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=store),
               mock.patch.object(api, "_project_store_factory", return_value=store.project_store),
               mock.patch.object(api, "_comfy_store", return_value=jobs),
               mock.patch.object(api, "_voice_comfy", return_value=engine),
               mock.patch.object(api, "_image_media_window", return_value=([], False)),
               mock.patch.object(api, "FFMPEG_PATH", FFMPEG), mock.patch.object(api, "FFPROBE_PATH", FFPROBE)]
    for patch in patches:
        patch.start()

    def call(name, **args):
        return json.loads(asyncio.run(handlers[name](args)))

    def settle():
        for _ in range(3):
            for thread in list(api._VOICE_THREADS):
                thread.join(120)

    yield SimpleNamespace(api=api, ref=ref, call=call, folder=folder, refs=refs, engine=engine, jobs=jobs, settle=settle, tmp=tmp_path)
    for patch in patches:
        patch.stop()
    jobs.close()


def _cast(env, words="The tide's turning. Get the ropes."):
    out = env.call("continuo_voice_import", project_ref=env.ref, paths=[str(env.refs / "Fisher_Ref.wav"), str(env.refs / "Long_Narrator.wav")],
                   source_roots=[str(env.refs)], profiles={"Fisher_Ref.wav": {"tonlage": "tief"}})
    assert out["ok"], out
    state = env.call("continuo_voice_state_read", project_ref=env.ref)["data"]
    fisher = next(v for v in state["voices"] if v["name"] == "Fisher Ref")
    fisher["words"] = words
    line = {"id": "line_0123456789ab", "character": "Fisher", "text": "Your mother used to say the gulls know first. {cue:sigh}", "direction": "softer, to himself"}
    state.update(characters={"Fisher": fisher["id"]}, lines=[line])
    body = {k: state[k] for k in ("voices", "characters", "lines", "takes")}
    written = env.call("continuo_voice_state_write", project_ref=env.ref, expected_revision=state["revision"], state=body)
    assert written["ok"], written
    return line, fisher


def test_import_copies_the_clips_into_the_project_and_makes_voices(env):
    out = env.call("continuo_voice_import", project_ref=env.ref, paths=[str(env.refs / "Fisher_Ref.wav"), str(env.refs / "Long_Narrator.wav"), str(env.refs / "notes.txt"),
                   str(env.tmp / "elsewhere.wav")], source_roots=[str(env.refs)], profiles={"Fisher_Ref": {"tonlage": "tief"}})
    data = out["data"]
    assert out["ok"] and [v["name"] for v in data["voices"]] == ["Fisher Ref", "Long Narrator"]
    assert [e["index"] for e in data["errors"]] == [2, 3]
    copied = sorted(p.name for p in (env.folder / "Voice" / "References").iterdir())
    assert copied == ["Fisher_Ref.wav", "Long_Narrator.wav"]
    assert (env.refs / "Fisher_Ref.wav").read_bytes() == (env.folder / "Voice" / "References" / "Fisher_Ref.wav").read_bytes()
    fisher, narrator = data["voices"]
    assert fisher["clip"]["ref"].startswith("file:") and fisher["clip"]["out"] is None and fisher["profile"] == {"tonlage": "tief"}
    assert narrator["clip"]["out"] == 15.0  # over 20 s: the first 15 s (IN/OUT stay editable)
    assert fisher["words"] == "" and fisher["loudness"]["integrated_lufs"] is not None
    assert str(env.tmp) not in json.dumps(data)
    # The copy is a sound file of the project's folder: Media lists it (no Media change needed).
    listed = env.call("continuo_voice_state_read", project_ref=env.ref)["data"]
    assert listed["revision"] == 1 and len(listed["voices"]) == 2


def test_state_write_validates_and_refuses_a_stale_revision(env):
    line, fisher = _cast(env)
    bad = env.call("continuo_voice_state_write", project_ref=env.ref, expected_revision=2,
                   state={"voices": [], "characters": {"Fisher": fisher["id"]}, "lines": [], "takes": {}})
    assert bad["data"]["error"]["code"] == "invalid_voice_state"
    stale = env.call("continuo_voice_state_write", project_ref=env.ref, expected_revision=0,
                     state={"voices": [], "characters": {}, "lines": [], "takes": {}})
    assert stale["http_status"] == 409 and stale["data"]["error"]["code"] == "voice_state_conflict"


def test_drama3_without_words_refuses_before_anything_is_queued(env):
    line, _fisher = _cast(env, words="")
    out = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=2)
    assert out["http_status"] == 422 and out["data"]["error"]["message"] == "Drama 3 needs the words of the voice clip"
    assert env.engine.calls == [] and env.jobs.list_recent(project_id=env.ref["project_id"]) == []
    wrong = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="omnivoice-design-v1")
    assert wrong["data"]["error"]["message"] == "OmniVoice speaks from a description; Fisher Ref has a clip"


def test_speak_one_line_three_times_publishes_three_sound_takes_in_media(env):
    line, _fisher = _cast(env)
    out = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=3, values={"seed": 30, "temperature": 0.9})
    assert out["ok"], out
    assert [t["seed"] for t in out["data"]["planned"]] == [30, 31, 32]
    env.settle()
    # The queue is read before every submit; nothing else touches it (no cancel / interrupt / clear).
    kinds = [kind for kind, _ in env.engine.calls]
    assert kinds == ["upload", "queue", "submit"] * 3
    graph = env.engine.graphs[0]
    assert graph["5"]["inputs"]["text"] == "[softer, to himself] Your mother used to say the gulls know first. [sighs]"
    assert graph["4"]["inputs"]["transcript"] == "The tide's turning. Get the ropes." and graph["5"]["inputs"]["temperature"] == 0.9
    listed = env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"]
    assert [t["state"] for t in listed] == ["ready"] * 3 and [t["seed"] for t in listed] == [30, 31, 32]
    assert all(t["seconds"] == pytest.approx(1.6, abs=0.05) and t["loudness"]["integrated_lufs"] is not None for t in listed)
    lufs = [t["loudness"]["integrated_lufs"] for t in listed]
    assert max(lufs) - min(lufs) > 10  # the fake engine made three levels 6 dB apart
    # Exactly the msnd spec: Media lists each as a sound take with its settings, and its recipe reads.
    feed = env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope="film_owner:" + env.ref["project_id"], kind="audio")["data"]
    takes = listed
    assert sorted(i["item_id"] for i in feed["items"]) == sorted(t["studio_job_id"] for t in takes)
    item = feed["items"][0]
    assert item["kind"] == "audio" and item["module"] == "shoot" and item["prompt"].startswith("Fisher: Your mother") and item["target_id"] == "drama3-clone-v1"
    record = env.jobs.get_job(takes[0]["studio_job_id"])
    assert Path(record.published_path).suffix == ".flac" and Path(record.published_path).is_relative_to(env.tmp / "project" / "output" / "Voice")  # p5d-frm: a generated take lands in the project output folder (Project decision 2, write-sites line)
    read = env.call("continuo_recipe_read", path=record.published_path, approved_roots=[str(Path(record.published_path).parent)], project_ref=env.ref)["data"]
    assert read["recipe"]["job_id"] == takes[0]["studio_job_id"] and read["recipe"]["target_id"] == "drama3-clone-v1"


def test_video_poll_does_not_fail_a_running_voice_worker(env):
    line, _ = _cast(env)
    downloading, release = threading.Event(), threading.Event()
    view = env.engine.view

    def delayed_view(ref):
        downloading.set()
        assert release.wait(20), "test did not release the audio result"
        return view(ref)

    env.engine.view = delayed_view
    out = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"],
                   target_id="omnivoice-clone-v1", values={"seed": 4711})
    assert out["ok"], out
    try:
        assert downloading.wait(10), "voice worker did not reach its result"
        [job] = env.jobs.list_recent(project_id=env.ref["project_id"])
        assert job.state == "running" and job.provider_job_id is None
        clock = SimpleNamespace(time=lambda: job.created_at + 39)
        with mock.patch.object(env.api._comfy_provider_module, "time", clock):
            for offset in (39, 78, 113):
                clock.time = lambda offset=offset: job.created_at + offset
                poll = env.call("continuo_video_poll", id=job.studio_job_id, expected_project_id=env.ref["project_id"])
        after = env.jobs.get_job(job.studio_job_id)
    finally:
        release.set()
        env.settle()

    [take] = env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"]
    assert after == job, (after.state, after.reason_code, take["error"])
    assert not poll["ok"] and "continuo_voice_takes" in poll["data"]["error"], poll
    ready = env.jobs.get_job(job.studio_job_id)
    assert take["state"] == ready.state == "ready", take
    assert ready.publication_state == "published" and ready.provider_job_id is None
    assert json.loads(ready.provider_output_identity_json)["prompt_id"] == "prompt-1"
    assert [kind for kind, _ in env.engine.calls].count("submit") == 1
    media = Path(ready.published_path)
    assert list(media.parent.glob("*.flac")) == [media]
    assert list(media.parent.glob("*.flux3.json")) == [media.with_suffix(".flux3.json")]
    recipe = env.call("continuo_recipe_read", path=str(media), approved_roots=[str(media.parent)], project_ref=env.ref)
    assert recipe["data"]["recipe"]["job_id"] == job.studio_job_id


@pytest.mark.parametrize("connection,provider,target,tool", [
    ("local-music", "comfyui-local", "sa3-small-music-v1", "continuo_music_gen_takes"),
    ("local-voice", "local-voice", "voice-recording-v1", "continuo_voice_takes"),
])
def test_video_tools_refuse_audio_only_after_checking_project(env, connection, provider, target, tool):
    project_id = env.ref["project_id"]
    request = env.api.generation.GenerationRequest(client_request_id="audio-owner-test", provider_id=provider,
                                                    target_id=target, args={"prompt": "Private job"}, project_id=project_id)
    job = env.jobs.create_or_get_job(request, connection_id=connection, frozen_destination=str(env.folder),
                                     requested_basename="private.flac")
    origin = "http://127.0.0.1:18081"
    env.jobs.keep_engine(job.studio_job_id, origin)
    foreign_id = "prj_" + ("0" if project_id[4] != "0" else "1") + project_id[5:]
    with (mock.patch.object(env.api._comfy_client_module, "ComfyUIClient", side_effect=AssertionError("no engine")) as client,
          mock.patch.object(env.api.flux3_provider, "poll", side_effect=AssertionError("no managed poll")) as paid,
          mock.patch.object(type(env.jobs), "engine_of", side_effect=AssertionError("no binding lookup")) as binding):
        for action in ("continuo_video_poll", "continuo_video_cancel"):
            own = env.call(action, id=job.studio_job_id, expected_project_id=project_id)
            foreign = env.call(action, id=job.studio_job_id, expected_project_id=foreign_id)
            scratch = env.call(action, id=job.studio_job_id, expected_project_id=None)
            missing = env.call(action, id=job.studio_job_id)
            assert not own["ok"] and tool in own["data"]["error"], own
            assert not foreign["ok"] and foreign["data"]["reason_code"] == "project_scope_mismatch", foreign
            assert scratch == foreign
            assert not missing["ok"] and missing["data"]["reason_code"] == "expected_project_id_missing", missing
            for result in (own, foreign, missing):
                assert "Private job" not in json.dumps(result) and "private.flac" not in json.dumps(result)
            assert tool not in json.dumps(foreign) and tool not in json.dumps(missing)
    client.assert_not_called()
    paid.assert_not_called()
    binding.assert_not_called()
    assert env.jobs.get_job(job.studio_job_id) == job
    assert env.jobs.engine_of(job.studio_job_id) == origin


def test_omnivoice_graph_keeps_model_loaded_false_and_drops_cues_it_lacks_with_a_warning(env):
    line, _fisher = _cast(env)
    out = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="omnivoice-clone-v1", count=1)["data"]
    env.settle()
    graph = env.engine.graphs[0]
    assert graph["2"]["inputs"]["keep_model_loaded"] is False
    assert graph["2"]["inputs"]["text"] == "Your mother used to say the gulls know first. [sigh]"
    assert out["warnings"] == ["OmniVoice does not read directions; [softer, to himself] was left out"]


def test_a_failed_take_shows_its_reason_and_the_next_take_still_runs(env):
    line, _fisher = _cast(env)
    env.engine.fail_next = True
    env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=2)
    env.settle()
    listed = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"]
    assert [t["state"] for t in listed] == ["failed", "ready"]
    assert listed[0]["error"] == "The engine stopped: CUDA out of memory"


def test_match_level_select_and_add_to_cut(env):
    line, _fisher = _cast(env)
    env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=3, values={"seed": 30})
    env.settle()
    takes = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"]
    matched = env.call("continuo_voice_match", project_ref=env.ref, line_id=line["id"])["data"]
    lufs = {t["studio_job_id"]: t["loudness"]["integrated_lufs"] for t in takes}
    after = [lufs[k] + matched["gains"][k] for k in lufs]
    assert max(after) - min(after) <= 0.15 and sorted(matched["gains"].values())[1] == 0.0  # median take unchanged
    # The gain is non-destructive: the file is the engine's; the listening copy carries the gain.
    loud = max(lufs, key=lufs.get)
    record = env.jobs.get_job(loud)
    before_bytes = Path(record.published_path).read_bytes()
    sound = env.call("continuo_voice_take_sound", project_ref=env.ref, studio_job_id=loud)["data"]
    assert sound["gain_db"] == matched["gains"][loud] < 0 and Path(record.published_path).read_bytes() == before_bytes
    reset = env.call("continuo_voice_match", project_ref=env.ref, line_id=line["id"], reset=True)["data"]
    assert set(reset["gains"].values()) == {0.0}
    env.call("continuo_voice_match", project_ref=env.ref, line_id=line["id"])
    first, second = takes[0]["studio_job_id"], takes[1]["studio_job_id"]
    env.call("continuo_voice_take_set", project_ref=env.ref, studio_job_id=first, selected=True)
    env.call("continuo_voice_take_set", project_ref=env.ref, studio_job_id=second, selected=True)
    listed = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"]
    assert [t["selected"] for t in listed] == [False, True, False]
    placed = env.call("continuo_voice_take_to_cut", project_ref=env.ref, studio_job_id=second, expected_revision=0, at_frame=24)
    assert placed["ok"], placed
    timeline = env.call("continuo_timeline_read", project_ref=env.ref)["data"]
    a1 = next(t for t in timeline["state"]["timelines"][0]["tracks"] if t["kind"] == "audio")
    clip = a1["items"][0]
    assert a1["role"] == "dialogue" and clip["record_start_frame"] == 24 and clip["gain_db"] == matched["gains"][second]
    assert clip["label"].startswith("Fisher: Your mother") and clip["source"]["kind"] == "media"


def test_targets_list_only_real_controls_and_fail_closed_when_the_engine_is_off(env):
    class Down:
        async def system_stats(self):
            raise OSError("refused")
    env.api._VOICE_HEALTH_CACHE.clear()
    with mock.patch.object(env.api._comfy_client_module, "ComfyUIClient", return_value=Down()):
        out = env.call("continuo_voice_targets")["data"]
    by = {t["id"]: t for t in out["targets"]}
    assert set(by) == {"omnivoice-clone-v1", "omnivoice-design-v1", "drama3-clone-v1"}
    assert by["drama3-clone-v1"]["health"] == {"ready": False, "reasons": ["The local engine is not running"]}
    assert {c["id"] for c in by["drama3-clone-v1"]["controls"]} == {"seed", "temperature", "top_p", "top_k", "shorten_long_pauses"}
    assert by["omnivoice-design-v1"]["voice_from"] == "description" and by["drama3-clone-v1"]["words"] == {"required": True}
    env.api._VOICE_HEALTH_CACHE.clear()


def test_waiting_takes_are_listed_and_only_one_ledger_row_is_active_at_a_time(env):
    line, _fisher = _cast(env)
    gate = threading.Event()
    progress_sampled = threading.Event()
    real_history = env.engine.history
    seen = []

    def slow(prompt_id):
        seen.append(len([r for r in env.jobs.list_recent(project_id=env.ref["project_id"]) if r.state in ("queued", "running")]))
        if len(seen) == 1:
            return None  # still running once: the runner reads its progress
        # The runner has published the sample before its next history check.
        progress_sampled.set()
        gate.wait(30)
        return real_history(prompt_id)
    env.engine.history = slow
    try:
        env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=3, values={"seed": 5})
        assert progress_sampled.wait(5), "The runner did not reach the history check after sampling progress"
        listed = env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"]
        assert [t["state"] for t in listed] == ["running", "waiting", "waiting"] and [t["seed"] for t in listed] == [5, 6, 7]
        assert listed[0]["progress"] == 0.5 and listed[1]["studio_job_id"] is None
    finally:
        gate.set()
        env.settle()
    assert seen and max(seen) == 1
    assert [t["state"] for t in env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"]] == ["ready"] * 3


def test_a_ready_ledger_row_reads_running_until_its_facts_are_saved(env):
    """w4-audio item 1 (Drama 3 record): the page saw a ready take with 0.0 s because the ledger turns ready first."""
    line, _fisher = _cast(env)
    env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=1, values={"seed": 9})
    env.settle()
    job_id = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"][0]["studio_job_id"]
    store, state_dir = env.api._voice_store_module, env.api._voice_state_dir()

    def half(body):
        body["takes"][job_id]["facts"] = {"target_id": "drama3-clone-v1", "seed": 9, "warnings": [], "state": "running"}
    store.update(state_dir, env.ref["project_id"], half)
    take = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"][0]
    assert take["state"] == "running" and take["progress"] == 1.0 and take["seconds"] is None


def test_a_recording_becomes_a_take_of_the_line_with_sha_and_length(env):
    """w4-audio item 2: /voice/take/import (the drop zone): a file -> a published ledger take of a line, listed in Media."""
    import hashlib
    line, _fisher = _cast(env)
    rec = env.refs / "fisher-take-line.wav"
    _ff("-f", "lavfi", "-i", "sine=f=180:sample_rate=48000:d=2.5", "-ac", "1", str(rec))
    out = env.call("continuo_voice_take_import", project_ref=env.ref, line_id=line["id"], path=str(rec), source_roots=[str(env.refs)])
    assert out["ok"], out
    data = out["data"]
    assert data["sha256"] == hashlib.sha256(rec.read_bytes()).hexdigest() and data["seconds"] == pytest.approx(2.5, abs=0.02)
    record = env.jobs.get_job(data["studio_job_id"])
    assert record.state == "ready" and Path(record.published_path).is_relative_to(env.folder / "Voice") and record.target_id == "voice-recording-v1"
    assert Path(record.published_path).read_bytes() == rec.read_bytes() and rec.is_file()  # copied, the artist's file untouched
    listed = env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"]
    assert [(t["state"], t["target_id"]) for t in listed] == [("ready", "voice-recording-v1")]
    assert listed[0]["seconds"] == pytest.approx(2.5, abs=0.02) and listed[0]["loudness"]["integrated_lufs"] is not None
    feed = env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope="film_owner:" + env.ref["project_id"], kind="audio")["data"]
    assert [i["item_id"] for i in feed["items"]] == [data["studio_job_id"]]
    # Refusals: outside the chosen folder, not a sound, an unknown line; nothing is registered.
    bad = env.call("continuo_voice_take_import", project_ref=env.ref, line_id=line["id"], path=str(env.refs / "notes.txt"), source_roots=[str(env.refs)])
    assert not bad["ok"] and bad["data"]["error"]["code"] == "not_sound"
    away = env.call("continuo_voice_take_import", project_ref=env.ref, line_id=line["id"], path=str(rec), source_roots=[str(env.folder)])
    assert not away["ok"] and away["data"]["error"]["code"] == "outside_roots"
    gone = env.call("continuo_voice_take_import", project_ref=env.ref, line_id="line_ffffffffffff", path=str(rec), source_roots=[str(env.refs)])
    assert not gone["ok"] and gone["data"]["error"]["code"] == "line_not_found"
    assert len(env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"]) == 1


def test_take_words_are_read_with_times_kept_on_the_take_and_listed(env):
    """w4-audio item 3: /voice/take/words runs the recognizer with word_timestamps; /voice/takes carries the words."""
    line, _fisher = _cast(env)
    env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=1, values={"seed": 3})
    env.settle()
    job_id = env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"][0]["studio_job_id"]
    assert env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"][0]["words"] is None
    heard = {"language": "en", "text": "Your mother used", "words": [{"w": "mother", "start": 0.42, "end": 0.8}, {"w": "Your", "start": 0.1, "end": 0.38},
                                                                     {"w": "used", "start": 1.2, "end": 1.5}]}
    seen = []
    with mock.patch.object(env.api._voice_asr_module, "transcribe", side_effect=lambda path, **kw: seen.append((Path(path), kw)) or heard):
        out = env.call("continuo_voice_take_words", project_ref=env.ref, studio_job_id=job_id)
    assert out["ok"], out
    assert seen[0][1] == {"words": True} and seen[0][0] == Path(env.jobs.get_job(job_id).published_path)
    want = [{"w": "Your", "start": 0.1, "end": 0.38}, {"w": "mother", "start": 0.42, "end": 0.8}, {"w": "used", "start": 1.2, "end": 1.5}]
    assert out["data"]["words"] == want
    assert env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"][0]["words"] == want
    with mock.patch.object(env.api._voice_asr_module, "transcribe", return_value=None):
        none = env.call("continuo_voice_take_words", project_ref=env.ref, studio_job_id=job_id)["data"]
    assert none["words"] is None and "No local speech recognition" in none["message"]
    assert env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"][0]["words"] == want  # kept, never invented


def test_recut_pauses_makes_a_new_take_without_respeaking_and_history_is_kept(env):
    """w4-audio item 5 (E15 ⑭): the pauses between a take's words set on the words' times; a new take with its recipe;
    History per project (you and Hermes)."""
    line, _fisher = _cast(env)
    rec = env.refs / "three-words.wav"
    # Three "words" (tones) 0.0-0.5, 1.5-2.0, 2.4-2.9 s with silence between: pauses 1.0 s and 0.4 s, 0.3 s after the last.
    _ff("-f", "lavfi", "-i", "sine=f=300:sample_rate=48000:d=3.2", "-af",
        "volume=enable='between(t,0.5,1.5)+between(t,2.0,2.4)+gt(t,2.9)':volume=0", "-ac", "1", str(rec))
    take = env.call("continuo_voice_take_import", project_ref=env.ref, line_id=line["id"], path=str(rec), source_roots=[str(env.refs)])["data"]
    words = [{"w": "Your", "start": 0.0, "end": 0.5}, {"w": "mother", "start": 1.5, "end": 2.0}, {"w": "used", "start": 2.4, "end": 2.9}]
    with mock.patch.object(env.api._voice_asr_module, "transcribe", return_value={"language": "en", "text": "Your mother used", "words": words}):
        assert env.call("continuo_voice_take_words", project_ref=env.ref, studio_job_id=take["studio_job_id"])["ok"]
    out = env.call("continuo_voice_take_recut", project_ref=env.ref, studio_job_id=take["studio_job_id"], gaps={"0": 0.3}, end_pause=0.5, by="hermes")
    assert out["ok"], out
    cut = out["data"]
    assert cut["pauses"] == {"before": [1.0, 0.4], "after": [0.3, 0.4], "end_before": 0.3, "end_after": 0.5}
    assert cut["seconds_before"] == pytest.approx(3.2, abs=0.02) and cut["seconds"] == pytest.approx(3.2 - 0.7 + 0.2, abs=0.03)
    assert [w["start"] for w in cut["words"]] == [0.0, pytest.approx(0.8, abs=0.001), pytest.approx(1.7, abs=0.001)]
    record = env.jobs.get_job(cut["studio_job_id"])
    assert record.target_id == "voice-recut-v1" and record.state == "ready" and "-recut-" in Path(record.published_path).name
    # Speech is where the new word times say, silence where the pauses are (RMS per 0.1 s window from the decoded FLAC).
    raw = subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-i", record.published_path, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"],
                         capture_output=True, check=True).stdout
    import array, math
    pcm = array.array("h"); pcm.frombytes(raw)
    rms = lambda a, b: math.sqrt(sum(x * x for x in pcm[int(a * 48000):int(b * 48000)]) / max(1, int((b - a) * 48000)))
    assert rms(0.1, 0.4) > 2000 and rms(0.55, 0.75) < 50 and rms(0.85, 1.25) > 2000 and rms(1.35, 1.65) < 50 and rms(1.75, 2.15) > 2000 and rms(2.25, 2.65) < 50  # sine RMS ~2896
    # The source take is untouched and both are listed for the line; the new one names its source and keeps the words.
    listed = env.call("continuo_voice_takes", project_ref=env.ref, line_id=line["id"])["data"]["takes"]
    assert [t["source"] for t in listed] == ["recording", "recut"] and listed[1]["recut_of"] == take["studio_job_id"] and listed[1]["words"][1]["start"] == pytest.approx(0.8)
    recipe = env.call("continuo_recipe_read", path=record.published_path, approved_roots=[str(Path(record.published_path).parent)], project_ref=env.ref)["data"]["recipe"]
    entry = recipe["entry"]  # the one studio.recipe/1 envelope (lane w5-backend item 3), like every other take
    assert recipe["schema"] == "studio.recipe/1" and recipe["provider_id"] == "local-voice" and recipe["target_id"] == "voice-recut-v1"
    assert recipe["job_id"] == cut["studio_job_id"] and entry["targetId"] == "voice-recut-v1"
    assert entry["args"]["recut_of"] == take["studio_job_id"] and entry["args"]["pauses_after"] == [0.3, 0.4]
    # Refusals: no words, nothing to change.
    same = env.call("continuo_voice_take_recut", project_ref=env.ref, studio_job_id=take["studio_job_id"], gaps={"0": 1.0})
    assert not same["ok"] and same["data"]["error"]["code"] == "nothing_to_cut"
    env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="drama3-clone-v1", count=1, values={"seed": 1})
    env.settle()
    spoken = next(t for t in env.call("continuo_voice_takes", project_ref=env.ref)["data"]["takes"] if t["source"] == "engine")
    bare = env.call("continuo_voice_take_recut", project_ref=env.ref, studio_job_id=spoken["studio_job_id"], max_pause=0.2)
    assert not bare["ok"] and bare["data"]["error"]["code"] == "no_words"
    # History: kept with the project, newest first, who did it.
    env.call("continuo_voice_history_add", project_ref=env.ref, text="Match level", by="artist")
    hist = env.call("continuo_voice_history_read", project_ref=env.ref)["data"]["entries"]
    assert [(h["by"], h["text"][:14]) for h in hist[:3]] == [("artist", "Match level"), ("hermes", "Re-cut pauses "), ("artist", "Recording thre")]
    assert hist[1]["text"] == "Re-cut pauses · 0.50 s shorter"


def test_recorded_and_recut_takes_carry_the_one_studio_recipe_envelope(env):
    """lane w5-backend item 3: a recorded and a re-cut voice take (provider local-voice) carry the same studio.recipe/1
    envelope as every other take, read through the normal recipe reader (continuo_recipe_read) with its normalized view."""
    line, _fisher = _cast(env)
    rec = env.refs / "two-words.wav"
    _ff("-f", "lavfi", "-i", "sine=f=300:sample_rate=48000:d=2.2", "-af", "volume=enable='between(t,0.5,1.5)':volume=0", "-ac", "1", str(rec))
    take = env.call("continuo_voice_take_import", project_ref=env.ref, line_id=line["id"], path=str(rec), source_roots=[str(env.refs)])["data"]
    words = [{"w": "Get", "start": 0.0, "end": 0.5}, {"w": "ropes", "start": 1.5, "end": 2.0}]
    with mock.patch.object(env.api._voice_asr_module, "transcribe", return_value={"language": "en", "text": "Get ropes", "words": words}):
        assert env.call("continuo_voice_take_words", project_ref=env.ref, studio_job_id=take["studio_job_id"])["ok"]
    cut = env.call("continuo_voice_take_recut", project_ref=env.ref, studio_job_id=take["studio_job_id"], gaps={"0": 0.3})["data"]
    for job_id, target in ((take["studio_job_id"], "voice-recording-v1"), (cut["studio_job_id"], "voice-recut-v1")):
        path = env.jobs.get_job(job_id).published_path
        read = env.call("continuo_recipe_read", path=path, approved_roots=[str(Path(path).parent)], project_ref=env.ref)["data"]
        recipe, view = read["recipe"], read["normalized_recipe"]
        assert recipe["schema"] == "studio.recipe/1", recipe
        assert (recipe["provider_id"], recipe["target_id"], recipe["job_id"]) == ("local-voice", target, job_id)
        assert recipe["asset_identity"] == Path(path).name and recipe["prompt"].startswith(line["character"])
        assert (view["provider_id"], view["target_id"], view["source_schema"]) == ("local-voice", target, "studio.recipe/1")
        assert str(env.folder) not in json.dumps(recipe)  # no absolute path rides in the recipe


def test_w35_an_empty_new_line_is_stored_and_refused_only_at_generate(env):
    """w35-ui item A (critic run 3, OmniVoice Design): "+ Add line" writes a line with no text yet; the store took it as
    invalid (422 "lines[0].text must be text ...", the page: "The voices could not be saved."). An empty line is a
    draft: it is stored, and only Generate refuses it (one clear reason, nothing queued)."""
    state = env.call("continuo_voice_state_read", project_ref=env.ref)["data"]
    line = {"id": "line_00000000000a", "character": "Narrator", "text": "", "direction": ""}
    voice = {"id": "voice_00000000000a", "name": "Narrator", "source": "description", "clip": None, "words": "",
             "description": "A calm older woman, warm and low.", "seed": None, "profile": {}}
    body = {"voices": [voice], "characters": {"Narrator": voice["id"]}, "lines": [line], "takes": {}}
    written = env.call("continuo_voice_state_write", project_ref=env.ref, expected_revision=state["revision"], state=body)
    assert written["ok"], written
    assert written["data"]["lines"][0]["text"] == ""
    out = env.call("continuo_voice_generate", project_ref=env.ref, line_id=line["id"], target_id="omnivoice-design-v1")
    assert out["http_status"] == 422 and out["data"]["error"]["code"] == "line_empty", out
    assert env.engine.calls == []
