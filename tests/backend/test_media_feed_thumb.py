"""POST /media/feed/thumb and the kept previews of /media/thumb (thumbnail cache, dashboard/thumb_cache).

A take of the scope's Media feed answers a small JPEG: a picture take shrunk from its published file (instead of the
whole picture going to the page), a clip take its poster frame (instead of ffmpeg on every look). The preview is drawn
once and read back from disk afterwards, also by a new process; a replaced file gets a new one. A take of another
scope answers like an unknown one and no path leaves the backend. /media/feed answers as before and starts nothing. The
folder grid's /media/thumb keeps its pictures and clip posters in the same bounded folder, and the poster files of its
old unbounded folder go.

A preview is kept only under the key of the content it was drawn from: a file swapped, deleted or rewritten while its
job waited or while it was drawn leaves nothing under the old key, also for a new process. A preview still waiting
for a worker answers "pending" (202 thumb_pending), never "unavailable", so the page asks again instead of reading the
take a second way; a kept entry that is no whole JPEG is drawn again.
"""
from __future__ import annotations

import asyncio
import base64
import collections
import hashlib
import importlib
import io
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import httpx
from fastapi import FastAPI

from tests.backend.helpers import load_repository_plugin_api
from tests.backend.test_jobs_list_route import (
    _FOREIGN_CONTEXT,
    _OWNED_CONTEXT,
    _PACKAGE_NAME,
    _PROJECT_ID,
    _Root,
    _Stores,
    _load_package,
)
from tests.backend import test_media_feed_route as _feed_tests  # the module, so its tests are not collected twice

_SCHEMA = "studio.media-feed/1"
_SCOPE = "film_owner:" + _PROJECT_ID
_CLIP_ID = "studio:" + "1" * 8 + "-1111-1111-1111-" + "1" * 12


