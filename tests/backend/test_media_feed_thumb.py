"""POST /media/feed/thumb and the kept previews of /media/thumb (thumbnail cache, dashboard/thumb_cache).

A take of the scope's Media feed answers a small JPEG: a picture take shrunk from its published file (instead of the
whole picture going to the page), a clip take its poster frame (instead of ffmpeg on every look). The preview is drawn
once and read back from disk afterwards, also by a new process; a replaced file gets a new one. A take of another
scope answers like an unknown one and no path leaves the backend. /media/feed answers as before and starts nothing. The
folder grid's /media/thumb keeps its pictures and clip posters in the same bounded folder, and the poster files of its
old unbounded folder go.
"""
from __future__ import annotations

import asyncio
import base64
import collections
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
_JPEG = b"\xff\xd8\xff\xe0poster-frame" + b"\0" * 200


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
    material_root = None

    def __init__(self) -> None:
        self.pictures: dict[str, bytes] = {}
        self.reads: list[str] = []

    def read_published_job(self, job_id: str):
        self.reads.append(job_id)
        return self.pictures[job_id], {"mime_type": "image/png"}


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
            gave_up = self.thumb(_CLIP_ID)  # its preview is still queued behind the busy one
            release.set()
            busy.result(10)
            deadline = time.monotonic() + 10
            while len(list((self.root / "thumbs").rglob("*.jpg"))) < 2 and time.monotonic() < deadline:
                time.sleep(0.05)
            kept = len(list((self.root / "thumbs").rglob("*.jpg")))
            later = self.thumb(_CLIP_ID)
        self.assertEqual((gave_up.status_code, gave_up.json()["error"]["code"]), (409, "thumb_unavailable"))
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

    def test_a_clip_removed_after_its_first_look_answers_like_unknown(self) -> None:
        _path, record = self.clip()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG):
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)
            reads = self.ledger.reads
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)
            self.assertEqual(self.ledger.reads, reads, "a look at the kept preview reads no ledger")
            with mock.patch.object(self.api, "_take_removed", return_value=True):  # Delete marked it removed
                removed = self.thumb(_CLIP_ID)
        self.assertEqual(removed.status_code, 404, "the resolver's take-delete check refuses it, as /media/feed/poster")
        self.assertGreater(self.ledger.reads, reads)

    def test_a_remembered_clip_whose_file_changed_is_drawn_only_after_its_resolver_finds_it_again(self) -> None:
        path, record = self.clip()
        with self.shoot(record), mock.patch.object(self.api, "_video_poster_jpeg", return_value=_JPEG) as frame:
            self.assertEqual(self.thumb(_CLIP_ID).status_code, 200)
            path.write_bytes(b"\0\0\0\x18ftypmp42" + b"x" * 7000)  # changed behind the ledger's back
            os.utime(path, (time.time() + 5, time.time() + 5))
            self.ledger.refuse = True  # the receipt no longer matches: the resolver refuses the take
            changed = self.thumb(_CLIP_ID)
        self.assertEqual((changed.status_code, changed.json()["error"]["code"]), (409, "thumb_unavailable"))
        self.assertEqual(frame.call_count, 1, "no frame of a file the resolver refuses")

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


if __name__ == "__main__":
    unittest.main()
