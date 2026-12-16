"""studio_core/os_trash.py: one file to the trash of its computer, never deleted.

On Linux (the XDG trash specification): the .trashinfo first and exclusively, then a rename on the same file system;
a name already in the trash is never replaced; a rename that fails leaves the file and no .trashinfo; only a plain file
moves. Everywhere: a missing file is FileNotFoundError, a trash that does not answer in time is refused. The Windows
(IFileOperation, Recycle Bin only) and macOS (NSFileManager) paths run on those systems only.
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
        folder = self.root / "folder"
        folder.mkdir()
        with self.assertRaises(trash.TrashRefused) as caught:
            trash.move_to_trash(folder)
        self.assertEqual(caught.exception.code, "not_a_file")
        if hasattr(os, "symlink"):
            (self.root / "real.mp4").write_bytes(b"x")
            try:
                os.symlink(self.root / "real.mp4", self.root / "link.mp4")
            except OSError:
                return
            with self.assertRaises(trash.TrashRefused):
                trash.move_to_trash(self.root / "link.mp4")
            self.assertTrue((self.root / "real.mp4").exists())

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
