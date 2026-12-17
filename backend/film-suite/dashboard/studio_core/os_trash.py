"""Move one file to the trash of the computer it is on, never delete it.

Used by "Delete a take" (routes/generation/take_delete_1.py): the backend knows and checks the path, so it moves the
file itself; the page needs no folder grant. Standard library only.

* Windows: the Shell's IFileOperation with FOFX_RECYCLEONDELETE and a progress sink whose PreDeleteItem aborts unless
  Windows offers to recycle the item (TSF_DELETE_RECYCLE_IF_POSSIBLE), the rule Electron's shell.trashItem uses. A drive
  without a Recycle Bin (network, removable), a file too large for it or a Recycle Bin that deletes at once therefore
  stops the operation instead of deleting. It runs in its own short-lived thread with COM initialised there.
* macOS: NSFileManager trashItemAtURL through the Objective-C runtime (libobjc), the Finder's own Trash.
* Linux and other freedesktop systems: the XDG trash specification (home trash on the same file system as the file,
  else the top directory's .Trash/<uid> or .Trash-<uid>); the .trashinfo is written first and exclusively, then the
  file is renamed in without replacing anything already there (renameat2 RENAME_NOREPLACE through posix_rename.py, else
  a hard link and unlink), which never crosses a file system (a rename that would is refused, nothing is copied).

move_to_trash raises TrashRefused(code, message) when the file cannot go to a trash; the file then stays where it was.
"""
from __future__ import annotations

import ctypes
import datetime
import errno
import os
import stat
import sys
import threading
import urllib.parse
from pathlib import Path

TIMEOUT_SECONDS = 60.0
# TRANSFER_SOURCE_FLAGS: Windows sets it in PreDeleteItem only for an item it can recycle (shobjidl_core.h).
TSF_DELETE_RECYCLE_IF_POSSIBLE = 0x00000080


