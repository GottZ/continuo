"""A Video submit through the Hermes tool path that omits the sampling values its
target declares (steps, sampler_name, scheduler) gets the same defaults the Video page sends (sampling-controls.js
samplingArgs: the target's catalog controls, values[].default of continuo_controls), and the answer names each filled
value. One source: the target's catalog record (_generation_registry.catalog()). A caller's own value is never changed;
a key the target does not take is still refused by name; without omissions nothing differs (no defaults in the answer,
the same stored request); with omissions the stored request holds the filled values and a replay answers the same job.

Real /submit route, real ledger and line, the agent tool handler (continuo_video_submit) as Hermes calls it, a fake
local engine (test_r4_loop_video.engine): nothing reaches ComfyUI.
"""
from __future__ import annotations

import json

import pytest

from tests.backend.test_r4_loop_video import engine as loop_engine  # noqa: F401
from tests.backend.test_r4_place_jobs_real import real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401

FRAMES = "minimax-h3-frames-v1"
BASE = {"prompt": "a quiet harbour at dusk", "duration_seconds": 5, "seed": 7, "aspect_ratio": "16:9 (Widescreen)", "megapixels": 0.5}
CATALOG = {"steps": 12, "sampler_name": "er_sde", "scheduler": "beta"}


@pytest.fixture
def engine(real, loop_engine):
    """The loop's fake engine; the Frames target's own static health answers ready (no engine is asked)."""
    from unittest import mock
    api = real.env.api
    base = loop_engine.health

    async def static_health(*, client, manifest, graph):
        return api.generation.StaticHealth(provider_id="comfyui-local", target_id=manifest.get("id"), state=base.state,
                                           checks=dict(base.checks), inference_tested=False)
    with mock.patch.object(api, "_comfy_static_health", static_health):
        yield loop_engine


def _tool(env, crid, args, target_id=FRAMES, ok=True):
    out = env.call("continuo_video_submit", schema="studio.generation-request/1", provider_id="comfyui-local", target_id=target_id,
                   args=args, client_request_id=crid, project_id=env.ref["project_id"], project_ref=env.ref,
                   requested_basename=crid + ".mp4")  # an exact replay of a rule-named take is refused (pre-existing)
    assert out["ok"] is ok, json.dumps(out)[:2000]
    return out["data"]


def _row(env, job_id):
    row = env.api._read_ledger_row(job_id)
    return json.loads(row.request_json), row.request_hash


def _catalog_defaults(env, target_id):
    """What the page reads: continuo_controls values[].default of the target's sampling controls."""
    out = env.call("continuo_controls", page="video", target_id=target_id)
    assert out["ok"], out
    return {v["key"]: v["default"] for v in out["data"]["values"] if v["key"] in CATALOG and v["target_id"] == target_id}


def test_the_catalog_record_is_what_the_page_reads(real):
    assert _catalog_defaults(real.env, FRAMES) == CATALOG


def test_a_frames_submit_without_sampling_values_gets_the_catalog_defaults_and_names_them(real, engine):
    env = real.env
    out = _tool(env, "sf-b-1", dict(BASE))
    assert out["details"]["status"] == "queued", out
    assert out["defaults"] == CATALOG
    assert out["defaults_note"] == "Not set by the caller; the catalog default was used: steps 12, sampler_name er_sde, scheduler beta."
    stored, identity = _row(env, out["details"]["id"])
    assert stored["args"] == {**BASE, **CATALOG}, "the stored request holds the filled values"

    replay = _tool(env, "sf-b-1", dict(BASE))
    assert replay["details"]["id"] == out["details"]["id"] and replay["defaults"] == CATALOG, "a replay answers the same job"
    explicit = _tool(env, "sf-b-1", {**BASE, **CATALOG})
    assert explicit["details"]["id"] == out["details"]["id"] and "defaults" not in explicit, "the same request, sent whole"
    assert _row(env, out["details"]["id"]) == (stored, identity)


def test_a_callers_own_value_is_never_changed_and_only_the_missing_ones_are_named(real, engine):
    env = real.env
    out = _tool(env, "sf-b-2", {**BASE, "steps": 20})
    assert out["defaults"] == {"sampler_name": "er_sde", "scheduler": "beta"}, out
    assert _row(env, out["details"]["id"])[0]["args"]["steps"] == 20
    assert out["defaults_note"] == "Not set by the caller; the catalog default was used: sampler_name er_sde, scheduler beta."


def test_without_omissions_the_answer_names_no_default(real, engine):
    env = real.env
    out = _tool(env, "sf-b-3", {**BASE, "steps": 8, "sampler_name": "euler", "scheduler": "simple"})
    assert "defaults" not in out and "defaults_note" not in out, out
    assert _row(env, out["details"]["id"])[0]["args"] == {**BASE, "steps": 8, "sampler_name": "euler", "scheduler": "simple"}


def test_a_key_the_target_does_not_take_is_still_refused_by_name(real, engine):
    env = real.env
    out = _tool(env, "sf-b-4", {**BASE, "cfg": 3.5}, ok=False)
    assert out["reason_text"] == "args contain an unknown field: cfg" and "id" not in (out.get("details") or {}), out


def test_the_continuation_targets_fill_from_their_own_record(real):
    """Extend declares other defaults (steps 20, res_multistep, simple): the record of THAT target is read."""
    env = real.env
    request = env.api.SubmitRequest(schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-extend-mctx-v1",
                                    args={"prompt": "on", "duration_seconds": 3, "seed": 1, "source": "x.mp4"}, client_request_id="sf-b-5")
    filled_request, filled = env.api._submit_sampling_defaults(request)
    assert filled == _catalog_defaults(env, "minimax-h3-extend-mctx-v1") == {"steps": 20, "sampler_name": "res_multistep", "scheduler": "simple"}
    assert filled_request.args == {**request.args, **filled} and request.args.get("steps") is None, "the caller's object is not changed"
    t2v = env.api.SubmitRequest(schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
                                args={"prompt": "on"}, client_request_id="sf-b-6")
    assert env.api._submit_sampling_defaults(t2v) == (t2v, {}), "a target that declares no sampling control gets none"


@pytest.mark.parametrize("tool", ["continuo_video_submit"])
def test_the_tool_text_states_what_is_filled(tool):
    from tests.backend.test_agent_route_tools import load_tools
    text = next(row[3] for row in load_tools().ROUTE_TOOLS if row[0] == tool)
    assert ("steps, sampler_name and scheduler a target declares and the request omits are filled with the target's catalog "
            "default (continuo_controls values[].default, as the page sends them); the answer names them in defaults and "
            "defaults_note; a value sent is kept") in text
