"""Lane w16-mus item 1: the three local music targets (AUD-073, AUD-071, AUD-068, AUD-069).

Offline: the pinned graphs and manifests in workflows/ and a fake /object_info built from the
graphs themselves.  Nothing contacts ComfyUI.
"""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import sys

import pytest

from tests.backend.helpers import repository_root

ROOT = repository_root()
WORKFLOWS = ROOT / "workflows"
TARGETS = ("sa3-small-music-v1", "yue2-song-v1", "foundation1-loop-v1")


def _load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def mt():
    return _load("music_targets_under_test", "backend/film-suite/dashboard/music_gen/targets.py")


def _object_info(mt):
    """A fake /object_info that declares every input the pinned graphs use."""
    info = {}
    for target_id in TARGETS:
        target = mt.load_target(target_id)
        for graph in target["graphs"].values():
            for node in graph.values():
                entry = info.setdefault(node["class_type"], {"input": {"required": {}, "optional": {}}})
                for key in node["inputs"]:
                    entry["input"]["required"][key] = ["*", {}]
    return info


def _models(mt):
    out = {}
    for target_id in TARGETS:
        for model in mt.load_target(target_id)["manifest"]["models"]:
            out.setdefault(model["folder"], []).append(model["name"])
    return out


def test_three_targets_load_and_validate(mt):
    # ACE Music V1 Flash is the fourth target (its own tests: test_ace129_targets.py).
    assert mt.TARGET_IDS == (*TARGETS, "ace-music-flash-v1")
    for target_id in TARGETS:
        target = mt.load_target(target_id)
        manifest = target["manifest"]
        assert manifest["schema"] == "studio.music-workflow/1"
        assert manifest["provider_id"] == "comfyui-local" and manifest["kind"] == "music"
        for gid, entry in manifest["graphs"].items():
            data = (WORKFLOWS / target_id / entry["api_file"]).read_bytes()
            assert hashlib.sha256(data).hexdigest() == entry["api_sha256"]
            assert json.loads(data) == target["graphs"][gid]


def test_every_audio_graph_ends_minus_6_db_into_a_temp_preview(mt):
    """AUD-071: AudioAdjustVolume -6 dB feeds the output; the output writes to ComfyUI temp/, never output/."""
    for target_id in TARGETS:
        target = mt.load_target(target_id)
        for gid, entry in target["manifest"]["graphs"].items():
            graph = target["graphs"][gid]
            out = graph[entry["output"]["node_id"]]
            if entry["output"]["kind"] == "text":
                assert out["class_type"] == "PreviewAny"
                continue
            assert out["class_type"] == "PreviewAudio", (target_id, gid)
            gain = graph[out["inputs"]["audio"][0]]
            assert gain["class_type"] == "AudioAdjustVolume" and gain["inputs"]["volume"] == -6
            assert entry["fixed"][f"/{out['inputs']['audio'][0]}/inputs/volume"] == -6
            assert not any(node["class_type"] == "SaveAudio" for node in graph.values())


def test_graph_without_headroom_is_refused(mt):
    target = mt.load_target("sa3-small-music-v1")
    manifest = copy.deepcopy(target["manifest"])
    graph = copy.deepcopy(target["graphs"]["main"])
    out_id = manifest["graphs"]["main"]["output"]["node_id"]
    gain_id = graph[out_id]["inputs"]["audio"][0]
    graph[out_id]["inputs"]["audio"] = graph[gain_id]["inputs"]["audio"]
    del graph[gain_id]
    data = json.dumps(graph).encode()
    manifest["graphs"]["main"]["api_sha256"] = hashlib.sha256(data).hexdigest()
    with pytest.raises(mt.MusicTargetError) as err:
        mt.validate(manifest, {"main": graph}, {"main": data})
    assert err.value.code == "manifest_invalid"


def test_sa3_fixed_recipe(mt):
    """AUD-073: ComfyUI template recipe: lcm/simple, 8 steps, CFG 1, empty negative."""
    target = mt.load_target("sa3-small-music-v1")
    graph = mt.compile_graph(target, "main", {"prompt": "Calm acoustic guitar at a lake", "length": 30, "bpm": 96, "key": "D minor"})
    sampler = next(n for n in graph.values() if n["class_type"] == "KSampler")["inputs"]
    assert (sampler["sampler_name"], sampler["scheduler"], sampler["steps"], sampler["cfg"]) == ("lcm", "simple", 8, 1.0)
    negative = graph[sampler["negative"][0]]
    assert negative["class_type"] == "CLIPTextEncode" and negative["inputs"]["text"] == ""
    latent = next(n for n in graph.values() if n["class_type"] == "EmptyLatentAudio")["inputs"]
    assert latent["seconds"] == 30.0
    # Measured on the bench: the VAE answers whole 2048-sample frames (30 s -> 30.093 s); the graph trims to the exact length.
    trim_id, trim = next((k, n) for k, n in graph.items() if n["class_type"] == "TrimAudioDuration")
    assert trim["inputs"]["duration"] == 30.0 and trim["inputs"]["start_index"] == 0.0
    gain = next(n for n in graph.values() if n["class_type"] == "AudioAdjustVolume")
    assert gain["inputs"]["audio"] == [trim_id, 0]
    text = graph[sampler["positive"][0]]["inputs"]["text"]
    assert text == "TrackType: Music, VocalType: Instrumental, Calm acoustic guitar at a lake, D minor. BPM: 96."