class TrashRefused(Exception):
    """The file stays: ``code`` for the program, ``message`` (one sentence, a fact) for the artist."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def move_to_trash(path: str | os.PathLike[str], *, timeout: float = TIMEOUT_SECONDS) -> None:
    """Move one regular file to the trash of its computer. FileNotFoundError when it is not there; TrashRefused when it
    cannot go to a trash (it stays). Never deletes."""
    target = Path(os.path.abspath(os.fspath(path)))
    info = os.lstat(target)  # FileNotFoundError: nothing to move
    if not stat.S_ISREG(info.st_mode):
        raise TrashRefused("not_a_file", "Only a plain file is moved to the trash.")
    mover = _windows if sys.platform == "win32" else _macos if sys.platform == "darwin" else _xdg
    outcome: dict[str, BaseException | None] = {"error": None}

    def run() -> None:
        try:
            mover(target)
        except FileNotFoundError as exc:
            # Something the mover needed was missing; the file itself is only "gone" when it really is.
            outcome["error"] = TrashRefused("not_moved", "The file could not be moved to the trash.") if os.path.lexists(target) else exc
        except BaseException as exc:  # noqa: BLE001 - handed to the caller's thread
            outcome["error"] = exc

    worker = threading.Thread(target=run, name="continuo-trash", daemon=True)
    worker.start()
    worker.join(timeout)
    if worker.is_alive():
        raise TrashRefused("trash_timeout", "The trash did not answer in time; the file may still be moved there.")
    if outcome["error"] is not None:
        raise outcome["error"]
    if os.path.lexists(target):
        raise TrashRefused("not_moved", "The file is still in its folder.")


# --- Windows ---------------------------------------------------------------------------------------------------------

def _windows(target: Path) -> None:
    from ctypes import wintypes

    HRESULT = ctypes.c_long
    S_OK, E_ABORT, E_NOINTERFACE = 0, ctypes.c_long(0x80004004).value, ctypes.c_long(0x80004002).value
    COINIT_APARTMENTTHREADED, CLSCTX_ALL = 0x2, 0x17
    FOF_NO_UI = 0x0004 | 0x0010 | 0x0400 | 0x0200  # silent, no confirmation, no error UI, no mkdir confirmation
    FOFX_ADDUNDORECORD, FOFX_RECYCLEONDELETE = 0x20000000, 0x00080000

    class GUID(ctypes.Structure):
        _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD), ("Data4", ctypes.c_ubyte * 8)]

    def guid(text: str) -> GUID:
        import uuid
        value = uuid.UUID(text)
        g = GUID()
        g.Data1, g.Data2, g.Data3 = value.fields[0], value.fields[1], value.fields[2]
        g.Data4[:] = value.bytes[8:]
        return g

    clsid_file_operation = guid("3ad05575-8857-4850-9277-11b85bdb8e09")
    iid_file_operation = guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8")
    iid_shell_item = guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")
    iid_sink = guid("04b0f1a7-9490-44bc-96e1-4296a31252e2")
    iid_unknown = guid("00000000-0000-0000-c000-000000000046")

    ole32, shell32 = ctypes.windll.ole32, ctypes.windll.shell32
    ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
    ole32.CoInitializeEx.restype = HRESULT
    ole32.CoCreateInstance.argtypes = [ctypes.POINTER(GUID), ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)]
    ole32.CoCreateInstance.restype = HRESULT
    shell32.SHCreateItemFromParsingName.argtypes = [wintypes.LPCWSTR, ctypes.c_void_p, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)]
    shell32.SHCreateItemFromParsingName.restype = HRESULT

    def method(pointer: ctypes.c_void_p, index: int, *argtypes: object) -> object:
        vtable = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        return ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p, *argtypes)(vtable[index])

    def release(pointer: ctypes.c_void_p) -> None:
        if pointer:
            vtable = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
            ctypes.WINFUNCTYPE(wintypes.ULONG, ctypes.c_void_p)(vtable[2])(pointer)

    # The progress sink: every method answers S_OK except PreDeleteItem, which aborts unless Windows can recycle the
    # item. IFileOperationProgressSink: IUnknown (3) + 16 methods, in the order of shobjidl_core.h.
    def same(a: ctypes.c_void_p, b: GUID) -> bool:
        return bool(a) and ctypes.string_at(a, ctypes.sizeof(GUID)) == ctypes.string_at(ctypes.addressof(b), ctypes.sizeof(GUID))

    query_type = ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))
    count_type = ctypes.WINFUNCTYPE(wintypes.ULONG, ctypes.c_void_p)
    any_type = ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p)
    flags_type = ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p)
    seen: dict[str, int] = {"refused": 0, "result": 0, "recycled": 0}

    def query(this: int, riid: int, out: object) -> int:
        if same(riid, iid_unknown) or same(riid, iid_sink):
            out[0] = this
            return S_OK
        out[0] = None
        return E_NOINTERFACE

    def pre_delete(this: int, flags: int, item: int) -> int:
        if not flags & TSF_DELETE_RECYCLE_IF_POSSIBLE:  # module global: read at the call
            seen["refused"] += 1
            return E_ABORT
        return S_OK

    def post_delete(this: int, flags: int, item: int, result: int, created: int) -> int:
        seen["result"] = result  # the outcome Windows reports for the item (S_OK, or why it was not deleted)
        seen["recycled"] = 1 if created else 0  # the item now in the Recycle Bin; none means it was deleted outright
        return S_OK

    # Any other method: S_OK whatever it is passed (the stdcall callee cleans its own arguments only on 32-bit, where
    # each method below has its exact argument count; on 64-bit the extra arguments are ignored).
    def ok(*_args: object) -> int:
        return S_OK

    arg_counts = [0, 1, 3, 5, 4, 6, 4, 6, None, "post", 3, 7, 2, 0, 0, 0]  # methods 3..18; PreDeleteItem, PostDeleteItem
    keep = [query_type(query), count_type(lambda this: 1), count_type(lambda this: 1)]
    for count in arg_counts:
        if count is None:
            keep.append(flags_type(pre_delete))
        elif count == "post":
            keep.append(ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, HRESULT, ctypes.c_void_p)(post_delete))
        else:
            keep.append(ctypes.WINFUNCTYPE(HRESULT, ctypes.c_void_p, *([ctypes.c_void_p] * count))(ok))
    vtable = (ctypes.c_void_p * len(keep))(*[ctypes.cast(fn, ctypes.c_void_p) for fn in keep])
    sink_object = (ctypes.c_void_p * 1)(ctypes.addressof(vtable))
    sink = ctypes.c_void_p(ctypes.addressof(sink_object))

    hr = ole32.CoInitializeEx(None, COINIT_APARTMENTTHREADED)
    initialised = hr in (0, 1)  # S_OK, S_FALSE
    operation, item = ctypes.c_void_p(), ctypes.c_void_p()
    try:
        if ole32.CoCreateInstance(ctypes.byref(clsid_file_operation), None, CLSCTX_ALL, ctypes.byref(iid_file_operation), ctypes.byref(operation)) != S_OK:
            raise TrashRefused("trash_unavailable", "The Windows file operation is not available.")
        if method(operation, 5, wintypes.DWORD)(operation, FOF_NO_UI | FOFX_ADDUNDORECORD | FOFX_RECYCLEONDELETE) != S_OK:
            raise TrashRefused("trash_unavailable", "The Windows file operation is not available.")
        # The real path, so a folder linked to a network share or another drive is judged as what it is.
        if shell32.SHCreateItemFromParsingName(os.path.realpath(target), None, ctypes.byref(iid_shell_item), ctypes.byref(item)) != S_OK:
            raise TrashRefused("file_unreachable", "The file cannot be reached.")
        if method(operation, 18, ctypes.c_void_p, ctypes.c_void_p)(operation, item, sink) != S_OK:
            raise TrashRefused("trash_unavailable", "The Windows file operation is not available.")
        performed = method(operation, 21)(operation)
        aborted = wintypes.BOOL(0)
        method(operation, 22, ctypes.POINTER(wintypes.BOOL))(operation, ctypes.byref(aborted))
        refusal = _windows_outcome(refused=seen["refused"], result=seen["result"], performed=performed, aborted=aborted.value,
                                   recycled=seen["recycled"])
        if refusal is not None:
            raise refusal
    finally:
        release(item)
        release(operation)
        if initialised:
            ole32.CoUninitialize()
        del keep, vtable, sink_object


def _windows_outcome(*, refused: int, result: int, performed: int, aborted: int, recycled: int) -> TrashRefused | None:
    """What one IFileOperation delete did, from what Windows answered: ``refused`` the PreDeleteItem aborts (no
    TSF_DELETE_RECYCLE_IF_POSSIBLE), ``result`` the HRESULT PostDeleteItem reported, ``performed`` PerformOperations',
    ``aborted`` GetAnyOperationsAborted, ``recycled`` whether PostDeleteItem named the item now in the Recycle Bin.
    None only for a file in the Recycle Bin. Windows 11 answered: in the Recycle Bin 0, 0x00270008, 0, 0, 1; refused (a
    network path, the simulated "cannot recycle") 1, E_ABORT, E_ABORT, 0, 0; a file held open 0, 0x80270027, 0, 1, 0;
    erased (a delete let through on a network path) 0, 0x00270008, 0, 0, 0."""
    if refused:
        return TrashRefused("no_recycle_bin", "Windows cannot put this file in the Recycle Bin (for example on a network or "
                                              "removable drive, with a very long path, a file larger than the Recycle Bin, or a "
                                              "Recycle Bin that deletes at once).")
    failed = result if result < 0 else performed if performed < 0 else 0
    if failed or aborted:
        code = failed & 0xFFFFFFFF
        # ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION; COPYENGINE_E_SHARING_VIOLATION_SRC / _DEST
        if (code & 0xFFFF) in (32, 33) or code in (0x80270027, 0x80270028):
            return TrashRefused("file_in_use", "The file is in use by another program.")
        return TrashRefused("not_moved", f"Windows did not move the file to the Recycle Bin (0x{code:08x}).")
    if not recycled:
        return TrashRefused("deleted_not_recycled", "Windows removed the file without putting it in the Recycle Bin.")
    return None


# --- macOS ------------------------------------------------------------------------------------------------------------

def _macos(target: Path) -> None:
    import ctypes.util

    objc = ctypes.cdll.LoadLibrary(ctypes.util.find_library("objc") or "/usr/lib/libobjc.dylib")
    ctypes.cdll.LoadLibrary("/System/Library/Frameworks/Foundation.framework/Foundation")
    objc.objc_getClass.restype = ctypes.c_void_p
    objc.objc_getClass.argtypes = [ctypes.c_char_p]
    objc.sel_registerName.restype = ctypes.c_void_p
    objc.sel_registerName.argtypes = [ctypes.c_char_p]
    objc.objc_autoreleasePoolPush.restype = ctypes.c_void_p
    objc.objc_autoreleasePoolPop.argtypes = [ctypes.c_void_p]
    send = ctypes.cast(objc.objc_msgSend, ctypes.c_void_p).value

    def call(restype: object, *argtypes: object) -> object:
        return ctypes.CFUNCTYPE(restype, ctypes.c_void_p, ctypes.c_void_p, *argtypes)(send)

    sel, cls = objc.sel_registerName, objc.objc_getClass
    pool = objc.objc_autoreleasePoolPush()
    try:
        manager = call(ctypes.c_void_p)(cls(b"NSFileManager"), sel(b"defaultManager"))
        text = call(ctypes.c_void_p, ctypes.c_char_p)(cls(b"NSString"), sel(b"stringWithUTF8String:"), os.fsencode(str(target)))
        url = call(ctypes.c_void_p, ctypes.c_void_p)(cls(b"NSURL"), sel(b"fileURLWithPath:"), text)
        error = ctypes.c_void_p()
        moved = call(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(
            manager, sel(b"trashItemAtURL:resultingItemURL:error:"), url, None, ctypes.byref(error))
        if not moved:
            reason = ""
            if error.value:
                described = call(ctypes.c_void_p)(error, sel(b"localizedDescription"))
                raw = call(ctypes.c_char_p)(described, sel(b"UTF8String")) if described else None
                reason = raw.decode("utf-8", "replace") if raw else ""
            raise TrashRefused("no_trash", f"macOS did not move the file to the Trash{': ' + reason if reason else ''}.")
    finally:
        objc.objc_autoreleasePoolPop(pool)


# --- freedesktop (XDG) trash ------------------------------------------------------------------------------------------

def _device_of(path: Path) -> int | None:
    """The device of the path, or of its nearest existing parent (a trash folder that does not exist yet)."""
    for candidate in (path, *path.parents):
        try:
            return os.stat(candidate).st_dev
        except OSError:
            continue
    return None


def _top_directory(path: Path) -> Path:
    device = os.lstat(path).st_dev
    top = path
    for parent in path.parents:
        try:
            if os.stat(parent).st_dev != device:
                break
        except OSError:
            break
        top = parent
    return top


def _private_folder(folder: Path, *, owner_check: bool) -> None:
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = os.lstat(folder)
    if not stat.S_ISDIR(info.st_mode) or (owner_check and hasattr(os, "getuid") and info.st_uid != os.getuid()):
        raise TrashRefused("no_trash", "The trash folder of this drive is not usable.")


def _xdg_trash_for(target: Path) -> tuple[Path, Path | None]:
    """(trash folder, top directory or None for the home trash) on the file's own file system."""
    data_home = os.environ.get("XDG_DATA_HOME") or ""
    home_trash = Path(data_home if os.path.isabs(data_home) else Path.home() / ".local" / "share") / "Trash"
    device = os.lstat(target).st_dev
    if _device_of(home_trash) == device:
        return home_trash, None
    top = _top_directory(target)
    uid = os.getuid() if hasattr(os, "getuid") else 0
    shared = top / ".Trash"
    try:
        shared_info = os.lstat(shared)
        if stat.S_ISDIR(shared_info.st_mode) and shared_info.st_mode & stat.S_ISVTX:
            return shared / str(uid), top
    except OSError:
        pass
    return top / f".Trash-{uid}", top


