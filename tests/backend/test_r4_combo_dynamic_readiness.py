"""The edit readiness reads ComfyUI's dynamic combo inputs (COMFY_DYNAMICCOMBO_V3) as ComfyUI does.

Before: ``image_readiness.graph_problems`` read the chosen option of a dynamic combo (``"sampling_mode": "on"``,
``"resolution": "keep resolution"``) as a plain STRING and refused ``qwen-image-2.1-edit-pe-v3`` and
``flux3-klein-sd-edit-v1`` on every real ComfyUI with ``type_changed`` ("TextGenerate.sampling_mode is
COMFY_DYNAMICCOMBO_V3 on the running engine, the workflow sends STRING"). ComfyUI did not change these inputs: both are
dynamic combos in every release from 0.41.0 to 0.48.0 (comfy_extras/nodes_textgen.py, nodes_edit_model.py), and the
pinned graphs already send the shape ComfyUI expects: the option key under the input's name, each input of that option
under ``<name>.<input>`` (comfy_api/latest/_io.py DynamicCombo._expand_schema_for_dynamic, build_nested_inputs).

Now a dynamic combo is read like ComfyUI reads it: the key must be an option of the live input (``option_removed``),
every required input of that option must be sent (``input_required``), every ``<name>.<input>`` the graph sends must be
an input of that option (``missing_input``: ComfyUI would drop it) with a valid value (type, range, choice: the slot
rule). A value that is not a string is ``type_changed``. Fixtures: the recorded ComfyUI 0.48.0 answers of both classes
(h3/object_info_pinned_0.48.0.json), the older recorded TextGenerate of the Qwen PE v3 fixture, and the 0.41.0
recording (which holds neither class; it is laid over the engine to show its other classes still read the same).
Never contacts ComfyUI.
"""
from __future__ import annotations

import copy
import json

import pytest

from tests.backend.helpers import repository_root
from tests.backend.test_w45_s4_edit_readiness import EDIT_TARGETS, EditEngine, api, ask  # noqa: F401 - shared fixture

FIX = repository_root() / "tests" / "backend" / "fixtures"
QWEN, FLUX = "qwen-image-2.1-edit-pe-v3", "flux3-klein-sd-edit-v1"
FILES = ("unet_name", "clip_name", "vae_name", "lora_name", "ckpt_name", "model_name")


def _load(path):
    return {k: v for k, v in json.loads(path.read_text(encoding="utf-8")).items() if not k.startswith("_")}


REC_048 = _load(FIX / "h3" / "object_info_pinned_0.48.0.json")
REC_041 = _load(FIX / "h3" / "object_info_pinned_0.41.0.json")
REC_PE = _load(FIX / "qwen-image-pe-v3" / "health-object-info.json")


def _recorded(api_, recording, *, version):  # noqa: F811
    """The synthetic edit engine with every class the recording holds replaced by its recorded answer (file lists keep
    the pinned files too, the recordings cut them to the H3 files); every other class stays synthetic."""
    engine = EditEngine(api_, version=version)
    for name, schema in recording.items():
        if name not in engine.info or not isinstance(schema, dict) or "input" not in schema:
            continue
        mine = engine.info[name]["input"]
        new = copy.deepcopy(schema["input"])
        for group in new.values():
            for key in [k for k in group if k in FILES]:
                pinned = (mine.get("required") or {}).get(key)
                if pinned and isinstance(group[key], list) and group[key] and isinstance(group[key][0], list):
                    group[key] = [sorted(set(group[key][0]) | set(pinned[0])), *group[key][1:]]
        engine.info[name] = {**copy.deepcopy(schema), "input": new}
    for target_id in EDIT_TARGETS:  # the synthetic classes leave links out: declare them (a real engine does)
        _module, adapter = api_._edit_family_adapter(target_id)
        for node in adapter(None).load_assets()[1].values():
            schema = engine.info.get(node["class_type"])
            for key, value in node["inputs"].items():
                if isinstance(value, list) and not any(key in g for g in schema["input"].values()):
                    schema["input"].setdefault("required", {})[key] = ["LINK", {}]
    engine.declared_only = True  # every sent input is declared above; a deleted one stays deleted
    return engine


def _tg(engine):
    return engine.info["TextGenerate"]["input"]["required"]


def _rml(engine):
    return engine.info["ReferenceMultiLatent"]["input"]["required"]


def _option(spec, key):
    return next(o for o in spec[1]["options"] if o["key"] == key)


