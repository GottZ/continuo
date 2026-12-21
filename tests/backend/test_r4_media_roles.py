"""A project's own work folders can be left out of the library count, the listing and the Start cover.

The folder scan takes explicit exclusions (folders the caller names, never guessed from a folder name). An excluded
folder is pruned while walking, so its files never count, never take one of the newest-500 places and never become
the cover. Nothing is deleted, and asset access is unchanged: an excluded file is still served to a route that
names it. Without exclusions the scan answers exactly as before. Synthetic tmp_path trees only.
"""
from __future__ import annotations

import asyncio
import ctypes
import io
import os
import subprocess
import time
from pathlib import Path

import pytest
from PIL import Image

from tests.backend.test_p5_prj_media_roots import _api, env  # noqa: F401 - shared project fixture


@pytest.fixture()
def api(_api, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "_localappdata"))
    monkeypatch.setattr(_api, "MEDIA_PROBE_CACHE", {})
    monkeypatch.setattr(_api, "MEDIA_THUMB_CACHE", _api.collections.OrderedDict())
    return _api


def _touch(path: Path, mtime: float, data: bytes = b"x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))
    return path


def _png(path: Path, mtime: float) -> Path:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), (30, 90, 150)).save(buffer, "PNG")
    return _touch(path, mtime, buffer.getvalue())


def _under(asset_path: str, folder: Path) -> bool:
    return os.path.normcase(os.path.realpath(asset_path)).startswith(os.path.normcase(os.path.realpath(folder)) + os.sep)


BASE = 1_700_000_000


def _dominant_project(root: Path, *, work: int, stills: int, clips: int) -> dict[str, Path]:
    """A project folder whose work folder holds many NEWER derived files and whose output holds OLD clips."""
    work_dir = root / "work"
    for index in range(work):
        _touch(work_dir / f"pass{index % 3}" / f"tile{index:05d}.png", BASE + 100_000 + index)
    for index in range(stills):
        _touch(root / "stills" / f"still{index:04d}.png", BASE + 10_000 + index)
    for index in range(clips):
        _touch(root / "output" / f"clip{index:03d}.mp4", BASE + index, b"not really a video")
    return {"work": work_dir, "output": root / "output", "stills": root / "stills"}


# ------------------------------------------------------------------- the default

def test_without_exclusions_the_scan_is_unchanged_and_work_files_bury_old_clips(api, tmp_path):
    root = tmp_path / "project"
    folders = _dominant_project(root, work=1899, stills=290, clips=58)

    plain = api._scan_media_roots([str(root)])
    same = api._scan_media_roots([str(root)], excluded_dirs=())

    assert plain["summary"]["files_found"] == 2247
    assert plain["summary"]["truncated_reason"] == "file_cap"
    assert [a["path"] for a in same["assets"]] == [a["path"] for a in plain["assets"]]
    assert same["summary"] == plain["summary"]
    clips = [a for a in plain["assets"] if a["kind"] == "video"]
    assert clips == []  # 1899 newer work files fill the 500 places: no output clip is reachable
    assert sum(_under(a["path"], folders["work"]) for a in plain["assets"]) == 500


# ------------------------------------------------------- exclusion before the cap

def test_explicit_exclusion_filters_before_counting_and_before_the_cap(api, tmp_path):
    root = tmp_path / "project"
    folders = _dominant_project(root, work=1899, stills=290, clips=58)

    result = api._scan_media_roots([str(root)], excluded_dirs=[str(folders["work"])])

    summary = result["summary"]
    assert summary["files_found"] == 348
    assert summary["files_returned"] == 348
    assert summary["truncated"] is False and summary["truncated_reason"] is None
    assert not any(_under(a["path"], folders["work"]) for a in result["assets"])
    assert len([a for a in result["assets"] if a["kind"] == "video"]) == 58  # every old output clip is reachable
    assert summary["per_root"][0]["dirs_excluded"] == 1
    assert result["errors"] == []
    assert len(list(folders["work"].rglob("*.png"))) == 1899  # nothing was deleted or moved


