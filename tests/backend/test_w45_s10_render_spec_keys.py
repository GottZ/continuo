"""Lane w45-s10 item 1: every whole-shape refusal of the Krea 2 render_spec names the keys; never contacts ComfyUI.

Seen in the 1.1.2 agent probe: seven continuo_image_submit calls answered ``render_spec shape invalid`` and named no
key, so the agent could not learn what to change (it sent denoise, model, text_encoder and vae and no files).
"""
from __future__ import annotations

import importlib.util

import pytest

from tests.backend.helpers import repository_root

ROOT = repository_root()


def _module():
    spec = importlib.util.spec_from_file_location("w45_s10_krea2_render_spec", ROOT / "backend/film-suite/dashboard/generation/krea2_render_spec.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


M = _module()


def _refusal(value):
    with pytest.raises(ValueError) as caught:
        M.validate_spec(value, check_files=False)
    return str(caught.value)


def test_a_v2_spec_shaped_like_the_probe_names_missing_and_unexpected_keys_and_the_schema():
    probe = {k: v for k, v in M.default_spec_v2(7, 1024, 1024).items() if k != "files"}
    probe.update(denoise=1.0, model="krea2_turbo.safetensors", text_encoder="qwen.safetensors", vae="vae.safetensors")
    message = _refusal(probe)
    assert "missing files" in message, message
    assert "unexpected denoise, model, text_encoder, vae" in message, message
    assert "studio.krea2-render-spec/2" in message, message
    assert len(message) <= 200, message


def test_a_v1_spec_with_an_extra_key_names_it_and_the_v1_schema():
    message = _refusal({**M.default_spec(7, 1024, 1024), "denoise": 1.0})
    assert "unexpected denoise" in message and "studio.krea2-render-spec/1" in message, message


def test_a_v1_spec_missing_keys_names_them():
    spec = M.default_spec(7, 1024, 1024)
    del spec["loras"], spec["negative"]
    message = _refusal(spec)
    assert "missing loras, negative" in message, message


def test_an_unknown_schema_names_the_two_schemas():
    message = _refusal({**M.default_spec(7, 1024, 1024), "schema": "krea2"})
    assert "studio.krea2-render-spec/1" in message and "studio.krea2-render-spec/2" in message, message


def test_files_name_the_roles_expected():
    spec = M.default_spec_v2(7, 1024, 1024)
    spec["files"] = {"model": "x.safetensors", "vae": "qwen_image_vae.safetensors"}
    message = _refusal(spec)
    assert "render_spec.files" in message and "missing diffusion_model, text_encoder" in message and "unexpected model" in message, message


def test_a_lora_entry_names_its_keys():
    spec = M.default_spec_v2(7, 1024, 1024)
    spec["loras"] = [{"name": "a.safetensors", "weight": 1}]
    message = _refusal(spec)
    assert "loras[0]" in message and "missing file, strength" in message and "unexpected name, weight" in message, message


def test_long_or_many_unexpected_keys_stay_one_bounded_line():
    spec = {**M.default_spec_v2(7, 1024, 1024), **{("k" * 90) + str(n): n for n in range(30)}}
    message = _refusal(spec)
    assert len(message) <= 200 and "\n" not in message and "more" in message, message


def test_a_valid_spec_still_validates():
    assert M.validate_spec(M.default_spec_v2(7, 1024, 1024), check_files=False)["schema"] == M.SCHEMA_V2
    assert M.validate_spec(M.default_spec(7, 1024, 1024), check_files=False)["schema"] == M.SCHEMA


# --- the sweep: agent-reachable whole-request refusals that named no field (continuo_image_mask, continuo_image_edit box)
def _load(name):
    spec = importlib.util.spec_from_file_location("w45_s10_" + name, ROOT / f"backend/film-suite/dashboard/generation/{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("request_, field", [
    ({"mode": "lasso"}, "mode"),
    ({"mode": "points", "threshold": 2}, "threshold"),
    ({"mode": "points", "refine_iterations": 9}, "refine_iterations"),
    ({"mode": "points", "points": []}, "points"),
    ({"mode": "points", "points": [{"x": 500, "y": 1, "label": 1}]}, "points[0]"),
    ({"mode": "points", "points": [{"x": 5, "y": 1, "label": 0}]}, "label 1"),
    ({"mode": "box", "box": [0, 0, 2]}, "[x, y, w, h]"),
    ({"mode": "box", "box": [0, 0, 400, 2]}, "64 x 48"),
    ({"mode": "text", "text": ""}, "text"),
])
def test_every_mask_refusal_names_its_field_and_form(request_, field):
    masks = _load("image_mask_jobs")
    with pytest.raises(masks.MaskJobError) as caught:
        masks.normalize(request_, 64, 48)
    assert caught.value.message != "Mask request is invalid" and field in caught.value.message, caught.value.message


def test_a_box_that_is_not_an_object_names_the_keys():
    boxes = _load("image_box")
    with pytest.raises(boxes.BoxError) as caught:
        boxes.normalize_boxes(["harbour"])
    # Changed on purpose by w45-s11 item 4 (the page shows ``message``, use-image-box.js:209), at least as strict: the
    # keys are named in ``hint`` (the agent's field in the same answer); the message names the box.
    named = caught.value.message + " | " + (caught.value.hint or "")
    assert "bbox" in named and "intent" in named and "Box 1" in caught.value.message, named


@pytest.mark.parametrize("version", [1, 2])
def test_submit_may_omit_turbo_avoid_but_keeps_the_canonical_record(version):
    from tests.backend.helpers import load_repository_plugin_api

    req = load_repository_plugin_api().ImageProducerSubmitRequest
    original = M.default_spec_v2(7, 1024, 1024) if version == 2 else M.default_spec(7, 1024, 1024)
    wire = {key: value for key, value in original.items() if key != "negative"}
    common = {"schema": "studio.image-producer-operation/1", "kind": "image_producer_submit",
              "owner_scope": "film_owner:scratch", "operation_id": "imgop_" + "1" * 32,
              "prompt": "A paper boat", "seed": 7, "width": 1024, "height": 1024}
    assert req.model_validate({**common, "render_spec": wire}).render_spec == original
    assert req.model_validate({**common, "render_spec": original}).render_spec == original
    assert "negative" not in wire
    for bad in ({**wire, "profile": "raw"}, {**wire, "negative": "lettering"}):
        with pytest.raises(ValueError, match="render_spec.*negative"):
            req.model_validate({**common, "render_spec": bad})
