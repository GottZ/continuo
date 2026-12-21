"""ACE Music V1 Flash as a local music target: the pinned graphs, controls, checks and readiness.

Offline: the pinned graphs and manifest in workflows/ace-music-flash-v1 and a committed copy of the engine's own
GET /object_info answer for every class the graphs use (fixtures/ace129_object_info.json, ComfyUI 0.48.0; the
checkpoint list holds the one public file name). Nothing contacts ComfyUI.

The graphs are the native ACE Music Flash graph as it ran on the engine (CheckpointLoaderSimple, caption, lyrics,
maximum duration and seed as primitives, Generate ABC wired into Generate Music, the encoder's seconds into the empty
latent, KSampler 15 steps ab3/simple CFG 1, VAEDecodeAudio) with AudioAdjustVolume -6 dB before PreviewAudio and
PreviewAny taps that hand the score, the plan and the encoder's real length back to the take.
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
TARGET = "ace-music-flash-v1"
FOLDER = ROOT / "workflows" / TARGET
CKPT = "ace_music_v1_flash_int8_convrot.safetensors"
OBJECT_INFO = json.loads((ROOT / "tests/backend/fixtures/ace129_object_info.json").read_text(encoding="utf-8"))["classes"]
# The native defaults of the stage samplers (comfy/text_encoders/ace_music_flash.py SAMPLING_DEFAULTS) and loop depth.
NATIVE = {"plan": (1.0, 30, 0.9, 1.0, 0), "abc": (0.7, 30, 0.9, 1.005, 100), "music": (1.0, 100, 0.95, 1.2, 50)}
SCORE = "X:1\nM:4/4\nL:1/8\nQ:1/4=92\nK:Am\nV:1\n\"Am\"A2 c2 e2 c2|\"F\"F2 A2 c2 A2|\nV:2\nA,4 E,4|F,4 C,4|\n"
PLAN = "bpm: 92\nkeyscale: A minor\ntimesignature: 4\nlanguage: en\nduration: 60"


@pytest.fixture(scope="module")
def mt():
    spec = importlib.util.spec_from_file_location("music_targets_ace129", ROOT / "backend/film-suite/dashboard/music_gen/targets.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["music_targets_ace129"] = module
    spec.loader.exec_module(module)
    return module


def _node(graph, cls):
    hits = [(k, n) for k, n in graph.items() if n["class_type"] == cls]
    assert len(hits) == 1, (cls, hits)
    return hits[0]


def _values(**extra):
    return {"caption": "Warm acoustic folk with a slow build", **extra}


def test_the_target_is_listed_after_the_existing_three(mt):
    assert mt.TARGET_IDS == ("sa3-small-music-v1", "yue2-song-v1", "foundation1-loop-v1", TARGET)
    target = mt.load_target(TARGET)
    manifest = target["manifest"]
    assert manifest["provider_id"] == "comfyui-local" and manifest["kind"] == "music" and manifest["engine"] == "ace_flash"
    for gid, entry in manifest["graphs"].items():
        data = (FOLDER / entry["api_file"]).read_bytes()
        assert b"\r\n" not in data and hashlib.sha256(data).hexdigest() == entry["api_sha256"], gid
    assert set(manifest["graphs"]) == {"song", "notes", "notes_plan", "music", "music_free"}


def test_every_graph_ends_minus_6_db_into_a_temp_preview_and_never_saves(mt):
    target = mt.load_target(TARGET)
    for gid, entry in target["manifest"]["graphs"].items():
        graph = target["graphs"][gid]
        assert not any(n["class_type"].startswith("SaveAudio") for n in graph.values()), gid
        previews = [k for k, n in graph.items() if n["class_type"] == "PreviewAudio"]
        if entry["output"]["kind"] == "text":
            assert previews == [] and graph[entry["output"]["node_id"]]["class_type"] == "PreviewAny"
            continue
        assert previews == [entry["output"]["node_id"]], gid
        gain = graph[graph[previews[0]]["inputs"]["audio"][0]]
        assert gain["class_type"] == "AudioAdjustVolume" and gain["inputs"]["volume"] == -6
        assert graph[gain["inputs"]["audio"][0]]["class_type"] == "VAEDecodeAudio"


def test_a_save_audio_advanced_graph_is_refused(mt):
    target = mt.load_target(TARGET)
    manifest = copy.deepcopy(target["manifest"])
    graphs = copy.deepcopy(target["graphs"])
    graphs["song"]["99"] = {"class_type": "SaveAudioAdvanced", "inputs": {"audio": ["11", 0], "filename_prefix": "audio/x", "format": "mp3", "quality": "V0"}}
    data = {gid: json.dumps(g).encode() for gid, g in graphs.items()}
    for gid in data:
        manifest["graphs"][gid]["api_sha256"] = hashlib.sha256(data[gid]).hexdigest()
    manifest["graphs"]["song"]["required_classes"] = sorted(set(manifest["graphs"]["song"]["required_classes"]) | {"SaveAudioAdvanced"})
    with pytest.raises(mt.MusicTargetError) as err:
        mt.validate(manifest, graphs, data)
    assert err.value.code == "manifest_invalid"


def test_the_song_graph_is_the_native_wiring(mt):
    """Score and plan wired from Generate ABC into Generate Music, the encoder's seconds into the latent, one seed."""
    graph = mt.load_target(TARGET)["graphs"]["song"]
    abc_id, abc = _node(graph, "AceMusicFlashGenerateABC")
    enc_id, enc = _node(graph, "TextEncodeAceMusicFlash")
    seed_id, _seed = _node(graph, "SeedNode")
    _lat_id, latent = _node(graph, "EmptyAceMusicFlashLatentAudio")
    _ks_id, ks = _node(graph, "KSampler")
    ckpt_id, _ckpt = _node(graph, "CheckpointLoaderSimple")
    assert enc["inputs"]["abc"] == [abc_id, 0] and enc["inputs"]["plan_mode.plan"] == [abc_id, 1]
    assert enc["inputs"]["plan_mode"] == "use supplied plan" and enc["inputs"]["use_abc"] is False
    assert abc["inputs"]["plan_mode"] == "generate"
    assert latent["inputs"]["seconds"] == [enc_id, 1] and latent["inputs"]["batch_size"] == 1
    assert abc["inputs"]["seed"] == enc["inputs"]["seed"] == ks["inputs"]["seed"] == [seed_id, 0]
    assert abc["inputs"]["clip"] == enc["inputs"]["clip"] == [ckpt_id, 1] and ks["inputs"]["model"] == [ckpt_id, 0]
    assert (ks["inputs"]["steps"], ks["inputs"]["cfg"], ks["inputs"]["sampler_name"], ks["inputs"]["scheduler"], ks["inputs"]["denoise"]) == (15, 1, "ab3", "simple", 1)
    assert graph[ks["inputs"]["negative"][0]]["class_type"] == "ConditioningZeroOut"
    taps = {graph[k]["inputs"]["source"][0] + ":" + str(graph[k]["inputs"]["source"][1]) for k, n in graph.items() if n["class_type"] == "PreviewAny"}
    assert taps == {f"{abc_id}:0", f"{abc_id}:1", f"{enc_id}:1"}


