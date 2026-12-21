"""The thumbnail cache (dashboard/thumb_cache): previews made once, kept on disk, bounded, made off the answer path.

* The key comes from the content: a replaced file gets a new preview, a moved or renamed folder keeps its previews.
* A preview made once is read back by a new cache over the same folder (a restart), without drawing it again.
* One key is drawn once however many ask at the same time; a failure is answered at once for a while, then tried again.
* The folder stays within its bound (least recently looked at first) and loses what was not looked at for long.
* A request that gives up leaves the preview to be made; a caller with its own worker thread draws there.
* A preview is kept only for the content its key names: a source replaced, moved or deleted while its job waited or
  while it was drawn leaves nothing under the old key (``held_source``).
* The backlog of distinct keys is bounded: work a caller still waits for goes first, work nobody waits for any more is
  dropped before it starts, and a full backlog answers "pending" instead of growing.
* A kept entry that is not a whole JPEG (empty, cut short, another type) is a miss and is drawn again once.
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

def _segment(marker: int, body: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + (len(body) + 2).to_bytes(2, "big") + body


def _jpeg(payload: bytes = b"preview" * 100) -> bytes:
    """A small JPEG laid out as a real one (start, a comment holding ``payload``, a frame header, a scan, the end)."""
    return (b"\xff\xd8" + _segment(0xE0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0") + _segment(0xFE, payload)
            + _segment(0xC0, b"\x08\0\x01\0\x01\x01\x01\x11\0") + _segment(0xDA, b"\x01\x01\0\0\x3f\0")
            + b"\x12\x34" * 8 + b"\xff\xd9")


JPEG = _jpeg()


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
    path.write_bytes(_jpeg(b"\0" * (size - len(_jpeg(b"")))))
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


def test_a_caller_that_gives_up_leaves_the_preview_to_be_made_and_kept(tmp_path):
    cache = _cache(tmp_path, workers=1)
    release = threading.Event()
    blocker = cache.submit(thumbs.content_key("sha256:" + "6" * 64, "picture:320"), lambda: release.wait(10) and JPEG)
    key = thumbs.content_key("sha256:" + "7" * 64, "picture:320")
    assert cache.obtain(key, lambda: JPEG, timeout=0.1) is None  # still queued behind the blocker when it gives up
    release.set()
    assert blocker.result(10) == JPEG
    deadline = time.monotonic() + 10
    while not cache.has(key) and time.monotonic() < deadline:
        time.sleep(0.02)
    assert cache.lookup(key) == JPEG


# -- a preview is kept only for the content its key names ------------------------------------------------------------

def _file(path: Path, body: bytes) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return thumbs.fingerprint(path)


def _marker(path: Path) -> bytes:
    """What a drawing of ``path`` shows: a preview that names the bytes it was drawn from."""
    return _jpeg(b"drawn from " + path.read_bytes()[:1] * 8)


def test_a_file_replaced_under_the_same_name_size_and_time_gets_a_new_identity(tmp_path):
    # Another project's folder in the same place (unpacked again from another archive): same name, same size, same
    # modified time, other bytes. The process's memory of fingerprints must not answer for the old file.
    path = tmp_path / "Project" / "output" / "take.mp4"
    first = _file(path, b"A" * 200_000)
    info = path.stat()
    incoming = path.with_name("incoming.mp4")
    incoming.write_bytes(b"B" * 200_000)
    os.utime(incoming, ns=(info.st_atime_ns, info.st_mtime_ns))
    os.replace(incoming, path)
    assert (path.stat().st_size, path.stat().st_mtime_ns) == (info.st_size, info.st_mtime_ns)
    assert thumbs.fingerprint(path) != first


def test_a_source_replaced_while_its_job_waited_leaves_nothing_under_the_old_key(tmp_path):
    cache = _cache(tmp_path / "thumbs", workers=1)
    started, release = threading.Event(), threading.Event()
    blocker = cache.submit(thumbs.content_key("sha256:" + "8" * 64, "picture:320"),
                           lambda: (started.set(), release.wait(10)) and JPEG)
    assert started.wait(10)
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 100_000)
    key = thumbs.content_key(identity, "clip-poster:320")
    drawn: list = []

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            drawn.append(clip.read_bytes()[:1])
            return _marker(clip)

    job = cache.submit(key, draw)
    aside = clip.with_name("aside.mp4")
    os.replace(clip, aside)
    clip.write_bytes(b"B" * 120_000)  # another file at the same path while the job waits
    release.set()
    assert blocker.result(10) == JPEG
    with pytest.raises(thumbs.SourceChanged):
        job.result(10)
    os.replace(aside, clip)  # A is back
    assert drawn == [], "nothing was drawn from the file that took A's place"
    assert _cache(tmp_path / "thumbs").lookup(key) is None, "a new process finds nothing under A's key"
    assert not cache.failed_recently(key), "a changed source is no failure: A is drawn at its next look"
    assert cache.obtain(key, draw, timeout=10) == _marker(clip)
    assert _cache(tmp_path / "thumbs").lookup(key) == _marker(clip)


def test_a_source_deleted_while_its_job_waited_is_no_failure(tmp_path):
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 1000)
    key = thumbs.content_key(identity, "clip-poster:320")
    body = clip.read_bytes()
    clip.unlink()

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            return _marker(clip)

    with pytest.raises(thumbs.SourceChanged):
        cache.make_here(key, draw)
    clip.write_bytes(body)
    os.utime(clip, ns=(0, int(identity.split(":")[2])))
    assert cache.make_here(key, draw) == _marker(clip), "back again: drawn at once, not refused as a failure"


def test_a_source_written_while_it_is_drawn_is_not_kept(tmp_path):
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 100_000)
    key = thumbs.content_key(identity, "clip-poster:320")

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            with open(clip, "r+b") as handle:  # rewritten in place while the drawing reads it
                handle.write(b"B" * 100_000)
            return _marker(clip)

    with pytest.raises(thumbs.SourceChanged):
        cache.make_here(key, draw)
    assert not cache.has(key)


def _moves_change_the_change_time(folder: Path) -> bool:
    probe = folder / "probe"
    probe.write_bytes(b"probe")
    before = probe.stat().st_ctime_ns
    time.sleep(0.05)  # coarse file system clocks
    os.replace(probe, folder / "probe-aside")
    os.replace(folder / "probe-aside", probe)
    changed = probe.stat().st_ctime_ns != before
    probe.unlink()
    return changed


def test_a_source_moved_away_and_back_while_it_is_drawn_is_not_kept(tmp_path):
    if os.name != "nt" and not _moves_change_the_change_time(tmp_path):
        pytest.skip("this file system keeps a moved file's change time, so a move away and back cannot be seen")
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 100_000)
    key = thumbs.content_key(identity, "clip-poster:320")
    time.sleep(0.05)  # the moves below get a change time of their own (coarse file system clocks)
    refused: list = []

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            aside, other = clip.with_name("aside.mp4"), clip.with_name("other.mp4")
            try:
                os.replace(clip, aside)
            except PermissionError:  # Windows: a file held open for a drawing cannot be moved meanwhile
                refused.append(True)
                return _marker(clip)
            other.write_bytes(b"B" * 100_000)
            os.replace(other, clip)
            drawn = _marker(clip)  # B is drawn
            os.replace(clip, other)
            os.replace(aside, clip)  # and A is back before the drawing ends
            return drawn

    if os.name == "nt":
        assert cache.make_here(key, draw) == _marker(clip) and refused == [True]
    else:
        with pytest.raises(thumbs.SourceChanged):
            cache.make_here(key, draw)
        assert not cache.has(key)


# -- the backlog of distinct keys is bounded ------------------------------------------------------------------------

def _held(cache) -> tuple[threading.Event, "object"]:
    """The cache's one worker held by a job of its own until the event is set."""
    started, release = threading.Event(), threading.Event()
    blocker = cache.submit(thumbs.content_key("sha256:" + "f" * 64, "picture:320"),
                           lambda: (started.set(), release.wait(10)) and JPEG)
    assert started.wait(10)
    return release, blocker


