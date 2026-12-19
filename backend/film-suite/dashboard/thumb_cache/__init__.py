"""Small preview pictures of takes and folder files, kept on disk (the thumbnail cache).

Without it the Media grid, the Video take list and the Image kept list read every take in full each time the page
opened: a clip ran ffmpeg for one frame per request, and a picture travelled to the page at full size (several MB
as base64 in JSON) to be shrunk there. Here each preview is made once, kept under the machine's records
(``<records>/hermes/film-suite/thumbs``) and read back on every later look, also after a restart.

* Key (``content_key``): what the source holds and how it is drawn, never where it lies. A picture take names the
  sha256 its ledger recorded for the published file; a clip or a folder file names its size, its modified time and
  the sha256 of its first and last 64 KiB (``fingerprint``). A replaced file gets a new preview; a renamed or moved
  project keeps its previews.
* Bounded: at most ``MAX_BYTES`` on disk. A preview not looked at for ``MAX_IDLE_SECONDS`` is removed, and when the
  folder is full the least recently looked at go first. A deleted take is never looked at again, so its preview goes.
* Made off the page's answer path (``submit``): at most ``workers`` previews are made at once on the cache's own
  threads, and a key that is already being made is not made twice. A warm-up list (``warm``, newest list first) puts
  one preview at a time on those threads, so requests queue behind at most one warm-up preview. A caller that already
  runs on a worker thread of its own (``make_here``) draws in that thread, as before the cache, and keeps the result.
* A failure is remembered for ``FAILURE_TTL_SECONDS``: the caller answers "unavailable" at once and the page keeps
  its old way of showing the item. No broken picture, no retry loop.

Stdlib only; loaded by file path like ``local_data``. Nothing is written until a preview is made.
"""
from __future__ import annotations

import hashlib
import importlib.util
import os
import queue
import secrets
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future
from pathlib import Path
from typing import Any, Callable, Iterable, Optional, Tuple

# The one Windows file-sharing retry rule for replaced files (studio_core/win_io.py, stdlib, by path).
_win_io_spec = importlib.util.spec_from_file_location(
    "film_suite_thumb_cache_win_io", Path(__file__).resolve().parents[1] / "studio_core" / "win_io.py")
if _win_io_spec is None or _win_io_spec.loader is None:
    raise RuntimeError("The file-sharing rule is unavailable.")
_win_io = importlib.util.module_from_spec(_win_io_spec)
_win_io_spec.loader.exec_module(_win_io)

SCHEMA = "thumb-cache/1"
MAX_BYTES = 256 * 1024 * 1024
MAX_IDLE_SECONDS = 30 * 24 * 60 * 60
# The modified time of a kept preview is its last look; it is renewed at most this often, so reads stay reads.
TOUCH_SECONDS = 6 * 60 * 60
FAILURE_TTL_SECONDS = 10 * 60
SWEEP_EVERY_SECONDS = 60 * 60
EDGE_BYTES = 64 * 1024
# A preview is a small JPEG; anything larger is not one and is neither kept nor served.
MAX_PREVIEW_BYTES = 4 * 1024 * 1024
# A warm-up list is cut to this many items, and only the newest lists are kept waiting.
WARM_MAX_ITEMS = 500
WARM_MAX_LISTS = 8
_TEMP_MAX_AGE_SECONDS = 60 * 60
_FAILURES_MAX = 4096
_HEX = frozenset("0123456789abcdef")

Render = Callable[[], bytes]
WarmTask = Callable[[], Optional[Tuple[str, Render]]]


