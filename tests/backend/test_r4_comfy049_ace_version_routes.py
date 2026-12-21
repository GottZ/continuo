"""ACE Music Flash under --use-ck-attention through the routes and agent tools: refused on every ComfyUI version.

The fake engine of tests/backend/test_ace129_routes.py answers /system_stats with the start flags and a ComfyUI
version; this file sets both. With Kitchen attention every version refuses before anything is queued, 0.49.0 included
(there the model runs, but the song loses its sung words: the artist's listening test, correlation 0.70 against the
standard start). The standard start on 0.49.0 queues and finishes the take. The target list reads the same
/system_stats answer through the engine client, which is replaced here. Offline: nothing contacts ComfyUI.
"""
from __future__ import annotations

import json
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.test_ace129_routes import ARGV, CKPT, TARGET, _gen, _takes, api, env  # noqa: F401 - shared fixtures

KITCHEN = ARGV + ["--use-ck-attention"]
MESSAGE = ("The engine runs with --use-ck-attention. Comfy Kitchen attention breaks ACE Music Flash: on ComfyUI before "
           "0.49.0 it stops at the sampler; from 0.49.0 the song loses its sung words")


def _answer(argv, version):
    system = {"argv": list(argv)}
    if version is not None:
        system["comfyui_version"] = version
    return {"system": system}


def _engine(env_, version, argv=KITCHEN):  # noqa: F811
    env_.engine.argv = list(argv)

    def system_stats():
        env_.engine.calls.append("system_stats")
        return _answer(env_.engine.argv, version)

    env_.engine.system_stats = system_stats


def test_kitchen_on_049_is_refused_before_the_queue(env):  # noqa: F811
    _engine(env, "0.49.0")
    out = _gen(env, {"lyrics": "[Verse]\nRiver stones are cold\n", "max_length": 6.0, "seed": 42177})
    assert not out["ok"] and out["data"]["error"]["code"] == "engine_flag_incompatible", out
    assert out["data"]["error"]["message"] == MESSAGE
    assert "submit" not in env.engine.calls and "queue" not in env.engine.calls and _takes(env) == []


@pytest.mark.parametrize("stages", ["notes", "song"])
def test_kitchen_on_049_refuses_every_stage(env, stages):  # noqa: F811
    _engine(env, "0.49.0")
    out = _gen(env, {"max_length": 4.0, "stages": stages})
    assert not out["ok"] and out["data"]["error"]["code"] == "engine_flag_incompatible", out
    assert "submit" not in env.engine.calls and "queue" not in env.engine.calls and _takes(env) == []


@pytest.mark.parametrize("version", ["0.48.0", "0.48.2", "0.49.1", "0.50.0", "1.0.0", None, "unknown"])
def test_kitchen_is_refused_before_the_queue_on_any_version(env, version):  # noqa: F811
    _engine(env, version)
    out = _gen(env, {"max_length": 4.0})
    assert not out["ok"] and out["data"]["error"]["code"] == "engine_flag_incompatible", out
    assert out["data"]["error"]["message"] == MESSAGE
    assert "submit" not in env.engine.calls and "queue" not in env.engine.calls and _takes(env) == []


def test_the_standard_start_on_049_queues_and_finishes_the_take(env):  # noqa: F811
    _engine(env, "0.49.0", ARGV)
    out = _gen(env, {"lyrics": "[Verse]\nRiver stones are cold\n", "max_length": 6.0, "seed": 42177})
    assert out["ok"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "ready", (take["code"], take["error"])
    assert "submit" in env.engine.calls


def test_a_kitchen_restart_on_049_while_the_take_waits_stops_it_before_the_prompt(env):  # noqa: F811
    _engine(env, "0.49.0", ARGV)
    original = env.engine.queue

    def restart_then_idle():
        _engine(env, "0.49.0")
        return original()

    env.engine.queue = restart_then_idle
    out = _gen(env, {"max_length": 4.0})
    assert out["ok"], out
    env.settle()
    take = _takes(env)[0]
    assert take["state"] == "failed" and take["code"] == "engine_flag_incompatible", take
    assert "submit" not in env.engine.calls


@pytest.mark.parametrize("argv,version,ready", [(KITCHEN, "0.49.0", False), (KITCHEN, "0.48.0", False), (KITCHEN, None, False),
                                                (ARGV, "0.49.0", True)])
def test_the_target_list_refuses_kitchen_on_every_version(env, argv, version, ready):  # noqa: F811
    info = json.loads((Path(__file__).parent / "fixtures" / "ace129_object_info.json").read_text(encoding="utf-8"))["classes"]

    async def facts(_manifests):
        return info, {"checkpoints": [CKPT]}

    class Client:
        async def system_stats(self):
            return _answer(argv, version)

    with mock.patch.object(env.api, "_music_gen_engine_facts", side_effect=facts), \
            mock.patch.object(env.api._comfy_client_module, "ComfyUIClient", Client):
        targets = {t["id"]: t for t in env.call("continuo_music_gen_targets")["data"]["targets"]}
    health = targets[TARGET]["health"]
    assert health["ready"] is ready, health
    if not ready:
        assert health["reasons"] == [MESSAGE], health