def test_every_graph_input_is_in_the_engines_own_schema(mt):
    """The committed /object_info answer declares every input the graphs send, dynamic plan_mode keys included."""
    target = mt.load_target(TARGET)
    models = {"checkpoints": [CKPT]}
    assert mt.health(target["manifest"], OBJECT_INFO, models, argv=["ComfyUI/main.py", "--windows-standalone-build"]) == {"ready": True, "reasons": []}
    broken = copy.deepcopy(OBJECT_INFO)
    options = broken["TextEncodeAceMusicFlash"]["input"]["optional"]["plan_mode"][1]["options"]
    next(o for o in options if o["key"] == "use supplied plan")["inputs"]["optional"].pop("plan")
    reasons = mt.health(target["manifest"], broken, models, argv=[])["reasons"]
    assert "Node TextEncodeAceMusicFlash no longer has the input plan_mode.plan" in reasons


def test_defaults_are_the_native_ones(mt):
    target = mt.load_target(TARGET)
    controls = {c["id"]: c for c in target["manifest"]["controls"]}
    assert controls["max_length"]["default"] == 60.0 and (controls["max_length"]["min"], controls["max_length"]["max"]) == (0.08, 600.0)
    assert controls["seed"]["default"] == 42 and controls["stages"]["default"] == "both"
    assert controls["loop_depth"]["default"] == 2 and controls["max_abc_tokens"]["default"] == 8192
    for stage, (temperature, top_k, top_p, penalty, window) in NATIVE.items():
        got = tuple(controls[f"{stage}_{k}"]["default"] for k in ("temperature", "top_k", "top_p", "repetition_penalty", "penalty_window"))
        assert got == (temperature, top_k, top_p, penalty, window), stage
        group = {"plan": "Plan sampling", "abc": "Score sampling", "music": "Music sampling"}[stage]
        assert all(controls[f"{stage}_{k}"].get("group") == group for k in ("temperature", "top_k", "top_p", "repetition_penalty", "penalty_window"))
    assert controls["loop_depth"]["group"] == controls["max_abc_tokens"]["group"] == "Language model"
    graph = mt.compile_graph(target, "song", _values(), files={"checkpoint": CKPT})
    _id, abc = _node(graph, "AceMusicFlashGenerateABC")
    _id, enc = _node(graph, "TextEncodeAceMusicFlash")
    assert (abc["inputs"]["plan_mode.plan_temperature"], abc["inputs"]["abc_temperature"], enc["inputs"]["music_top_k"]) == (1.0, 0.7, 100)
    assert graph[_node(graph, "PrimitiveFloat")[0]]["inputs"]["value"] == 60.0 and graph[_node(graph, "SeedNode")[0]]["inputs"]["seed"] == 42


