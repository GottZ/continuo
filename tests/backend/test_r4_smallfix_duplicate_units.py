"""The hash of one alternative (_place_ref_sha256) and the take hash cache, each rule on
its own: footage names its hash in its ref; a picture counts
only when published; a ledger take counts by its recorded hash only when ready; an alternative that cannot be read is
no duplicate of anything; a take file hashed once is hashed again when its bytes change (size or mtime)."""
from __future__ import annotations

import os
import time
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.helpers import load_repository_plugin_api

SHA_A, SHA_B = "a" * 64, "b" * 64
PICTURE, TAKE = "imgjob_" + "1" * 32, "studio:" + "2" * 32


@pytest.fixture(scope="module")
def api():
    return load_repository_plugin_api()


def test_footage_names_its_hash_in_its_ref(api):
    assert api._place_ref_sha256("prj", "file:" + SHA_A, None) == SHA_A


@pytest.mark.parametrize("state,expected", [("published", SHA_A), ("ready", None), ("accepted", None), ("failed", None)])
def test_a_picture_counts_only_when_published(api, state, expected):
    job = {"state": state, "artifact": {"artifact_sha256": SHA_A}}
    assert api._place_ref_sha256("prj", PICTURE, lambda ref: (job, None)) == expected


def test_an_alternative_that_cannot_be_read_is_no_duplicate(api):
    def broken(ref):
        raise RuntimeError("unreadable")
    assert api._place_ref_sha256("prj", PICTURE, broken) is None
    with mock.patch.object(api, "_place_ref_sha256", lambda project_id, ref, image_job: None):
        assert api._place_same_bytes("prj")(PICTURE, ["imgjob_" + "3" * 32]) is None, "two unknowns are not the same bytes"


@pytest.mark.parametrize("state", ["running", "queued", "failed"])
def test_a_ledger_take_counts_by_its_recorded_hash_only_when_ready(api, state):
    row = SimpleNamespace(state=state, row_contract=3, published_file_sha256=SHA_A, provider_output_identity_json=None)
    with mock.patch.object(api, "_read_ledger_row", return_value=row), \
            mock.patch.object(api, "_shoot_take", return_value=SimpleNamespace(published_path=None)):
        assert api._place_ref_sha256("prj", TAKE, None) is None
    ready = SimpleNamespace(state="ready", row_contract=3, published_file_sha256=SHA_A, provider_output_identity_json=None)
    with mock.patch.object(api, "_read_ledger_row", return_value=ready):
        assert api._place_ref_sha256("prj", TAKE, None) == SHA_A


def test_a_take_file_is_hashed_again_when_its_bytes_change(api, tmp_path):
    path = tmp_path / "take.mp4"
    path.write_bytes(b"x" * 64)
    first = api._take_sha256(path)
    path.write_bytes(b"y" * 64)  # same size, other bytes: a later mtime tells the cache
    later = time.time() + 5
    os.utime(path, (later, later))
    assert api._take_sha256(Path(path)) != first
