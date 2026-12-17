"""studio_core/os_trash.py: one file to the trash of its computer, never deleted.

On Linux (the XDG trash specification): the .trashinfo first and exclusively, then a rename on the same file system;
a name already in the trash is never replaced; a rename that fails leaves the file and no .trashinfo; only a plain file
moves. On Windows the real IFileOperation: a plain file ends up in the Recycle Bin (found by its $I record and removed
again); a simulated "cannot recycle", a network path and a file held open are refused with the file in place; a file
Windows erases is never reported as moved. Everywhere: a missing file is FileNotFoundError, a trash that does not answer
in time is refused, a mover that refuses leaves the file, and what Windows answered decides the outcome. The macOS
(NSFileManager) path runs on macOS only.
"""
from __future__ import annotations

import errno
import importlib.util
import os
import sys
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def _load():
    spec = importlib.util.spec_from_file_location("film_suite_os_trash_test", ROOT / "backend" / "film-suite" / "dashboard" / "studio_core" / "os_trash.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


trash = _load()


class EverywhereTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_a_missing_file_is_not_found(self) -> None:
        with self.assertRaises(FileNotFoundError):
            trash.move_to_trash(self.root / "nothing.mp4")

    def test_only_a_plain_file_moves(self) -> None:
        # The movers are stand-ins that move nothing: with the check removed, a folder or a link reaches no real trash
        # (the Recycle Bin, the home trash) and the test still fails.
        mover = mock.Mock(return_value=None)
        with mock.patch.object(trash, "_windows", mover), mock.patch.object(trash, "_macos", mover), mock.patch.object(trash, "_xdg", mover):
            folder = self.root / "folder"
            folder.mkdir()
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(folder)
            self.assertEqual(caught.exception.code, "not_a_file")
            if hasattr(os, "symlink"):
                (self.root / "real.mp4").write_bytes(b"x")
                try:
                    os.symlink(self.root / "real.mp4", self.root / "link.mp4")
                except OSError:  # no right to make links here (Windows without developer mode)
                    pass
                else:
                    with self.assertRaises(trash.TrashRefused) as caught:
                        trash.move_to_trash(self.root / "link.mp4")
                    self.assertEqual(caught.exception.code, "not_a_file")
                    self.assertTrue((self.root / "real.mp4").exists())
        self.assertEqual(mover.call_count, 0)

    def test_a_trash_that_does_not_answer_in_time_is_refused(self) -> None:
        take = self.root / "take.mp4"
        take.write_bytes(b"x")
        slow = lambda target: time.sleep(1.0)  # noqa: E731
        with mock.patch.object(trash, "_windows", slow), mock.patch.object(trash, "_macos", slow), mock.patch.object(trash, "_xdg", slow):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take, timeout=0.1)
        self.assertEqual(caught.exception.code, "trash_timeout")

    def test_a_mover_that_reports_success_but_leaves_the_file_is_refused(self) -> None:
        take = self.root / "take.mp4"
        take.write_bytes(b"x")
        quiet = lambda target: None  # noqa: E731
        with mock.patch.object(trash, "_windows", quiet), mock.patch.object(trash, "_macos", quiet), mock.patch.object(trash, "_xdg", quiet):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take)
        self.assertEqual(caught.exception.code, "not_moved")
        self.assertTrue(take.exists())

    def test_a_mover_that_refuses_leaves_the_file_where_it_was(self) -> None:
        take = self.root / "take.mp4"
        take.write_bytes(b"take bytes")
        refuse = mock.Mock(side_effect=trash.TrashRefused("no_recycle_bin", "Windows cannot put this file in the Recycle Bin."))
        with mock.patch.object(trash, "_windows", refuse), mock.patch.object(trash, "_macos", refuse), mock.patch.object(trash, "_xdg", refuse):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take)
        self.assertEqual(caught.exception.code, "no_recycle_bin")
        self.assertEqual(refuse.call_count, 1)
        self.assertEqual(take.read_bytes(), b"take bytes")

    def test_what_windows_answered_decides_the_outcome(self) -> None:
        # The answers Windows 11 gave for one item (tests/backend/test_os_trash.py WindowsRecycleBinTests runs the real
        # operation): refused, PostDeleteItem's HRESULT, PerformOperations', GetAnyOperationsAborted, an item in the Recycle Bin.
        def hresult(value: int) -> int:
            return value - (1 << 32) if value & 0x80000000 else value

        e_abort = hresult(0x80004004)
        rows = [
            ("in the Recycle Bin", (0, 0x00270008, 0, 0, 1), None),
            ("refused by the rule: a network path, the simulated cannot-recycle", (1, e_abort, e_abort, 0, 0), "no_recycle_bin"),
            ("held open by another program", (0, hresult(0x80270027), 0, 1, 0), "file_in_use"),
            ("erased: PostDeleteItem names no item in the Recycle Bin", (0, 0x00270008, 0, 0, 0), "deleted_not_recycled"),
            ("stopped without an error: never reported as erased", (0, 0, 0, 1, 0), "not_moved"),
            ("PerformOperations failed", (0, 0, hresult(0x80070005), 0, 0), "not_moved"),
        ]
        for label, (refused, result, performed, aborted, recycled), code in rows:
            with self.subTest(label):
                outcome = trash._windows_outcome(refused=refused, result=result, performed=performed, aborted=aborted, recycled=recycled)
                self.assertEqual(outcome.code if outcome is not None else None, code)


