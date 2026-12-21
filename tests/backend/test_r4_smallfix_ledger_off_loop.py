"""No image ledger work on the event loop.

The backend routes run inside Hermes' gateway process, on Hermes' own asyncio loop: a synchronous SQLite read or a row
decode inside an async route stops every other request (chat included) for that long. The store's entry points are
instrumented (every ledger connection, every row decode, every set-aside judgement) and each call records whether its
thread is running an event loop. Through the agent tools, as Hermes calls them:

* /jobs/list, own scope and another scope, with a queued job (reconcile: the coordinator polls and writes) and a
  ready job (collection: the collector reads it), the set-aside job and published pictures;
* /media/feed (its picture window and its bin counts); /jobs/dismiss (it lists the scope's jobs first);
* every agent tool that takes an image job id (test_r4_smallfix_scope.CALLS), own scope and another scope, with the
  set-aside job, and own scope with a published picture.

None of them may touch the ledger on a loop thread. Answers are checked by the existing route tests (same content,
same order).
"""
from __future__ import annotations

import json
import asyncio
import importlib
import secrets
import traceback
from unittest import mock

import pytest

from tests.backend.test_r4_smallfix_unreadable_routes import unreadable  # noqa: F401
from tests.backend.test_r4_place_jobs_real import pictures, real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401
from tests.backend.test_r4_smallfix_scope import CALLS, SCRATCH

_HANDLERS: dict = {}


def _call(u, tool, args):
    """The agent tool as Hermes calls it (handlers_for) on THIS test's plugin api (the scope test module caches its
    handlers for its own api; a shared cache would call another module's api)."""
    from tests.backend.test_agent_route_tools import load_tools
    handlers = _HANDLERS.get(id(u.api))
    if handlers is None:
        handlers = _HANDLERS[id(u.api)] = load_tools().handlers_for(u.api)
    return json.loads(asyncio.run(handlers[tool](args)))


def _on_loop() -> bool:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return False
    return True


class LoopWatch:
    """Every ledger connection, row decode and set-aside judgement made on a thread that runs an event loop."""

    def __init__(self, store_type):
        self.store_type, self.on_loop, self.calls = store_type, [], 0

    def _record(self, what):
        self.calls += 1
        if _on_loop():
            frames = [f"{f.filename.replace(chr(92), '/').rsplit('/', 1)[-1]}:{f.lineno}:{f.name}"
                      for f in traceback.extract_stack()[:-3] if "dashboard" in f.filename.replace("\\", "/")]
            self.on_loop.append((what, tuple(frames[-3:])))

    def __enter__(self):
        cls = self.store_type
        connect = cls._connect
        decode = cls.__dict__["_decode_job_row"].__func__
        judge = cls.__dict__["_set_aside_code"].__func__

        def watched_connect(store):
            self._record("connect")
            return connect(store)

        def watched_decode(row):
            self._record("decode")
            return decode(row)

        def watched_judge(row):
            self._record("set-aside")
            return judge(row)

        self.patches = [mock.patch.object(cls, "_connect", watched_connect),
                        mock.patch.object(cls, "_decode_job_row", staticmethod(watched_decode)),
                        mock.patch.object(cls, "_set_aside_code", staticmethod(watched_judge))]
        for patch in self.patches:
            patch.start()
        return self

    def __exit__(self, *exc):
        for patch in reversed(self.patches):
            patch.stop()


def _handoff(u, scope=None):
    return u.api._image_operations_handoff(u.api._image_producer_root(scope or u.scope), scope or u.scope)


class _Adapter:
    """The provider as the coordinator sees it: prompt-1 is running now (the reconcile writes it), prompt-2 cannot be
    asked (the ready job is then collected without a descriptor: the collector reads it and refuses)."""

    def __init__(self):
        self.polled = []

    async def poll(self, prompt_id, **_kwargs):
        self.polled.append(prompt_id)
        return {"kind": "running"} if prompt_id == "sffix2-prompt-1" else {"kind": "transport_error"}