def test_the_recordings_hold_dynamic_combos():
    """What the engines declare: both inputs are dynamic combos in the 0.48.0 recording and TextGenerate's in the older
    PE v3 recording; the 0.41.0 recording has neither class (it is an H3 recording)."""
    assert REC_048["TextGenerate"]["input"]["required"]["sampling_mode"][0] == "COMFY_DYNAMICCOMBO_V3"
    assert REC_048["ReferenceMultiLatent"]["input"]["required"]["resolution"][0] == "COMFY_DYNAMICCOMBO_V3"
    assert REC_PE["TextGenerate"]["input"]["required"]["sampling_mode"][0] == "COMFY_DYNAMICCOMBO_V3"
    assert "TextGenerate" not in REC_041 and "ReferenceMultiLatent" not in REC_041


@pytest.mark.parametrize("target_id", [QWEN, FLUX])
def test_both_targets_are_ready_on_the_recorded_048_engine(api, target_id):  # noqa: F811
    answer = ask(api, target_id, _recorded(api, REC_048, version="0.48.0"))
    assert answer["state"] == "ready_static" and answer["ready"] is True, answer["reason"]
    assert answer["reason"] == "Ready on ComfyUI 0.48.0"
    assert answer["schema_problems"] == []


def test_qwen_is_ready_on_the_older_recorded_textgenerate(api):  # noqa: F811
    answer = ask(api, QWEN, _recorded(api, REC_PE, version="0.45.0"))
    assert answer["ready"] is True, answer["reason"]


@pytest.mark.parametrize("recording,version", [(REC_048, "0.48.0"), (REC_041, "0.41.0")])
@pytest.mark.parametrize("target_id", EDIT_TARGETS)
def test_every_edit_target_reads_each_recording(api, target_id, recording, version):  # noqa: F811
    answer = ask(api, target_id, _recorded(api, recording, version=version))
    assert answer["ready"] is True, (target_id, answer["reason"])


def test_the_older_pe_recording_refuses_flux_for_its_own_reason(api):  # noqa: F811
    """The older PE v3 recording predates FLUX.3 support in CLIPLoader: that, and only that, refuses the FLUX targets."""
    answer = ask(api, FLUX, _recorded(api, REC_PE, version="0.45.0"))
    assert answer["ready"] is False
    assert {(p["problem"], p["class_type"], p["input"]) for p in answer["schema_problems"]} == {("option_removed", "CLIPLoader", "type")}


# ------------------------------------------------------------------------------------------------- fail closed
def _flux_048(api_):  # noqa: F811
    return _recorded(api_, REC_048, version="0.48.0")


def test_a_chosen_option_the_engine_no_longer_offers_refuses(api):  # noqa: F811
    engine = _flux_048(api)
    spec = _rml(engine)["resolution"]
    spec[1]["options"] = [o for o in spec[1]["options"] if o["key"] != "keep resolution"]
    answer = ask(api, FLUX, engine)
    assert answer["ready"] is False
    assert {"problem": "option_removed", "class_type": "ReferenceMultiLatent", "input": "resolution",
            "pinned": "keep resolution"}.items() <= answer["schema_problems"][0].items()
    assert "ReferenceMultiLatent.resolution does not offer 'keep resolution' on the running engine" in answer["reason"]


@pytest.mark.parametrize("broken", [None, "x", [], [{"key": "on"}], [{"inputs": {}}], [{"key": "on", "inputs": []}]])
def test_unreadable_options_refuse(api, broken):  # noqa: F811
    engine = _flux_048(api)
    spec = _tg(engine)["sampling_mode"]
    if broken is None:
        del spec[1]["options"]
    else:
        spec[1]["options"] = broken
    answer = ask(api, FLUX, engine)
    assert answer["ready"] is False
    assert any(p["problem"] == "option_removed" and p["input"] == "sampling_mode" for p in answer["schema_problems"]), answer


def test_a_new_required_input_of_the_chosen_option_refuses(api):  # noqa: F811
    engine = _flux_048(api)
    _option(_tg(engine)["sampling_mode"], "on")["inputs"]["required"]["typical_p"] = ["FLOAT", {"min": 0.0, "max": 1.0}]
    answer = ask(api, QWEN, engine)
    assert answer["ready"] is False
    assert {"problem": "input_required", "class_type": "TextGenerate", "input": "sampling_mode.typical_p"}.items() \
        <= answer["schema_problems"][0].items()
    assert "TextGenerate.sampling_mode.typical_p is required on the running engine; the workflow does not send it" in answer["reason"]