@unittest.skipUnless(sys.platform == "win32", "the Windows Recycle Bin")
class WindowsRecycleBinTests(unittest.TestCase):
    """The real IFileOperation on files of a temp folder. Every Recycle Bin entry a test makes (also one a broken build
    would make) is found by its $I record under <drive>\\$Recycle.Bin\\<SID> and removed again."""

    def setUp(self) -> None:
        import subprocess

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(os.path.realpath(tmp.name))
        sid = subprocess.run(["whoami", "/user", "/fo", "csv", "/nh"], capture_output=True, text=True, check=True).stdout.strip().split(",")[-1].strip('"')
        self.bin_folder = Path(self.root.drive + "\\") / "$Recycle.Bin" / sid
        self.before = {record.name for record in self.bin_folder.glob("$I*")}  # never this test's, never read or touched
        self.addCleanup(self.remove_bin_entries)

    @staticmethod
    def read_record(record: Path) -> bytes:
        """A new $I record, once no other program holds it open (Windows Defender or Explorer read it right after the move)."""
        deadline = time.monotonic() + 10.0
        while True:
            try:
                return record.read_bytes()
            except PermissionError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.05)

    def bin_entries(self) -> list[tuple[Path, str]]:
        """($I record, original path) of each Recycle Bin entry from this test's folder."""
        import struct

        found = []
        prefix = os.path.normcase(str(self.root)) + os.sep
        for record in self.bin_folder.glob("$I*"):
            if record.name in self.before:
                continue
            data = self.read_record(record)
            if struct.unpack_from("<q", data, 0)[0] == 2:  # Windows 10 and later: the path's length, then the path
                original = data[28:28 + 2 * struct.unpack_from("<i", data, 24)[0]].decode("utf-16-le").rstrip("\0")
            else:
                original = data[24:24 + 520].decode("utf-16-le").split("\0")[0]
            if os.path.normcase(original).startswith(prefix):
                found.append((record, original))
        return found

    def remove_bin_entries(self) -> None:
        for record, _original in self.bin_entries():
            for item in (record.with_name("$R" + record.name[2:]), record):
                if item.exists():
                    os.chmod(item, 0o666)  # a read-only file keeps its attribute in the Recycle Bin
                    item.unlink()

    def unc(self, path: Path) -> str:
        """The same file through the administrative share of its drive: a network path, no Recycle Bin."""
        shared = "\\\\localhost\\" + path.drive[0] + "$" + str(path)[2:]
        if not os.path.exists(shared):
            self.skipTest("the administrative share \\\\localhost\\" + path.drive[0] + "$ cannot be reached here")
        return shared

    def test_a_plain_file_ends_up_in_the_recycle_bin(self) -> None:
        take = self.root / "harbour 0001 ä 🎬.mp4"
        take.write_bytes(b"take bytes")
        trash.move_to_trash(take)
        self.assertFalse(os.path.lexists(take))
        entries = self.bin_entries()
        self.assertEqual([os.path.normcase(original) for _record, original in entries], [os.path.normcase(str(take))])
        self.assertEqual(entries[0][0].with_name("$R" + entries[0][0].name[2:]).read_bytes(), b"take bytes")
        self.remove_bin_entries()
        self.assertEqual(self.bin_entries(), [])

    def test_a_file_windows_cannot_recycle_is_refused_and_stays(self) -> None:
        # Simulated: the flag PreDeleteItem waits for is one Windows never sets, so every item looks like one Windows
        # would delete outright. No system setting is changed.
        take = self.root / "take.mp4"
        take.write_bytes(b"take bytes")
        with mock.patch.object(trash, "TSF_DELETE_RECYCLE_IF_POSSIBLE", 0x40000000):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take)
        self.assertEqual(caught.exception.code, "no_recycle_bin")
        self.assertEqual(take.read_bytes(), b"take bytes")
        self.assertEqual(self.bin_entries(), [])

    def test_a_network_path_is_refused_and_the_file_stays(self) -> None:
        take = self.root / "take.mp4"
        take.write_bytes(b"take bytes")
        with self.assertRaises(trash.TrashRefused) as caught:
            trash.move_to_trash(self.unc(take))
        self.assertEqual(caught.exception.code, "no_recycle_bin")
        self.assertEqual(take.read_bytes(), b"take bytes")

    def test_a_file_windows_erases_is_never_reported_as_moved(self) -> None:
        # The rule in PreDeleteItem is the first line. Here it lets every item through (it passes any flag Windows sets
        # but the recycle one) on a network path, so Windows erases this test's own file: what PostDeleteItem reports must
        # still say that it was not put in the Recycle Bin.
        take = self.root / "take.mp4"
        take.write_bytes(b"take bytes")
        shared = self.unc(take)
        with mock.patch.object(trash, "TSF_DELETE_RECYCLE_IF_POSSIBLE", 0xFFFFFFFF ^ 0x80):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(shared)
        if caught.exception.code == "no_recycle_bin":  # Windows set no transfer flag at all for this item: nothing to let through
            self.assertEqual(take.read_bytes(), b"take bytes")
            self.skipTest("Windows set no transfer flag for this network path; the rule cannot be bypassed here")
        self.assertEqual(caught.exception.code, "deleted_not_recycled")
        self.assertFalse(os.path.lexists(take))

    def test_a_file_held_open_is_refused_and_stays(self) -> None:
        take = self.root / "take.mp4"
        take.write_bytes(b"take bytes")
        with open(take, "rb"):  # opened without delete sharing
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take)
        self.assertEqual(caught.exception.code, "file_in_use")
        self.assertEqual(take.read_bytes(), b"take bytes")
        self.assertEqual(self.bin_entries(), [])