@pytest.mark.parametrize("length", [30.5, 2.25, "30", True, None])
def test_sa3_fractional_or_wrong_length_never_reaches_the_model(mt, length):
    target = mt.load_target("sa3-small-music-v1")
    with pytest.raises(mt.MusicTargetError) as err:
        mt.compile_graph(target, "main", {"prompt": "Calm piano", "length": length, "bpm": 96})
    assert err.value.code in {"length_whole_seconds", "not_a_number"}
    if isinstance(length, float):
        assert err.value.code == "length_whole_seconds"


def test_sa3_whole_float_is_accepted_as_integer(mt):
    graph = mt.compile_graph(mt.load_target("sa3-small-music-v1"), "main", {"prompt": "Calm piano", "length": 12.0, "bpm": 96})
    assert next(n for n in graph.values() if n["class_type"] == "EmptyLatentAudio")["inputs"]["seconds"] == 12.0


def test_unknown_setting_and_range_refusals(mt):
    target = mt.load_target("sa3-small-music-v1")
    for values, code in (
        ({"prompt": "x", "length": 30, "bpm": 96, "steps": 50}, "unknown_setting"),
        ({"prompt": "x", "length": 0, "bpm": 96}, "out_of_range"),
        ({"prompt": "x", "length": 30, "bpm": 400}, "out_of_range"),
        ({"prompt": "", "length": 30, "bpm": 96}, "text_required"),
        ({"prompt": "x", "length": 30, "bpm": 96, "key": "H major"}, "choice_unknown"),
    ):
        with pytest.raises(mt.MusicTargetError) as err:
            mt.compile_graph(target, "main", values)
        assert err.value.code == code, values


def test_yue2_two_stages_with_author_presets(mt):
    """AUD-068: notes (ABC) first, then the song from given notes; presets of yue2_generation_config.json."""
    target = mt.load_target("yue2-song-v1")
    assert set(target["manifest"]["graphs"]) == {"notes", "song"}
    values = {"prompt": "English, folk, female vocal, guitar, calm, 96 BPM", "lyrics": "[Verse]\nThe boats are waiting\n"}
    notes = mt.compile_graph(target, "notes", values)
    abc = next(n for n in notes.values() if n["class_type"] == "YuE2GenerateABC")["inputs"]
    assert (abc["temperature"], abc["top_p"], abc["top_k"], abc["repetition_penalty"]) == (0.7, 0.9, 30, 1.005)
    assert abc["lyrics"] == values["lyrics"].strip() and abc["style"] == values["prompt"]
    with pytest.raises(mt.MusicTargetError) as err:
        mt.compile_graph(target, "song", values)
    assert err.value.code == "notes_required"
    song = mt.compile_graph(target, "song", {**values, "notes": "X:1\nK:G\nGABc|"})
    music = next(n for n in song.values() if n["class_type"] == "YuE2GenerateMusic")["inputs"]
    assert (music["temperature"], music["top_p"], music["top_k"], music["repetition_penalty"]) == (1.0, 0.95, 100, 1.2)
    assert music["abc"] == "X:1\nK:G\nGABc|"
    sampler = next(n for n in song.values() if n["class_type"] == "KSampler")["inputs"]
    assert (sampler["steps"], sampler["sampler_name"]) == (32, "dpm_2")
    assert mt.stage_plan(target, {"stages": "both"}) == ["notes", "song"]
    assert mt.stage_plan(target, {"stages": "song"}) == ["song"]
    assert mt.stage_plan(target, {}) == ["notes", "song"]


