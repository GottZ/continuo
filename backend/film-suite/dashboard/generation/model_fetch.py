"""One pinned model file into a ComfyUI models folder on this computer.

Used by the Image model picker's Download when ComfyUI runs on this computer. The file comes only from its pinned
Hugging Face address in workflows/model-sources.json (``resolve/<40-hex commit>/...``); a redirect may only lead to
Hugging Face's own file hosts. It is written to ``<name>.continuo-part`` beside the destination, never under the
final name: an interrupted download leaves the part, and the next one asks only for the rest (HTTP Range). One
download at a time holds a destination, between threads and processes alike: an exclusive OS lock on
``<name>.continuo-lock`` for the whole download. The file is put in place only when its sha256 and the size of the part
on disk are the ones on record, and never over a file that is already there. Stdlib only, so the module is loaded on
its own and needs no package.
"""
from __future__ import annotations

import errno
import hashlib
import http.client
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable

try:  # the claim on a destination: fcntl.flock on POSIX, msvcrt.locking on Windows
    import fcntl
except ImportError:  # Windows
    fcntl = None  # type: ignore[assignment]
    import msvcrt

PART_SUFFIX = ".continuo-part"
LOCK_SUFFIX = ".continuo-lock"
LOCK_BYTE = 1 << 30  # Windows: the locked byte lies past the owner's process id, which stays readable
# Windows drops the lock of a process that ended a moment later (about 5 ms measured after TerminateProcess): a claim
# is tried this often before it counts as held by another download.
CLAIM_TRIES = 20
CLAIM_PAUSE_S = 0.05
CHUNK_BYTES = 1 << 20
SPARE_BYTES = 256 * 1024 * 1024  # free space kept beyond the file itself
TIMEOUT_S = 60
ANSWER_S = 60  # the connection, TLS and the answer's headers, redirects included, together: no more than this
STOP_POLL_S = 0.1  # how often Stop and ANSWER_S are looked at while the request is still on its way
MIN_PROGRESS_BYTES = 1_000_000  # a line that brings less than this in MIN_PROGRESS_S ends (the part stays for Resume)
MIN_PROGRESS_S = 60
USER_AGENT = "continuo-model-download"
HUB = "https://huggingface.co/"  # the only origin a pinned address may have
PINNED = re.compile(re.escape(HUB) + r"[A-Za-z0-9][\w.\-]*/[\w.\-]+/resolve/[0-9a-f]{40}/[^?#\s]+")
SHA256 = re.compile(r"[0-9a-f]{64}")
LOCKED_TRIES = 20  # Windows: a file a virus scanner or ComfyUI's folder scan holds open is retried this often
LOCKED_PAUSE_S = 0.25


class FetchError(Exception):
    """A finite failure; ``code`` for the page's logic, ``text`` the fact the page shows."""

    def __init__(self, code: str, text: str, *, part_kept: bool = False) -> None:
        super().__init__(text)
        self.code = code
        self.text = text
        self.part_kept = part_kept


class Stopped(Exception):
    """The person stopped the download; the part stays for the next one."""


def pinned(url: str) -> bool:
    """A pinned Hugging Face address (``resolve/<40-hex commit>/...``) whose path has no empty, ``.`` or ``..`` part and
    no encoded slash or backslash inside a part (the server would resolve it to another file)."""
    if not isinstance(url, str) or not PINNED.fullmatch(url):
        return False
    parts = [urllib.parse.unquote(part) for part in urllib.parse.urlsplit(url).path.split("/")[1:]]
    return all(part not in ("", ".", "..") and "/" not in part and "\\" not in part for part in parts)


def shown(path: Path | str) -> str:
    """A path as a person reads it: without Windows' long-path prefix."""
    text = str(path)
    if text.startswith("\\\\?\\UNC\\"):
        return "\\\\" + text[8:]
    return text[4:] if text.startswith("\\\\?\\") else text


def amount(count: int) -> str:
    return f"{count / 1e9:.1f} GB" if count >= 1e9 else f"{count / 1e6:.0f} MB" if count >= 1e6 else f"{count / 1e3:.0f} KB"


