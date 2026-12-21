"""Small preview pictures of takes and folder files, kept on disk (the thumbnail cache).

Without it the Media grid, the Video take list and the Image kept list read every take in full each time the page
opened: a clip ran ffmpeg for one frame per request, and a picture travelled to the page at full size (several MB
as base64 in JSON) to be shrunk there. Here each preview is made once, kept under the machine's records
(``<records>/hermes/film-suite/thumbs``) and read back on every later look, also after a restart.

* Key (``content_key``): what the source holds and how it is drawn, never where it lies. Pictures and clips whose
  resolver checks a whole-file digest use that digest. Other clips and folder files name their size, modified time
  and the sha256 of their first and last 64 KiB (``fingerprint``). A replaced file gets a new preview; a renamed or
  moved project keeps its previews.
* Bounded: at most ``MAX_BYTES`` on disk. A preview not looked at for ``MAX_IDLE_SECONDS`` is removed, and when the
  folder is full the least recently looked at go first. A deleted take is never looked at again, so its preview goes.
* Made off the route's own threads (``submit``): at most ``workers`` previews are made at once on the cache's own
  threads, and a key that is already being made is not made twice. A caller counts as waiting until it ``leave``s;
  work a caller waits for goes before work nobody waits for any more, which is still made when the threads are free
  (the next look finds it kept) but dropped before it starts once nobody asked for it for ``ORPHAN_SECONDS``. At most
  ``max_queued`` distinct keys wait for a thread; a full backlog first drops work nobody waits for, else answers
  ``Pending`` at once instead of growing. A caller that already runs on a worker thread of its own (``make_here``)
  draws in that thread, as before the cache, and keeps the result. Nothing is made unless it is asked for.
* Kept only for the content its key names: a file is drawn while ``held_source`` holds it open and finds it to be the
  content of the key before and after the drawing; a file replaced, moved or deleted meanwhile raises
  ``SourceChanged``, nothing is kept and nothing is remembered, and the caller resolves the source again.
* A failure is remembered for ``FAILURE_TTL_SECONDS``: the caller answers "unavailable" at once and the page keeps
  its old way of showing the item. No broken picture, no retry loop. A kept entry that is not a whole JPEG (empty,
  cut short, another type) is a miss: it is drawn again once and replaced.

Stdlib only; loaded by file path like ``local_data``. Nothing is written until a preview is made.
"""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import os
import secrets
import stat as stat_module
import threading
import time
from collections import OrderedDict, deque
from concurrent.futures import Future
from pathlib import Path
from typing import Any, Callable, Iterator, Optional, Tuple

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
_TEMP_MAX_AGE_SECONDS = 60 * 60
_FAILURES_MAX = 4096
_HEX = frozenset("0123456789abcdef")
# Distinct keys waiting for a thread at most: more than a page asks for at once, so a backlog never grows without end.
MAX_QUEUED = 256
# Work nobody has waited for this long is dropped before it starts (a page asks again within a second or two while it
# still shows the item; a tile that went away does not).
ORPHAN_SECONDS = 15.0

Render = Callable[[], bytes]


class SourceChanged(Exception):
    """The source is not (any more) the content the key names: nothing is kept, nothing is remembered as a failure."""


class Pending(Exception):
    """The preview was not made yet: dropped because nobody waited for it, or no room in the backlog. Ask again."""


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

# The full digest is a fact about a particular observed file version, not approval to serve a take.
_CLIP_DIGESTS: OrderedDict[tuple, str] = OrderedDict()
_CLIP_DIGESTS_MAX = 20_000

if os.name == "nt":
    import ctypes
    import msvcrt
    from ctypes import wintypes

    class _FileBasicInfo(ctypes.Structure):
        _fields_ = [(name, ctypes.c_int64) for name in ("created", "accessed", "written", "changed")] + [
            ("attributes", wintypes.DWORD)]

    class _FileIdInfo(ctypes.Structure):
        _fields_ = [("volume", ctypes.c_uint64), ("file_id", ctypes.c_ubyte * 16)]

    _file_info = ctypes.WinDLL("kernel32", use_last_error=True).GetFileInformationByHandleEx
    _file_info.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _file_info.restype = wintypes.BOOL