def _segment(marker: int, body: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + (len(body) + 2).to_bytes(2, "big") + body


def _jpeg(payload: bytes) -> bytes:
    """A small JPEG laid out as a real one (start, a comment holding ``payload``, a frame header, a scan, the end)."""
    return (b"\xff\xd8" + _segment(0xE0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0") + _segment(0xFE, payload)
            + _segment(0xC0, b"\x08\0\x01\0\x01\x01\x01\x11\0") + _segment(0xDA, b"\x01\x01\0\0\x3f\0")
            + b"\x12\x34" * 8 + b"\xff\xd9")


_JPEG = _jpeg(b"poster-frame")


def _drawn_from(source, *_size) -> bytes:
    """A marker frame: names what it was drawn from (a path, or the bytes handed over) by the sha256 of its bytes."""
    data = source.read() if hasattr(source, "read") else Path(source).read_bytes()
    return _jpeg(b"drawn from " + hashlib.sha256(data).hexdigest().encode("ascii"))


def _png(width: int, height: int) -> bytes:
    """A picture that compresses like a render (noise), with transparency."""
    from PIL import Image
    picture = Image.frombytes("RGBA", (width, height), os.urandom(width * height * 4))
    buffer = io.BytesIO()
    picture.save(buffer, "PNG")
    return buffer.getvalue()


def _jpeg_size(data: bytes) -> tuple[str, tuple[int, int]]:
    from PIL import Image
    with Image.open(io.BytesIO(data)) as picture:
        return picture.format, picture.size


class _Reader:
    """The published picture's bytes and the artifact its ledger names now (as image_material_read derives it)."""
    material_root = None

    def __init__(self) -> None:
        self.pictures: dict[str, bytes] = {}
        self.reads: list[str] = []
        self.store = None
        self.artifact_sha256: dict[str, str] = {}

    def read_published_job(self, job_id: str):
        self.reads.append(job_id)
        recorded = (self.store.get_job(job_id).get("artifact") or {}).get("artifact_sha256") if self.store else None
        return self.pictures[job_id], {"mime_type": "image/png",
                                       "artifact_sha256": self.artifact_sha256.get(job_id, recorded)}


class _Ledger:
    """The clip ledger behind the real resolver (_shoot_take with the take-delete check): one take, the rest as stored."""

    def __init__(self, store, record, missing) -> None:
        self.store, self.record, self.missing = store, record, missing
        self.reads = 0
        self.refuse = False

    def get_job(self, job_id):
        self.reads += 1
        if self.refuse or job_id != self.record.studio_job_id:
            raise self.missing()
        return self.record

    def __getattr__(self, name):
        return getattr(self.store, name)


class MediaFeedThumbTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.package = _load_package()
        cls.contract = importlib.import_module(f"{_PACKAGE_NAME}.image_contract")
        cls.image_store_module = importlib.import_module(f"{_PACKAGE_NAME}.image_job_store")
        cls.job_store_module = importlib.import_module(f"{_PACKAGE_NAME}.job_store")
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.stores = _Stores(self.contract, self.image_store_module, self.job_store_module, self.package, self.root)
        self.addCleanup(self.stores.images.close)
        self.addCleanup(self.stores.videos.close)
        self.reader = _Reader()
        self.reader.store = self.stores.images
        self.handoff = _feed_tests._Handoff(self.stores.images, {_OWNED_CONTEXT}, [], self.reader)
        for patch in (
            mock.patch.object(self.api, "_IMAGE_FILM_ROOT", _Root(self.handoff)),
            mock.patch.object(self.api, "_image_film_root", return_value=_Root(self.handoff)),
            mock.patch.object(self.api, "_comfy_store", return_value=self.stores.videos),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.restart()

    def restart(self) -> None:
        """A new process: a fresh cache object and no memory of resolved takes, over the same folder."""
        cache = self.api._thumb_cache_module.ThumbCache(lambda: self.root / "thumbs")
        for patch in (mock.patch.object(self.api, "_THUMB_CACHE", cache),
                      mock.patch.object(self.api, "_THUMB_SOURCES", collections.OrderedDict()),
                      mock.patch.object(self.api, "_THUMB_LEARNING", {})):
            patch.start()
            self.addCleanup(patch.stop)
        self.api.MEDIA_THUMB_CACHE.clear()
        self.api._thumb_cache_module._FINGERPRINTS.clear()
        self.cache = cache

    def published(self, key: str, prompt: str, context_id: str = _OWNED_CONTEXT, digest: str = "e") -> dict:
        return _feed_tests.MediaFeedRouteTests.published(self, key, prompt, context_id=context_id, digest=digest)

    def post(self, path: str, body: dict) -> httpx.Response:
        app = FastAPI()
        app.include_router(self.api.router)

        async def call() -> httpx.Response:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                return await client.post(path, json=body)

        return asyncio.run(call())

    def thumb(self, item_id: str, scope: str = _SCOPE, size: int = 320) -> httpx.Response:
        return self.post("/media/feed/thumb", {"schema": _SCHEMA, "kind": "media_feed_thumb", "owner_scope": scope,
                                               "item_id": item_id, "size": size})

    def clip(self, data: bytes = b"\0\0\0\x18ftypmp42" + b"m" * 5000, state: str = "ready") -> tuple[Path, SimpleNamespace]:
        path = self.root / "renders" / "take.mp4"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(data)
        record = SimpleNamespace(studio_job_id=_CLIP_ID, project_id=_PROJECT_ID, row_contract=3, state=state,
                                 published_path=str(path) if state == "ready" else None, request={})
        return path, record

    def shoot(self, record: SimpleNamespace):
        """The real take resolver over a ledger that holds ``record`` (``self.ledger.reads`` counts its reads)."""
        self.ledger = _Ledger(self.stores.videos, record, self.job_store_module.JobNotFoundError)
        return mock.patch.object(self.api, "_comfy_store", return_value=self.ledger)

    # -- picture takes -------------------------------------------------------------------------------------------

    def test_a_picture_take_answers_a_small_jpeg_drawn_once_and_then_read_from_disk(self) -> None:
        job = self.published("op-pic", "a red apple", digest="a")
        job_id = job["image_producer_job_id"]
        self.reader.pictures[job_id] = full = _png(1600, 900)

        first = self.thumb(job_id)
        self.assertEqual(first.status_code, 200, first.text)
        body = first.json()
        self.assertEqual(body["mime_type"], "image/jpeg")
        data = base64.b64decode(body["data_base64"])
        self.assertEqual(_jpeg_size(data), ("JPEG", (320, 180)))
        self.assertLess(len(first.content) * 10, len(full), "a preview, not the whole picture")

        self.restart()
        again = self.thumb(job_id)
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(again.json()["data_base64"], body["data_base64"])
        self.assertEqual(self.reader.reads, [job_id], "the published file is read once, then the kept preview")
        self.assertNotIn(self.tmp.name, first.text + again.text)

    def test_a_picture_of_another_scope_or_an_unknown_one_answers_like_unknown(self) -> None:
        foreign = self.published("op-foreign", "not ours", context_id=_FOREIGN_CONTEXT, digest="b")
        self.reader.pictures[foreign["image_producer_job_id"]] = _png(64, 64)
        self.assertEqual(self.thumb(foreign["image_producer_job_id"]).status_code, 404)
        self.assertEqual(self.thumb("imgjob_" + "9" * 32).json()["error"]["code"], "media_not_found")
        self.assertEqual(self.reader.reads, [], "nothing of another scope is read")

    # -- clip takes ----------------------------------------------------------------------------------------------

    def test_a_clip_take_answers_its_poster_frame_drawn_once_and_again_when_the_file_is_replaced(self) -> None:
        path, record = self.clip()
        seen: list = []

        def frame(source, width):
            seen.append((source, width))
            return _JPEG

        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=frame):
            first = self.thumb(_CLIP_ID)
            self.restart()
            again = self.thumb(_CLIP_ID)
            self.assertEqual(seen, [(str(path), 320)], "the second look reads the kept preview, no ffmpeg")
            path.write_bytes(b"\0\0\0\x18ftypmp42" + b"n" * 6000)  # the take's file is replaced
            os.utime(path, (time.time() + 5, time.time() + 5))
            replaced = self.thumb(_CLIP_ID)
            other = self.thumb(_CLIP_ID, scope="film_owner:prj_" + "7" * 32)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(base64.b64decode(first.json()["data_base64"]), _JPEG)
        self.assertEqual(again.json()["data_base64"], first.json()["data_base64"])
        self.assertEqual(replaced.status_code, 200)
        self.assertEqual(len(seen), 2, "a replaced file gets a new preview")
        self.assertEqual(other.status_code, 404, "a clip of another project answers like an unknown one")
        self.assertNotIn("renders", first.text + other.text)

    def test_an_unfinished_clip_is_not_ready_and_a_failed_frame_is_not_tried_again_at_once(self) -> None:
        _path, running = self.clip(state="running")
        with self.shoot(running), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=AssertionError("no ffmpeg")):
            self.assertEqual(self.thumb(_CLIP_ID).json()["error"]["code"], "thumb_not_ready")
        _path, ready = self.clip()
        calls: list = []

        def broken(source, width):
            calls.append(source)
            raise self.api.RecipeError("ffmpeg produced no poster frame.")

        with self.shoot(ready), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=broken):
            first = self.thumb(_CLIP_ID)
            second = self.thumb(_CLIP_ID)
        self.assertEqual((first.status_code, first.json()["error"]["code"]), (409, "thumb_unavailable"))
        self.assertEqual(second.json()["error"]["code"], "thumb_unavailable")
        self.assertEqual(len(calls), 1, "a failure is remembered: the page reads the take its old way meanwhile")

    def test_a_request_that_gives_up_leaves_the_preview_to_be_made_for_the_next_look(self) -> None:
        _path, record = self.clip()
        cache = self.api._thumb_cache_module.ThumbCache(lambda: self.root / "thumbs", workers=1)
        release, calls = threading.Event(), []

        def frame(source, width):
            calls.append(source)
            return _JPEG

        with self.shoot(record), mock.patch.object(self.api, "_THUMB_CACHE", cache), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=frame), \
                mock.patch.object(self.api, "THUMB_REQUEST_WAIT_SECONDS", 0.2):
            busy = cache.submit(self.api._thumb_cache_module.content_key("sha256:" + "0" * 64, "picture:320"),
                                lambda: release.wait(10) and _JPEG)
            gave_up = self.thumb(_CLIP_ID)  # its preview is still queued behind the busy one: pending
            release.set()
            busy.result(10)
            deadline = time.monotonic() + 10
            while len(list((self.root / "thumbs").rglob("*.jpg"))) < 2 and time.monotonic() < deadline:
                time.sleep(0.05)
            kept = len(list((self.root / "thumbs").rglob("*.jpg")))
            later = self.thumb(_CLIP_ID)
        self.assertEqual((gave_up.status_code, gave_up.json()["error"]["code"]), (202, "thumb_pending"))
        self.assertEqual(kept, 2, "the clip's preview was made and kept after its request had given up, unasked")
        self.assertEqual(later.status_code, 200, later.text)
        self.assertEqual(len(calls), 1, "the frame was drawn once, after the request had given up")

    def test_a_later_look_in_the_same_process_skips_the_ledger_read(self) -> None:
        job = self.published("op-memo", "a remembered picture", digest="f")
        job_id = job["image_producer_job_id"]
        self.reader.pictures[job_id] = _png(400, 300)
        self.assertEqual(self.thumb(job_id).status_code, 200)
        with mock.patch.object(self.api, "_thumb_picture_services", side_effect=AssertionError("ledger read again")):
            again = self.thumb(job_id)
        self.assertEqual(again.status_code, 200, again.text)

    def test_warm_clip_respects_current_project_approval(self) -> None:
        path, _record = self.clip()
        recipe = path.with_suffix(".flux3.json")
        recipe.write_text(json.dumps({"job_id": _CLIP_ID}), encoding="utf-8")
        project = self.root / "project"
        project.mkdir()
        manifest = {"approved_roots": [str(path.parent)]}
        project_store = mock.Mock()
        project_store.read_project.return_value = manifest
        project_store.read_shoot_state.return_value = {"state": {"jobs": [
            {"id": _CLIP_ID, "status": "ready", "savedPath": str(path)},
        ]}}
        missing = self.api._comfy_job_store_module.JobNotFoundError
        with mock.patch.object(self.api, "_shoot_take_ledger", side_effect=missing), \
                mock.patch.object(self.api, "_project_reference_directory", return_value=project), \
                mock.patch.object(self.api, "_project_store_factory", return_value=project_store), \
                mock.patch.object(self.api, "_take_removed", return_value=False), \
                mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            first = self.thumb(_CLIP_ID)
            self.assertEqual(first.status_code, 200, first.text)
            project_reads = project_store.read_project.call_count
            manifest["approved_roots"] = []
            with mock.patch.object(self.cache, "lookup", wraps=self.cache.lookup) as lookup:
                warm = self.thumb(_CLIP_ID)
                self.assertEqual(project_store.read_project.call_count, project_reads + 1)
                self.api._thumb_learn(_SCOPE, _CLIP_ID, None)
                cold = self.thumb(_CLIP_ID)
                lookup.assert_not_called()
            self.assertEqual((cold.status_code, cold.json()["error"]["code"]), (404, "media_not_found"))
            self.assertEqual((warm.status_code, warm.json()), (cold.status_code, cold.json()))
            self.assertNotIn("data_base64", warm.json())
            manifest["approved_roots"] = [str(path.parent)]
            restored = self.thumb(_CLIP_ID)
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(restored.json()["data_base64"], first.json()["data_base64"])
        frame.assert_called_once()
        self.assertEqual(project_store.read_project.call_count, project_reads + 3)

    def test_warm_clip_respects_current_recipe_identity(self) -> None:
        path, _record = self.clip()
        recipe = path.with_suffix(".flux3.json")
        project_store = mock.Mock()
        project_store.read_project.return_value = {"approved_roots": []}
        other_id = _CLIP_ID[:-1] + "2"
        project_store.read_shoot_state.return_value = {"state": {"jobs": [
            {"id": item_id, "status": "ready", "savedPath": str(path)} for item_id in (_CLIP_ID, other_id)
        ]}}
        recipe.write_text(json.dumps({"job_id": _CLIP_ID}), encoding="utf-8")
        missing = self.api._comfy_job_store_module.JobNotFoundError
        with mock.patch.object(self.api, "_shoot_take_ledger", side_effect=missing), \
                mock.patch.object(self.api, "_project_reference_directory", return_value=self.root), \
                mock.patch.object(self.api, "_project_store_factory", return_value=project_store), \
                mock.patch.object(self.api, "_take_removed", return_value=False), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from) as frame:
            first = self.thumb(_CLIP_ID)
            self.assertEqual(first.status_code, 200, first.text)
            path.write_bytes(b"new synthetic clip bytes" * 8192)
            recipe.write_text(json.dumps({"job_id": other_id}), encoding="utf-8")
            current = self.thumb(other_id)
            self.assertEqual(current.status_code, 200, current.text)
            self.assertNotEqual(first.json()["data_base64"], current.json()["data_base64"])
            refused = self.thumb(_CLIP_ID)
        self.assertEqual((refused.status_code, refused.json()["error"]["code"]), (404, "media_not_found"))
        self.assertNotIn("data_base64", refused.json())
        self.assertEqual(frame.call_count, 2)

    def test_recipe_only_clip_reuses_verified_jpeg_after_current_resolution(self) -> None:
        data = b"synthetic recipe clip" * 32768
        path, _record = self.clip(data)
        path.with_suffix(".flux3.json").write_text(json.dumps({
            "job_id": _CLIP_ID, "published_file_sha256": hashlib.sha256(data).hexdigest(),
        }), encoding="utf-8")
        project = self.root / "project"
        project.mkdir()
        project_store = mock.Mock()
        project_store.read_project.return_value = {"approved_roots": [str(path.parent)]}
        project_store.read_shoot_state.return_value = {"state": {"jobs": []}}
        cache_module = self.api._thumb_cache_module
        with mock.patch.object(self.api, "_shoot_take_ledger", side_effect=self.api._comfy_job_store_module.JobNotFoundError), \
                mock.patch.object(self.api, "_project_reference_directory", return_value=project), \
                mock.patch.object(self.api, "_project_store_factory", return_value=project_store), \
                mock.patch.object(self.api, "_take_removed", return_value=False), \
                mock.patch.object(cache_module, "_hash_clip", wraps=cache_module._hash_clip) as full_hash, \
                mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            first = self.thumb(_CLIP_ID)
            self.assertEqual(first.status_code, 200, first.text)
            reads = project_store.read_project.call_count
            again = self.thumb(_CLIP_ID)
            self.assertEqual(again.status_code, 200, again.text)
            self.assertEqual(again.json()["data_base64"], first.json()["data_base64"])
            self.assertEqual(project_store.read_project.call_count, reads + 1)
            full_hash.assert_called_once()
            frame.assert_called_once()

    def test_warm_receipt_rechecks_binding_without_reading_or_rendering_video(self) -> None:
        # Larger than the bounded fingerprint; a full read cannot pass as an edge read.
        data = b"synthetic receipt clip" * 32768
        path, record = self.clip(data)
        record.row_contract = 4
        receipt_data = {"phase": "ready", "output_sha256": hashlib.sha256(data).hexdigest(), "output_bytes": len(data)}
        ops = mock.Mock()
        ops._state_for_handle.return_value = SimpleNamespace(destination=path, record_path=self.root / "receipt",
                                                             mutex=threading.Lock())
        ops._read_record.return_value = receipt_data
        ops.saved_path_for_receipt.side_effect = lambda *a, **kw: self.api.PrivateOperations.saved_path_for_receipt(ops, *a, **kw)
        store = mock.Mock()
        mismatch = RuntimeError("use V4 row")
        mismatch.reason_code = "project_scope_mismatch"
        store.get_job.side_effect = mismatch
        cache_module = self.api._thumb_cache_module
        with mock.patch.object(self.api, "_comfy_store", return_value=store), \
                mock.patch.object(self.api, "_read_ledger_row", return_value=record) as row, \
                mock.patch.object(self.api, "_private_ops", return_value=ops), \
                mock.patch.object(self.api, "_take_removed", return_value=False), \
                mock.patch.object(self.api, "_run", side_effect=AssertionError("no ffmpeg")) as ffmpeg, \
                mock.patch.object(cache_module, "_hash_clip", wraps=cache_module._hash_clip) as full_hash, \
                mock.patch.object(self.api._private_operations_module, "_sha256_file",
                                  side_effect=AssertionError("no uncached full hash")) as direct_hash, \
                mock.patch.object(cache_module, "_edges", wraps=cache_module._edges) as edges, \
                mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            first = self.thumb(_CLIP_ID)
            self.assertEqual(first.status_code, 200, first.text)
            full_hash.assert_called_once()
            reads, edge_reads = row.call_count, edges.call_count
            receipts = ops._read_record.call_count
            with mock.patch.object(self.cache, "submit", wraps=self.cache.submit) as submit:
                again = self.thumb(_CLIP_ID)
            self.assertEqual(again.status_code, 200, again.text)
            self.assertEqual(again.json()["data_base64"], first.json()["data_base64"])
            self.assertEqual(row.call_count, reads + 1)
            self.assertEqual(ops._read_record.call_count, receipts + 1)
            self.assertEqual(edges.call_count, edge_reads)
            full_hash.assert_called_once()
            frame.assert_called_once()
            submit.assert_not_called()
            ffmpeg.assert_not_called()
            direct_hash.assert_not_called()

            # A different current receipt cannot authorize the old JPEG even when the file has not moved.
            receipt_data["output_sha256"] = hashlib.sha256(b"a different synthetic receipt").hexdigest()
            refused = self.thumb(_CLIP_ID)
            self.assertEqual(refused.status_code, 409, refused.text)
            self.assertNotIn("data_base64", refused.json())
            full_hash.assert_called_once()
            receipt_data["output_sha256"] = hashlib.sha256(data).hexdigest()
            self.restart()
            cache_module._CLIP_DIGESTS.clear()  # as in a fresh process, only the kept JPEG is still on disk
            reopened = self.thumb(_CLIP_ID)
            self.assertEqual(reopened.status_code, 200, reopened.text)
            self.assertEqual(reopened.json()["data_base64"], first.json()["data_base64"])
            self.assertEqual(full_hash.call_count, 2, "prove the first observed version, reuse the JPEG")
            frame.assert_called_once()
            # A changed file version must be checked afresh against the current receipt, not the memoized digest.
            path.write_bytes(b"!" + data[1:])
            changed = self.thumb(_CLIP_ID)
            self.assertEqual(changed.status_code, 409, changed.text)
            self.assertNotIn("data_base64", changed.json())
            self.assertEqual(full_hash.call_count, 3)
            frame.assert_called_once()

    def test_clip_shared_job_requires_current_authorization_for_each_reader(self) -> None:
        _path, record = self.clip()
        revoked, drawing, joined, release = (threading.Event() for _ in range(4))
        missing = self.api._comfy_job_store_module.JobNotFoundError

        def resolve(*_args, **_kwargs):
            if revoked.is_set():
                raise missing()
            return record

        def draw(*_args):
            drawing.set()
            if not release.wait(5):
                raise AssertionError("fixture did not release its frame")
            return _JPEG

        jobs, results = [], []
        submit = self.cache.submit

        def track_submit(key, render):
            future = submit(key, render)
            jobs.append(future)
            if len(jobs) == 2:
                joined.set()
            return future

        with mock.patch.object(self.api, "_shoot_take", side_effect=resolve), \
                mock.patch.object(self.api, "_take_removed", return_value=False), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=draw) as frame, \
                mock.patch.object(self.cache, "submit", side_effect=track_submit):
            readers = [threading.Thread(target=lambda: results.append(self.thumb(_CLIP_ID))) for _ in range(2)]
            readers[0].start()
            try:
                self.assertTrue(drawing.wait(5))
                readers[1].start()
                self.assertTrue(joined.wait(5))
                self.assertIs(jobs[0], jobs[1])
                revoked.set()
                refused = self.thumb(_CLIP_ID)
                self.assertEqual(len(jobs), 2, "the refused request did not join the authorized job")
            finally:
                release.set()
                for reader in readers:
                    if reader.ident is not None:
                        reader.join(10)
            self.assertEqual(len(results), 2)
            for response in (*results, refused):
                self.assertEqual((response.status_code, response.json()["error"]["code"]), (404, "media_not_found"))
                self.assertNotIn("data_base64", response.json())
            revoked.clear()
            restored = self.thumb(_CLIP_ID)
            self.assertEqual(restored.status_code, 200, restored.text)
            self.assertEqual(base64.b64decode(restored.json()["data_base64"]), _JPEG)
            frame.assert_called_once()

    def test_a_clip_removed_after_its_first_look_answers_like_unknown(self) -> None:
        _path, record = self.clip()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            first = self.thumb(_CLIP_ID)
            self.assertEqual(first.status_code, 200)
            reads = self.ledger.reads
            again = self.thumb(_CLIP_ID)
            self.assertEqual(again.status_code, 200)
            self.assertEqual(again.json()["data_base64"], first.json()["data_base64"])
            self.assertEqual(self.ledger.reads, reads + 1, "a kept clip needs exactly one current ledger lookup")
            frame.assert_called_once()
            reads = self.ledger.reads
            with mock.patch.object(self.api, "_take_removed", return_value=True):  # Delete marked it removed
                removed = self.thumb(_CLIP_ID)
        self.assertEqual(removed.status_code, 404, "the resolver's take-delete check refuses it, as /media/feed/poster")
        self.assertGreater(self.ledger.reads, reads)

    def test_a_remembered_clip_refused_by_its_resolver_answers_like_unknown(self) -> None:
        path, record = self.clip()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)
            path.write_bytes(b"\0\0\0\x18ftypmp42" + b"x" * 7000)  # changed behind the ledger's back
            os.utime(path, (time.time() + 5, time.time() + 5))
            self.ledger.refuse = True  # the receipt no longer matches: the resolver refuses the take
            changed = self.thumb(_CLIP_ID)
        self.assertEqual((changed.status_code, changed.json()["error"]["code"]), (404, "media_not_found"))
        self.assertNotIn("data_base64", changed.json())
        self.assertEqual(frame.call_count, 1, "no frame of a file the resolver refuses")

    # -- a preview is kept only for the content it was drawn from --------------------------------------------------

    def held(self, workers: int = 1):
        """A cache whose workers are all held by jobs of their own until the returned event is set."""
        cache = self.api._thumb_cache_module.ThumbCache(lambda: self.root / "thumbs", workers=workers)
        release, started = threading.Event(), threading.Semaphore(0)
        blockers = [cache.submit(self.api._thumb_cache_module.content_key(f"sha256:{n:064x}", "picture:320"),
                                 lambda: (started.release(), release.wait(10)) and _JPEG) for n in range(workers)]
        for _ in range(workers):
            self.assertTrue(started.acquire(timeout=10))
        return cache, release, blockers

    def kept_under(self, path: Path, variant: str = "clip-poster:320") -> bytes | None:
        """What the folder holds under the key of the file now at ``path`` (read by a new process, as at a restart)."""
        module = self.api._thumb_cache_module
        module._FINGERPRINTS.clear()
        key = module.content_key(module.fingerprint(path), variant)
        entry = self.root / "thumbs" / key[:2] / f"{key}.jpg"
        return entry.read_bytes() if entry.exists() else None

    def ask_while(self, cache, during) -> httpx.Response:
        """Ask for the clip's preview; once its job is queued, run ``during`` (the job's worker is still held)."""
        answers: list = []
        with mock.patch.object(cache, "submit", wraps=cache.submit) as submit:
            asker = threading.Thread(target=lambda: answers.append(self.thumb(_CLIP_ID)))
            asker.start()
            deadline = time.monotonic() + 10
            while not submit.call_count and time.monotonic() < deadline:
                time.sleep(0.01)
            during()
            asker.join(30)
        return answers[0]

    def test_a_clip_swapped_while_its_preview_waited_leaves_nothing_under_its_key(self) -> None:
        a_bytes = b"\0\0\0\x18ftypmp42" + b"A" * 5000
        path, record = self.clip(a_bytes)
        aside = path.with_name("aside.mp4")
        cache, release, _blockers = self.held()

        def swap_and_release() -> None:
            os.replace(path, aside)
            path.write_bytes(b"\0\0\0\x18ftypmp42" + b"B" * 6000)  # B at A's path while A's job waits
            release.set()

        with self.shoot(record), mock.patch.object(self.api, "_THUMB_CACHE", cache), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from):
            during = self.ask_while(cache, swap_and_release)
        os.replace(aside, path)  # A is back
        self.assertIsNone(self.kept_under(path), "nothing drawn from B is kept under A's key")

        self.restart()  # a new process draws A from A ...
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from):
            first = self.thumb(_CLIP_ID)
        self.restart()  # ... and the next new process reads it from disk without drawing
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=AssertionError("drawn again")):
            cold = self.thumb(_CLIP_ID)
        expected = base64.b64encode(_drawn_from(io.BytesIO(a_bytes))).decode("ascii")
        self.assertEqual((first.status_code, first.json().get("data_base64")), (200, expected), first.text)
        self.assertEqual((cold.status_code, cold.json().get("data_base64")), (200, expected), cold.text)
        self.assertEqual(self.kept_under(path), _drawn_from(io.BytesIO(a_bytes)))
        self.assertEqual(during.status_code, 202, "the request that waited for A's job is asked again, not answered with B")
        self.assertEqual(during.json()["error"]["code"], "thumb_pending")

    def test_a_clip_moved_away_while_its_preview_waited_is_drawn_once_it_is_back(self) -> None:
        a_bytes = b"\0\0\0\x18ftypmp42" + b"A" * 5000
        path, record = self.clip(a_bytes)
        aside = path.with_name("aside.mp4")
        cache, release, _blockers = self.held()

        def move_and_release() -> None:
            os.replace(path, aside)
            release.set()

        with self.shoot(record), mock.patch.object(self.api, "_THUMB_CACHE", cache), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from):
            during = self.ask_while(cache, move_and_release)
            os.replace(aside, path)
            back = self.thumb(_CLIP_ID)  # same process: the move was no failure to remember
        self.assertEqual(during.status_code, 202, during.text)
        self.assertEqual((back.status_code, back.json().get("data_base64")),
                         (200, base64.b64encode(_drawn_from(io.BytesIO(a_bytes))).decode("ascii")), back.text)

    def test_a_clip_rewritten_while_it_is_drawn_leaves_nothing_under_its_key(self) -> None:
        a_bytes = b"\0\0\0\x18ftypmp42" + b"A" * 5000
        path, record = self.clip(a_bytes)
        info = path.stat()

        def rewrite_then_draw(source, width) -> bytes:
            Path(source).write_bytes(b"\0\0\0\x18ftypmp42" + b"B" * 5000)  # rewritten in place during the drawing
            return _drawn_from(source)

        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=rewrite_then_draw):
            during = self.thumb(_CLIP_ID)
        path.write_bytes(a_bytes)
        os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))  # A back as it was
        self.assertEqual(during.status_code, 202, during.text)
        self.assertIsNone(self.kept_under(path), "B's frame is not kept under A's key")
        self.restart()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from):
            after = self.thumb(_CLIP_ID)
        self.assertEqual(after.json().get("data_base64"), base64.b64encode(_drawn_from(io.BytesIO(a_bytes))).decode("ascii"))

    def test_a_remembered_clip_that_now_names_another_file_is_not_drawn_under_the_old_key(self) -> None:
        path, record = self.clip(b"\0\0\0\x18ftypmp42" + b"A" * 5000)
        other = path.with_name("moved.mp4")
        other.write_bytes(b_bytes := b"\0\0\0\x18ftypmp42" + b"B" * 6000)
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", side_effect=_drawn_from):
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)  # remembered: this take is that file
            record.published_path = str(other)  # the take's receipt names another file now
            changed = self.thumb(_CLIP_ID, size=256)  # a size not kept yet: a drawing
            again = self.thumb(_CLIP_ID, size=256)
        self.assertIsNone(self.kept_under(path, "clip-poster:256"), "the other file's frame is not kept under this one's key")
        self.assertEqual(changed.status_code, 202, changed.text)
        self.assertEqual(again.json().get("data_base64"), base64.b64encode(_drawn_from(io.BytesIO(b_bytes))).decode("ascii"))

    def test_a_picture_read_from_another_file_than_its_key_names_is_not_kept(self) -> None:
        job = self.published("op-swap", "a picture read again", digest="c")
        job_id = job["image_producer_job_id"]
        self.reader.pictures[job_id] = _png(400, 300)
        self.assertEqual(self.thumb(job_id).status_code, 200)  # remembered: its ledger recorded "c" * 64
        self.reader.artifact_sha256[job_id] = "d" * 64  # the read now answers another published file
        self.reader.pictures[job_id] = _png(400, 300)
        changed = self.thumb(job_id, size=256)
        key = self.api._thumb_cache_module.content_key("sha256:" + "c" * 64, "picture:256")
        self.assertFalse((self.root / "thumbs" / key[:2] / f"{key}.jpg").exists())
        self.assertEqual((changed.status_code, changed.json()["error"]["code"]), (202, "thumb_pending"))

    # -- pending is not a failure; an incomplete entry is a miss ---------------------------------------------------

    def test_a_preview_waiting_for_a_worker_answers_pending_and_is_drawn_once(self) -> None:
        _path, record = self.clip()
        cache, release, blockers = self.held(workers=4)
        frames: list = []
        with self.shoot(record), mock.patch.object(self.api, "_THUMB_CACHE", cache), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=lambda source, width: frames.append(source) or _JPEG), \
                mock.patch.object(self.api, "THUMB_REQUEST_WAIT_SECONDS", 0.2):
            waiting = self.thumb(_CLIP_ID)
            again = self.thumb(_CLIP_ID)  # asked again while the job still waits: the same job, still pending
            release.set()
            for blocker in blockers:
                blocker.result(10)
            deadline = time.monotonic() + 10
            done = self.thumb(_CLIP_ID)
            while done.status_code == 202 and time.monotonic() < deadline:
                time.sleep(0.05)
                done = self.thumb(_CLIP_ID)
        for answer in (waiting, again):
            self.assertEqual((answer.status_code, answer.json()["error"]["code"]), (202, "thumb_pending"), answer.text)
            self.assertIs(answer.json()["error"]["retryable"], True)
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(len(frames), 1, "one drawing for the job, however often it was asked for")

    def test_a_full_backlog_answers_pending_and_draws_nothing(self) -> None:
        _path, record = self.clip()
        cache = self.api._thumb_cache_module.ThumbCache(lambda: self.root / "thumbs", workers=1, max_queued=1)
        release, started = threading.Event(), threading.Event()
        blocker = cache.submit(self.api._thumb_cache_module.content_key("sha256:" + "0" * 64, "picture:320"),
                               lambda: (started.set(), release.wait(10)) and _JPEG)
        self.assertTrue(started.wait(10))
        waiting = cache.submit(self.api._thumb_cache_module.content_key("sha256:" + "1" * 64, "picture:320"), lambda: _JPEG)
        with self.shoot(record), mock.patch.object(self.api, "_THUMB_CACHE", cache), \
                mock.patch.object(self.api, "_video_poster_jpeg", side_effect=AssertionError("no drawing")):
            full = self.thumb(_CLIP_ID)  # the one queued key has a caller: no room, nothing grows
        release.set()
        self.assertEqual(blocker.result(10), _JPEG)
        self.assertEqual(waiting.result(10), _JPEG)
        self.assertEqual((full.status_code, full.json()["error"]["code"]), (202, "thumb_pending"), full.text)
        self.assertEqual(full.json()["retry_after_ms"], 1000, "asked again a little later, not at once")

    def test_a_kept_preview_cut_to_its_first_two_bytes_is_drawn_again(self) -> None:
        _path, record = self.clip()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)
            [entry] = list((self.root / "thumbs").rglob("*.jpg"))
            entry.write_bytes(b"\xff\xd8")
            self.restart()
            redrawn = self.thumb(_CLIP_ID)
            self.restart()
            kept = self.thumb(_CLIP_ID)
        expected = base64.b64encode(_JPEG).decode("ascii")
        self.assertEqual((redrawn.status_code, redrawn.json().get("data_base64")), (200, expected), redrawn.text)
        self.assertEqual((kept.status_code, kept.json().get("data_base64")), (200, expected), kept.text)
        self.assertEqual(frame.call_count, 2, "drawn again once, then read from disk")
        self.assertEqual(entry.read_bytes(), _JPEG)

    # -- one ledger read per scope; the feed starts nothing -------------------------------------------------------

    def test_the_first_picture_look_reads_the_scope_s_pictures_in_one_go(self) -> None:
        first = self.published("op-one", "the first picture", digest="1")
        second = self.published("op-two", "the second picture", digest="2")
        for job in (first, second):
            self.reader.pictures[job["image_producer_job_id"]] = _png(200, 100)
        services = mock.patch.object(self.api, "_thumb_picture_services", wraps=self.api._thumb_picture_services)
        with services as ledger:
            self.assertEqual(self.thumb(first["image_producer_job_id"]).status_code, 200)
            reads = ledger.call_count  # the scope's pictures, and the picture drawn
            self.assertEqual(self.thumb(second["image_producer_job_id"]).status_code, 200)
        self.assertEqual(ledger.call_count, reads + 1, "the second picture needs no ledger read of its own, only its drawing")

    def test_the_feed_answers_as_before_and_starts_no_work_of_its_own(self) -> None:
        job = self.published("op-feed", "a listed picture", digest="3")
        self.reader.pictures[job["image_producer_job_id"]] = _png(200, 100)
        with mock.patch.object(self.api, "_thumb_picture_services", side_effect=AssertionError("the feed made a preview")):
            listed = self.post("/media/feed", {"schema": _SCHEMA, "owner_scope": _SCOPE})
            time.sleep(0.2)
        self.assertEqual(listed.status_code, 200, listed.text)
        self.assertEqual([item["item_id"] for item in listed.json()["items"]], [job["image_producer_job_id"]])
        self.assertEqual(list((self.root / "thumbs").rglob("*")), [])
        self.assertEqual(self.reader.reads, [])


