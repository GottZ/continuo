"""ACE Music V1 Flash through /music/gen/targets|generate|takes and their agent tools.

Offline: a real project store, the REAL generation JobStore, real ffmpeg and a fake local engine that records every
call and answers what the graph asks: the score, the plan and the encoder's real length as PreviewAny text, and a
48 kHz stereo FLAC of that length through PreviewAudio (ComfyUI temp/). The engine's start flags and its checkpoint
list are part of the fake: an incompatible flag or a missing or ambiguous checkpoint is refused before anything is
queued, by hand and by Hermes alike (the page calls the same routes).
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
TARGET = "ace-music-flash-v1"
CKPT = "ace_music_v1_flash_int8_convrot.safetensors"
SCORE = "X:1\nM:4/4\nL:1/8\nQ:1/4=92\nK:Am\nV:1\n\"Am\"A2 c2 e2 c2|\nV:2\nA,4 E,4|\n"
PLAN = "bpm: 92\nkeyscale: A minor\ntimesignature: 4\nlanguage: en\nduration: 6"
ARGV = ["ComfyUI/main.py", "--windows-standalone-build"]


def _ff(*args):
    subprocess.run([str(FFMPEG), "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=300)


class FakeEngine:
    """The local engine: GET /queue, POST /prompt, /history, /view, /system_stats and /models/checkpoints."""

    def __init__(self, scratch: Path):
        self.calls: list[str] = []
        self.graphs: list[dict] = []
        self.scratch = scratch
        self.argv = list(ARGV)
        self.checkpoints: list[str] | None = [CKPT, "other.safetensors"]
        self.model_seconds = 2.4  # 60 frames of 25 per second: shorter than the ceiling, as the model decides
        self.rate, self.channels = 48000, 2

    def queue(self):
        self.calls.append("queue")
        return {"queue_running": [], "queue_pending": []}

    def system_stats(self):
        self.calls.append("system_stats")
        return {"system": {"argv": list(self.argv), "comfyui_version": "0.48.0"}}

    def models(self, folder):
        self.calls.append(f"models/{folder}")
        if self.checkpoints is None:
            raise OSError("unreadable")
        return list(self.checkpoints)

    def submit(self, graph):
        assert self.calls and self.calls[-1] in ("queue", "system_stats", "models/checkpoints"), self.calls
        self.calls.append("submit")
        self.graphs.append(graph)
        return f"prompt-{len(self.graphs)}"

    def history(self, prompt_id):
        graph = self.graphs[int(prompt_id.split("-")[1]) - 1]
        outputs = {}
        for node_id, node in graph.items():
            if node["class_type"] == "PreviewAny":
                source = graph[node["inputs"]["source"][0]]
                port = node["inputs"]["source"][1]
                if source["class_type"] == "TextEncodeAceMusicFlash":
                    outputs[node_id] = {"text": [repr(self.model_seconds)]}
                elif port == 0:
                    outputs[node_id] = {"text": [SCORE]}
                else:
                    supplied = source["inputs"].get("plan_mode.plan") if source["inputs"].get("plan_mode") == "use supplied plan" else ""
                    outputs[node_id] = {"text": [supplied or PLAN]}
            elif node["class_type"] == "PreviewAudio":
                outputs[node_id] = {"audio": [{"filename": f"{prompt_id}.flac", "subfolder": "", "type": "temp"}]}
        return {"status": {"status_str": "success", "completed": True}, "outputs": outputs}

    def progress(self, prompt_id):
        return 0.5

    def view(self, ref):
        graph = self.graphs[int(ref["filename"].split("-")[1].split(".")[0]) - 1]
        gain = next(n["inputs"]["volume"] for n in graph.values() if n["class_type"] == "AudioAdjustVolume")
        out = self.scratch / f"engine-{len(self.calls)}.flac"
        layout = "stereo" if self.channels == 2 else "mono"
        _ff("-f", "lavfi", "-i", f"sine=f=220:sample_rate={self.rate}:d={self.model_seconds}", "-af", f"volume={gain}dB",
            "-ac", str(self.channels), "-channel_layout", layout, "-c:a", "flac", str(out))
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
    handlers = load_tools().handlers_for(api)

    def no_hub():
        raise RuntimeError("no preview hub in tests")

    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=store),
               mock.patch.object(api, "_project_store_factory", return_value=store.project_store),
               mock.patch.object(api, "_comfy_store", return_value=jobs),
               mock.patch.object(api, "_music_gen_comfy", return_value=engine),
               mock.patch.object(api, "_music_gen_sleep", side_effect=lambda _s: None),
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

    yield SimpleNamespace(api=api, ref=ref, call=call, engine=engine, jobs=jobs, settle=settle, directory=directory)
    for patch in patches:
        patch.stop()
    jobs.close()


def _takes(env, ids=None):
    out = env.call("continuo_music_gen_takes", project_ref=env.ref, **({"take_ids": ids} if ids else {}))
    assert out["ok"], out
    return out["data"]["takes"]


def _gen(env, values, **extra):
    return env.call("continuo_music_gen_generate", project_ref=env.ref, target_id=TARGET,
                    values={"caption": "Warm acoustic folk with a slow build", **values}, **extra)


def _node(graph, cls):
    return next(n for n in graph.values() if n["class_type"] == cls)["inputs"]


def test_the_target_is_listed_with_its_flags_and_format(env):
    targets = env.call("continuo_music_gen_targets", check=False)["data"]["targets"]
    assert [t["id"] for t in targets][-1] == TARGET
    ace = targets[-1]
    assert ace["audio_format"] == {"sample_rate": 48000, "channels": 2} and ace["headroom_db"] == -6
    assert [f["flag"] for f in ace["incompatible_flags"]] == ["--use-ck-attention"]
    assert "pointer" not in json.dumps(ace)


def test_targets_health_names_the_flag_and_reads_the_engine_once(env):
    info = json.loads((Path(__file__).parent / "fixtures" / "ace129_object_info.json").read_text(encoding="utf-8"))["classes"]

    async def facts(_manifests):
        return info, {"checkpoints": [CKPT]}

    async def argv():
        return ARGV + ["--use-ck-attention"]

    with mock.patch.object(env.api, "_music_gen_engine_facts", side_effect=facts), \
            mock.patch.object(env.api, "_music_gen_engine_argv", side_effect=argv):
        targets = {t["id"]: t for t in env.call("continuo_music_gen_targets")["data"]["targets"]}
    health = targets[TARGET]["health"]
    assert health["ready"] is False and any("--use-ck-attention" in r for r in health["reasons"]), health


def test_one_native_song_take_with_score_plan_and_real_length(env):
    out = _gen(env, {"lyrics": "[Verse]\nRiver stones are cold\n", "max_length": 6.0, "seed": 42177})
    assert out["ok"], out
    assert out["data"]["stages"] == ["song"] and out["data"]["warnings"] == []
    env.settle()
    assert env.engine.calls == ["system_stats", "models/checkpoints", "queue", "system_stats", "models/checkpoints", "submit"]
    take = _takes(env)[0]
    assert take["state"] == "ready", (take["code"], take["error"])
    assert take["notes"] == SCORE and take["plan"] == PLAN
    assert take["max_seconds"] == 6.0 and take["model_seconds"] == 2.4 and take["seconds"] == 2.4 and take["length_exact"] is True
    assert take["sample_rate"] == 48000 and take["channels"] == 2 and take["expected_seconds"] is None
    assert 0 < take["peak"] < 1.0 and take["clipped_samples"] == 0
    sent = env.engine.graphs[0]
    assert _node(sent, "CheckpointLoaderSimple")["ckpt_name"] == CKPT
    assert _node(sent, "SeedNode")["seed"] == 42177 and _node(sent, "PrimitiveFloat")["value"] == 6.0
    assert _node(sent, "AudioAdjustVolume")["volume"] == -6
    recipe = take["recipe"]
    assert recipe["sampler"]["steps"] == 15 and recipe["sampler"]["seed"] == 42177 and recipe["model"] == CKPT
    path = Path(take["file"])
    assert path.is_file() and path.parent.parent.name == "Music" and str(path).startswith(str(env.directory))
    assert env.jobs.get_job(take["studio_job_id"]).state == "ready"


def test_instrumental_is_carried_as_a_fact(env):
    out = _gen(env, {"lyrics": "", "max_length": 4.0})
    assert out["ok"] and [w["code"] for w in out["data"]["warnings"]] == ["instrumental"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "ready" and [w["code"] for w in take["warnings"]] == ["instrumental"]
    assert _node(env.engine.graphs[0], "PrimitiveStringMultiline") is not None


def test_the_ck_attention_flag_is_refused_before_anything_is_queued(env):
    env.engine.argv = ARGV + ["--use-ck-attention"]
    out = _gen(env, {"max_length": 4.0})
    assert not out["ok"] and out["data"]["error"]["code"] == "engine_flag_incompatible", out
    message = out["data"]["error"]["message"]
    assert "--use-ck-attention" in message and "ACE Music" in message
    assert "submit" not in env.engine.calls and "queue" not in env.engine.calls and _takes(env) == []


def test_a_flag_that_appears_while_the_take_waits_stops_it_before_the_prompt(env):
    """The engine restarted with the flag between Generate and the take's turn: the take fails, nothing is sent."""
    original = env.engine.queue

    def restart_then_idle():
        env.engine.argv = ARGV + ["--use-ck-attention"]
        return original()

    env.engine.queue = restart_then_idle
    out = _gen(env, {"max_length": 4.0})
    assert out["ok"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "failed" and take["code"] == "engine_flag_incompatible", take
    assert "submit" not in env.engine.calls


@pytest.mark.parametrize("names,code", [
    ([], "model_missing"),
    (["a/" + CKPT, "b/" + CKPT], "model_ambiguous"),
    (None, "model_folder_unreadable"),
])
def test_the_checkpoint_must_be_found_once(env, names, code):
    env.engine.checkpoints = names
    out = _gen(env, {"max_length": 4.0})
    assert not out["ok"] and out["data"]["error"]["code"] == code, out
    assert "submit" not in env.engine.calls and _takes(env) == []


def test_a_checkpoint_in_a_subfolder_is_used_as_listed(env):
    env.engine.checkpoints = ["audio/" + CKPT]
    assert _gen(env, {"max_length": 4.0})["ok"]
    env.settle()
    assert _node(env.engine.graphs[0], "CheckpointLoaderSimple")["ckpt_name"] == "audio/" + CKPT
    assert _takes(env)[0]["recipe"]["model"] == "audio/" + CKPT


def test_an_unreachable_engine_is_a_refusal_not_a_guess(env):
    def down():
        raise OSError("refused")
    env.engine.system_stats = down
    out = _gen(env, {"max_length": 4.0})
    assert not out["ok"] and out["data"]["error"]["code"] == "engine_flags_unknown", out
    assert _takes(env) == []


def test_a_score_take_then_a_song_from_its_score_and_plan(env):
    out = _gen(env, {"stages": "notes", "max_length": 6.0})
    assert out["ok"] and out["data"]["stages"] == ["notes"], out
    env.settle()
    notes_take = _takes(env)[0]
    assert notes_take["state"] == "ready" and notes_take["notes"] == SCORE and notes_take["plan"] == PLAN and notes_take["file"] is None
    assert not any(n["class_type"] in ("KSampler", "PreviewAudio") for n in env.engine.graphs[0].values())
    out = _gen(env, {"stages": "song", "max_length": 6.0}, notes_from=notes_take["take_id"])
    assert out["ok"] and out["data"]["stages"] == ["music"], out
    env.settle()
    song = _takes(env, [out["data"]["takes"][0]["take_id"]])[0]
    assert song["state"] == "ready", song
    encoder = _node(env.engine.graphs[-1], "TextEncodeAceMusicFlash")
    assert encoder["abc"] == SCORE.strip() and encoder["plan_mode"] == "use supplied plan" and encoder["plan_mode.plan"] == PLAN.strip()


def test_a_supplied_plan_runs_the_score_on_it_then_the_song(env):
    plan = PLAN.replace("bpm: 92", "bpm: 120")
    out = _gen(env, {"plan": plan, "max_length": 6.0})
    assert out["ok"] and out["data"]["stages"] == ["notes_plan", "music"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "ready", take
    first, second = env.engine.graphs
    assert _node(first, "AceMusicFlashGenerateABC")["plan_mode.plan"] == plan
    assert _node(second, "TextEncodeAceMusicFlash")["plan_mode.plan"] == plan and _node(second, "TextEncodeAceMusicFlash")["abc"] == SCORE.strip()


def test_sampling_values_are_sent_and_recorded(env):
    out = _gen(env, {"max_length": 4.0, "music_temperature": 0.9, "abc_top_k": 40, "loop_depth": 3})
    assert out["ok"], out
    env.settle()
    encoder = _node(env.engine.graphs[0], "TextEncodeAceMusicFlash")
    assert (encoder["music_temperature"], encoder["abc_top_k"], encoder["loop_depth"]) == (0.9, 40, 3)
    assert _takes(env)[0]["recipe"]["values"]["music_temperature"] == 0.9


@pytest.mark.parametrize("values,code", [
    ({"caption": ""}, "text_required"),
    ({"max_length": 601.0}, "out_of_range"),
    ({"steps": 30}, "unknown_setting"),
])
def test_refusals_queue_nothing(env, values, code):
    out = _gen(env, values)
    assert not out["ok"] and out["data"]["error"]["code"] == code, out
    assert "submit" not in env.engine.calls and _takes(env) == []


def test_an_engine_answer_that_is_not_48k_stereo_fails_the_take(env):
    env.engine.rate, env.engine.channels = 44100, 1
    assert _gen(env, {"max_length": 4.0})["ok"]
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "failed" and take["code"] == "format_unexpected", take
    assert "48000" in take["error"]


def test_the_page_and_hermes_send_the_same_request(env):
    """Without the agent marker the same route records the artist; the graph sent is the same."""
    values = {"caption": "Warm folk", "max_length": 4.0, "seed": 7}
    request = env.api.MusicGenGenerateRequest(project_ref=env.api.ProjectReference(**env.ref), target_id=TARGET, values=values)
    answer = env.api._music_gen_generate(request)
    env.settle()
    assert _gen(env, {"caption": "Warm folk", "max_length": 4.0, "seed": 7})["ok"]
    env.settle()
    assert answer["by"] == "artist" and [t["by"] for t in _takes(env)] == ["artist", "hermes"]
    first, second = env.engine.graphs
    assert first == second


def test_the_existing_targets_ask_nothing_new_of_the_engine(env):
    out = env.call("continuo_music_gen_generate", project_ref=env.ref, target_id="sa3-small-music-v1",
                   values={"prompt": "Calm piano", "length": 2, "bpm": 90})
    assert out["ok"], out
    env.settle()
    assert env.engine.calls == ["queue", "submit"]


def test_jobs_name_the_workflow_in_words(env):
    env.api.__dict__.pop("_JOB_WORKFLOW_LABELS_UNLISTED", None)
    assert env.api._job_workflow_label(TARGET) == "Local · ACE Music V1 Flash"