def _clip_stamp(handle: Any) -> tuple:
    fd = handle.fileno()
    info = os.fstat(fd)
    if not stat_module.S_ISREG(info.st_mode):
        raise OSError("clip is not a regular file")
    if os.name == "nt":
        native = msvcrt.get_osfhandle(fd)
        file_id, basic = _FileIdInfo(), _FileBasicInfo()
        # Windows st_ctime is creation time; use the handle's actual change time and file ID instead.
        for info_class, result in ((18, file_id), (0, basic)):  # FileIdInfo, FileBasicInfo
            if not _file_info(native, info_class, ctypes.byref(result), ctypes.sizeof(result)):
                raise OSError("clip file version is unavailable")
        if not any(file_id.file_id) or not basic.changed:
            raise OSError("clip file version is unavailable")
        return (file_id.volume, bytes(file_id.file_id), info.st_size, basic.created, basic.written, basic.changed)
    if not info.st_ino:
        raise OSError("clip file version is unavailable")
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def clip_version(path: Path) -> tuple:
    with path.open("rb") as handle:
        return _clip_stamp(handle)


def _hash_clip(handle: Any) -> str:
    return hashlib.file_digest(handle, "sha256").hexdigest()


def clip_digest(path: Path) -> tuple[str, tuple]:
    """Return the whole-file digest and its observed version. Warm access reads handle metadata, not media bytes."""
    with path.open("rb") as handle:
        version = _clip_stamp(handle)
        key = (os.path.normcase(str(path)), version)
        with _FINGERPRINTS_LOCK:
            known = _CLIP_DIGESTS.get(key)
            if known is not None:
                _CLIP_DIGESTS.move_to_end(key)
                return known, version
        digest = _hash_clip(handle)
        if _clip_stamp(handle) != version:
            raise SourceChanged("the clip changed while it was verified")
    with _FINGERPRINTS_LOCK:
        _CLIP_DIGESTS[key] = digest
        _CLIP_DIGESTS.move_to_end(key)
        while len(_CLIP_DIGESTS) > _CLIP_DIGESTS_MAX:
            _CLIP_DIGESTS.popitem(last=False)
    return digest, version


def _memo_key(source: Path, info: os.stat_result) -> tuple:
    # The file's own identity is part of the memory: another file put at the same path (another project unpacked in the
    # same place) with the same size and modified time is read again, not answered with the old file's fingerprint.
    return (os.path.normcase(str(source)), int(info.st_size), int(info.st_mtime_ns), int(info.st_ino),
            int(info.st_dev), int(info.st_ctime_ns))


def _remember(memo: tuple, value: str) -> None:
    with _FINGERPRINTS_LOCK:
        _FINGERPRINTS[memo] = value
        _FINGERPRINTS.move_to_end(memo)
        while len(_FINGERPRINTS) > _FINGERPRINTS_MAX:
            _FINGERPRINTS.popitem(last=False)


def _forget(source: Path) -> None:
    """Drop what this process remembers of the file at ``source`` (it was found changed), so it is read again."""
    name = os.path.normcase(str(source))
    with _FINGERPRINTS_LOCK:
        for memo in [memo for memo in _FINGERPRINTS if memo[0] == name]:
            del _FINGERPRINTS[memo]


def _read_up_to(raw: Any, count: int) -> bytes:
    parts, left = [], count
    while left > 0:
        part = raw.read(left)
        if not part:
            break
        parts.append(part)
        left -= len(part)
    return b"".join(parts)


def _edges(handle: Any, size: int) -> str:
    """The sha256 of the first and last 64 KiB, read from the disk through a copy of the handle's descriptor: a
    buffered handle could answer a second read from what it read before, and miss a rewrite in between."""
    digest = hashlib.sha256()
    with os.fdopen(os.dup(handle.fileno()), "rb", buffering=0) as raw:
        raw.seek(0)
        digest.update(_read_up_to(raw, EDGE_BYTES))
        if size > EDGE_BYTES:
            raw.seek(max(EDGE_BYTES, size - EDGE_BYTES))
            digest.update(_read_up_to(raw, EDGE_BYTES))
    return digest.hexdigest()


def _identity(info: os.stat_result, edges: str) -> str:
    return f"file:{info.st_size}:{info.st_mtime_ns}:{edges}"


