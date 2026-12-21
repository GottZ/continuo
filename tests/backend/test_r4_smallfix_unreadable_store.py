"""Issue #44, the image ledger: one stored job that this version no longer reads is set aside, the
rest keeps working, and the fail-closed identity checks still guard every readable row.

The unreadable job is real: a P-H3-Image job persisted under an earlier pin of its workflow (fixtures/p_h3_image_history),
accepted while that pin is in workflow_pin_history.v1.json, then read with the history no longer naming it (exactly a
job made under a manifest this version does not know: its snapshot names a manifest checksum that is neither current
nor in the history). Its identity columns stay as the ledger wrote them.
"""
from __future__ import annotations

import copy
import importlib
import importlib.util
import json
import sqlite3
import sys
import tempfile
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.helpers import repository_root

_PACKAGE = "smallfix_c_store_generation"
FIXTURE = repository_root() / "tests/backend/fixtures/p_h3_image_history/p_h3_image_snapshots_pre_img219.json"
OLD_PIN = "868b0ae07bacd3486e29e9318e9b3f65f80a98c5b740c1041f76ae191d4b843d"


def _load():
    directory = repository_root() / "backend" / "film-suite" / "dashboard" / "generation"
    if _PACKAGE not in sys.modules:
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return (importlib.import_module(f"{_PACKAGE}.image_job_store"), importlib.import_module(f"{_PACKAGE}.image_contract"),
            importlib.import_module(f"{_PACKAGE}.image_workflow_contract"))


@pytest.fixture
def ledger():
    store_module, contract, workflow = _load()
    folder = tempfile.TemporaryDirectory()
    db = Path(folder.name) / "image-producer-jobs.sqlite3"
    store = store_module.ImageProducerJobStore(db)
    snapshots = json.loads(FIXTURE.read_text(encoding="utf-8"))["snapshots"]
    basis = {"context_id": "imgctx_" + "1" * 32, "work_id": "imgwork_" + "2" * 32, "basis_kind": "saved_revision",
             "revision_id": "imgrev_" + "3" * 32, "draft_generation": None, "basis_content_sha256": "9" * 64}
    policy = {"mode": "current", "owner_token": "owner-token", "expected_revision": 0}
    first, _ = store.accept("operation-a", contract.build_snapshot("first", 7, 16, 16, basis, policy), "operation-a")
    old, _ = store.accept("operation-old", copy.deepcopy(snapshots["seeded"]), "operation-old")
    second, _ = store.accept("operation-b", contract.build_snapshot("second", 8, 16, 16, basis, policy), "operation-b")
    history = workflow.pin_history()
    forgotten = {target: {pin for pin in pins if pin[0] != OLD_PIN} for target, pins in history.items()}
    assert forgotten != history, "the fixture's pin is in the history"
    store.close()

    def rows():
        connection = sqlite3.connect(db)
        try:
            return connection.execute("SELECT * FROM image_producer_jobs ORDER BY rowid").fetchall()
        finally:
            connection.close()

    def sql(statement, *args):
        connection = sqlite3.connect(db)
        try:
            connection.execute(statement, args)
            connection.commit()
        finally:
            connection.close()

    yield type("L", (), dict(module=store_module, contract=contract, workflow=workflow, db=db, first=first, old=old, second=second,
                             forgotten=forgotten, rows=staticmethod(rows), sql=staticmethod(sql)))
    folder.cleanup()


def _unknown(ledger):
    return mock.patch.object(ledger.workflow, "pin_history", lambda: ledger.forgotten)


def test_one_unreadable_job_is_set_aside_named_and_everything_else_works(ledger):
    first, old, second = (j["image_producer_job_id"] for j in (ledger.first, ledger.old, ledger.second))
    before = ledger.rows()
    known = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        assert known.get_job(old) == ledger.old and known.unreadable_jobs() == []
    finally:
        known.close()
    with _unknown(ledger):
        store = ledger.module.ImageProducerJobStore(ledger.db)  # opens: the ledger is not refused as a whole
        try:
            assert [j["image_producer_job_id"] for j in store.list_recent()] == [second, first], "left out of the working set"
            assert store.get_job(first)["state"] == "accepted" and store.count_jobs() == 3
            listed = store.unreadable_jobs()
            assert [(u["image_producer_job_id"], u["reason_code"], u["reason"]) for u in listed] == [
                (old, "workflow-pin-unknown", "made with a workflow this version does not know")]
            assert type(listed[0]["created_at"]) is float and listed[0]["context_id"] == ledger.old["context_basis"]["context_id"]
            for attempt in (lambda: store.get_job(old), lambda: store.transition(old, "failed"),
                            lambda: store.get_by_client_request_id("operation-old"), lambda: store.get_by_idempotency_key("operation-old"),
                            lambda: store.quarantine(old, "a try"), lambda: store.retry(old, "retry-1")):
                with pytest.raises(ledger.module.ImageJobUnreadableError) as refused:
                    attempt()
                assert refused.value.code == "image_job_unreadable" and refused.value.image_producer_job_id == old
                assert str(refused.value) == f"{old} is set aside: made with a workflow this version does not know; it cannot be used"
                assert refused.value.image_job_unreadable is True and refused.value.reason_code == "workflow-pin-unknown"
            with pytest.raises(ledger.contract.ContractError, match="workflow-pin-unknown"):  # its request again: the same fact
                store.accept("operation-old", copy.deepcopy(ledger.old["request_snapshot"]), "operation-old")
            assert store.transition(first, "failed")["state"] == "failed", "a write on another job works"
            store.accept("operation-c", ledger.contract.build_snapshot("third", 9, 16, 16, store.get_job(second)["context_basis"],
                                                                       store.get_job(second)["attach_policy"]), "operation-c")
        finally:
            store.close()
    after = ledger.rows()
    assert [r for r in after if r[0] == old] == [r for r in before if r[0] == old], "never deleted or rewritten"
    assert len(after) == 4
    store = ledger.module.ImageProducerJobStore(ledger.db)  # the pin is known again: it reads by itself, no repair
    try:
        assert store.get_job(old)["state"] == "accepted" and store.unreadable_jobs() == []
        assert old in [j["image_producer_job_id"] for j in store.list_recent()]
        assert ledger.rows() == after
    finally:
        store.close()