@unittest.skipIf(sys.platform in ("win32", "darwin"), "the XDG trash is the freedesktop systems' trash")
class XdgTrashTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / "data"
        patch = mock.patch.dict(os.environ, {"XDG_DATA_HOME": str(self.data)})
        patch.start()
        self.addCleanup(patch.stop)
        self.folder = self.root / "Harbour film" / "output"
        self.folder.mkdir(parents=True)

    def test_the_file_moves_into_the_home_trash_with_its_info(self) -> None:
        take = self.folder / "harbour 0001 ä.mp4"
        take.write_bytes(b"take bytes")
        trash.move_to_trash(take)
        self.assertFalse(take.exists())
        moved = self.data / "Trash" / "files" / take.name
        self.assertEqual(moved.read_bytes(), b"take bytes")
        info = (self.data / "Trash" / "info" / (take.name + ".trashinfo")).read_text(encoding="utf-8").splitlines()
        self.assertEqual(info[0], "[Trash Info]")
        self.assertEqual(urllib.parse.unquote(info[1][len("Path="):]), str(take))
        self.assertRegex(info[2], r"^DeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")

    def test_a_name_already_in_the_trash_is_never_replaced(self) -> None:
        files = self.data / "Trash" / "files"
        files.mkdir(parents=True)
        (files / "video.mp4").write_bytes(b"older, without info")
        (self.data / "Trash" / "info").mkdir()
        (self.data / "Trash" / "info" / "video.2.mp4.trashinfo").write_text("[Trash Info]\n", encoding="utf-8")
        take = self.folder / "video.mp4"
        take.write_bytes(b"newer")
        trash.move_to_trash(take)
        self.assertEqual((files / "video.mp4").read_bytes(), b"older, without info")
        self.assertEqual((files / "video.3.mp4").read_bytes(), b"newer")

    def test_a_rename_that_fails_leaves_the_file_and_no_info(self) -> None:
        take = self.folder / "take.mp4"
        take.write_bytes(b"take bytes")
        with mock.patch.object(trash, "_no_replace_rename", side_effect=OSError(errno.EXDEV, "Invalid cross-device link")):
            with self.assertRaises(trash.TrashRefused) as caught:
                trash.move_to_trash(take)
        self.assertEqual(caught.exception.code, "no_trash")
        self.assertTrue(take.exists())
        self.assertEqual(list((self.data / "Trash" / "info").iterdir()), [])

    def test_a_name_taken_in_the_moment_before_the_rename_is_never_replaced(self) -> None:
        # Another program puts a file named like ours into the trash after our check and before our rename.
        files = self.data / "Trash" / "files"
        take = self.folder / "video.mp4"
        take.write_bytes(b"ours")
        real = trash._no_replace_rename

        def racing(source, target):
            if target.name == "video.mp4":
                target.write_bytes(b"theirs")
            return real(source, target)

        with mock.patch.object(trash, "_no_replace_rename", side_effect=racing):
            trash.move_to_trash(take)
        self.assertEqual(((files / "video.mp4").read_bytes(), (files / "video.2.mp4").read_bytes()), (b"theirs", b"ours"))
        self.assertFalse((self.data / "Trash" / "info" / "video.mp4.trashinfo").exists())

    def test_another_file_system_uses_its_own_trash_never_a_copy(self) -> None:
        take = self.folder / "take.mp4"
        take.write_bytes(b"take bytes")
        real_device = trash._device_of
        with mock.patch.object(trash, "_device_of", side_effect=lambda path: -1 if self.data in (path, *path.parents) else real_device(path)), \
                mock.patch.object(trash, "_top_directory", return_value=self.root):
            trash.move_to_trash(take)
        own = self.root / f".Trash-{os.getuid()}"
        self.assertEqual((own / "files" / "take.mp4").read_bytes(), b"take bytes")
        info = (own / "info" / "take.mp4.trashinfo").read_text(encoding="utf-8").splitlines()
        self.assertEqual(info[1], "Path=" + urllib.parse.quote(str(take.relative_to(self.root))))


if __name__ == "__main__":
    unittest.main()
