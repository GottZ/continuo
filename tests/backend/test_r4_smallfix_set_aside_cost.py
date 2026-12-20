"""Issue #44, cost: the set-aside view costs O(1) per request once computed, and no write pays per set-aside
row. Counted, not timed (like test_image_job_store_perf.py): reads of the whole job table, rows decoded, and contract
runs (validate_job) on set-aside rows.

The ledger: readable jobs plus set-aside jobs (P-H3-Image jobs of an earlier pin, read with a pin history that no longer
names it). Every readable row is still decoded by every ledger-wide check (open, every write): fail-closed is unchanged.
"""
from __future__ import annotations

import asyncio
import copy
import json
import sqlite3
import threading
from unittest import mock

import pytest

from tests.backend.test_r4_smallfix_unreadable_store import FIXTURE, _load

BASIS = {"context_id": "imgctx_" + "1" * 32, "work_id": "imgwork_" + "2" * 32, "basis_kind": "saved_revision",
         "revision_id": "imgrev_" + "3" * 32, "draft_generation": None, "basis_content_sha256": "9" * 64}
POLICY = {"mode": "current", "owner_token": "owner-token", "expected_revision": 0}
OLD_PIN = "868b0ae07bacd3486e29e9318e9b3f65f80a98c5b740c1041f76ae191d4b843d"


class _Logged:
    """A ledger connection that counts reads of the whole job table (a statement without WHERE on it)."""

    def __init__(self, connection, counts):
        self._connection, self._counts = connection, counts

    def execute(self, sql, *args):
        text = " ".join(str(sql).split())
        if "FROM image_producer_jobs" in text and "WHERE" not in text:
            self._counts.scans += 1
        return self._connection.execute(sql, *args)

    def __getattr__(self, name):
        return getattr(self._connection, name)


class Counts:
    def __init__(self, module, store):
        self.module, self.store = module, store
        self.scans = self.decodes = 0
        self.contract_on = []

    def __enter__(self):
        store_type = self.module.ImageProducerJobStore
        decode = store_type.__dict__["_decode_job_row"].__func__
        validate = self.module.validate_job
        connect = self.store._connect

        def counted_decode(row):
            self.decodes += 1
            return decode(row)

        def counted_validate(job, *args, **kwargs):
            self.contract_on.append(job.get("image_producer_job_id") if isinstance(job, dict) else None)
            return validate(job, *args, **kwargs)

        def counted_connect():
            return _Logged(connect(), self)

        self.patches = [mock.patch.object(store_type, "_decode_job_row", staticmethod(counted_decode)),
                        mock.patch.object(self.module, "validate_job", counted_validate),
                        mock.patch.object(self.store, "_connect", counted_connect)]
        for patch in self.patches:
            patch.start()
        return self

    def __exit__(self, *exc):
        for patch in reversed(self.patches):
            patch.stop()


def _ledger(tmp_path, readable, aside):
    module, contract, workflow = _load()
    db = tmp_path / "image-producer-jobs.sqlite3"
    store = module.ImageProducerJobStore(db)
    old = json.loads(FIXTURE.read_text(encoding="utf-8"))["snapshots"]["seeded"]
    good, olds = [], []
    try:
        for n in range(aside):
            olds.append(store.accept(f"old-{n}", copy.deepcopy(old), f"old-{n}")[0]["image_producer_job_id"])
        for n in range(readable):
            good.append(store.accept(f"new-{n}", contract.build_snapshot(f"p{n}", n, 16, 16, BASIS, POLICY), f"new-{n}")[0]
                        ["image_producer_job_id"])
    finally:
        store.close()
    history = workflow.pin_history()
    forgotten = {target: {pin for pin in pins if pin[0] != OLD_PIN} for target, pins in history.items()}
    return module, contract, workflow, db, good, olds, forgotten


@pytest.mark.parametrize("aside", [1, 12])
def test_the_view_is_answered_without_reading_the_ledger_and_writes_never_judge_a_set_aside_row_again(tmp_path, aside):
    module, contract, workflow, db, good, olds, forgotten = _ledger(tmp_path, 10, aside)
    with mock.patch.object(workflow, "pin_history", lambda: forgotten):
        store = module.ImageProducerJobStore(db)  # open: the whole-ledger check computes the view once
        try:
            with Counts(module, store) as counts:
                for _ in range(5):
                    assert [u["image_producer_job_id"] for u in store.unreadable_jobs()] == olds
                assert (counts.scans, counts.decodes, counts.contract_on) == (0, 0, [])
            with Counts(module, store) as counts:
                store.transition(good[0], "failed")
                store.record_sent_prompt(good[1], "x")
                # every readable row decoded by each write's ledger-wide check (+1 own row each); never a set-aside one
                assert counts.decodes == 2 * (len(good) + 1)
                assert not set(counts.contract_on) & set(olds), counts.contract_on
            with Counts(module, store) as counts:
                assert [u["image_producer_job_id"] for u in store.unreadable_jobs()] == olds
                assert (counts.scans, counts.decodes, counts.contract_on) == (0, 0, [])
            with Counts(module, store) as counts:  # a use of a set-aside job: refused without running the contract
                for job_id in olds:
                    with pytest.raises(module.ImageJobUnreadableError):
                        store.get_job(job_id)
                assert counts.decodes == 0 and not set(counts.contract_on) & set(olds)
        finally:
            store.close()


