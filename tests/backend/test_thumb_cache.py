"""The thumbnail cache (dashboard/thumb_cache): previews made once, kept on disk, bounded, made off the answer path.

* The key comes from the content: a replaced file gets a new preview, a moved or renamed folder keeps its previews.
* A preview made once is read back by a new cache over the same folder (a restart), without drawing it again.
* One key is drawn once however many ask at the same time; a failure is answered at once for a while, then tried again.
* The folder stays within its bound (least recently looked at first) and loses what was not looked at for long.
* A warm-up list is drawn one preview at a time and never holds up a request.
"""
from __future__ import annotations

import importlib.util
import os
import shutil
import threading
import time
from pathlib import Path

import pytest

from tests.backend.helpers import repository_root

_SPEC = importlib.util.spec_from_file_location(
    "film_suite_thumb_cache_test", repository_root() / "backend/film-suite/dashboard/thumb_cache/__init__.py")
thumbs = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(thumbs)

JPEG = b"\xff\xd8\xff\xe0" + b"preview" * 100


def _cache(root: Path, **options) -> "thumbs.ThumbCache":
    return thumbs.ThumbCache(lambda: root, **options)


def _render(calls: list, body: bytes = JPEG):
    def render() -> bytes:
        calls.append(1)
        return body
    return render