@pytest.fixture
def busy(unreadable):
    """The set-aside fixture plus a queued job with a provider prompt and a ready one, both of the project's scope."""
    u = unreadable
    handoff = _handoff(u)
    jobs, states = handoff.producer_jobs(), handoff.image_states()
    contract = importlib.import_module(type(jobs).__module__.rsplit(".", 1)[0] + ".image_contract")
    working = states.ensure_working_context("imgop_" + secrets.token_hex(16))
    claim = states.load_current_owner(working["context_id"], working["work_id"], "draft", None)
    basis = {k: claim[k] for k in ("context_id", "work_id", "basis_kind", "revision_id", "draft_generation", "basis_content_sha256")}
    policy = {"mode": "current", "owner_token": claim["owner_token"], "expected_revision": claim["expected_revision"]}
    made = {}
    for n in (1, 2):
        job, _ = jobs.accept(f"sffix2-{n}", contract.build_snapshot(f"sffix2 {n}", n, 16, 16, basis, policy), f"sffix2-{n}")
        job_id = job["image_producer_job_id"]
        jobs.mark_submitting(job_id)
        jobs.record_submission_attempt(job_id)
        jobs.bind_provider_prompt(job_id, f"sffix2-prompt-{n}")
        if n == 2:
            jobs.transition(job_id, "running")
            jobs.transition(job_id, "ready")
        made[n] = job_id
    coordinator = handoff.producer_coordinator()
    adapter = _Adapter()
    with mock.patch.object(coordinator, "adapter", adapter):
        yield type("B", (), dict(u=u, jobs=jobs, queued=made[1], ready=made[2], adapter=adapter, store_type=type(jobs)))


def test_the_jobs_list_reads_reconciles_and_collects_without_ledger_work_on_the_event_loop(busy):
    b, u = busy, busy.u
    with LoopWatch(b.store_type) as watch:
        own = u.env.call("continuo_jobs_list", schema="studio.jobs-list/1", owner_scope=u.scope, limit=20)
        other = u.env.call("continuo_jobs_list", schema="studio.jobs-list/1", owner_scope=SCRATCH, limit=20)
    assert own["ok"] and other["ok"], (own, other)
    listed = {job["job_id"]: job for job in own["data"]["jobs"]}
    assert set(u.good) | {b.queued, b.ready} <= set(listed) and u.old not in listed, listed
    assert "sffix2-prompt-1" in b.adapter.polled and "sffix2-prompt-2" in b.adapter.polled, b.adapter.polled
    assert b.jobs.get_job(b.queued)["state"] == "running" and listed[b.queued]["state"] == "running"  # reconciled
    assert own["data"]["image_unreadable"]["total"] == 1
    assert watch.calls > 0, "the instrumentation saw no ledger work at all"
    assert watch.on_loop == [], watch.on_loop


def test_reconcile_and_collection_read_their_own_window_off_the_event_loop_when_none_is_given(busy):
    """The jobs list hands its window to reconcile and collection; called without one (the window could not be read),
    each reads the ledger itself, also off the loop."""
    b, u = busy, busy.u

    async def both():
        reconciled = await u.api._reconcile_owned_unfinished_image_jobs(u.scope)
        collected = await u.api._collect_owned_ready_image_jobs(u.scope)
        return reconciled, collected
    with LoopWatch(b.store_type) as watch:
        reconciled, _collected = asyncio.run(both())
    assert b.queued in reconciled, reconciled
    assert watch.calls > 0 and watch.on_loop == [], watch.on_loop


def test_the_media_feed_reads_its_window_and_bin_counts_off_the_event_loop(unreadable):
    u = unreadable
    with LoopWatch(type(_handoff(u).producer_jobs())) as watch:
        feed = u.env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope=u.scope)
    assert feed["ok"] and set(u.good) <= {item.get("item_id") for item in feed["data"]["items"]}, feed
    assert watch.calls > 0 and watch.on_loop == [], watch.on_loop


def test_dismissing_failed_jobs_reads_the_ledgers_off_the_event_loop(unreadable):
    u = unreadable
    with LoopWatch(type(_handoff(u).producer_jobs())) as watch:
        answer = u.env.call("continuo_jobs_dismiss", owner_scope=u.scope, all_failed=True)
    assert answer["ok"] and answer["data"]["ok"] is True, answer
    assert watch.calls > 0 and watch.on_loop == [], watch.on_loop


@pytest.mark.parametrize("tool", sorted(CALLS))
def test_every_image_job_id_tool_reads_its_job_off_the_event_loop(unreadable, tool):
    u = unreadable
    args, _ = CALLS[tool]
    with LoopWatch(type(_handoff(u).producer_jobs())) as watch:
        for scope, job in ((u.scope, u.old), (SCRATCH, u.old), (u.scope, u.good[0])):
            _call(u, tool, args(scope, job))
    assert watch.calls > 0 and watch.on_loop == [], watch.on_loop