def test_a_new_input_of_another_option_or_an_optional_one_stays_ready(api):  # noqa: F811
    engine = _flux_048(api)
    _option(_tg(engine)["sampling_mode"], "off")["inputs"]["required"] = {"z": ["INT", {}]}
    _option(_tg(engine)["sampling_mode"], "on")["inputs"].setdefault("optional", {})["typical_p"] = ["FLOAT", {}]
    assert ask(api, QWEN, engine)["ready"] is True


def test_a_sent_option_input_the_engine_no_longer_declares_refuses(api):  # noqa: F811
    """ComfyUI builds only the chosen option's inputs and drops any other ``<name>.<input>``: the node would compute
    without the value the workflow sends."""
    engine = _flux_048(api)
    option = _option(_tg(engine)["sampling_mode"], "on")["inputs"]
    option["required"].pop("top_k")
    answer = ask(api, FLUX, engine)
    assert answer["ready"] is False
    assert {"problem": "missing_input", "class_type": "TextGenerate", "input": "sampling_mode.top_k"}.items() \
        <= answer["schema_problems"][0].items()
    assert "TextGenerate.sampling_mode.top_k is not an input of the running engine's node" in answer["reason"]


def test_an_input_of_another_option_refuses(api):  # noqa: F811
    engine = _flux_048(api)
    on = _option(_tg(engine)["sampling_mode"], "on")
    off = _option(_tg(engine)["sampling_mode"], "off")
    on["key"], off["key"] = "sample", "on"  # "on" now has no inputs; the graph still sends sampling_mode.temperature ...
    answer = ask(api, QWEN, engine)
    assert answer["ready"] is False
    assert {p["problem"] for p in answer["schema_problems"]} == {"missing_input"}
    assert "TextGenerate.sampling_mode.temperature is not an input" in answer["reason"]


@pytest.mark.parametrize("name,live,problem", [
    ("temperature", ["STRING", {}], "type_changed"),
    ("top_k", ["INT", {"min": 30, "max": 1000}], "range_narrowed"),
    ("top_p", ["FLOAT", {"min": 0.0, "max": 0.5, "step": 0.01}], "range_narrowed"),
])
def test_a_changed_option_input_refuses(api, name, live, problem):  # noqa: F811
    engine = _flux_048(api)
    _option(_tg(engine)["sampling_mode"], "on")["inputs"]["required"][name] = live
    answer = ask(api, QWEN, engine)
    assert answer["ready"] is False
    found = answer["schema_problems"][0]
    assert found["problem"] == problem and found["input"] == f"sampling_mode.{name}", found


def test_the_enhancer_seed_is_checked_over_the_job_seed_range(api):  # noqa: F811
    """The edit adapters write the job's seed into ``sampling_mode.seed`` (ENHANCER_SEED_POINTER): its whole range."""
    engine = _flux_048(api)
    _option(_tg(engine)["sampling_mode"], "on")["inputs"]["required"]["seed"] = ["INT", {"min": 0, "max": 2 ** 32 - 1}]
    for target_id in (QWEN, FLUX):
        answer = ask(api, target_id, engine)
        assert answer["ready"] is False and answer["schema_problems"][0]["problem"] == "range_narrowed", answer
        assert answer["schema_problems"][0]["input"] == "sampling_mode.seed"


def test_a_dynamic_combo_value_that_is_not_a_key_refuses(api):  # noqa: F811
    """Read from the graph's value: an int sent where the engine holds a dynamic combo is a changed type."""
    readiness = __import__("importlib").import_module(api._image_contract_module().__package__ + ".image_readiness")
    info = {"N": {"input": {"required": {"mode": copy.deepcopy(REC_048["TextGenerate"]["input"]["required"]["sampling_mode"])}}}}
    out = readiness.graph_problems({"1": {"class_type": "N", "inputs": {"mode": 3}}}, info)
    assert out["schema_problems"] == [{"problem": "type_changed", "class_type": "N", "input": "mode", "pinned": "INT",
                                       "live": "COMFY_DYNAMICCOMBO_V3"}]
    out = readiness.graph_problems({"1": {"class_type": "N", "inputs": {"mode": "off"}}}, info)
    assert out["schema_problems"] == []


def test_the_mutation_rows_still_refuse_on_the_048_engine(api):  # noqa: F811
    """The earlier rules keep refusing next to the dynamic reading."""
    engine = _flux_048(api)
    engine.info["KSampler"]["input"]["required"].pop("cfg")
    answer = ask(api, FLUX, engine)
    assert answer["ready"] is False and "KSampler.cfg is not an input" in answer["reason"]