def _key(n: int) -> str:
    return thumbs.content_key(f"sha256:{n:064x}", "picture:320")


def test_work_a_caller_waits_for_goes_before_work_nobody_waits_for(tmp_path):
    cache = _cache(tmp_path, workers=1)
    release, blocker = _held(cache)
    order: list = []
    abandoned = cache.submit(_key(1), lambda: order.append("abandoned") or JPEG)
    cache.leave(_key(1), abandoned)  # its caller gave up (the page moved to another project)
    wanted = cache.submit(_key(2), lambda: order.append("wanted") or JPEG)
    release.set()
    assert blocker.result(10) == JPEG and wanted.result(10) == JPEG and abandoned.result(10) == JPEG
    assert order == ["wanted", "abandoned"]


def test_a_queued_job_nobody_waits_for_any_more_is_dropped_before_it_starts(tmp_path):
    now = [1000.0]
    cache = _cache(tmp_path, workers=1, monotonic=lambda: now[0])
    release, blocker = _held(cache)
    calls: list = []
    abandoned = cache.submit(_key(3), _render(calls))
    cache.leave(_key(3), abandoned)
    now[0] += thumbs.ORPHAN_SECONDS + 1
    release.set()
    assert blocker.result(10) == JPEG
    with pytest.raises(thumbs.Pending):
        abandoned.result(10)
    assert calls == [], "nobody asked for it any more: not drawn"
    assert cache.obtain(_key(3), _render(calls), timeout=10) == JPEG, "asked again: drawn"