def test_more_than_500_remaining_items_are_counted_and_the_cap_is_reported(api, tmp_path):
    root = tmp_path / "project"
    folders = _dominant_project(root, work=600, stills=520, clips=0)

    result = api._scan_media_roots([str(root)], excluded_dirs=[str(folders["work"])])

    summary = result["summary"]
    assert summary["files_found"] == 520
    assert summary["files_returned"] == 500
    assert summary["truncated"] is True and summary["truncated_reason"] == "file_cap"
    names = {a["name"] for a in result["assets"]}
    assert all(f"still{index:04d}.png" in names for index in range(20, 520))
    assert not any(_under(a["path"], folders["work"]) for a in result["assets"])


# ------------------------------------------------------- shared and nested roots

def test_a_nested_approved_root_cannot_bring_back_an_excluded_folder(api, tmp_path):
    root = tmp_path / "project"
    folders = _dominant_project(root, work=30, stills=4, clips=2)
    nested = folders["work"] / "pass1"
    roots = [str(root), str(nested), str(folders["work"])]

    result = api._scan_media_roots(roots, excluded_dirs=[str(folders["work"])])

    assert result["summary"]["files_found"] == 6
    assert not any(_under(a["path"], folders["work"]) for a in result["assets"])
    by_root = {os.path.normcase(entry["root"]): entry for entry in result["summary"]["per_root"]}
    for excluded_root in (nested, folders["work"]):
        entry = by_root[os.path.normcase(os.path.realpath(excluded_root))]
        assert entry["files_found"] == 0 and entry["excluded"] is True
    assert "excluded" not in by_root[os.path.normcase(os.path.realpath(root))]


def test_a_shared_root_is_only_narrowed_for_the_call_that_names_the_exclusion(api, tmp_path):
    shared = tmp_path / "shared"
    folders = _dominant_project(shared, work=12, stills=3, clips=1)

    narrowed = api._scan_media_roots([str(shared)], excluded_dirs=[str(folders["work"])])
    other = api._scan_media_roots([str(shared)])

    assert narrowed["summary"]["files_found"] == 4
    assert other["summary"]["files_found"] == 16  # another project sharing the folder still sees everything


# ------------------------------------------------------- Windows path boundaries

def test_exclusion_spelling_and_folder_boundaries(api, tmp_path):
    root = tmp_path / "project"
    _touch(root / "work" / "a.png", BASE + 5)
    _touch(root / "work2" / "b.png", BASE + 4)
    _touch(root / "work dir" / "c.png", BASE + 3)
    _touch(root / "workfile.png", BASE + 2)
    spelled = str(root / "work").replace("\\", "/") + "/"

    result = api._scan_media_roots([str(root)], excluded_dirs=[spelled])

    assert {a["name"] for a in result["assets"]} == {"b.png", "c.png", "workfile.png"}


@pytest.mark.skipif(os.name != "nt", reason="Windows folds case and accepts backslash spellings")
def test_exclusion_matches_any_windows_case_and_separator(api, tmp_path):
    root = tmp_path / "project"
    _touch(root / "Work" / "Deep" / "a.png", BASE + 5)
    _touch(root / "keep.png", BASE + 1)
    spelled = (str(root).upper() + "\\work\\").replace("\\", "/", 1)

    result = api._scan_media_roots([str(root)], excluded_dirs=[spelled])

    assert {a["name"] for a in result["assets"]} == {"keep.png"}


# -------------------------------------------------------- no guessing, no damage

def test_no_folder_is_excluded_by_its_name(api, tmp_path):
    root = tmp_path / "project"
    for name in ("work", "cache", "frames", "renders", "tmp", "derived"):
        for index in range(3):
            _touch(root / name / f"seq_{index:04d}.png", BASE + index)

    result = api._scan_media_roots([str(root)], excluded_dirs=[])

    assert result["summary"]["files_found"] == 18  # a real picture sequence is never treated as a work file


def test_an_unusable_exclusion_is_reported_not_silently_dropped(api, tmp_path):
    root = tmp_path / "project"
    _touch(root / "a.png", BASE)

    result = api._scan_media_roots([str(root)], excluded_dirs=["\\\\server\\share\\work", "", 7])

    assert result["summary"]["files_found"] == 1
    assert result["summary"]["exclusions_unusable"] == 3
    assert any("not excluded" in error for error in result["errors"])