def default_workers() -> int:
    """Two to four previews at once: enough for a grid that asks six at a time, little beside a running engine."""
    return max(2, min(4, (os.cpu_count() or 2) // 2))


def content_key(identity: str, variant: str) -> str:
    """The key of one preview: the source's content identity and the drawing (kind and size) asked for."""
    return hashlib.sha256(f"{SCHEMA}|{identity}|{variant}".encode("utf-8")).hexdigest()


def _valid_key(key: Any) -> bool:
    return isinstance(key, str) and len(key) == 64 and set(key) <= _HEX


_FINGERPRINTS: "OrderedDict[Tuple[str, int, int], str]" = OrderedDict()
_FINGERPRINTS_MAX = 20_000
_FINGERPRINTS_LOCK = threading.Lock()


def fingerprint(path: Any, stat: Optional[os.stat_result] = None) -> str:
    """A path-free identity of a file's content: size, modified time and the sha256 of its first and last 64 KiB.

    Read once per (path, size, modified time) in this process; a later call costs the caller's stat only. Raises
    OSError when the file cannot be read."""
    source = Path(path)
    info = stat if stat is not None else source.stat()
    memo = (os.path.normcase(str(source)), int(info.st_size), int(info.st_mtime_ns))
    with _FINGERPRINTS_LOCK:
        known = _FINGERPRINTS.get(memo)
        if known is not None:
            _FINGERPRINTS.move_to_end(memo)
            return known
    digest = hashlib.sha256()
    with open(source, "rb") as handle:
        digest.update(handle.read(EDGE_BYTES))
        if info.st_size > EDGE_BYTES:
            handle.seek(max(EDGE_BYTES, info.st_size - EDGE_BYTES))
            digest.update(handle.read(EDGE_BYTES))
    value = f"file:{info.st_size}:{info.st_mtime_ns}:{digest.hexdigest()}"
    with _FINGERPRINTS_LOCK:
        _FINGERPRINTS[memo] = value
        while len(_FINGERPRINTS) > _FINGERPRINTS_MAX:
            _FINGERPRINTS.popitem(last=False)
    return value


def is_preview(body: Any) -> bool:
    return isinstance(body, (bytes, bytearray)) and 0 < len(body) <= MAX_PREVIEW_BYTES and bytes(body[:2]) == b"\xff\xd8"


class ThumbCache:
    """One folder of previews (``root()`` is asked on every use, so the records folder may move under a test)."""

    def __init__(self, root: Callable[[], Any], *, max_bytes: int = MAX_BYTES, max_idle_seconds: float = MAX_IDLE_SECONDS,
                 workers: Optional[int] = None, clock: Callable[[], float] = time.time,
                 monotonic: Callable[[], float] = time.monotonic) -> None:
        self._root = root
        self.max_bytes = int(max_bytes)
        self.max_idle_seconds = float(max_idle_seconds)
        self.workers = int(workers or default_workers())
        self._clock = clock
        self._monotonic = monotonic
        self._lock = threading.Lock()
        # One sweep at a time: on Windows a file another sweep is deleting refuses a second delete (access denied, not
        # "not found"), and a sweep that counted it as still there removed one preview too many.
        self._sweep_lock = threading.Lock()
        self._jobs: "queue.SimpleQueue[Tuple[Future, Callable[[], Any]]]" = queue.SimpleQueue()
        self._threads: list[threading.Thread] = []
        self._running: dict[str, Future] = {}
        self._failed: "OrderedDict[str, float]" = OrderedDict()
        self._bytes: dict[str, int] = {}
        self._swept: dict[str, float] = {}
        self._sweeping: set[str] = set()
        self._warm_lists: "OrderedDict[str, list[WarmTask]]" = OrderedDict()
        self._warm_wake = threading.Condition(self._lock)
        self._warm_thread: Optional[threading.Thread] = None
        self._warm_busy = False

    # -- where --------------------------------------------------------------------------------------------------

    def folder(self) -> Path:
        return Path(self._root())

    @staticmethod
    def _file(root: Path, key: str) -> Path:
        return root / key[:2] / f"{key}.jpg"

    # -- read ---------------------------------------------------------------------------------------------------

    def has(self, key: str) -> bool:
        return _valid_key(key) and self._file(self.folder(), key).is_file()

    def lookup(self, key: str) -> Optional[bytes]:
        """The kept preview, or None. A hit renews its last-look time (at most every ``TOUCH_SECONDS``)."""
        if not _valid_key(key):
            return None
        root = self.folder()
        target = self._file(root, key)
        try:
            body = _win_io.read_bytes(target, MAX_PREVIEW_BYTES + 1)
        except OSError:
            self._sweep_soon(root)
            return None
        if not is_preview(body):
            return None
        try:
            if self._clock() - target.stat().st_mtime > TOUCH_SECONDS:
                os.utime(target, None)
        except OSError:
            pass
        self._sweep_soon(root)
        return body

    def failed_recently(self, key: str) -> bool:
        with self._lock:
            at = self._failed.get(key)
            if at is None:
                return False
            if self._monotonic() - at < FAILURE_TTL_SECONDS:
                return True
            del self._failed[key]
            return False

    # -- make ---------------------------------------------------------------------------------------------------

    def submit(self, key: str, render: Render) -> Future:
        """Make one preview on the cache's own threads; a key already being made answers that job's future."""
        if not _valid_key(key):
            raise ValueError("invalid preview key")
        with self._lock:
            running = self._running.get(key)
            if running is not None:
                return running
            future: Future = Future()
            self._running[key] = future
            self._start_workers()
        future.add_done_callback(lambda done, key=key: self._finished(key, done))
        self._jobs.put((future, lambda: self._make(key, render)))
        return future

    def obtain(self, key: str, render: Render, timeout: Optional[float] = None) -> Optional[bytes]:
        """The preview: kept, or made now (waiting at most ``timeout`` seconds). None when it cannot be had."""
        body = self.lookup(key)
        if body is not None:
            return body
        if self.failed_recently(key):
            return None
        try:
            return self.submit(key, render).result(timeout)
        except Exception:  # noqa: BLE001 - a timeout or a failed job: the caller's old way shows the item
            return None

    def _make(self, key: str, render: Render) -> Optional[bytes]:
        body = self.lookup(key)  # an earlier job or another process may have made it meanwhile
        if body is not None:
            return body
        if self.failed_recently(key):
            return None
        try:
            made = render()
            if not is_preview(made):
                raise ValueError("not a JPEG preview")
            made = bytes(made)
        except Exception:  # noqa: BLE001 - remembered, so the next look answers at once
            with self._lock:
                self._failed[key] = self._monotonic()
                self._failed.move_to_end(key)
                while len(self._failed) > _FAILURES_MAX:
                    self._failed.popitem(last=False)
            return None
        try:
            self._keep(key, made)
        except OSError:
            pass  # a full or read-only disk: the preview is still answered, only not kept
        return made

    def _keep(self, key: str, body: bytes) -> None:
        root = self.folder()
        target = self._file(root, key)
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.parent / f".{key[:16]}-{secrets.token_hex(4)}.tmp"
        try:
            temporary.write_bytes(body)
            _win_io.replace(temporary, target)
        finally:
            try:
                temporary.unlink()
            except OSError:
                pass
        name = str(root)
        with self._lock:
            if name in self._bytes:
                self._bytes[name] += len(body)
        self._sweep_soon(root)

    def make_here(self, key: str, render: Render) -> Optional[bytes]:
        """The preview, drawn in the caller's own thread when it is not kept (no queue, no wait behind others)."""
        if not _valid_key(key):
            return None
        body = self.lookup(key)
        if body is not None or self.failed_recently(key):
            return body
        return self._make(key, render)

    def close(self) -> None:
        """Let the cache's threads end once the jobs already queued are done (a plugin reload starts a new cache)."""
        with self._lock:
            threads = [thread for thread in self._threads if thread.is_alive()]
            self._threads = []
            self._warm_lists.clear()
            self._warm_wake.notify_all()
        for _thread in threads:
            self._jobs.put((None, None))

    def later(self, job: Callable[[], Any]) -> Future:
        """Run ``job`` on the cache's threads (housekeeping that must not hold up an answer)."""
        future: Future = Future()
        with self._lock:
            self._start_workers()
        self._jobs.put((future, job))
        return future

    def _finished(self, key: str, future: Future) -> None:
        with self._lock:
            if self._running.get(key) is future:
                del self._running[key]

    def _start_workers(self) -> None:
        # Called with self._lock held. Daemon threads: a gateway that stops never waits for a preview.
        self._threads = [thread for thread in self._threads if thread.is_alive()]
        while len(self._threads) < self.workers:
            thread = threading.Thread(target=self._work, name="film-suite-thumbs", daemon=True)
            thread.start()
            self._threads.append(thread)

    def _work(self) -> None:
        while True:
            future, job = self._jobs.get()
            if future is None:  # close(): this thread ends
                return
            if not future.set_running_or_notify_cancel():
                continue
            try:
                future.set_result(job())
            except BaseException as exc:  # noqa: BLE001 - handed to the waiter
                future.set_exception(exc)

    # -- warm-up ------------------------------------------------------------------------------------------------

    def warm(self, name: str, tasks: Iterable[WarmTask]) -> None:
        """Make the previews ``tasks`` name, one at a time, never on an answer path. Each task returns ``(key,
        render)`` or None (nothing to make). A newer list under the same name replaces the one still waiting."""
        items = list(tasks)[:WARM_MAX_ITEMS]
        with self._lock:
            self._warm_lists.pop(name, None)
            if items:
                self._warm_lists[name] = items
            while len(self._warm_lists) > WARM_MAX_LISTS:
                self._warm_lists.popitem(last=False)
            if self._warm_lists and (self._warm_thread is None or not self._warm_thread.is_alive()):
                self._warm_thread = threading.Thread(target=self._warm_loop, name="film-suite-thumbs-warm", daemon=True)
                self._warm_thread.start()
            self._warm_wake.notify()

    def warm_idle(self) -> bool:
        """No warm-up list is waiting and none of its previews is being drawn."""
        with self._lock:
            return not self._warm_lists and not self._warm_busy

    def _warm_loop(self) -> None:
        while True:
            with self._lock:
                while not self._warm_lists:
                    if not self._warm_wake.wait(timeout=30.0) and not self._warm_lists:
                        self._warm_thread = None
                        return
                name, items = next(reversed(self._warm_lists.items()))  # the newest list: the project shown now
                task = items.pop(0)
                if not items:
                    del self._warm_lists[name]
                self._warm_busy = True
            try:
                found = task()
                if found:
                    key, render = found
                    if not self.has(key) and not self.failed_recently(key):
                        self.submit(key, render).result()  # one at a time: requests are never queued behind a list
            except Exception:  # noqa: BLE001 - a warm-up never fails anything; the request makes it later
                pass
            finally:
                with self._lock:
                    self._warm_busy = False

    # -- bounds -------------------------------------------------------------------------------------------------

    def _sweep_soon(self, root: Path) -> None:
        name = str(root)
        with self._lock:
            due = (self._monotonic() - self._swept.get(name, float("-inf")) > SWEEP_EVERY_SECONDS
                   or self._bytes.get(name, 0) > self.max_bytes)
            if not due or name in self._sweeping:
                return
            self._sweeping.add(name)
            self._start_workers()
        future: Future = Future()
        self._jobs.put((future, lambda: self._sweep_once(root)))

    def _sweep_once(self, root: Path) -> int:
        try:
            return self.sweep(root)
        finally:
            with self._lock:
                self._sweeping.discard(str(root))

    def sweep(self, root: Optional[Path] = None, now: Optional[float] = None) -> int:
        """Remove previews not looked at for ``max_idle_seconds``, then the least recently looked at until the folder
        holds at most 90 % of ``max_bytes``; left-over temporary files go too. Answers the bytes kept."""
        with self._sweep_lock:
            return self._sweep(Path(root) if root is not None else self.folder(), self._clock() if now is None else now)

    def _sweep(self, folder: Path, stamp: float) -> int:
        kept: list[tuple[float, int, str]] = []
        try:
            shards = [entry for entry in os.scandir(folder)
                      if entry.is_dir(follow_symlinks=False) and len(entry.name) == 2 and set(entry.name) <= _HEX]
        except OSError:
            shards = []
        for shard in shards:
            try:
                entries = list(os.scandir(shard.path))
            except OSError:
                continue
            for entry in entries:
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if entry.name.endswith(".tmp"):
                    if stamp - info.st_mtime > _TEMP_MAX_AGE_SECONDS:
                        _unlink(entry.path)
                    continue
                if not (entry.name.endswith(".jpg") and _valid_key(entry.name[:-4]) and entry.is_file(follow_symlinks=False)):
                    continue
                if stamp - info.st_mtime > self.max_idle_seconds:
                    _unlink(entry.path)
                    continue
                kept.append((info.st_mtime, info.st_size, entry.path))
        total = sum(size for _mtime, size, _path in kept)
        if total > self.max_bytes:
            goal = self.max_bytes * 9 // 10
            for _mtime, size, path in sorted(kept):
                if total <= goal:
                    break
                if _unlink(path):
                    total -= size
        with self._lock:
            self._bytes[str(folder)] = total
            self._swept[str(folder)] = self._monotonic()
        return total


def _unlink(path: str) -> bool:
    """Whether the file is gone (also when another sweep took it first)."""
    try:
        os.unlink(path)
        return True
    except FileNotFoundError:
        return True
    except OSError:  # held open elsewhere (Windows): the next sweep tries again
        return False


__all__ = [
    "EDGE_BYTES", "FAILURE_TTL_SECONDS", "MAX_BYTES", "MAX_IDLE_SECONDS", "MAX_PREVIEW_BYTES", "SCHEMA", "ThumbCache",
    "content_key", "default_workers", "fingerprint", "is_preview",
]