def test_the_backlog_of_distinct_keys_is_bounded(tmp_path):
    cache = _cache(tmp_path, workers=1, max_queued=2)
    release, blocker = _held(cache)
    calls: list = []
    first, second = cache.submit(_key(4), _render(calls)), cache.submit(_key(5), _render(calls))
    third = cache.submit(_key(6), _render(calls))  # both queued jobs have a caller: no room, nothing grows
    with pytest.raises(thumbs.Pending):
        third.result(0)
    assert cache.submit(_key(4), _render(calls)) is first, "a key already queued is joined, not refused"
    cache.leave(_key(5), second)
    fourth = cache.submit(_key(7), _render(calls))  # room is made from work nobody waits for
    with pytest.raises(thumbs.Pending):
        second.result(0)
    release.set()
    assert blocker.result(10) == JPEG and first.result(10) == JPEG and fourth.result(10) == JPEG
    assert len(calls) == 2


# -- an incomplete entry is a miss --------------------------------------------------------------------------------

@pytest.mark.parametrize("stored", [
    b"",
    b"\xff\xd8",
    JPEG[: len(JPEG) // 2],
    JPEG[:-2],
    JPEG + b"\0" * 16,
    b"\xff\xd8\xff\xe0" + b"preview" * 100,
    b"\xff\xd8" + _segment(0xE0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0") + _segment(0xDA, b"\x01\x01\0\0\x3f\0") + b"\x12\x34" * 8 + b"\xff\xd9",
    b"\x89PNG\r\n\x1a\n" + b"\0" * 100,
], ids=["empty", "start-only", "half", "no-end", "trailing", "start-and-junk", "no-frame", "png"])
def test_a_kept_entry_that_is_no_whole_jpeg_is_a_miss_and_is_drawn_again_once(tmp_path, stored):
    key = thumbs.content_key("sha256:" + "4" * 64, "picture:320")
    entry = tmp_path / key[:2] / f"{key}.jpg"
    entry.parent.mkdir(parents=True)
    entry.write_bytes(stored)
    calls: list = []
    assert _cache(tmp_path).obtain(key, _render(calls), timeout=10) == JPEG
    assert calls == [1] and entry.read_bytes() == JPEG
    assert _cache(tmp_path).obtain(key, _render(calls), timeout=10) == JPEG and calls == [1]


def test_a_drawing_cut_short_is_neither_kept_nor_drawn_again_at_once(tmp_path):
    cache = _cache(tmp_path)
    calls: list = []
    key = thumbs.content_key("sha256:" + "5" * 64, "picture:320")
    assert cache.obtain(key, _render(calls, JPEG[:-40]), timeout=10) is None
    assert cache.obtain(key, _render(calls, JPEG[:-40]), timeout=10) is None
    assert not (tmp_path / key[:2] / f"{key}.jpg").exists() and calls == [1]


def test_a_drawing_that_fails_because_its_file_went_away_is_no_failure(tmp_path):
    if os.name == "nt":
        pytest.skip("on Windows the held file cannot be moved away while it is drawn")
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 1000)
    key = thumbs.content_key(identity, "clip-poster:320")
    body = clip.read_bytes()
    gone: list = []

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            if not gone:  # moved away before the drawing opened it by its path
                gone.append(True)
                os.replace(clip, clip.with_name("aside.mp4"))
            return _marker(clip)  # reads the path: fails while the file is away

    with pytest.raises(thumbs.SourceChanged):
        cache.make_here(key, draw)
    os.replace(clip.with_name("aside.mp4"), clip)
    assert clip.read_bytes() == body
    assert cache.make_here(key, draw) == _marker(clip), "back again: drawn at once, not refused as a failure"


class _FrozenStat:
    """``os`` as the cache module sees it, but the path's stat stays what it was (a file system that reports no change)."""

    def __init__(self, target: Path, frozen: os.stat_result) -> None:
        self.target, self.frozen = Path(target), frozen

    def __getattr__(self, name):
        return getattr(os, name)

    def stat(self, path, *args, **kwargs):
        return self.frozen if Path(path) == self.target else os.stat(path, *args, **kwargs)


def test_a_rewrite_the_file_system_does_not_report_is_seen_in_the_file_s_bytes(tmp_path, monkeypatch):
    # Windows reports no change time: a rewrite in place that keeps the size and sets the old modified time back shows
    # only in the bytes read through the held handle.
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 100_000)
    key = thumbs.content_key(identity, "clip-poster:320")
    monkeypatch.setattr(thumbs, "os", _FrozenStat(clip, os.stat(clip)))

    def draw() -> bytes:
        with thumbs.held_source(clip, identity):
            with open(clip, "r+b") as handle:
                handle.write(b"B" * 100_000)
            return _marker(clip)

    with pytest.raises(thumbs.SourceChanged):
        cache.make_here(key, draw)
    assert not cache.has(key)