def test_exclusion_never_changes_access_to_an_excluded_file(api, tmp_path):
    root = tmp_path / "project"
    picture = _png(root / "work" / "tile.png", BASE)
    api._scan_media_roots([str(root)], excluded_dirs=[str(root / "work")])

    answer = asyncio.run(api.media_thumb(api.MediaThumbRequest(path=str(picture), approved_roots=[str(root)], size=64)))

    assert answer.status_code == 200
    assert picture.is_file()


# ------------------------------------------------------------------- the cover

def test_recent_cover_and_count_leave_the_excluded_work_folder_out(env, tmp_path):  # noqa: F811
    api, approved = env["api"], env["approved"]
    now = time.time()
    os.utime(approved / "still.png", (now - 1000, now - 1000))
    for index in range(40):
        _png(approved / "work" / f"tile{index:03d}.png", now - index)  # newer than every real picture
    old_clip = _touch(approved / "output" / "take.mp4", now - 5000, b"\x00" * 64)
    work = approved / "work"
    project_id = env["project"]["project_id"]
    directory = api._recent_directory(api._recent_project_store_factory(), project_id)

    default = api._recent_project_facts(directory, project_id)
    excluded = api._recent_project_facts(directory, project_id, excluded_dirs=[str(work)])

    assert default["item_count"] == 42 and _under(default["cover"]["path"], work)
    assert excluded["item_count"] == 2
    assert excluded["cover"] == {"path": str(approved / "still.png"), "kind": "image", "root": str(approved)}
    (approved / "still.png").unlink()
    only_clip = api._recent_project_facts(directory, project_id, excluded_dirs=[str(work)])
    assert only_clip["cover"] == {"path": str(old_clip), "kind": "video", "root": str(approved)}
    rows = asyncio.run(api.projects_recent())["projects"]
    assert next(r for r in rows if r["project_id"] == project_id)["item_count"] == 41  # the route keeps its default


def test_recent_media_facts_prunes_an_excluded_root_entirely(api, tmp_path):
    root = tmp_path / "project"
    _touch(root / "work" / "new.png", BASE + 50)
    _touch(root / "old.png", BASE)

    facts = api._recent_media_facts([str(root), str(root / "work")], excluded_dirs=[str(root / "work")])

    assert facts["count"] == 1
    assert facts["newest"]["image"][1] == str(root / "old.png")


# ------------------------------------------------- old answer shape without exclusions

_OLD_SUMMARY_KEYS = {"files_found", "files_returned", "truncated", "truncated_reason", "max_depth", "per_root", "sounds_unread"}
_OLD_PER_ROOT_KEYS = {"root", "files_found", "dirs_skipped"}


@pytest.mark.parametrize("none", [(), [], None])
def test_without_exclusions_the_answer_has_exactly_the_old_shape(api, tmp_path, none):
    root = tmp_path / "project"
    _touch(root / "a.png", BASE)
    _touch(root / "sub" / "b.png", BASE + 1)

    result = api._scan_media_roots([str(root)]) if none == () else api._scan_media_roots([str(root)], excluded_dirs=none)

    assert set(result) == {"assets", "errors", "summary"}
    assert set(result["summary"]) == _OLD_SUMMARY_KEYS
    assert all(set(entry) == _OLD_PER_ROOT_KEYS for entry in result["summary"]["per_root"])


# ------------------------------------------------- one path text is not a list

@pytest.mark.parametrize("kind", [str, bytes])
def test_a_single_path_text_is_refused_whole_not_read_letter_by_letter(api, tmp_path, kind):
    root = tmp_path / "project"
    _touch(root / "work" / "new.png", BASE + 5)
    _touch(root / "old.png", BASE)
    text = str(root / "work")
    value = text if kind is str else os.fsencode(text)

    result = api._scan_media_roots([str(root)], excluded_dirs=value)

    assert result["summary"]["files_found"] == 2  # nothing excluded, in particular not every folder of the drive
    assert result["summary"]["exclusions_unusable"] == 1
    assert any("not excluded" in error for error in result["errors"])
    facts = api._recent_media_facts([str(root)], excluded_dirs=value)
    assert facts["count"] == 2