def test_a_commit_of_another_connection_recomputes_the_view_once_and_only_the_new_row_is_judged(tmp_path):
    module, contract, workflow, db, good, olds, forgotten = _ledger(tmp_path, 6, 3)
    old = json.loads(FIXTURE.read_text(encoding="utf-8"))["snapshots"]["seeded"]
    with mock.patch.object(workflow, "pin_history", lambda: forgotten):
        store = module.ImageProducerJobStore(db)
    try:
        # another process (an earlier version that still knows the pin) adds one more job of that pin
        job = module.ImageProducerJobStore._make_job("old-other", "old-other", copy.deepcopy(old))
        connection = sqlite3.connect(db, isolation_level=None)
        try:
            connection.execute("BEGIN IMMEDIATE")
            module.ImageProducerJobStore._insert_job(connection, job, 1.0)
            connection.execute("COMMIT")
        finally:
            connection.close()
        with mock.patch.object(workflow, "pin_history", lambda: forgotten):
            with Counts(module, store) as counts:
                listed = [u["image_producer_job_id"] for u in store.unreadable_jobs()]
                assert listed == olds + [job["image_producer_job_id"]]
                assert counts.scans == 1 and set(counts.contract_on) - set(good) == {job["image_producer_job_id"]}
            with Counts(module, store) as counts:
                assert len(store.unreadable_jobs()) == 4
                assert (counts.scans, counts.decodes, counts.contract_on) == (0, 0, [])
        with Counts(module, store) as counts:  # the pin is known again: other knowledge, the view is recomputed
            assert store.unreadable_jobs() == [] and counts.scans == 1
    finally:
        store.close()


def test_a_set_aside_row_changed_after_it_was_judged_is_judged_again_and_damage_refuses(tmp_path):
    """The remembered classification is for exact row bytes: a changed set-aside row is judged again (fail closed)."""
    module, contract, workflow, db, good, olds, forgotten = _ledger(tmp_path, 3, 2)
    with mock.patch.object(workflow, "pin_history", lambda: forgotten):
        store = module.ImageProducerJobStore(db)
        try:
            connection = sqlite3.connect(db)
            connection.execute("UPDATE image_producer_jobs SET state = 'published' WHERE image_producer_job_id = ?", (olds[0],))
            connection.commit()
            connection.close()
            with pytest.raises(module.ImageSchemaError) as refused:
                store.transition(good[0], "failed")
            assert not isinstance(refused.value, module.ImageJobUnreadableError)
            with pytest.raises(module.ImageSchemaError) as refused:
                store.get_job(olds[0])
            assert not isinstance(refused.value, module.ImageJobUnreadableError)
            assert olds[0] not in [u["image_producer_job_id"] for u in store.unreadable_jobs()]
            with pytest.raises(module.ImageSchemaError):
                module.ImageProducerJobStore(db)
        finally:
            store.close()


def test_the_jobs_list_reads_the_set_aside_view_off_the_event_loop(tmp_path):
    from tests.backend.helpers import load_repository_plugin_api
    api = load_repository_plugin_api()
    seen = {}

    def view(jobs, states):
        seen["thread"] = threading.get_ident()
        return None

    async def run():
        seen["loop"] = threading.get_ident()
        services = (None, object(), object())
        with mock.patch.object(api, "_image_unreadable_for", view):
            return await api._jobs_list_unreadable(services)

    if not hasattr(api, "_jobs_list_unreadable"):
        pytest.fail("the jobs list has no separately callable set-aside step")
    asyncio.run(run())
    assert seen["thread"] != seen["loop"]


def test_every_insert_update_and_delete_of_a_job_row_by_any_writer_moves_the_change_marker(tmp_path):
    module, contract, workflow, db, good, olds, forgotten = _ledger(tmp_path, 2, 0)
    module.ImageProducerJobStore(db).close()  # an open adds the marker to a ledger that has none

    def marker():
        connection = sqlite3.connect(db)
        try:
            return connection.execute("SELECT changes FROM image_producer_ledger_marker WHERE id = 1").fetchone()[0]
        finally:
            connection.close()

    before = marker()
    for statement in ("UPDATE image_producer_jobs SET updated_at = 1 WHERE image_producer_job_id = ?",
                      "DELETE FROM image_producer_jobs WHERE image_producer_job_id = ?"):
        connection = sqlite3.connect(db)
        connection.execute(statement, (good[0],))
        connection.commit()
        connection.close()
        assert marker() == before + 1
        before += 1
    store = module.ImageProducerJobStore(db)
    try:
        store.accept("added", contract.build_snapshot("added", 99, 16, 16, BASIS, POLICY), "added")
    finally:
        store.close()
    assert marker() > before  # an accept inserts the row and then stamps its times (two changes)


def test_the_scope_filter_checks_each_context_once_not_each_job():
    from tests.backend.helpers import load_repository_plugin_api
    api = load_repository_plugin_api()
    rows = [{"image_producer_job_id": f"imgjob_{n:032x}", "reason_code": "workflow-snapshot-mismatch", "reason": "r",
             "created_at": 1.0, "context_id": "imgctx_" + ("a" if n % 2 else "b") * 32} for n in range(400)]
    checked = []

    class Jobs:
        def unreadable_jobs(self):
            return rows

    class States:
        def require_owned(self, context_id):
            checked.append(context_id)
            if context_id != "imgctx_" + "a" * 32:
                raise PermissionError(context_id)
            return context_id

    named = api._image_unreadable_for(Jobs(), States())
    assert sorted(checked) == ["imgctx_" + "a" * 32, "imgctx_" + "b" * 32], "one check per context"
    assert named["total"] == 200 and len(named["jobs"]) == 20