def test_a_current_pin_returns_without_changing_the_row_or_reopening_the_store(ledger):
    old = ledger.old["request_snapshot"]
    request = {**old["effective_input"]["workflow"], "controls": {}}
    snapshot = ledger.workflow.build_snapshot(request, [], old["context_basis"], old["attach_policy"])
    target = snapshot["target_id"]
    pin = (snapshot["capability_manifest_sha256"], snapshot["api_graph_sha256"])
    history = ledger.workflow.pin_history()
    assert pin not in history[target]
    catalog = copy.deepcopy(ledger.workflow.model_catalog.catalog_view())
    entry = next(v["workflow"] for f in catalog["families"] for v in f["variants"]
                 if v.get("workflow", {}).get("descriptor", {}).get("target_id") == target)
    entry["manifest_sha256"] = "0" * 64
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        job, _ = store.accept("operation-current", snapshot, "operation-current")
        job_id = job["image_producer_job_id"]
        before = ledger.rows()
        with mock.patch.object(ledger.workflow.model_catalog, "catalog_view", return_value=catalog):
            assert [row["image_producer_job_id"] for row in store.unreadable_jobs()] == [job_id]
            with pytest.raises(ledger.module.ImageJobUnreadableError):
                store.get_job(job_id)
        assert store.unreadable_jobs() == []
        assert store.get_job(job_id) == job
        assert ledger.rows() == before
    finally:
        store.close()


@pytest.mark.parametrize("pin", ["current", "historical", "unknown"])
def test_a_contradictory_workflow_snapshot_is_not_set_aside(ledger, pin):
    old = ledger.old["request_snapshot"]
    snapshot = copy.deepcopy(old)
    if pin == "current":
        request = {**old["effective_input"]["workflow"], "controls": {}}
        snapshot = ledger.workflow.build_snapshot(request, [], old["context_basis"], old["attach_policy"])
        snapshot["artist_input"]["seed"] += 1
    else:
        snapshot["artist_input"]["prompt"] += " (contradiction)"
        if pin == "unknown":
            snapshot["capability_manifest_sha256"] = "0" * 64
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        # Write the inconsistent fixture with otherwise genuine ledger identity and column bytes.
        with mock.patch.object(ledger.workflow, "validate_snapshot", ledger.contract.canonical_bytes):
            bad, _ = store.accept("operation-bad", snapshot, "operation-bad")
        before = ledger.rows()
        for action in (lambda: ledger.module.ImageProducerJobStore(ledger.db).close(),
                       lambda: store.transition(ledger.second["image_producer_job_id"], "failed")):
            with pytest.raises(ledger.module.ImageSchemaError) as refused:
                action()
            assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)
            assert str(refused.value.__cause__) == "workflow-snapshot-mismatch"
        assert all(u["image_producer_job_id"] != bad["image_producer_job_id"] for u in store.unreadable_jobs())
        assert ledger.rows() == before
    finally:
        store.close()


def test_a_tampered_readable_row_is_still_refused_on_open_and_on_every_write(ledger):
    first, second = ledger.first["image_producer_job_id"], ledger.second["image_producer_job_id"]
    ledger.sql("UPDATE image_producer_jobs SET state = 'published' WHERE image_producer_job_id = ?", first)  # column vs envelope
    with _unknown(ledger), pytest.raises(ledger.module.ImageSchemaError) as refused:
        ledger.module.ImageProducerJobStore(ledger.db)
    assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)
    with pytest.raises(ledger.module.ImageSchemaError):
        ledger.module.ImageProducerJobStore(ledger.db)
    ledger.sql("UPDATE image_producer_jobs SET state = 'accepted' WHERE image_producer_job_id = ?", first)
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        ledger.sql("UPDATE image_producer_jobs SET state = 'published' WHERE image_producer_job_id = ?", first)
        with _unknown(ledger), pytest.raises(ledger.module.ImageSchemaError) as refused:
            store.transition(second, "failed")  # the ledger-wide check of every write still reads every readable row
        assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)
        assert store.get_job(second)["state"] == "accepted", "nothing was written"
    finally:
        store.close()