# ------------------------------------------------- relative spellings are refused

def test_relative_and_drive_relative_exclusions_are_refused(api, tmp_path, monkeypatch):
    root = tmp_path / "project"
    _touch(root / "work" / "new.png", BASE + 5)
    _touch(root / "old.png", BASE)
    monkeypatch.chdir(root)  # a relative folder would otherwise silently follow the process's working folder
    drive, rest = os.path.splitdrive(str(root / "work"))
    spellings = ["work", os.path.join(".", "work"), os.path.join("..", "project", "work")]
    if os.name == "nt":
        spellings += [drive + rest.lstrip("\\/"), rest]  # C:Users\..\work (drive-relative), \Users\..\work (root-relative)

    result = api._scan_media_roots([str(root)], excluded_dirs=spellings)

    assert result["summary"]["files_found"] == 2
    assert result["summary"]["exclusions_unusable"] == len(spellings)
    assert api._recent_media_facts([str(root)], excluded_dirs=spellings)["count"] == 2


def test_an_absolute_exclusion_with_a_home_prefix_is_resolved(api, tmp_path, monkeypatch):
    root = tmp_path / "project"
    _touch(root / "work" / "new.png", BASE + 5)
    _touch(root / "old.png", BASE)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))

    result = api._scan_media_roots([str(root)], excluded_dirs=[os.path.join("~", "project", "work")])

    assert result["summary"]["files_found"] == 1 and result["summary"]["exclusions_unusable"] == 0


# ------------------------------------------------- the cover reads the real path like the scan

def _scan_and_cover_agree(api, walked_root: str, work: Path) -> None:
    scan = api._scan_media_roots([walked_root], excluded_dirs=[str(work)])
    facts = api._recent_media_facts([walked_root], excluded_dirs=[str(work)])
    assert scan["summary"]["files_found"] == 1
    assert facts["count"] == 1
    cover = facts["newest"]["image"][1]
    assert os.path.basename(cover) == "old.png"
    assert facts["newest"]["image"][2] == walked_root  # the cover keeps the root spelling the request used
    assert os.path.samefile(os.path.dirname(cover), work.parent)


def _project_with_work(tmp_path: Path) -> tuple[Path, Path]:
    root = tmp_path / "project_with_a_long_folder_name"
    _touch(root / "work" / "new.png", BASE + 5)
    _touch(root / "old.png", BASE)
    return root, root / "work"


@pytest.mark.skipif(os.name != "nt", reason="NTFS junction")
def test_a_junction_spelled_root_keeps_the_work_folder_out_of_count_and_cover(api, tmp_path):
    root, work = _project_with_work(tmp_path)
    link = tmp_path / "projlink"
    done = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(root)], capture_output=True)
    if done.returncode != 0 or not link.is_dir():
        pytest.skip("cannot create a junction here")

    _scan_and_cover_agree(api, str(link), work)
    # and the other way round: the exclusion spelled through the junction, the root real
    assert api._recent_media_facts([str(root)], excluded_dirs=[str(link / "work")])["count"] == 1
    assert api._scan_media_roots([str(root)], excluded_dirs=[str(link / "work")])["summary"]["files_found"] == 1


@pytest.mark.skipif(os.name != "nt", reason="8.3 short names")
def test_a_short_name_spelled_root_keeps_the_work_folder_out_of_count_and_cover(api, tmp_path):
    root, work = _project_with_work(tmp_path)
    buffer = ctypes.create_unicode_buffer(1024)
    ctypes.windll.kernel32.GetShortPathNameW(str(root), buffer, 1024)
    short = buffer.value
    if not short or os.path.normcase(short) == os.path.normcase(str(root)):
        pytest.skip("this volume makes no 8.3 short names")

    _scan_and_cover_agree(api, short, work)
    assert api._scan_media_roots([str(root)], excluded_dirs=[os.path.join(short, "work")])["summary"]["files_found"] == 1
