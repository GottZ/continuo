"""A poll or cancel of a project take without expected_project_id names the missing field.

A cancel of a running project take without
expected_project_id and was answered "Generation job belongs to a different project context"
(project_scope_mismatch): the take kept running and the text named no reason the caller could see. The refusal
stays a refusal (nothing is cancelled); it now says that expected_project_id is missing (expected_project_id_missing).
A wrong project id stays project_scope_mismatch; a scratch take (no project) keeps its old call shape.
"""
from __future__ import annotations

import asyncio

from tests.backend.test_r4_loop_video import engine, submit  # noqa: F401
from tests.backend.test_r4_place_jobs_real import real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401

OTHER = "prj_" + "e" * 32


def _status(env, job):
    return asyncio.run(env.api.poll(env.api.PollRequest(id=job, expected_project_id=env.ref["project_id"])))["details"]["status"]


def _check(env, job):
    api = env.api
    before = _status(env, job)
    for name, call in (("cancel", lambda **f: api.cancel(api.CancelRequest(id=job, **f))),
                       ("poll", lambda **f: api.poll(api.PollRequest(id=job, **f)))):
        missing = asyncio.run(call())
        assert missing.get("reason_code") == "expected_project_id_missing", (name, missing)
        assert "expected_project_id is missing" in missing["error"], (name, missing)
        wrong = asyncio.run(call(expected_project_id=OTHER))
        assert wrong.get("reason_code") == "project_scope_mismatch", (name, wrong)
    assert _status(env, job) == before, "a refused cancel cancels nothing"
    return before


def test_a_sent_and_a_waiting_project_take_name_the_missing_field(real, engine):
    env = real.env
    sent = submit(env, "scope-1")["details"]["id"]
    prompt = env.api._read_ledger_row(sent).provider_job_id
    assert prompt, "the first take is sent to the engine (ledger path)"
    engine.fake.queue_result = {"queue_running": [(1, prompt, {}, {"studio": {}}, [])], "queue_pending": []}
    waiting = submit(env, "scope-2")["details"]["id"]
    assert _status(env, waiting) == "waiting", "the second take waits in the line (line path)"
    assert _check(env, sent) == "running"
    assert _check(env, waiting) == "waiting"
