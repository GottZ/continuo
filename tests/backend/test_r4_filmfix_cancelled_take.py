"""A take whose ComfyUI prompt was interrupted is cancelled, not failed.

ComfyUI does not write status_str "interrupted": an interrupted prompt is status_str "error", completed false, and its
messages end with ["execution_interrupted", {...}] and hold no "execution_error". The histories below are two
recorded on ComfyUI 0.48.0 (prompt ids replaced by the fake engine's). Before the fix both polls answered
failed execution_failed and the place job became refused job_failed. An execution error stays failed.
"""
from __future__ import annotations

import asyncio
import copy

import pytest

from tests.backend.helpers import load_repository_plugin_api
from tests.backend.test_r4_loop_video import _place, engine, submit  # noqa: F401
from tests.backend.test_r4_place_jobs_real import _jobs, real  # noqa: F401
from tests.backend.test_r4_place_route import _read, api, env, media  # noqa: F401

INTERRUPTED_WHILE_SAMPLING = {"status_str": "error", "completed": False, "messages": [
    ["execution_start", {"prompt_id": "9679351f-58f3-4c83-b9fa-54c1b0699b90", "timestamp": 1797351855673}],
    ["execution_cached", {"nodes": ["1", "11", "12", "13", "2", "3", "4", "5", "6", "8"],
                          "prompt_id": "9679351f-58f3-4c83-b9fa-54c1b0699b90", "timestamp": 1797351855675}],
    ["execution_interrupted", {"prompt_id": "9679351f-58f3-4c83-b9fa-54c1b0699b90", "node_id": "14",
                               "node_type": "SamplerCustomAdvanced", "executed": ["10", "9"], "timestamp": 1797351855773}]]}
INTERRUPTED_WHILE_DECODING = {"status_str": "error", "completed": False, "messages": [
    ["execution_start", {"prompt_id": "21690320-26bd-4248-aef1-2ba794f46744", "timestamp": 1797351892404}],
    ["execution_cached", {"nodes": ["1", "11", "12", "13", "2", "3", "4", "5", "6", "8"],
                          "prompt_id": "21690320-26bd-4248-aef1-2ba794f46744", "timestamp": 1797351892405}],
    ["execution_interrupted", {"prompt_id": "21690320-26bd-4248-aef1-2ba794f46744", "node_id": "15", "node_type": "VAEDecode",
                               "executed": ["10", "14", "9"], "timestamp": 1797351910565}]]}
# The execution_error shape ComfyUI writes (tests/backend/test_w24_rest_img046.py OOM_ENTRY, generation/comfy_failure.py).
EXECUTION_ERROR = {"status_str": "error", "completed": False, "messages": [
    ["execution_start", {"prompt_id": "p"}],
    ["execution_error", {"node_id": "8", "node_type": "VAEDecode", "exception_type": "RuntimeError", "exception_message": "bad shape"}]]}


def _provider():
    return load_repository_plugin_api()._comfy_provider_module


class _Client:
    def __init__(self, prompt_id, status):
        self.prompt_id, self.status = prompt_id, status

    async def history(self, prompt_id):
        return {self.prompt_id: {"status": copy.deepcopy(self.status), "outputs": {}}}

    async def queue(self):
        return {"queue_running": [], "queue_pending": []}


@pytest.mark.parametrize("status, expected", [
    (INTERRUPTED_WHILE_SAMPLING, ("cancelled", "cancelled")),
    (INTERRUPTED_WHILE_DECODING, ("cancelled", "cancelled")),
    (EXECUTION_ERROR, ("failed", "execution_failed")),
    ({"status_str": "error", "completed": False, "messages": EXECUTION_ERROR["messages"] + INTERRUPTED_WHILE_SAMPLING["messages"][2:]},
     ("failed", "execution_failed")),  # an error is never read as a cancel
    ({"status_str": "error", "completed": False}, ("failed", "execution_failed")),  # no messages: no proof of a cancel
    ({"status_str": "interrupted", "completed": True}, ("cancelled", "cancelled")),
])
def test_the_poll_reads_an_interrupt_from_the_history_messages(status, expected):
    provider = _provider()
    outcome = asyncio.run(provider.comfy_poll_v4(client=_Client("p-1", status), provider_job_id="p-1", manifest={}))
    assert (outcome.status, outcome.reason_code) == expected


@pytest.mark.parametrize("status, expected", [(INTERRUPTED_WHILE_SAMPLING, "cancelled"), (INTERRUPTED_WHILE_DECODING, "cancelled"),
                                              (EXECUTION_ERROR, "failed")])
def test_the_contract_3_poll_reads_the_interrupt_too(status, expected):
    """The older row contract (comfy_poll on the job store) reads the same history the same way."""
    import tests.backend.test_comfyui_provider as provider_tests
    cls = provider_tests.ComfyLifecycleTests
    cls.setUpClass()
    case = cls("test_poll_interrupted_maps_cancelled")
    try:
        case.setUp()
        record = case._submit()
        case.client.history_result = {record.provider_job_id: {"outputs": {}, "status": copy.deepcopy(status)}}
        polled = case._poll(record.studio_job_id)
        assert polled.state == expected, (polled.state, polled.reason_code)
    finally:
        case.doCleanups()
        cls.tearDownClass()


@pytest.mark.parametrize("recorded", [INTERRUPTED_WHILE_SAMPLING, INTERRUPTED_WHILE_DECODING], ids=["sampling", "decoding"])
def test_an_interrupted_take_for_a_place_is_refused_job_cancelled(real, engine, recorded):
    env, p = real.env, real.p
    revision = _read(env)[0]
    out = submit(env, "cancel-1", for_place=_place(env, revision, p.clips["B"]["id"]))
    job = out["details"]["id"]
    assert out["place"]["job"]["status"] == "pending", out
    prompt = env.api._read_ledger_row(job).provider_job_id
    engine.fake.history_result[prompt] = {"status": copy.deepcopy(recorded), "outputs": {}}
    polled = asyncio.run(env.api.poll(env.api.PollRequest(id=job, expected_project_id=env.ref["project_id"])))
    assert polled["details"]["status"] == "cancelled", polled
    entry = _jobs(env)[job]
    assert entry["status"] == "refused" and entry["result"] is None, entry
    assert entry["refused"]["code"] == "job_cancelled", entry
    assert "cancelled" in entry["refused"]["message"], entry
    assert _read(env)[0] == revision, "a cancelled take is never attached"


def test_a_take_with_an_execution_error_stays_job_failed(real, engine):
    env, p = real.env, real.p
    revision = _read(env)[0]
    job = submit(env, "error-1", for_place=_place(env, revision, p.clips["B"]["id"]))["details"]["id"]
    prompt = env.api._read_ledger_row(job).provider_job_id
    engine.fake.history_result[prompt] = {"status": copy.deepcopy(EXECUTION_ERROR), "outputs": {}}
    polled = asyncio.run(env.api.poll(env.api.PollRequest(id=job, expected_project_id=env.ref["project_id"])))
    assert polled["details"]["status"] == "failed", polled
    assert _jobs(env)[job]["refused"]["code"] == "job_failed"