def fingerprint(path: Any, stat: Optional[os.stat_result] = None) -> str:
    """A path-free identity of a file's content: size, modified time and the sha256 of its first and last 64 KiB.

    Read once per (path, size, modified time, file identity) in this process; a later call costs the caller's stat
    only. Raises OSError when the file cannot be read."""
    source = Path(path)
    info = stat if stat is not None else source.stat()
    memo = _memo_key(source, info)
    with _FINGERPRINTS_LOCK:
        known = _FINGERPRINTS.get(memo)
        if known is not None:
            _FINGERPRINTS.move_to_end(memo)
            return known
    with open(source, "rb") as handle:
        value = _identity(info, _edges(handle, info.st_size))
    # Remembered only when the file read is still the one the stat described (not rewritten during the read).
    if _memo_key(source, source.stat()) == memo:
        _remember(memo, value)
    return value


_HELD = ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns")


def _held(info: os.stat_result) -> tuple:
    return tuple(getattr(info, name) for name in _HELD)


def _handle_is(handle: Any, named: os.stat_result) -> bool:
    """Whether the open handle is the file the path names. Elsewhere than Windows a path can be pointed at another file
    while a handle is open, so the file numbers are compared; on Windows the open handle keeps its file from being
    moved or deleted, and its file numbers may come from another source than the path's, so they are not compared."""
    if os.name == "nt":
        return True
    info = os.fstat(handle.fileno())
    return (info.st_dev, info.st_ino) == (named.st_dev, named.st_ino)


@contextlib.contextmanager
def held_source(path: Any, identity: str) -> Iterator[Any]:
    """Hold the file at ``path`` open while a preview of it is drawn, as long as it is the content ``identity`` names;
    yields the open handle (at its start), for a drawing that can read from it rather than from the path.

    Raises ``SourceChanged`` when it is not: before the drawing (replaced, moved or deleted while the job waited) and
    after it (rewritten, moved or replaced while it was drawn: the path's size, modified time, change time or file
    numbers, or the first and last 64 KiB read through the handle, differ from before the drawing). A drawing that
    fails while its file changed raises ``SourceChanged`` too. On Windows the open handle also keeps the file from
    being moved or deleted while it is drawn; elsewhere a move or a write changes the file's change time. The path is
    read the way ``fingerprint`` reads it, so the two identities compare alike. What this process remembered of a file
    found changed is dropped."""
    source = Path(path)
    try:
        handle = open(source, "rb")
    except FileNotFoundError:
        _forget(source)
        raise SourceChanged("the file is gone") from None
    with handle:
        try:
            named = os.stat(source)
        except FileNotFoundError:
            _forget(source)
            raise SourceChanged("the file is gone") from None
        edges = _edges(handle, named.st_size)
        if _identity(named, edges) != identity or not _handle_is(handle, named):
            _forget(source)
            raise SourceChanged("the file is not the content of the key")

        def changed() -> bool:
            try:
                after = os.stat(source)
            except OSError:
                return True  # moved or deleted while it was drawn
            return _held(after) != _held(named) or _edges(handle, named.st_size) != edges

        handle.seek(0)
        try:
            yield handle
        except Exception as exc:
            if changed():  # a drawing that failed because its file changed is no failure of the file
                _forget(source)
                raise SourceChanged("the file changed while it was drawn") from exc
            raise
        if changed():
            _forget(source)
            raise SourceChanged("the file changed while it was drawn")


# Markers that stand alone (no length): TEM, RST0-7. Frame headers: SOF0-15 without DHT (C4), JPG (C8), DAC (CC).
_STANDALONE = frozenset({0x01, *range(0xD0, 0xD8)})
_FRAMES = frozenset(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}


def is_preview(body: Any) -> bool:
    """Whether ``body`` is a whole JPEG: its start, a frame header, a scan, and its end as the last two bytes. A cut
    entry ends inside its scan (a scan never holds FF D9 before the end), an empty or foreign one has no start."""
    if not isinstance(body, (bytes, bytearray)) or not 4 <= len(body) <= MAX_PREVIEW_BYTES:
        return False
    data = bytes(body)
    if data[:3] != b"\xff\xd8\xff" or data[-2:] != b"\xff\xd9":
        return False
    at, framed, end = 2, False, len(data) - 2
    while at + 4 <= end:
        if data[at] != 0xFF:
            return False
        marker = data[at + 1]
        if marker == 0xFF:  # fill byte
            at += 1
            continue
        if marker in _STANDALONE:
            at += 2
            continue
        length = int.from_bytes(data[at + 2:at + 4], "big")
        if length < 2:
            return False
        if marker == 0xDA:  # the scan: its header must fit before the end, the entropy data runs to FF D9
            return framed and at + 2 + length <= end
        framed = framed or marker in _FRAMES
        at += 2 + length
    return False