class FolderThumbTests(unittest.TestCase):
    """/media/thumb: a folder picture or clip poster is kept in the bounded folder and read back after a restart."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / "My Footage"
        self.folder.mkdir()
        # No Loose-work list yet: the artist's first request names its folder (the list's one-time seed).
        loose = self.api._loose_work_folders().path
        loose.unlink(missing_ok=True)
        self.addCleanup(loose.unlink, missing_ok=True)
        self.restart()

    def restart(self) -> None:
        cache = self.api._thumb_cache_module.ThumbCache(lambda: Path(self.tmp.name) / "thumbs")
        for patch in (mock.patch.object(self.api, "_THUMB_CACHE", cache),
                      mock.patch.object(self.api, "_THUMB_SOURCES", collections.OrderedDict()),
                      mock.patch.object(self.api, "_THUMB_LEARNING", {})):
            patch.start()
            self.addCleanup(patch.stop)
        self.api.MEDIA_THUMB_CACHE.clear()
        self.api._thumb_cache_module._FINGERPRINTS.clear()
        self.cache = cache

    def thumb(self, path: Path, size: int = 256):
        out = asyncio.run(self.api.media_thumb(self.api.MediaThumbRequest(
            path=str(path), approved_roots=[str(self.folder)], size=size, format="data_url")))
        return getattr(out, "status_code", 200), json.loads(out.body)

    def test_a_folder_picture_is_read_back_after_a_restart_without_decoding_it_again(self) -> None:
        picture = self.folder / "still.png"
        picture.write_bytes(_png(1200, 600))
        status, body = self.thumb(picture)
        self.assertEqual(status, 200, body)
        self.restart()
        with mock.patch.object(self.api, "_render_thumbnail_uncached", side_effect=AssertionError("decoded again")):
            again_status, again = self.thumb(picture)
        self.assertEqual((again_status, again["data_url"]), (200, body["data_url"]))

    def test_a_folder_clip_poster_is_kept_in_the_bounded_folder_and_the_old_poster_files_go(self) -> None:
        old = self.api._media_poster_dir() / "ab" / ("ab" + "0" * 62 + ".jpg")
        old.parent.mkdir(parents=True, exist_ok=True)
        old.write_bytes(_JPEG)
        clip = self.folder / "pan.mp4"
        clip.write_bytes(b"\0\0\0\x18ftypmp42" + b"p" * 3000)
        drawn: list = []

        def render(path, size, target):
            drawn.append((str(path), size))
            Path(target).write_bytes(_JPEG)
            return _JPEG

        with mock.patch.object(self.api, "_THUMB_OLD_POSTERS", {"cleared": False}), \
                mock.patch.object(self.api, "_media_poster_render", side_effect=render):
            status, body = self.thumb(clip, size=160)
            self.restart()
            again_status, again = self.thumb(clip, size=160)
            deadline = time.monotonic() + 10
            while old.exists() and time.monotonic() < deadline:
                time.sleep(0.05)
        self.assertEqual(status, 200, body)
        self.assertEqual((again_status, again["data_url"]), (200, body["data_url"]))
        self.assertEqual(drawn, [(str(clip), 160)])
        kept = list((Path(self.tmp.name) / "thumbs").rglob("*.jpg"))
        self.assertEqual(len(kept), 1)
        self.assertFalse(old.exists(), "the old unbounded poster folder is emptied")

    def test_a_folder_clip_rewritten_while_it_is_drawn_is_not_kept_under_its_old_key(self) -> None:
        clip = self.folder / "pan.mp4"
        clip.write_bytes(a_bytes := b"\0\0\0\x18ftypmp42" + b"A" * 3000)
        info = clip.stat()
        rewritten: list = []

        def render(path, size, target) -> bytes:
            if not rewritten:  # once: the file is rewritten in place while it is drawn
                rewritten.append(True)
                Path(path).write_bytes(b"\0\0\0\x18ftypmp42" + b"B" * 3000)
            body = _drawn_from(path)
            Path(target).write_bytes(body)
            return body

        with mock.patch.object(self.api, "_THUMB_OLD_POSTERS", {"cleared": True}), \
                mock.patch.object(self.api, "_media_poster_render", side_effect=render):
            status, _body = self.thumb(clip, size=160)
            clip.write_bytes(a_bytes)
            os.utime(clip, ns=(info.st_atime_ns, info.st_mtime_ns))  # A back as it was
            self.restart()
            again_status, again = self.thumb(clip, size=160)
        self.assertEqual((status, again_status), (200, 200))
        self.assertEqual(again["data_url"], "data:image/jpeg;base64," + base64.b64encode(_drawn_from(io.BytesIO(a_bytes))).decode("ascii"))

    def test_a_folder_picture_rewritten_while_it_is_drawn_is_kept_under_the_key_of_what_was_drawn(self) -> None:
        picture = self.folder / "still.png"
        picture.write_bytes(a_bytes := _png(300, 200))
        info = picture.stat()
        rewritten: list = []

        def render(source, size) -> bytes:
            if not rewritten:
                rewritten.append(True)
                picture.write_bytes(_png(300, 200))  # rewritten in place while it is drawn
            return _drawn_from(source)

        with mock.patch.object(self.api, "_render_thumbnail_uncached", side_effect=render):
            status, _body = self.thumb(picture)
        picture.write_bytes(a_bytes)
        os.utime(picture, ns=(info.st_atime_ns, info.st_mtime_ns))  # A back as it was
        self.restart()
        with mock.patch.object(self.api, "_render_thumbnail_uncached", side_effect=_drawn_from):
            again_status, again = self.thumb(picture)
        self.assertEqual((status, again_status), (200, 200))
        self.assertEqual(again["data_url"], "data:image/jpeg;base64," + base64.b64encode(_drawn_from(io.BytesIO(a_bytes))).decode("ascii"))


if __name__ == "__main__":
    unittest.main()