def test_an_unreadable_row_whose_columns_disagree_is_corruption_not_set_aside(ledger):
    old = ledger.old["image_producer_job_id"]
    ledger.sql("UPDATE image_producer_jobs SET state = 'published' WHERE image_producer_job_id = ?", old)
    with _unknown(ledger), pytest.raises(ledger.module.ImageSchemaError) as refused:
        ledger.module.ImageProducerJobStore(ledger.db)
    assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)
    ledger.sql("UPDATE image_producer_jobs SET state = 'accepted', job_json = '{not json' WHERE image_producer_job_id = ?", old)
    with _unknown(ledger), pytest.raises(ledger.module.ImageSchemaError):
        ledger.module.ImageProducerJobStore(ledger.db)


def test_engine_binding_does_not_read_or_rewrite_a_set_aside_job(ledger):
    first, old = (job["image_producer_job_id"] for job in (ledger.first, ledger.old))
    origin = "http://127.0.0.1:18081"
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        store.keep_engine(old, origin)
        with _unknown(ledger):
            before = {row[0]: row for row in ledger.rows()}
            assert [entry["image_producer_job_id"] for entry in store.unreadable_jobs()] == [old]
            with pytest.raises(ledger.module.ImageJobUnreadableError):
                store.keep_engine(old, None)
            with pytest.raises(ledger.module.ImageJobUnreadableError):
                store.engine_of(old)
            store.keep_engine(first, origin)
            assert store.engine_of(first) == origin
            assert [entry["image_producer_job_id"] for entry in store.unreadable_jobs()] == [old]
            after = {row[0]: row for row in ledger.rows()}
            assert after[old] == before[old]
            assert after[first][:-2] == before[first][:-2]  # only engine and its attempt changed
            assert before[first][-2:] == (None, None)
            assert after[first][-2:] == (origin, ledger.first["attempt"])
        assert store.engine_of(old) == origin  # its original binding returns with the old pin
    finally:
        store.close()


def test_engine_binding_refuses_a_write_when_another_row_is_corrupt(ledger):
    first, second = (job["image_producer_job_id"] for job in (ledger.first, ledger.second))
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        ledger.sql("UPDATE image_producer_jobs SET state = 'published' WHERE image_producer_job_id = ?", first)
        before = ledger.rows()
        with pytest.raises(ledger.module.ImageSchemaError) as refused:
            store.keep_engine(second, "http://127.0.0.1:18081")
        assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)
        assert ledger.rows() == before
    finally:
        store.close()


def test_the_quarantine_rows_of_a_set_aside_job_are_still_checked_one_by_one(ledger):
    old = ledger.old["image_producer_job_id"]
    store = ledger.module.ImageProducerJobStore(ledger.db)
    try:
        store.quarantine(old, "evidence before it was set aside")
    finally:
        store.close()
    with _unknown(ledger):
        store = ledger.module.ImageProducerJobStore(ledger.db)
        store.close()
        ledger.sql("UPDATE image_producer_quarantine SET reason = '' WHERE image_producer_job_id = ?", old)
        with pytest.raises(ledger.module.ImageSchemaError):
            ledger.module.ImageProducerJobStore(ledger.db)


def test_the_list_of_unreadable_jobs_is_bounded(ledger):
    store_module = ledger.module
    snapshots = json.loads(FIXTURE.read_text(encoding="utf-8"))["snapshots"]
    store = store_module.ImageProducerJobStore(ledger.db)
    try:
        store.accept("operation-old-2", copy.deepcopy(snapshots["defaults"]), "operation-old-2")  # a second job of the old pin
    finally:
        store.close()
    with _unknown(ledger):
        store = store_module.ImageProducerJobStore(ledger.db)
        try:
            assert len(store.unreadable_jobs()) == 2
            with mock.patch.object(store_module, "UNREADABLE_LIST_MAX", 1):
                assert [u["image_producer_job_id"] for u in store.unreadable_jobs()] == [ledger.old["image_producer_job_id"]]
        finally:
            store.close()


def test_only_a_row_whose_envelope_the_contract_refuses_is_ever_set_aside(ledger):
    """The classifier itself: a readable row (its envelope validates) is never a set-aside row, whatever its columns."""
    rows = {row[0]: row for row in ledger.rows()}
    connection = sqlite3.connect(ledger.db)
    connection.row_factory = sqlite3.Row
    try:
        readable = connection.execute("SELECT * FROM image_producer_jobs WHERE image_producer_job_id = ?",
                                      (ledger.first["image_producer_job_id"],)).fetchone()
        old = connection.execute("SELECT * FROM image_producer_jobs WHERE image_producer_job_id = ?",
                                 (ledger.old["image_producer_job_id"],)).fetchone()
    finally:
        connection.close()
    assert len(rows) == 3
    classify = ledger.module.ImageProducerJobStore._set_aside_code
    assert classify(readable) is None and classify(old) is None, "both read under today's pin history"
    with _unknown(ledger):
        assert classify(readable) is None
        assert classify(old) == "workflow-pin-unknown"