def test_the_key_follows_the_content_not_the_folder(tmp_path):
    first = tmp_path / "Project A" / "output" / "take 1.mp4"
    first.parent.mkdir(parents=True)
    first.write_bytes(b"clip" * 50_000)
    moved = tmp_path / "Project A renamed" / "output" / "take 1.mp4"
    moved.parent.mkdir(parents=True)
    shutil.copy2(first, moved)  # a moved or copied project keeps the files' modified times
    assert thumbs.fingerprint(first) == thumbs.fingerprint(moved)
    key = thumbs.content_key(thumbs.fingerprint(first), "clip-poster:320")
    assert key == thumbs.content_key(thumbs.fingerprint(moved), "clip-poster:320")
    assert key != thumbs.content_key(thumbs.fingerprint(first), "clip-poster:160")

    # The take is replaced in place: a new file under the same name gets a new key.
    stat = first.stat()
    first.write_bytes(b"clip" * 49_999 + b"CLIP")
    os.utime(first, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
    assert thumbs.fingerprint(first) != thumbs.fingerprint(moved)

    # Two other files that share size and modified time (copied out of one archive) still differ: the key reads
    # their first and last 64 KiB, not only the file system's word.
    other = tmp_path / "elsewhere" / "take 1.mp4"
    other.parent.mkdir()
    other.write_bytes(b"CLIP" + b"clip" * 49_999)
    os.utime(other, ns=(stat.st_atime_ns, moved.stat().st_mtime_ns))
    assert other.stat().st_size == moved.stat().st_size and other.stat().st_mtime_ns == moved.stat().st_mtime_ns
    assert thumbs.fingerprint(other) != thumbs.fingerprint(moved)


def test_a_preview_made_once_is_read_back_after_a_restart_without_drawing_it_again(tmp_path):
    calls: list = []
    key = thumbs.content_key("sha256:" + "a" * 64, "picture:320")
    assert _cache(tmp_path).obtain(key, _render(calls), timeout=10) == JPEG
    assert (tmp_path / key[:2] / f"{key}.jpg").read_bytes() == JPEG
    again = _cache(tmp_path).obtain(key, _render(calls), timeout=10)  # a new process: nothing in memory
    assert again == JPEG
    assert len(calls) == 1


def test_one_key_is_drawn_once_however_many_ask_at_the_same_time(tmp_path):
    cache = _cache(tmp_path, workers=4)
    started, release, calls = threading.Event(), threading.Event(), []

    def slow() -> bytes:
        calls.append(1)
        started.set()
        release.wait(10)
        return JPEG

    key = thumbs.content_key("sha256:" + "b" * 64, "picture:320")
    answers: list = []
    askers = [threading.Thread(target=lambda: answers.append(cache.obtain(key, slow, timeout=10))) for _ in range(8)]
    for asker in askers:
        asker.start()
    assert started.wait(10)
    time.sleep(0.05)
    release.set()
    for asker in askers:
        asker.join(10)
    assert answers == [JPEG] * 8
    assert len(calls) == 1


def test_a_failure_is_answered_at_once_and_tried_again_only_after_a_while(tmp_path):
    now = [1000.0]
    cache = _cache(tmp_path, monotonic=lambda: now[0])
    calls: list = []

    def broken() -> bytes:
        calls.append(1)
        raise RuntimeError("ffmpeg could not read the clip")

    key = thumbs.content_key("sha256:" + "c" * 64, "picture:320")
    assert cache.obtain(key, broken, timeout=10) is None
    assert cache.obtain(key, broken, timeout=10) is None
    assert len(calls) == 1, "no second try while the failure is fresh"
    now[0] += thumbs.FAILURE_TTL_SECONDS + 1
    assert cache.obtain(key, _render(calls), timeout=10) == JPEG
    assert len(calls) == 2


def test_what_is_not_a_jpeg_preview_is_neither_kept_nor_answered(tmp_path):
    cache = _cache(tmp_path)
    key = thumbs.content_key("sha256:" + "d" * 64, "picture:320")
    assert cache.obtain(key, lambda: b"\x89PNG\r\n\x1a\n" + b"x" * 100, timeout=10) is None
    assert not (tmp_path / key[:2] / f"{key}.jpg").exists()


def test_an_unwritable_folder_still_answers_the_preview(tmp_path):
    blocked = tmp_path / "not-a-folder"
    blocked.write_bytes(b"a file where the folder would be")
    key = thumbs.content_key("sha256:" + "e" * 64, "picture:320")
    assert _cache(blocked).obtain(key, lambda: JPEG, timeout=10) == JPEG


def _kept(root: Path, name: str, size: int, last_look: float) -> Path:
    key = thumbs.content_key("sha256:" + name * 64, "picture:320")
    path = root / key[:2] / f"{key}.jpg"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(JPEG[:4] + b"\0" * (size - 4))
    os.utime(path, (last_look, last_look))
    return path


def test_the_folder_stays_within_its_bound_least_recently_looked_at_first(tmp_path):
    now = time.time()
    oldest = _kept(tmp_path, "1", 4000, now - 5 * 86400)
    looked_at = _kept(tmp_path, "2", 4000, now - 4 * 86400)
    middle = _kept(tmp_path, "3", 4000, now - 3 * 86400)
    newest = _kept(tmp_path, "4", 4000, now - 2 * 86400)
    cache = _cache(tmp_path, max_bytes=10_000)
    assert cache.lookup(looked_at.stem) is not None  # a look renews its time (older than the touch interval)
    kept = cache.sweep(now=now)
    assert kept <= 9_000
    assert not oldest.exists() and not middle.exists()
    assert looked_at.exists() and newest.exists()


def test_a_preview_not_looked_at_for_the_idle_time_goes_and_stale_temporary_files_too(tmp_path):
    now = time.time()
    idle = _kept(tmp_path, "5", 2000, now - thumbs.MAX_IDLE_SECONDS - 60)
    recent = _kept(tmp_path, "6", 2000, now - 60)
    temporary = recent.parent / ".deadbeefdeadbeef-0000.tmp"
    temporary.write_bytes(b"half a preview")
    os.utime(temporary, (now - 7200, now - 7200))
    _cache(tmp_path).sweep(now=now)
    assert not idle.exists() and not temporary.exists()
    assert recent.exists()


def test_a_warm_list_is_drawn_one_at_a_time_and_never_holds_up_a_request(tmp_path):
    cache = _cache(tmp_path, workers=2)
    hold = threading.Event()
    lock, state = threading.Lock(), {"now": 0, "most": 0, "drawn": 0}

    def warm_render() -> bytes:
        with lock:
            state["now"] += 1
            state["most"] = max(state["most"], state["now"])
        hold.wait(10)
        with lock:
            state["now"] -= 1
            state["drawn"] += 1
        return JPEG

    keys = [thumbs.content_key("sha256:" + str(n) * 64, "picture:320") for n in range(5)]
    began = time.monotonic()
    cache.warm("film_owner:scratch", [(lambda key=key: (key, warm_render)) for key in keys])
    assert time.monotonic() - began < 1.0, "warm() hands the list over and returns"
    # While the warm-up is held, a request for another preview is answered at once.
    other = thumbs.content_key("sha256:" + "f" * 64, "picture:320")
    began = time.monotonic()
    assert cache.obtain(other, lambda: JPEG, timeout=5) == JPEG
    assert time.monotonic() - began < 2.0
    hold.set()
    deadline = time.monotonic() + 20
    while not cache.warm_idle() and time.monotonic() < deadline:
        time.sleep(0.05)
    assert state["drawn"] == 5 and state["most"] == 1
    assert all(cache.has(key) for key in keys)


def test_a_caller_on_its_own_worker_thread_draws_there_and_keeps_the_preview(tmp_path):
    cache = _cache(tmp_path)
    here, calls = threading.get_ident(), []

    def render() -> bytes:
        calls.append(threading.get_ident())
        return JPEG

    key = thumbs.content_key("file:1:2:" + "a" * 64, "picture:256")
    assert cache.make_here(key, render) == JPEG
    assert calls == [here], "no queue: drawn in the caller's thread, as before the cache"
    assert _cache(tmp_path).make_here(key, render) == JPEG
    assert calls == [here], "kept: a second caller reads it"


def test_the_newest_warm_list_is_worked_first(tmp_path):
    cache = _cache(tmp_path, workers=2)
    hold, order = threading.Event(), []

    def task(name: str, block: bool = False):
        def run():
            order.append(name)
            if block:
                hold.wait(10)
            return None
        return run

    cache.warm("film_owner:prj_" + "1" * 32, [task("old-1", block=True), task("old-2")])
    deadline = time.monotonic() + 5
    while not order and time.monotonic() < deadline:
        time.sleep(0.01)
    cache.warm("film_owner:prj_" + "2" * 32, [task("new-1"), task("new-2")])
    hold.set()
    deadline = time.monotonic() + 10
    while not cache.warm_idle() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert order == ["old-1", "new-1", "new-2", "old-2"]


def test_close_lets_the_threads_end(tmp_path):
    cache = _cache(tmp_path, workers=2)
    key = thumbs.content_key("sha256:" + "9" * 64, "picture:320")
    assert cache.obtain(key, lambda: JPEG, timeout=10) == JPEG
    threads = list(cache._threads)
    assert threads and all(thread.is_alive() for thread in threads)
    cache.close()
    for thread in threads:
        thread.join(5)
    assert not any(thread.is_alive() for thread in threads)
