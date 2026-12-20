"""Issue #44, each fail-closed rule of the set-aside classification and its boundary on its own: a set-aside row is
one whose job id derives from its own identity and whose columns all equal its envelope; anything else refuses the ledger. A route names a set-aside job only for an error that carries the
job id; a successful root open clears the remembered failure.
"""
from __future__ import annotations

import json
import sqlite3
from unittest import mock

import pytest

from tests.backend.test_r4_smallfix_unreadable_store import _unknown, ledger  # noqa: F401
from tests.backend.test_r4_place_jobs_real import real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401


def _replace_row(ledger, job_id, change):
    """Delete the row and insert it again changed (the identity trigger forbids an UPDATE of these columns)."""
    connection = sqlite3.connect(ledger.db)
    connection.row_factory = sqlite3.Row
    try:
        row = dict(connection.execute("SELECT * FROM image_producer_jobs WHERE image_producer_job_id = ?", (job_id,)).fetchone())
        change(row)
        connection.execute("DELETE FROM image_producer_jobs WHERE image_producer_job_id = ?", (job_id,))
        connection.execute(f"INSERT INTO image_producer_jobs ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
                           tuple(row.values()))
        connection.commit()
    finally:
        connection.close()


def _refused_not_set_aside(ledger):
    with _unknown(ledger), pytest.raises(ledger.module.ImageSchemaError) as refused:
        ledger.module.ImageProducerJobStore(ledger.db)
    assert not isinstance(refused.value, ledger.module.ImageJobUnreadableError)


def test_a_job_id_that_does_not_derive_from_its_identity_is_refused(ledger):
    old = ledger.old["image_producer_job_id"]
    forged = "imgjob_" + "9" * 32

    def change(row):
        job = json.loads(row["job_json"])
        job["image_producer_job_id"] = forged
        row["job_json"] = ledger.contract.canonical_bytes(job).decode("utf-8")
        row["image_producer_job_id"] = forged
    _replace_row(ledger, old, change)
    _refused_not_set_aside(ledger)


def test_a_snapshot_column_that_differs_from_the_envelope_is_refused(ledger):
    old = ledger.old["image_producer_job_id"]

    def change(row):
        snapshot = json.loads(row["request_snapshot_json"])
        snapshot["artist_input"]["prompt"] = "changed"
        row["request_snapshot_json"] = ledger.contract.canonical_bytes(snapshot).decode("utf-8")
    _replace_row(ledger, old, change)
    _refused_not_set_aside(ledger)


def test_only_an_error_that_carries_the_job_id_is_named_as_a_set_aside_job(real):
    api = real.env.api

    class Marked(Exception):
        image_job_unreadable = True
        image_producer_job_id = None
    assert api._image_job_unreadable_in(Marked("no id")) is None
    Marked.image_producer_job_id = "imgjob_" + "1" * 32
    assert api._image_job_unreadable_in(Marked("id")) is not None


def test_a_successful_root_open_clears_the_remembered_failure(real):
    api = real.env.api
    with mock.patch.object(api, "_IMAGE_FILM_ROOT", None), mock.patch.object(api, "_IMAGE_FILM_ROOT_FAILED", "image_film_unavailable"):
        root = api._image_film_root()
        try:
            assert api._IMAGE_FILM_ROOT_FAILED is None
            composition = api._image_film_composition_module
            refusal = json.loads(api._image_root_refusal(composition.ImageFilmCompositionError("image_film_unavailable")).body)
            assert refusal["error"]["code"] == "project_not_open", refusal
        finally:
            root.close()