def _exists(dest: Path, part: Path, text: str) -> FetchError:
    """A file of the destination's name is there and stays; what Continuo loaded stays beside it, named."""
    kept = part.stat().st_size if part.is_file() else 0
    if kept:
        text += f". {part.name} ({amount(kept)}) stayed beside it in {shown(dest.parent)}"
    return FetchError("exists", text, part_kept=bool(kept))


def file_host_allowed(url: str) -> bool:
    """Hugging Face itself or one of its file hosts (*.hf.co), over https."""
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and (host == "huggingface.co" or host.endswith(".hf.co") or host.endswith(".huggingface.co"))


class _HostRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001 - urllib's signature
        target = urllib.parse.urljoin(req.full_url, newurl)
        if not file_host_allowed(target):
            host = urllib.parse.urlsplit(target).hostname or "an unknown host"
            raise FetchError("redirect", f"Hugging Face sent the download on to {host}, which is not one of its file hosts")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(_HostRedirects())


def part_path(dest: Path) -> Path:
    return dest.with_name(dest.name + PART_SUFFIX)


def lock_path(dest: Path) -> Path:
    return dest.with_name(dest.name + LOCK_SUFFIX)


def _claim(path: Path) -> int:
    """Claim one destination for the whole download: an exclusive OS lock on ``<name>.continuo-lock``, which a second
    download refuses at once, in this process or another (two Continuo backends on one folder). The system drops the
    lock when its owner ends, so a download that crashed leaves no claim behind; the file holds the owner's process id."""
    busy = FetchError("busy", "Another download of this file into this folder is running")
    for _attempt in range(3):
        try:
            fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        except OSError as exc:
            # A lock file that is there (one left read-only) is named with its folder, so a person can remove it.
            where = f"The lock file {path.name} in {shown(path.parent)}" if os.path.lexists(path) else f"The folder {path.parent.name}"
            raise FetchError("no_write", f"{where} could not be written ({exc.strerror or 'refused'})") from exc
        try:
            if fcntl is not None:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                for attempt in range(CLAIM_TRIES):
                    try:
                        os.lseek(fd, LOCK_BYTE, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                        break
                    except OSError:
                        if attempt == CLAIM_TRIES - 1:
                            raise
                        time.sleep(CLAIM_PAUSE_S)
        except OSError as exc:
            os.close(fd)
            raise busy from exc
        if fcntl is not None:
            try:
                same = os.path.samestat(os.fstat(fd), os.stat(path))
            except OSError:
                same = False
            if not same:  # its owner before removed the name after this open: claim the name as it is now
                os.close(fd)
                continue
        try:
            os.ftruncate(fd, 0)
            os.lseek(fd, 0, os.SEEK_SET)
            os.write(fd, str(os.getpid()).encode("ascii"))
        except OSError:
            pass  # the process id is a note for a person; the lock is the claim
        return fd
    raise busy


def _release(fd: int, path: Path) -> None:
    """Give up the claim. On POSIX the name goes while the lock is still held (a download that opened the old name
    finds it gone and claims anew); on Windows an open name cannot go, so it goes after the lock, if no one opened it."""
    try:
        if fcntl is not None:
            try:
                os.unlink(path)
            except OSError:
                pass
        else:
            try:
                os.lseek(fd, LOCK_BYTE, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            except OSError:
                pass
    finally:
        os.close(fd)
    if fcntl is None:
        try:
            os.unlink(path)
        except OSError:
            pass  # another download opened it meanwhile and removes it in its turn


def _on_disk(part: Path) -> int:
    """The size of the part as the file system holds it (os.fstat of an open handle), -1 when it is gone."""
    try:
        with part.open("rb") as handle:
            return os.fstat(handle.fileno()).st_size
    except OSError:
        return -1


def long_path(path: Path | str) -> Path:
    """On Windows an absolute path in its long form (``\\\\?\\``), so a deep models folder plus a subfolder and the
    part suffix still opens past 260 characters; elsewhere the path as it is."""
    path = Path(path)
    if os.name != "nt" or not path.is_absolute():
        return path
    text = str(path)
    if text.startswith("\\\\?\\"):
        return path
    if text.startswith("\\\\"):
        return Path("\\\\?\\UNC\\" + text[2:])
    return Path("\\\\?\\" + text)


def _when_free(action: Callable[[], None]) -> None:
    """Run a rename or delete; on Windows a file held open by another program refuses it for a moment, so retry."""
    for attempt in range(LOCKED_TRIES):
        try:
            action()
            return
        except PermissionError:
            if os.name != "nt" or attempt == LOCKED_TRIES - 1:
                raise
            time.sleep(LOCKED_PAUSE_S)


def _answer(open_url: Callable, request: urllib.request.Request, stop: threading.Event | None):  # noqa: ANN202
    """``open_url(request)`` on a thread of its own, so Stop and ANSWER_S hold while the server is still connecting, in
    the TLS handshake or sending its headers (TIMEOUT_S holds only per receive: a server that sends a byte now and then
    would hold the line). An answer, or an HTTP error, that comes after Stop or ANSWER_S is closed unread; that thread
    ends with its own timeout. Raises what open_url raised, Stopped, or FetchError("connection")."""
    box: dict = {}
    done = threading.Event()
    guard = threading.Lock()

    def run() -> None:
        try:
            answer = open_url(request, timeout=TIMEOUT_S)
        except BaseException as exc:  # noqa: BLE001 - handed to the waiting thread
            answer, error = None, exc
        else:
            error = None
        with guard:
            late = box.get("gone", False)
            box.update(answer=answer, error=error)
            done.set()
        if late:  # an answer, or an HTTP error that holds the connection (urllib's HTTPError), closed unread
            for thing in (answer, error):
                close = getattr(thing, "close", None)
                if callable(close):
                    try:
                        close()
                    except Exception:  # noqa: BLE001 - nothing more to do with it
                        pass

    threading.Thread(target=run, name="film-suite-model-request", daemon=True).start()
    deadline = time.monotonic() + ANSWER_S
    while not done.wait(STOP_POLL_S):
        stopped = stop is not None and stop.is_set()
        if stopped or time.monotonic() >= deadline:
            with guard:
                if not done.is_set():
                    box["gone"] = True
                    if stopped:
                        raise Stopped()
                    raise FetchError("connection", f"Hugging Face did not answer within {ANSWER_S:g} s")
    if box["error"] is not None:
        raise box["error"]
    return box["answer"]


def _http_failure(status: int) -> FetchError:
    if status in (401, 403):
        return FetchError("refused", f"Hugging Face refused the download (HTTP {status}): the file needs a sign-in or an accepted licence")
    if status == 404:
        return FetchError("gone", "Hugging Face no longer has the pinned file (HTTP 404)")
    return FetchError("http", f"Hugging Face answered HTTP {status}", part_kept=True)


_CONTENT_RANGE = re.compile(r"bytes (\d+)-\d+/(?:\d+|\*)")


def _range_start(response) -> int | None:  # noqa: ANN001 - an http.client response or a test's stand-in
    """Where the body of a 206 starts (its Content-Range), or None when it does not say."""
    headers = getattr(response, "headers", None)
    match = _CONTENT_RANGE.fullmatch(((headers.get("Content-Range") if headers is not None else None) or "").strip())
    return int(match.group(1)) if match else None


def _publish(part: Path, dest: Path) -> bool:
    """Put the checked part in place without ever replacing a file that is there. False when the part's own name
    could not be removed afterwards (a hard link: the file is in place, the part's name stays beside it)."""
    try:
        os.link(part, dest)
    except FileExistsError as exc:
        raise _exists(dest, part, "Another file of this name arrived in the folder meanwhile; it was left as it is") from exc
    except OSError:
        # A file system without hard links (FAT, exFAT, some shares): claim the name with an empty file of our own,
        # then move the part onto it.
        try:
            fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        except FileExistsError as exc:
            raise _exists(dest, part, "Another file of this name arrived in the folder meanwhile; it was left as it is") from exc
        os.close(fd)
        try:
            _when_free(lambda: os.replace(part, dest))  # win_io: exempt (a fresh model file of many GB: _when_free waits longer)
        except OSError as exc:
            os.unlink(dest)
            raise FetchError("locked", "The checked file could not be put in place: another program holds it open",
                             part_kept=True) from exc
        return True
    try:
        _when_free(lambda: os.unlink(part))
    except FileNotFoundError:
        return True  # the part's name is gone already: nothing stayed beside the file
    except OSError:
        return False
    return True


def _subfolders(base: Path, folder: Path) -> None:
    """Create the subfolders from ``base``, a folder of ComfyUI's that is there already, down to ``folder``: never
    ``base`` itself nor anything above it (no models folder, no folder of a kind)."""
    if not base.is_dir():
        raise FetchError("no_folder", f"There is no folder {base}; Continuo creates only subfolders in a folder ComfyUI has")
    try:
        below = folder.relative_to(base).parts
    except ValueError as exc:
        raise FetchError("no_folder", f"{folder} is not inside {base}") from exc
    current = base
    for name in below:
        if name in ("", ".", ".."):
            raise FetchError("no_folder", f"{folder} is not inside {base}")
        current = current / name
        try:
            current.mkdir(exist_ok=True)
        except OSError as exc:
            raise FetchError("no_write", f"The folder {current.name} could not be created ({exc.strerror or 'refused'})") from exc


def fetch(url: str, dest: Path, size: int, sha256: str, *, base: Path, stop: threading.Event | None = None,
          progress: Callable[[int], None] | None = None, checking: Callable[[int], None] | None = None,
          open_url: Callable | None = None) -> bool:
    """Download ``url`` to ``dest``: resumed from its part, checked by size and sha256, put in place without replacing.

    ``base`` is the folder ComfyUI reads this kind of file from; it must be there, and only the subfolders between it
    and ``dest`` are created. ``progress`` gets the bytes of the part, ``checking`` the bytes of a kept part read back for
    its sha256 so far. Returns False when the file is in place but its part's name stayed beside it. Raises FetchError
    with the fact, or Stopped. ``open_url`` replaces the network opener (tests).
    """
    if not pinned(url):
        raise FetchError("no_source", "No pinned download address is on record for this file")
    if not isinstance(size, int) or size <= 0 or not SHA256.fullmatch(sha256 or ""):
        raise FetchError("no_check", "No size and sha256 are on record, so the file could not be checked")
    dest = long_path(dest)
    _subfolders(long_path(base), dest.parent)
    try:
        claim = _claim(lock_path(dest))
    except FetchError as exc:
        # A part from before stays for Resume when the lock cannot be written. One that another download holds ("busy")
        # is that download's.
        if exc.code == "no_write":
            exc.part_kept = part_path(dest).is_file()
        raise
    try:
        return _fetch_claimed(url, dest, size, sha256, stop, progress, checking, open_url)
    finally:
        _release(claim, lock_path(dest))


def _fetch_claimed(url: str, dest: Path, size: int, sha256: str, stop: threading.Event | None,
                   progress: Callable[[int], None] | None, checking: Callable[[int], None] | None, open_url: Callable | None) -> bool:
    """fetch() while it holds the destination's claim."""
    part = part_path(dest)
    if dest.exists():
        raise _exists(dest, part, "A file of this name is already in the folder; it was left as it is")
    have = part.stat().st_size if part.is_file() else 0
    if have > size:
        part.unlink()
        have = 0
    free = shutil.disk_usage(dest.parent).free
    if free < size - have + SPARE_BYTES:
        raise FetchError("disk_space", f"The disk has {amount(free)} free; this file needs {amount(size - have)} more, and "
                         f"{amount(SPARE_BYTES)} stay free beside it", part_kept=bool(have))
    digest = hashlib.sha256()
    if have:
        read_back = 0
        with part.open("rb") as handle:
            for block in iter(lambda: handle.read(CHUNK_BYTES), b""):
                if stop is not None and stop.is_set():
                    raise Stopped()  # reading back a part of many GB takes a while; Stop holds here too
                digest.update(block)
                read_back += len(block)
                if checking:
                    checking(read_back)
    if progress:
        progress(have)
    # At most two requests: a 206 whose Content-Range does not start at the part's size starts the part over cleanly
    # with a request for the whole file.
    for attempt in range(2):
        if have >= size:
            break
        headers = {"User-Agent": USER_AGENT}
        if have:
            headers["Range"] = f"bytes={have}-"
        request = urllib.request.Request(url, headers=headers)
        try:
            response = _answer(open_url or opener().open, request, stop)
        except FetchError as exc:
            exc.part_kept = bool(have)
            raise
        except urllib.error.HTTPError as exc:
            failure = _http_failure(exc.code)
            failure.part_kept = bool(have)
            raise failure from exc
        except (OSError, http.client.HTTPException) as exc:
            raise FetchError("connection", "The connection to Hugging Face could not be made", part_kept=bool(have)) from exc
        with response:
            status = getattr(response, "status", 200)
            final = getattr(response, "url", None) or (response.geturl() if hasattr(response, "geturl") else url)
            if not file_host_allowed(final):
                raise FetchError("redirect", "The download came from a host that is not one of Hugging Face's", part_kept=bool(have))
            if status == 206 and _range_start(response) != have:
                if not have or attempt:
                    raise FetchError("range", "Hugging Face sent another part of the file than the one asked for", part_kept=bool(have))
                have = 0  # another range than the one asked for: drop the part and ask for the whole file
                digest = hashlib.sha256()
                try:
                    _when_free(lambda: part.unlink(missing_ok=True))
                except OSError:
                    pass  # the next part is written anew ("wb") all the same
                if progress:
                    progress(0)
                continue
            if have and status != 206:
                have = 0  # the server sends the whole file: start the part over
                digest = hashlib.sha256()
            # read1: whatever has arrived, up to a block, so progress and Stop follow a slow connection closely
            read = getattr(response, "read1", None) or response.read
            window_at, window_bytes = time.monotonic(), 0  # the minimum progress: a trickle does not hold the line
            try:
                with part.open("ab" if have else "wb") as out:
                    while True:
                        if stop is not None and stop.is_set():
                            raise Stopped()
                        try:
                            block = read(CHUNK_BYTES)
                        except (OSError, http.client.HTTPException) as exc:
                            raise FetchError("connection", "The connection to Hugging Face broke off", part_kept=True) from exc
                        if not block:
                            break
                        if have + len(block) > size:
                            raise FetchError("size", f"Hugging Face sent more than the {size} bytes on record")
                        out.write(block)
                        digest.update(block)
                        have += len(block)
                        if progress:
                            progress(have)
                        window_bytes += len(block)
                        if time.monotonic() - window_at >= MIN_PROGRESS_S:
                            if window_bytes < MIN_PROGRESS_BYTES:
                                raise FetchError("connection", f"Hugging Face sent less than {MIN_PROGRESS_BYTES / 1e6:g} MB in "
                                                 f"{MIN_PROGRESS_S:g} s; the download was ended", part_kept=True)
                            window_at, window_bytes = time.monotonic(), 0
                    out.flush()
                    os.fsync(out.fileno())
            except OSError as exc:
                if exc.errno == errno.ENOSPC:
                    raise FetchError("disk_full", "The disk is full", part_kept=True) from exc
                raise FetchError("no_write", f"The file could not be written ({exc.strerror or 'refused'})", part_kept=True) from exc
            except FetchError as exc:
                if exc.code == "size":
                    part.unlink(missing_ok=True)
                raise
        break
    if have != size:
        raise FetchError("short", f"The download ended at {have} of {size} bytes", part_kept=True)
    if digest.hexdigest() != sha256:
        try:
            _when_free(lambda: part.unlink(missing_ok=True))
        except OSError as exc:
            raise FetchError("sha256", "The file's sha256 differs from the one on record; its part could not be removed: "
                             "another program holds it open", part_kept=True) from exc
        raise FetchError("sha256", "The file's sha256 differs from the one on record; the downloaded data was removed")
    # The bytes on disk, not only the bytes received: the part must hold exactly the size on record.
    on_disk = _on_disk(part)
    if on_disk != size:
        try:
            _when_free(lambda: part.unlink(missing_ok=True))
        except OSError:
            pass
        raise FetchError("size", f"The part on disk holds {max(on_disk, 0)} bytes, not the {size} on record; it was removed")
    return _publish(part, dest)