def test_compile_writes_caption_lyrics_length_seed_and_the_found_checkpoint(mt):
    target = mt.load_target(TARGET)
    values = _values(lyrics="[Verse]\nRiver stones are cold\n", max_length=55.0, seed=42177)
    graph = mt.compile_graph(target, "song", values, files={"checkpoint": "audio/" + CKPT})
    texts = sorted(n["inputs"]["value"] for n in graph.values() if n["class_type"] == "PrimitiveStringMultiline")
    assert texts == sorted(["Warm acoustic folk with a slow build", "[Verse]\nRiver stones are cold"])
    assert graph[_node(graph, "PrimitiveFloat")[0]]["inputs"]["value"] == 55.0
    assert graph[_node(graph, "SeedNode")[0]]["inputs"]["seed"] == 42177
    assert graph[_node(graph, "CheckpointLoaderSimple")[0]]["inputs"]["ckpt_name"] == "audio/" + CKPT
    # Without a found file the graph names the manifest's file, never anything else.
    plain = mt.compile_graph(target, "song", values)
    assert plain[_node(plain, "CheckpointLoaderSimple")[0]]["inputs"]["ckpt_name"] == CKPT


def test_sampling_controls_reach_the_nodes_that_read_them(mt):
    target = mt.load_target(TARGET)
    values = _values(plan_temperature=0.8, abc_top_p=0.85, music_top_k=60, music_penalty_window=20, loop_depth=3, max_abc_tokens=4096)
    song = mt.compile_graph(target, "song", values)
    abc = _node(song, "AceMusicFlashGenerateABC")[1]["inputs"]
    enc = _node(song, "TextEncodeAceMusicFlash")[1]["inputs"]
    assert (abc["plan_mode.plan_temperature"], abc["abc_top_p"], abc["loop_depth"], abc["max_abc_tokens"]) == (0.8, 0.85, 3, 4096)
    assert (enc["music_top_k"], enc["music_penalty_window"], enc["loop_depth"], enc["abc_top_p"]) == (60, 20, 3, 0.85)
    free = mt.compile_graph(target, "music_free", values)
    enc = _node(free, "TextEncodeAceMusicFlash")[1]["inputs"]
    assert enc["plan_mode"] == "generate" and enc["plan_mode.plan_temperature"] == 0.8 and enc["abc"] == ""