def test_foundation1_loop_length_is_exact_bars(mt):
    """AUD-069: 4 or 8 bars at the BPM give the exact length; 250 steps, CFG 7, dpmpp_3m_sde/exponential, ZeroOut negative."""
    target = mt.load_target("foundation1-loop-v1")
    values = {"instrument": "Acoustic Guitar", "timbre": "Warm, Woody", "fx": "Low Reverb", "wet": "Wet", "key": "D minor", "bpm": 100, "bars": 4}
    graph = mt.compile_graph(target, "loop", values)
    sampler = next(n for n in graph.values() if n["class_type"] == "KSampler")["inputs"]
    assert (sampler["steps"], sampler["cfg"], sampler["sampler_name"], sampler["scheduler"]) == (250, 7.0, "dpmpp_3m_sde", "exponential")
    cond = graph[sampler["positive"][0]]
    assert cond["class_type"] == "ConditioningStableAudio"
    assert graph[cond["inputs"]["negative"][0]]["class_type"] == "ConditioningZeroOut"
    assert cond["inputs"]["seconds_total"] == 9.6
    trim = next(n for n in graph.values() if n["class_type"] == "TrimAudioDuration")["inputs"]
    assert trim["duration"] == 9.6 and trim["start_index"] == 0.0
    text = graph[cond["inputs"]["positive"][0]]["inputs"]["text"]
    assert text == "Acoustic Guitar, Warm, Woody, Wet, Low Reverb, D minor, 4 Bars, 100 BPM"
    assert mt.expected_seconds(target, "loop", values) == 9.6
    with pytest.raises(mt.MusicTargetError) as err:
        mt.compile_graph(target, "loop", {**values, "bars": 6})
    assert err.value.code == "choice_unknown"


def test_foundation1_keybed_author_settings(mt):
    """AUD-072: Keybeds checkpoint, 80 steps, CFG 6; notes in the author's sequence prompt."""
    target = mt.load_target("foundation1-loop-v1")
    values = {"keybed": True, "instrument": "Grand Piano", "timbre": "Warm, Gritty", "fx": "Low Reverb", "wet": "Wet",
              "notes": "C4 C#4 D4 D#4 E4 F4"}
    assert mt.stage_plan(target, values) == ["keybed"]
    graph = mt.compile_graph(target, "keybed", values)
    sampler = next(n for n in graph.values() if n["class_type"] == "KSampler")["inputs"]
    assert (sampler["steps"], sampler["cfg"]) == (80, 6.0)
    assert graph["1"]["inputs"]["ckpt_name"] == "Foundation-1.2-Keybeds.safetensors"
    text = next(n for n in graph.values() if n["class_type"] == "CLIPTextEncode" and n["inputs"]["text"])["inputs"]["text"]
    assert text == ("Keybed, Sequence, Timbre Profile, Grand Piano, Warm, Gritty, Wet, Low Reverb, Chromatic Chunk, "
                    "Note Sequence, C5, C#5, D5, D#5, E5, F5")  # w17-acre: +12 semitones (charta audio decision 12, AUD-072)
    with pytest.raises(mt.MusicTargetError) as err:
        mt.compile_graph(target, "keybed", {**values, "notes": "C4 X9"})
    assert err.value.code == "notes_invalid"


def test_public_target_hides_graphs_and_pointers(mt):
    for target_id in TARGETS:
        public = mt.public_target(mt.load_target(target_id)["manifest"])
        text = json.dumps(public)
        assert "pointer" not in text and "api_file" not in text and "sha256" not in text
        assert public["id"] == target_id and public["controls"]


def test_declared_controls_only_what_the_model_takes(mt):
    ids = {t: {c["id"] for c in mt.load_target(t)["manifest"]["controls"]} for t in TARGETS}
    assert ids["sa3-small-music-v1"] == {"prompt", "length", "bpm", "key", "track_type", "seed"}  # w41-audio F18: Track (Music|Instrument)
    assert ids["yue2-song-v1"] == {"prompt", "lyrics", "notes", "stages", "length", "max_length", "seed"}  # w17-acre: Length (decision 13)
    assert ids["foundation1-loop-v1"] == {"instrument", "timbre", "fx", "wet", "key", "bpm", "bars", "keybed", "notes", "seed"}


def test_health_fails_closed(mt):
    info = _object_info(mt)
    models = _models(mt)
    for target_id in TARGETS:
        manifest = mt.load_target(target_id)["manifest"]
        assert mt.health(manifest, info, models) == {"ready": True, "reasons": []}
        assert mt.health(manifest, None, models) == {"ready": False, "reasons": ["The local engine is not running"]}
        missing_class = {k: v for k, v in info.items() if k != "AudioAdjustVolume"}
        assert "Node AudioAdjustVolume is not installed" in mt.health(manifest, missing_class, models)["reasons"]
        folder = manifest["models"][0]["folder"]
        no_model = {**models, folder: []}
        assert f"Model file {manifest['models'][0]['name']} is missing" in mt.health(manifest, info, no_model)["reasons"]
        gone = copy.deepcopy(info)
        gone["KSampler"]["input"]["required"].pop("cfg")
        assert "Node KSampler no longer has the input cfg" in mt.health(manifest, gone, models)["reasons"]


def test_tampered_graph_is_refused(mt, tmp_path):
    import shutil
    shutil.copytree(WORKFLOWS / "sa3-small-music-v1", tmp_path / "sa3-small-music-v1")
    api = tmp_path / "sa3-small-music-v1" / "workflow-api.json"
    api.write_text(api.read_text(encoding="utf-8").replace('"steps": 8', '"steps": 9'), encoding="utf-8")
    with pytest.raises(mt.MusicTargetError):
        mt.load_target("sa3-small-music-v1", root=tmp_path)