def _no_replace_rename(source: Path, target: Path) -> None:
    """Rename without ever replacing an existing target: renameat2 RENAME_NOREPLACE where the kernel and file system
    offer it, else a hard link (which refuses an existing name) and the unlink of the old name. FileExistsError when the
    name is taken; OSError when neither works on this file system."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("film_suite_os_trash_posix_rename", Path(__file__).with_name("posix_rename.py"))
    renamer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(renamer)
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
    source_dir, target_dir = os.open(source.parent, flags), os.open(target.parent, flags)
    try:
        renamer.rename_between_fds(source_dir, source.name, target_dir, target.name, renamer.RENAME_NOREPLACE)
        return
    except FileExistsError:
        raise
    except OSError as exc:
        if exc.errno != errno.ENOSYS:
            raise
    finally:
        os.close(source_dir)
        os.close(target_dir)
    os.link(source, target, follow_symlinks=False)  # FileExistsError when taken
    try:
        os.unlink(source)
    except OSError:
        os.unlink(target)  # only the second name goes; the file stays where it was
        raise


def _xdg(target: Path) -> None:
    # The file's real place decides its file system and top directory (a project folder may be a link to another drive).
    target = Path(os.path.realpath(target.parent)) / target.name
    trash, top = _xdg_trash_for(target)
    if top is not None:
        if top == Path(top.anchor):
            raise TrashRefused("no_trash", "This drive has no trash folder Continuo may use.")
    _private_folder(trash, owner_check=True)
    files, infos = trash / "files", trash / "info"
    _private_folder(files, owner_check=True)
    _private_folder(infos, owner_check=True)
    original = str(target) if top is None else os.path.relpath(target, top)
    quoted = urllib.parse.quote(os.fsencode(original), safe="/")
    when = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    stem, suffix = os.path.splitext(target.name)
    for number in range(1, 10_000):
        name = target.name if number == 1 else f"{stem}.{number}{suffix}"
        info_path = infos / f"{name}.trashinfo"
        if os.path.lexists(files / name):
            continue
        try:
            handle = os.open(info_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as stream:
                stream.write(f"[Trash Info]\nPath={quoted}\nDeletionDate={when}\n")
                stream.flush()
                os.fsync(stream.fileno())
            _no_replace_rename(target, files / name)  # same file system by the choice above; never a copy, never a replace
            return
        except FileExistsError:
            info_path.unlink(missing_ok=True)
            continue
        except OSError as exc:
            info_path.unlink(missing_ok=True)
            raise TrashRefused("no_trash", f"The file could not be moved to the trash ({exc.strerror or 'error'}).") from exc
    raise TrashRefused("no_trash", "The trash has no free name for this file.")