@pytest.mark.parametrize("values,stages", [
    ({}, ["song"]),
    ({"stages": "notes"}, ["notes"]),
    ({"stages": "song"}, ["music_free"]),
    ({"plan": PLAN}, ["notes_plan", "music"]),
    ({"stages": "notes", "plan": PLAN}, ["notes_plan"]),
    ({"stages": "song", "plan": PLAN}, ["music"]),
    ({"stages": "song", "notes": SCORE}, ["music_free"]),
])
def test_stage_plan_follows_the_native_ways_to_run(mt, values, stages):
    assert mt.stage_plan(mt.load_target(TARGET), _values(**values)) == stages


def test_a_supplied_score_and_plan_are_sent_as_written(mt):
    target = mt.load_target(TARGET)
    graph = mt.compile_graph(target, "music", _values(notes=SCORE, plan=PLAN, stages="song"))
    enc = _node(graph, "TextEncodeAceMusicFlash")[1]["inputs"]
    assert enc["abc"] == SCORE.strip() and enc["plan_mode"] == "use supplied plan" and enc["plan_mode.plan"] == PLAN.strip()
    assert enc["use_abc"] is False
    assert not any(n["class_type"] == "AceMusicFlashGenerateABC" for n in graph.values())
    notes = mt.compile_graph(target, "notes_plan", _values(plan=PLAN, stages="notes"))
    abc = _node(notes, "AceMusicFlashGenerateABC")[1]["inputs"]
    assert abc["plan_mode"] == "use supplied plan" and abc["plan_mode.plan"] == PLAN.strip()
    assert not any(n["class_type"] in ("KSampler", "PreviewAudio") for n in notes.values())
    # No score: the song without one (the fastest native way).
    bare = mt.compile_graph(target, "music_free", _values(stages="song"))
    assert _node(bare, "TextEncodeAceMusicFlash")[1]["inputs"]["abc"] == ""


@pytest.mark.parametrize("values,code", [
    ({"caption": ""}, "text_required"),
    ({"caption": "x" * 3000, "lyrics": "la " * 400}, "text_too_long"),
    ({"max_length": 600.04}, "out_of_range"),
    ({"max_length": 0.04}, "out_of_range"),
    ({"max_length": 55.01}, "off_grid"),
    ({"abc_top_p": 1.5}, "out_of_range"),
    ({"loop_depth": 21}, "out_of_range"),
    ({"steps": 30}, "unknown_setting"),
    ({"stages": "both", "seed": -1}, "out_of_range"),
])
def test_refusals_carry_a_code(mt, values, code):
    target = mt.load_target(TARGET)
    with pytest.raises(mt.MusicTargetError) as err:
        for stage in mt.stage_plan(target, {**_values(), **values}):
            mt.compile_graph(target, stage, {**_values(), **values})
    assert err.value.code == code, (values, err.value.code, str(err.value))


def test_caption_and_lyrics_limit_is_the_encoders_own_block(mt):
    """The encoder cuts '# Caption ... # Lyric ...' at 4096 characters; a text that would be cut is refused instead."""
    target = mt.load_target(TARGET)
    head = len("# Caption\n\n\n# Lyric\n\n")
    fits = _values(caption="c" * 2000, lyrics="l" * (4096 - head - 2000))
    mt.compile_graph(target, "song", fits)
    with pytest.raises(mt.MusicTargetError) as err:
        mt.compile_graph(target, "song", {**fits, "lyrics": fits["lyrics"] + "l"})
    assert err.value.code == "text_too_long"


def test_instrumental_is_a_fact_of_the_take(mt):
    target = mt.load_target(TARGET)
    for lyrics in ("", "  ", "[Intro]\n[Instrumental]\n"):
        codes = [w["code"] for w in mt.take_warnings(target, "song", _values(lyrics=lyrics))]
        assert codes == ["instrumental"], lyrics
    assert mt.take_warnings(target, "song", _values(lyrics="[Verse]\nRiver stones")) == []


def test_no_fixed_length_the_model_decides_under_the_ceiling(mt):
    target = mt.load_target(TARGET)
    assert mt.expected_seconds(target, "song", _values()) is None
    assert mt.ceiling_seconds(target, _values(max_length=55.0)) == 55.0
    assert mt.ceiling_seconds(mt.load_target("sa3-small-music-v1"), {"prompt": "x"}) is None


