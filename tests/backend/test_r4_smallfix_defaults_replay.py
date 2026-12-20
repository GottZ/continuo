"""Filled sampling defaults: B1 replay, B2 refusal, and the for_place path.

B1: a replay of a request id is answered from what was stored for that id: the omitted sampling values are the stored
ones, whatever the catalog says today; a different body under the same id still conflicts and the answer names what
differs. B2: a refused submit names only the refusal (no defaults, no "the catalog default was used"). for_place: a take
made for a place with omitted sampling values gets them filled and named like any other submit.
"""
from __future__ import annotations

import copy
from unittest import mock

from tests.backend.test_r4_loop_video import _place, submit  # noqa: F401
from tests.backend.test_r4_place_jobs_real import real  # noqa: F401
from tests.backend.test_r4_place_route import _read, api, env, media  # noqa: F401
from tests.backend.test_r4_smallfix_defaults import BASE, CATALOG, FRAMES, _row, _tool, engine  # noqa: F401
from tests.backend.test_r4_loop_video import engine as loop_engine  # noqa: F401

STORED_NOTE = "Not set by the caller; the value stored for this request id was used: steps 12, sampler_name er_sde, scheduler beta."


def _changed_catalog(api, target, key, value):
    original = api._generation_registry.catalog

    def catalog():
        out = copy.deepcopy(original())
        for provider in out.get("providers", []):
            for entry in provider.get("targets", []):
                if entry.get("id") == target:
                    for control in entry.get("controls") or []:
                        if control.get("id") == key:
                            control["default"] = value
        return out
    return mock.patch.object(api._generation_registry, "catalog", catalog)


def test_a_replay_after_the_catalog_default_changed_answers_the_stored_job(real, engine):
    env = real.env
    first = _tool(env, "sf-b1-1", dict(BASE))
    stored = _row(env, first["details"]["id"])
    with _changed_catalog(env.api, FRAMES, "steps", 16):
        assert env.api._submit_sampling_defaults(env.api.SubmitRequest(
            schema="studio.generation-request/1", provider_id="comfyui-local", target_id=FRAMES, args=dict(BASE),
            client_request_id="sf-b1-new"))[1]["steps"] == 16, "a new id gets today's catalog default"
        replay = _tool(env, "sf-b1-1", dict(BASE))
    assert replay["details"]["id"] == first["details"]["id"], replay
    assert replay["defaults"] == CATALOG and replay["defaults_note"] == STORED_NOTE
    assert replay.get("reason_code") is None and _row(env, first["details"]["id"]) == stored, "nothing new was stored"


def test_a_different_body_under_the_same_id_conflicts_and_names_what_differs(real, engine):
    env = real.env
    _tool(env, "sf-b1-2", dict(BASE))
    other = _tool(env, "sf-b1-2", {**BASE, "prompt": "another harbour", "steps": 30}, ok=False)
    assert other["reason_code"] == "request_id_conflict", other
    assert other["differs"] == ["args.prompt", "args.steps"], other
    assert "defaults" not in other and "defaults_note" not in other, "a refusal names only the refusal"


def test_a_refused_submit_names_only_the_refusal(real, engine):
    env = real.env
    for crid, args in (("sf-b2-1", {**BASE, "cfg": 3.5}), ("sf-b2-2", {**BASE, "steps": None})):
        out = _tool(env, crid, args, ok=False)
        assert out.get("reason_code") or out.get("error"), out
        assert "defaults" not in out and "defaults_note" not in out, out
        assert "catalog default" not in str(out), out


def test_a_take_for_a_place_without_sampling_values_gets_and_names_them(real, engine):
    env, p = real.env, real.p
    out = submit(env, "sf-place-1", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]), args=dict(BASE), target_id=FRAMES)
    assert out["details"]["status"] in ("queued", "waiting") and out["place"]["job"]["job_id"] == out["details"]["id"], out
    assert out["defaults"] == CATALOG, out
    assert out["defaults_note"] == "Not set by the caller; the catalog default was used: steps 12, sampler_name er_sde, scheduler beta."
    assert {key: _row(env, out["details"]["id"])[0]["args"][key] for key in CATALOG} == CATALOG


def _catalog_with(api, providers):
    return mock.patch.object(api._generation_registry, "catalog", lambda: {"providers": providers})


def _frames_request(api, **args):
    return api.SubmitRequest(schema="studio.generation-request/1", provider_id="comfyui-local", target_id=FRAMES,
                             args={**BASE, **args}, client_request_id="sf-unit")


def test_the_defaults_come_from_the_requests_own_provider(real):
    """Another provider listing a target of the same id never supplies the defaults."""
    api = real.env.api
    controls = lambda steps: [{"id": "steps", "default": steps}, {"id": "sampler_name", "default": "er_sde"},  # noqa: E731
                              {"id": "scheduler", "default": "beta"}]
    providers = [{"id": "another-provider", "targets": [{"id": FRAMES, "controls": controls(99)}]},
                 {"id": "comfyui-local", "targets": [{"id": FRAMES, "controls": controls(12)}]}]
    with _catalog_with(api, providers):
        assert api._submit_sampling_defaults(_frames_request(api))[1] == CATALOG


def test_a_control_without_a_default_is_never_filled(real):
    """A declared control whose catalog default is None stays omitted (and is refused as before)."""
    api = real.env.api
    providers = [{"id": "comfyui-local", "targets": [{"id": FRAMES, "controls": [
        {"id": "steps", "default": None}, {"id": "sampler_name", "default": "er_sde"}, {"id": "scheduler", "default": "beta"}]}]}]
    with _catalog_with(api, providers):
        request, filled = api._submit_sampling_defaults(_frames_request(api))
    assert filled == {"sampler_name": "er_sde", "scheduler": "beta"} and "steps" not in request.args