class _Job:
    __slots__ = ("future", "run", "waiters", "idle_since")

    def __init__(self, future: Future, run: Callable[[], Any], now: float) -> None:
        self.future, self.run, self.waiters, self.idle_since = future, run, 1, now


class ThumbCache:
    """One folder of previews (``root()`` is asked on every use, so the records folder may move under a test)."""

    def __init__(self, root: Callable[[], Any], *, max_bytes: int = MAX_BYTES, max_idle_seconds: float = MAX_IDLE_SECONDS,
                 workers: Optional[int] = None, max_queued: int = MAX_QUEUED, orphan_seconds: float = ORPHAN_SECONDS,
                 clock: Callable[[], float] = time.time, monotonic: Callable[[], float] = time.monotonic) -> None:
        self._root = root
        self.max_bytes = int(max_bytes)
        self.max_idle_seconds = float(max_idle_seconds)
        self.workers = int(workers or default_workers())
        self.max_queued = max(1, int(max_queued))
        self.orphan_seconds = float(orphan_seconds)
        self._clock = clock
        self._monotonic = monotonic
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        # One sweep at a time: on Windows a file another sweep is deleting refuses a second delete (access denied, not
        # "not found"), and a sweep that counted it as still there removed one preview too many.
        self._sweep_lock = threading.Lock()
        # Every key being made or waiting to be made, and the waiting ones in the order they were asked for.
        self._known: dict[str, _Job] = {}
        self._queued: "OrderedDict[str, _Job]" = OrderedDict()
        self._tasks: "deque[Tuple[Future, Callable[[], Any]]]" = deque()  # the cache's own work (sweeps)
        self._ending: set[threading.Thread] = set()  # the threads close() lets end
        self._threads: list[threading.Thread] = []
        self._failed: "OrderedDict[str, float]" = OrderedDict()
        self._bytes: dict[str, int] = {}
        self._swept: dict[str, float] = {}
        self._sweeping: set[str] = set()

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
        """Make one preview on the cache's own threads; a key already being made answers that job's future. The caller
        counts as waiting for it until ``leave``. The future answers the preview, None for a failure (remembered), or
        raises ``SourceChanged`` or ``Pending`` (dropped, or no room in the backlog: ask again)."""
        if not _valid_key(key):
            raise ValueError("invalid preview key")
        dropped: list[Future] = []
        with self._lock:
            known = self._known.get(key)
            if known is not None:
                known.waiters += 1
                return known.future
            if len(self._queued) >= self.max_queued:
                idle = [(job.idle_since, name) for name, job in self._queued.items() if job.waiters <= 0]
                victim = min(idle)[1] if idle else None  # the one nobody has asked for the longest
                if victim is None:  # every queued key has a caller: the backlog does not grow
                    refused: Future = Future()
                    refused.set_exception(Pending("the backlog is full"))
                    return refused
                dropped.append(self._drop(victim))
            job = _Job(Future(), lambda: self._make(key, render), self._monotonic())
            self._known[key] = job
            self._queued[key] = job
            self._start_workers()
            self._wake.notify()
        job.future.add_done_callback(lambda done, key=key: self._finished(key, done))
        self._resolve_dropped(dropped)
        return job.future

    def leave(self, key: str, future: Future) -> None:
        """A caller of ``submit`` stops waiting (it answered, gave up or went away)."""
        with self._lock:
            job = self._known.get(key)
            if job is not None and job.future is future and job.waiters > 0:
                job.waiters -= 1
                if job.waiters == 0:
                    job.idle_since = self._monotonic()

    def obtain(self, key: str, render: Render, timeout: Optional[float] = None) -> Optional[bytes]:
        """The preview: kept, or made now (waiting at most ``timeout`` seconds). None when it cannot be had."""
        body = self.lookup(key)
        if body is not None:
            return body
        if self.failed_recently(key):
            return None
        future = self.submit(key, render)
        try:
            return future.result(timeout)
        except Exception:  # noqa: BLE001 - a timeout, a changed source or a failed job: the caller's old way shows it
            return None
        finally:
            self.leave(key, future)

    def _make(self, key: str, render: Render) -> Optional[bytes]:
        body = self.lookup(key)  # an earlier job or another process may have made it meanwhile
        if body is not None:
            return body
        if self.failed_recently(key):
            return None
        try:
            made = render()
            if not is_preview(made):
                raise ValueError("not a whole JPEG preview")
            made = bytes(made)
        except SourceChanged:
            raise  # not the source's fault: nothing kept, nothing remembered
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
        """The preview, drawn in the caller's own thread when it is not kept (no queue, no wait behind others). Raises
        ``SourceChanged`` when the drawing found its source changed."""
        if not _valid_key(key):
            return None
        body = self.lookup(key)
        if body is not None or self.failed_recently(key):
            return body
        return self._make(key, render)

    def close(self) -> None:
        """Let the cache's threads end once the jobs already queued are done (a plugin reload starts a new cache)."""
        with self._lock:
            self._ending.update(thread for thread in self._threads if thread.is_alive())
            self._threads = []
            self._wake.notify_all()

    def _finished(self, key: str, future: Future) -> None:
        with self._lock:
            job = self._known.get(key)
            if job is not None and job.future is future:
                del self._known[key]
                self._queued.pop(key, None)

    def _drop(self, key: str) -> Future:
        # Called with self._lock held; the future is resolved after the lock is let go (its callback takes the lock).
        job = self._queued.pop(key)
        del self._known[key]
        return job.future

    @staticmethod
    def _resolve_dropped(dropped: list[Future]) -> None:
        for future in dropped:
            if future.set_running_or_notify_cancel():
                future.set_exception(Pending("nobody waited for this preview"))

    def _next(self) -> Tuple[Optional[Tuple[Future, Callable[[], Any]]], list[Future]]:
        # Called with self._lock held: the cache's own work first, then the oldest key a caller waits for, then the
        # oldest key nobody waits for that was asked for recently; what nobody asked for in ORPHAN_SECONDS is dropped.
        dropped: list[Future] = []
        if self._tasks:
            return self._tasks.popleft(), dropped
        now = self._monotonic()
        wanted = orphan = None
        for key, job in list(self._queued.items()):
            if job.waiters > 0:
                wanted = key
                break
            if now - job.idle_since > self.orphan_seconds:
                dropped.append(self._drop(key))
            elif orphan is None:
                orphan = key
        key = wanted or orphan
        if key is None:
            return None, dropped
        job = self._queued.pop(key)
        return (job.future, job.run), dropped

    def _start_workers(self) -> None:
        # Called with self._lock held. Daemon threads: a gateway that stops never waits for a preview.
        self._threads = [thread for thread in self._threads if thread.is_alive()]
        while len(self._threads) < self.workers:
            thread = threading.Thread(target=self._work, name="film-suite-thumbs", daemon=True)
            thread.start()
            self._threads.append(thread)

    def _work(self) -> None:
        while True:
            with self._lock:
                while True:
                    task, dropped = self._next()
                    if task is not None or dropped:
                        break
                    if threading.current_thread() in self._ending:  # close(): ends once nothing is left to do
                        self._ending.discard(threading.current_thread())
                        return
                    self._wake.wait()
            self._resolve_dropped(dropped)
            if task is None:
                continue
            future, job = task
            if not future.set_running_or_notify_cancel():
                continue
            try:
                future.set_result(job())
            except BaseException as exc:  # noqa: BLE001 - handed to the waiter
                future.set_exception(exc)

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
            self._tasks.append((Future(), lambda: self._sweep_once(root)))
            self._wake.notify()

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
    "EDGE_BYTES", "FAILURE_TTL_SECONDS", "MAX_BYTES", "MAX_IDLE_SECONDS", "MAX_PREVIEW_BYTES", "MAX_QUEUED",
    "ORPHAN_SECONDS", "SCHEMA", "Pending", "SourceChanged", "ThumbCache", "content_key", "default_workers", "fingerprint",
    "held_source", "is_preview",
]