def test_recipe_names_caption_checkpoint_and_sampling(mt):
    target = mt.load_target(TARGET)
    recipe = mt.recipe(target, "song", _values(music_temperature=0.9), files={"checkpoint": "audio/" + CKPT})
    assert recipe["prompt"] == "Warm acoustic folk with a slow build" and recipe["model"] == "audio/" + CKPT
    assert recipe["sampler"] == {"sampler_name": "ab3", "scheduler": "simple", "steps": 15, "cfg": 1, "seed": 42}
    assert recipe["values"]["music_temperature"] == 0.9 and recipe["headroom_db"] == -6


def test_public_target_names_its_flags_and_hides_the_graphs(mt):
    public = mt.public_target(mt.load_target(TARGET)["manifest"])
    text = json.dumps(public)
    assert "pointer" not in text and "api_file" not in text and "sha256" not in text
    assert public["audio_format"] == {"sample_rate": 48000, "channels": 2}
    assert [f["flag"] for f in public["incompatible_flags"]] == ["--use-ck-attention"]
    take_texts = {c["id"] for c in public["controls"] if c.get("take_text")}
    assert take_texts == {"notes", "plan"}


# ---- readiness: start flags and the checkpoint, before anything is queued -------------------------------------------

def test_an_incompatible_start_flag_is_named_before_queue(mt):
    manifest = mt.load_target(TARGET)["manifest"]
    models = {"checkpoints": [CKPT]}
    out = mt.health(manifest, OBJECT_INFO, models, argv=["ComfyUI/main.py", "--windows-standalone-build", "--use-ck-attention"])
    assert out["ready"] is False and any("--use-ck-attention" in r for r in out["reasons"]), out
    assert mt.engine_flag_problem(manifest, ["main.py", "--use-ck-attention"])[0] == "engine_flag_incompatible"
    assert mt.engine_flag_problem(manifest, ["main.py", "--use-pytorch-cross-attention"]) is None
    assert mt.engine_flag_problem(manifest, None)[0] == "engine_flags_unknown"
    unread = mt.health(manifest, OBJECT_INFO, models, argv=None)
    assert unread["ready"] is False and unread["reasons"] == ["The engine's start flags could not be read"]
    # Targets that declare no flag keep their readiness without the flags.
    sa3 = mt.load_target("sa3-small-music-v1")["manifest"]
    assert mt.engine_flag_problem(sa3, None) is None


@pytest.mark.parametrize("names,found,code", [
    ([CKPT, "other.safetensors"], CKPT, None),
    (["audio/" + CKPT], "audio/" + CKPT, None),
    (["audio\\" + CKPT], "audio\\" + CKPT, None),  # sent exactly as the engine lists it (its combo check compares strings)
    (["a/" + CKPT, "b/" + CKPT], None, "model_ambiguous"),
    ([CKPT, "b/" + CKPT], CKPT, None),
    (["../" + CKPT, "C:/x/" + CKPT, "/abs/" + CKPT], None, "model_missing"),
    (["ace_music_v1_flash_int8_convrot.safetensors.part"], None, "model_missing"),
    (None, None, "model_folder_unreadable"),
])
def test_the_checkpoint_is_found_safely_in_the_engines_own_list(mt, names, found, code):
    manifest = mt.load_target(TARGET)["manifest"]
    files, problem = mt.find_model_files(manifest, {"checkpoints": names})
    if code is None:
        assert problem is None and files == {"checkpoint": found}
    else:
        assert problem[0] == code and files is None
    health = mt.health(manifest, OBJECT_INFO, {"checkpoints": names}, argv=[])
    assert health["ready"] is (code is None), health


def test_the_other_targets_still_ask_for_the_exact_file(mt):
    manifest = mt.load_target("sa3-small-music-v1")["manifest"]
    files, problem = mt.find_model_files(manifest, {"checkpoints": ["x/stable_audio_3_small_music.safetensors"], "text_encoders": ["t5gemma_b_b_ul2.safetensors"]})
    assert files == {} and problem is None  # nothing to find: its files are fixed in the graph
