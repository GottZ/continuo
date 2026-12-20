"""ACE Music Flash under Comfy Kitchen attention is refused on every ComfyUI version.

On ComfyUI 0.48.0 the sampler stopped in comfy/ldm/ace/music_flash.py RefinerBlock ("the last dimension of q, k, and v
must be contiguous"). ComfyUI v0.49.0 (e9046258e, #18428) runs the model under --use-ck-attention, but the song is not
the same: the artist's listening test and a measurement on one seed (Kitchen deterministic, correlation 0.70 against the
standard start; the sung words are lost; the standard start on 0.49.0 matches the 0.48.0 song at 0.9986). So the flag
refuses the whole target (score stage included) whatever comfyui_version /system_stats reports, and the refusal states
both facts. The 0.49.0 fixture (object_info_pinned_0.49.0.manifest.json) records the Kitchen start this covers.
Offline: the pinned manifest and the committed engine answer of ace129 (fixtures/ace129_object_info.json). Nothing
contacts ComfyUI.
"""
from __future__ import annotations

import importlib.util
import json
import sys

import pytest

from tests.backend.helpers import repository_root
from tests.backend.test_no_instruction_texts import judge

ROOT = repository_root()
TARGET = "ace-music-flash-v1"
CKPT = "ace_music_v1_flash_int8_convrot.safetensors"
OBJECT_INFO = json.loads((ROOT / "tests/backend/fixtures/ace129_object_info.json").read_text(encoding="utf-8"))["classes"]
KITCHEN = ["ComfyUI\\main.py", "--windows-standalone-build", "--use-ck-attention", "--disable-auto-launch"]
PLAIN = ["ComfyUI\\main.py", "--windows-standalone-build", "--disable-auto-launch"]
MESSAGE = ("The engine runs with --use-ck-attention. Comfy Kitchen attention breaks ACE Music Flash: on ComfyUI before "
           "0.49.0 it stops at the sampler; from 0.49.0 the song loses its sung words")
FIXTURE_049 = ROOT / "tests/backend/fixtures/h3/object_info_pinned_0.49.0.manifest.json"


@pytest.fixture(scope="module")
def mt():
    spec = importlib.util.spec_from_file_location("music_targets_kitchen", ROOT / "backend/film-suite/dashboard/music_gen/targets.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["music_targets_kitchen"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def manifest(mt):
    return mt.load_target(TARGET)["manifest"]


def test_the_manifest_names_the_flag_without_a_fixing_release(mt, manifest):
    flags = manifest["engine_flags"]["incompatible"]
    assert [f["flag"] for f in flags] == ["--use-ck-attention"] and all("fixed_in" not in f for f in flags), flags
    public = mt.public_target(manifest)
    assert [f["flag"] for f in public["incompatible_flags"]] == ["--use-ck-attention"]
    assert all("fixed_in" not in f for f in public["incompatible_flags"])


def test_the_049_fixture_is_a_kitchen_start():
    recorded = json.loads(FIXTURE_049.read_text(encoding="utf-8"))
    assert "--use-ck-attention" in json.dumps(recorded)


def test_the_refusal_states_the_facts_without_an_instruction(mt, manifest):
    code, message = mt.engine_flag_problem(manifest, KITCHEN)
    assert (code, message) == ("engine_flag_incompatible", MESSAGE)
    assert judge(message) is None, message


def test_kitchen_makes_the_target_not_ready(mt, manifest):
    """The rule reads the start flags only; the version is in the route tests (test_r4_comfy049_ace_version_routes)."""
    health = mt.health(manifest, OBJECT_INFO, {"checkpoints": [CKPT]}, KITCHEN)
    assert health == {"ready": False, "reasons": [MESSAGE]}, health


def test_without_the_flag_the_target_is_ready(mt, manifest):
    assert mt.engine_flag_problem(manifest, PLAIN) is None
    assert mt.health(manifest, OBJECT_INFO, {"checkpoints": [CKPT]}, PLAIN) == {"ready": True, "reasons": []}


def test_unreadable_flags_stay_unknown(mt, manifest):
    assert mt.engine_flag_problem(manifest, None)[0] == "engine_flags_unknown"
    assert mt.engine_flag_problem(manifest, "--use-ck-attention")[0] == "engine_flags_unknown"
    assert mt.engine_flag_problem(manifest, ["main.py", 3])[0] == "engine_flags_unknown"