def test_a_path_pointed_at_a_look_alike_file_after_it_was_opened_is_not_drawn(tmp_path, monkeypatch):
    if os.name == "nt":
        pytest.skip("on Windows a file held open cannot be replaced at its path")
    cache = _cache(tmp_path / "thumbs")
    clip = tmp_path / "take.mp4"
    identity = _file(clip, b"A" * 300_000)
    key = thumbs.content_key(identity, "clip-poster:320")
    info = clip.stat()
    real_open = open

    def open_then_swap(path, *args, **kwargs):  # B, same size and modified time, takes the path right after the open
        handle = real_open(path, *args, **kwargs)
        if Path(path) == clip:
            look_alike = clip.with_name("look-alike.mp4")
            look_alike.write_bytes(b"A" * 65_536 + b"B" * (300_000 - 2 * 65_536) + b"A" * 65_536)  # same first and last 64 KiB
            os.utime(look_alike, ns=(info.st_atime_ns, info.st_mtime_ns))
            os.replace(look_alike, clip)
        return handle

    monkeypatch.setattr(thumbs, "open", open_then_swap, raising=False)
    with pytest.raises(thumbs.SourceChanged):
        cache.make_here(key, lambda: _drawn_with_hold(clip, identity))
    assert not cache.has(key)


def _drawn_with_hold(clip: Path, identity: str) -> bytes:
    with thumbs.held_source(clip, identity):
        return _marker(clip)


def test_a_file_found_changed_is_read_again_not_answered_from_memory(tmp_path):
    clip = tmp_path / "take.mp4"
    right = _file(clip, b"A" * 100_000)
    memo = thumbs._memo_key(clip, clip.stat())
    wrong = right[: -64] + "0" * 64  # what a read torn by a rewrite could have left in the memory
    thumbs._remember(memo, wrong)
    assert thumbs.fingerprint(clip) == wrong
    with pytest.raises(thumbs.SourceChanged):
        with thumbs.held_source(clip, wrong):
            pass
    assert thumbs.fingerprint(clip) == right


def test_a_full_backlog_drops_the_work_nobody_asked_for_the_longest(tmp_path):
    now = [1000.0]
    cache = _cache(tmp_path, workers=1, max_queued=2, monotonic=lambda: now[0])
    release, blocker = _held(cache)
    calls: list = []
    first = cache.submit(_key(8), lambda: calls.append("first") or JPEG)
    second = cache.submit(_key(9), lambda: calls.append("second") or JPEG)
    cache.leave(_key(9), second)  # abandoned
    now[0] += 10
    cache.leave(_key(8), first)  # between two asks of a page that still shows it
    third = cache.submit(_key(10), lambda: calls.append("third") or JPEG)
    with pytest.raises(thumbs.Pending):
        second.result(0)
    release.set()
    assert blocker.result(10) == JPEG and third.result(10) == JPEG and first.result(10) == JPEG
    assert sorted(calls) == ["first", "third"]


def test_close_ends_the_old_threads_even_when_new_work_comes_after(tmp_path):
    cache = _cache(tmp_path, workers=2)
    assert cache.obtain(_key(11), lambda: JPEG, timeout=10) == JPEG
    old = list(cache._threads)
    cache.close()
    assert cache.obtain(_key(12), lambda: JPEG, timeout=10) == JPEG  # starts threads of its own
    for thread in old:
        thread.join(5)
    assert not any(thread.is_alive() for thread in old)
