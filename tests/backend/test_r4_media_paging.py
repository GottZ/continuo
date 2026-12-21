"""Opt-in paging of POST /media/list (Hermes: continuo_media_list) so a library over 500 files stays reachable.

Without ``page_size`` / ``cursor`` the answer is exactly the old one: the newest MEDIA_LIST_MAX_FILES files, no
``paging`` key. With them, the same bounded walk (same exclusions, applied before any page is chosen) is ordered
newest first, ties by path, and served by a stateless keyset cursor: every call re-reads the server's folders and the
project's work folders; a cursor from another scope is refused, a damaged one is refused, a changed inventory is
named, an incomplete walk is named. Synthetic tmp_path trees only.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import subprocess
import time
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.test_p5_prj_media_roots import _api, _hermes, _tools  # noqa: F401 - shared module fixture

BASE = time.time() - 1_000_000


def _touch(path: Path, mtime: float, data: bytes = b"x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))
    return path


@pytest.fixture()
def api(_api, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    monkeypatch.setattr(_api, "MEDIA_PROBE_CACHE", {})
    return _api


def _list(api, roots=(), **extra) -> dict:
    return asyncio.run(api.media_list(api.MediaListRequest(approved_roots=[str(r) for r in roots], **extra)))


def _pages(call, size: int, limit: int = 100) -> tuple[list[dict], list[dict]]:
    """All pages until next_cursor is None: (assets in serve order, answers)."""
    assets, answers, cursor = [], [], None
    for _ in range(limit):
        answer = call(page_size=size, **({"cursor": cursor} if cursor else {}))
        assert not answer.get("error"), answer
        answers.append(answer)
        assets += answer["assets"]
        cursor = answer["paging"]["next_cursor"]
        if cursor is None:
            return assets, answers
    raise AssertionError("paging did not end")


def _library(root: Path, count: int, *, same_time: bool = False) -> None:
    for index in range(count):
        _touch(root / f"f{index % 5}" / f"p{index:05d}.png", BASE if same_time else BASE + index // 3)


# --------------------------------------------------------------------------- default clients


def test_without_paging_fields_the_answer_is_the_old_one(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 620)
    old = api._scan_media_roots([str(root)])
    answer = _list(api, [root])
    assert "paging" not in answer
    assert answer == json.loads(json.dumps(old))
    assert answer["summary"]["files_returned"] == 500 and answer["summary"]["truncated_reason"] == "file_cap"


def test_over_500_files_are_all_reachable_once_and_page_one_is_the_default_answer(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 1203)
    default = _list(api, [root])
    assets, answers = _pages(lambda **kw: _list(api, [root], **kw), 500)
    refs = [a["ref"] for a in assets]
    assert len(answers) == 3 and len(refs) == 1203 == len(set(refs))
    assert {a["path"] for a in assets} == {str(p) for p in root.rglob("*.png")}
    assert [a["ref"] for a in answers[0]["assets"]] == [a["ref"] for a in default["assets"]]  # same files, same order
    assert [a["paging"]["position"] for a in answers] == [0, 500, 1000]
    for answer in answers:
        assert answer["summary"]["files_found"] == answer["paging"]["total"] == 1203
        assert answer["paging"]["complete"] is True and answer["paging"]["inventory_changed"] is False
        assert answer["summary"]["truncated"] is False
    assert [a["paging"]["has_more"] for a in answers] == [True, True, False]


def test_ties_never_duplicate_or_drop_a_file_across_pages(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 211, same_time=True)
    assets, answers = _pages(lambda **kw: _list(api, [root], **kw), 7)
    paths = [a["path"] for a in assets]
    assert len(paths) == 211 == len(set(paths))
    # one modified time for all: each page is the next run of the path order (shown sorted by name inside the page)
    expected = sorted((str(p) for p in root.rglob("*.png")), key=lambda p: (p.lower(), p))
    for index, answer in enumerate(answers):
        assert {a["path"] for a in answer["assets"]} == set(expected[index * 7:(index + 1) * 7])


def test_overlapping_roots_list_a_file_once_and_agree_with_the_default_count(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 600)
    nested = root / "f1"
    deep = _touch(nested / "a" / "b" / "deep.png", BASE + 9)  # depth 3 under root, 2 under the nested root
    default = _list(api, [root, nested])
    assets, answers = _pages(lambda **kw: _list(api, [root, nested], **kw), 128)
    paths = [a["path"] for a in assets]
    assert len(paths) == len(set(paths)) == default["summary"]["files_found"] == 601
    assert str(deep) in paths


def test_page_size_and_cursor_are_validated(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 3)
    with pytest.raises(Exception):
        api.MediaListRequest(page_size=0)
    with pytest.raises(Exception):
        api.MediaListRequest(page_size=True)
    too_big = _list(api, [root], page_size=api.MEDIA_LIST_MAX_FILES + 1)
    assert too_big["reason_code"] == "page_size_invalid"
    for bad in ("x", "!!!", base64.urlsafe_b64encode(b"not json").decode(),
                base64.urlsafe_b64encode(json.dumps({"v": 99}).encode()).decode(),
                base64.urlsafe_b64encode(json.dumps({"v": 1, "s": "a", "i": "b", "m": "late", "p": 3}).encode()).decode()):
        answer = _list(api, [root], page_size=2, cursor=bad)
        assert answer["reason_code"] == "cursor_invalid" and answer["assets"] == [], bad
    alone = _list(api, [root], cursor=_list(api, [root], page_size=1)["paging"]["next_cursor"])
    assert alone["paging"]["position"] == 1 and len(alone["assets"]) == 2  # a cursor alone pages at the full size


def test_a_changed_inventory_is_named_and_served_files_never_repeat(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 30)
    first = _list(api, [root], page_size=10)
    _touch(root / "late.png", BASE + 99_999)  # newer than everything served: lands before the cursor
    (root / "f0" / "p00000.png").unlink()  # the oldest, not served yet
    second = _list(api, [root], page_size=10, cursor=first["paging"]["next_cursor"])
    assert second["paging"]["inventory_changed"] is True
    served = {a["path"] for a in first["assets"]}
    assert not served & {a["path"] for a in second["assets"]}
    again = _list(api, [root], page_size=10, cursor=second["paging"]["next_cursor"])
    assert str(root / "f0" / "p00000.png") not in {a["path"] for a in again["assets"]}


def test_the_same_cursor_twice_gives_the_same_page(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 40)
    cursor = _list(api, [root], page_size=15)["paging"]["next_cursor"]
    assert _list(api, [root], page_size=15, cursor=cursor) == _list(api, [root], page_size=15, cursor=cursor)


def test_an_incomplete_walk_is_named_on_every_page(api, tmp_path, monkeypatch):
    root = tmp_path / "root"
    for index in range(60):
        _touch(root / f"p{index:03d}.png", BASE + index)
    monkeypatch.setattr(api, "MEDIA_LIST_SCAN_BUDGET", 25)
    answer = _list(api, [root], page_size=10)
    assert answer["paging"]["complete"] is False and answer["paging"]["incomplete_reason"] == "scan_budget"
    assert answer["summary"]["truncated"] is True and answer["summary"]["truncated_reason"] == "scan_budget"
    assert answer["paging"]["total"] == answer["summary"]["files_found"] <= 25


# --------------------------------------------------------------------------- project: work folders, Start, Hermes


@pytest.fixture()
def project(api, monkeypatch, tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    recent = api.studio_core.RecentProjectStore(hermes_home=home)
    patches = [mock.patch.object(api, "_recent_project_store_factory", return_value=recent),
               mock.patch.object(api, "_project_store_factory", return_value=recent.project_store),
               mock.patch.object(api, "_image_film_root", return_value=mock.Mock())]
    for p in patches:
        p.start()
    folder = tmp_path / "Film"
    folder.mkdir()
    made = asyncio.run(api.projects_create(api.ProjectCreateRequest(directory=str(folder), name="Film")))
    ref = api.ProjectReference(project_id=made["project"]["project_id"])
    for index in range(58):  # the output clips: the oldest files
        _touch(folder / "clips" / f"clip{index:03d}.mp4", BASE + index, b"\x00" * 16)
    for index in range(600):
        _touch(folder / "stills" / f"s{index % 4}" / f"still{index:04d}.jpg", BASE + 10_000 + index // 2)
    for index in range(1100):  # derived, newest, dominating
        _touch(folder / "work" / f"pass{index % 7}" / f"tile{index:05d}.png", BASE + 500_000 + index)
    meta = asyncio.run(api.projects_metadata(api.ProjectMetadataRequest(
        project_ref=ref, expected_revision=made["project"]["revision"], name="Film", approved_roots=[str(folder)])))
    assert not meta.get("error"), meta
    yield {"api": api, "ref": ref, "dir": folder, "revision": meta["revision"]}
    for p in patches:
        p.stop()


def _mark(api, ref, folder: Path, action: str = "add") -> None:
    revision = asyncio.run(api.projects_work_folders_read(api.ProjectWorkFoldersReadRequest(project_ref=ref)))["revision"]
    done = asyncio.run(api.projects_work_folders_write(api.ProjectWorkFoldersWriteRequest(
        project_ref=ref, expected_revision=revision, action=action, folder=str(folder))))
    assert done["ok"], done


def _start_count(api, ref) -> int:
    return next(r for r in asyncio.run(api.projects_recent())["projects"] if r["project_id"] == ref.project_id)["item_count"]


def test_work_folders_are_left_out_before_any_page_and_old_clips_are_reachable(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    default = _list(api, project_ref=ref)
    assert default["summary"]["files_found"] == 658 and default["summary"]["files_returned"] == 500
    assert not [a for a in default["assets"] if a["kind"] == "video"]  # the old clips fall off the default answer
    assets, answers = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 100)
    assert len(assets) == 658 == len({a["ref"] for a in assets}) == _start_count(api, ref)
    assert not [a for a in assets if (os.sep + "work" + os.sep) in a["path"]]
    assert len([a for a in assets if a["kind"] == "video"]) == 58
    assert all(a["summary"]["per_root"][0]["dirs_excluded"] >= 1 for a in answers)
    for clip in (a["path"] for a in assets if a["kind"] == "video"):  # listed means openable: same folders as access
        assert str(api._confined_local_path(clip, api._request_roots([], ref, path=clip, server_list=True))) == clip
    hidden = next(folder.joinpath("work").rglob("*.png"))  # hiding never takes access away
    assert api._confined_local_path(str(hidden), api._request_roots([], ref, path=str(hidden), server_list=True))


def test_a_work_folder_saved_between_pages_refuses_the_old_cursor(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    cursor = _list(api, project_ref=ref, page_size=300)["paging"]["next_cursor"]
    _mark(api, ref, folder / "work")
    answer = _list(api, project_ref=ref, page_size=300, cursor=cursor)
    assert answer["reason_code"] == "cursor_scope_changed"
    fresh, _ = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 300)
    assert len(fresh) == 658


def test_hermes_pages_the_same_files_as_the_route(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    pref = {"project_id": ref.project_id}
    schema = _tools().schemas_for(api)["continuo_media_list"]
    assert {"page_size", "cursor"} <= set(schema["parameters"]["properties"])
    assert "page_size" in schema["description"] and "next_cursor" in schema["description"]

    def via_hermes(**kw):
        answer = _hermes(api, "continuo_media_list", {"project_ref": pref, **kw})
        assert answer["ok"] is True, answer
        return answer["data"]

    hermes_assets, _ = _pages(via_hermes, 250)
    route_assets, _ = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 250)
    assert [a["ref"] for a in hermes_assets] == [a["ref"] for a in route_assets]
    old = _hermes(api, "continuo_media_list", {"project_ref": pref})
    assert "paging" not in old["data"] and old["data"]["summary"]["files_returned"] == 500
    refused = _hermes(api, "continuo_media_list", {"project_ref": pref, "page_size": 5, "cursor": "zz"})
    assert refused["ok"] is False and refused["data"]["reason_code"] == "cursor_invalid"

def test_a_cursor_from_other_folders_is_refused(project, tmp_path):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    extra = tmp_path / "extra"
    _library(extra, 20)
    meta = asyncio.run(api.projects_metadata(api.ProjectMetadataRequest(
        project_ref=ref, expected_revision=project["revision"], name="Film", approved_roots=[str(folder), str(extra)])))
    assert not meta.get("error"), meta
    narrowed = _list(api, [extra], project_ref=ref, page_size=5)
    assert narrowed["paging"]["total"] == 20
    answer = _list(api, [folder, extra], project_ref=ref, page_size=5, cursor=narrowed["paging"]["next_cursor"])
    assert answer["reason_code"] == "cursor_scope_changed" and answer["assets"] == []
    cursor = _list(api, project_ref=ref, page_size=5)["paging"]["next_cursor"]
    removed = asyncio.run(api.projects_metadata(api.ProjectMetadataRequest(
        project_ref=ref, expected_revision=meta["revision"], name="Film", approved_roots=[str(folder)])))
    assert not removed.get("error"), removed
    after = _list(api, project_ref=ref, page_size=5, cursor=cursor)  # a folder taken away is never paged on
    assert after["reason_code"] == "cursor_scope_changed"


# --------------------------------------------------------------------------- regressions: scope, cursor and page edges


def _page_after(api, cursor, **kw):
    return _list(api, page_size=kw.pop("page_size"), cursor=cursor, **kw)


def test_inventory_changed_stays_true_on_every_later_page_until_a_restart(project):
    """New takes land before the position after page 1: every later page says so, also the last one; a restart
    (no cursor) serves them and reads unchanged."""
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    p1 = _list(api, project_ref=ref, page_size=200)
    assert p1["paging"]["inventory_changed"] is False
    for index in range(3):
        _touch(folder / "clips" / f"new{index}.mp4", BASE + 900_000 + index, b"\x00" * 32)
    answers = [p1]
    while answers[-1]["paging"]["next_cursor"]:
        answers.append(_list(api, project_ref=ref, page_size=200, cursor=answers[-1]["paging"]["next_cursor"]))
    assert len(answers) == 4
    assert [a["paging"]["inventory_changed"] for a in answers[1:]] == [True, True, True]
    served = [x["path"] for a in answers for x in a["assets"]]
    assert len(served) == len(set(served)) == 658 and not [p for p in served if Path(p).name.startswith("new")]
    restart, again = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 200)
    assert len(restart) == 661 == _start_count(api, ref)
    assert not any(a["paging"]["inventory_changed"] for a in again)

    def via_hermes(cursor=None):
        args = {"project_ref": {"project_id": ref.project_id}, "page_size": 200, **({"cursor": cursor} if cursor else {})}
        answer = _hermes(api, "continuo_media_list", args)
        assert answer["ok"] is True, answer
        return answer["data"]

    h1 = via_hermes()
    _touch(folder / "clips" / "newer.mp4", BASE + 950_000, b"\x00" * 32)
    flags, page = [], h1
    while page["paging"]["next_cursor"]:
        page = via_hermes(page["paging"]["next_cursor"])
        flags.append(page["paging"]["inventory_changed"])
    assert flags == [True, True, True]


def test_inventory_changed_stays_true_after_a_file_is_added_and_removed_again(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 30)
    p1 = _list(api, [root], page_size=10)
    late = _touch(root / "late.png", BASE + 99_999)
    p2 = _list(api, [root], page_size=10, cursor=p1["paging"]["next_cursor"])
    assert p2["paging"]["inventory_changed"] is True
    late.unlink()  # the inventory equals page 1's again, but a change was already observed
    p3 = _list(api, [root], page_size=10, cursor=p2["paging"]["next_cursor"])
    assert p3["paging"]["inventory_changed"] is True
    assert p3["paging"]["next_cursor"] is None
    fresh = _list(api, [root], page_size=10)
    assert fresh["paging"]["inventory_changed"] is False


def test_tool_text_names_project_ref_completion_and_restart():
    text = {name: described for name, _m, _p, described in _tools().ROUTE_TOOLS}["continuo_media_list"]
    assert "project_ref" in text and "without project_ref" in text
    assert "complete" in text and "inventory_changed" in text
    assert "stays true" in text  # until a restart
    assert "start again without cursor" in text and "cursor_position_gone" in text


def _fake_walk(api, monkeypatch, paths, modified=5.0):
    items = [{"path": p, "name": p.rsplit("\\", 1)[-1], "kind": "image", "bytes": 1, "modified": modified, "ref": p,
              "_key": (p, int(modified * 1e9), 1)} for p in paths]
    monkeypatch.setattr(api, "_media_walk", lambda roots, wd=(): {
        "found": [dict(x) for x in items], "errors": [], "per_root": [], "stop_reason": None, "unusable": 0, "asked": False})
    monkeypatch.setattr(api, "_media_decorate", lambda kept: ([{"path": k["path"], "ref": k["ref"]} for k in kept], 0))
    monkeypatch.setattr(api, "_media_exclusions", lambda wd: ([], 0))


@pytest.mark.parametrize("order", ["forward", "reversed"])
def test_page_one_equals_the_default_answer_on_a_case_tie_at_the_cap(api, monkeypatch, order):
    names = ["C:\\R\\a\\x.png", "C:\\R\\A\\X.png", "C:\\R\\A\\x.png", "C:\\R\\a\\X.png"]
    _fake_walk(api, monkeypatch, names if order == "forward" else names[::-1])
    monkeypatch.setattr(api, "MEDIA_LIST_MAX_FILES", 2)
    page = [a["path"] for a in api._media_list_page([], api.MediaListRequest(page_size=2))["assets"]]
    default = [a["path"] for a in api._scan_media_roots([])["assets"]]
    assert page == default


def test_a_real_case_sensitive_folder_pages_each_name_once(api, tmp_path):
    root = tmp_path / "cs"
    root.mkdir()
    done = subprocess.run(["fsutil.exe", "file", "setCaseSensitiveInfo", str(root), "enable"], capture_output=True) \
        if os.name == "nt" else None
    if os.name == "nt" and done.returncode != 0:
        pytest.skip("a case-sensitive folder is not available here")
    for name in ("a.png", "A.png", "b.png"):
        _touch(root / name, BASE)
    if len(list(root.iterdir())) != 3:
        pytest.skip("this file system folds case")
    assets, _ = _pages(lambda **kw: _list(api, [root], **kw), 1)
    assert sorted(a["path"] for a in assets) == sorted(str(root / n) for n in ("a.png", "A.png", "b.png"))
    assert [a["path"] for a in _list(api, [root], page_size=500)["assets"]] == [a["path"] for a in _list(api, [root])["assets"]]


@pytest.mark.parametrize("segment,count", [("a" * 200, 15), ("\u6587" * 100, 30), ("\U0001F3AC" * 60, 50)],
                         ids=["ascii-3k", "cjk-3k", "emoji-3k"])
def test_every_generated_cursor_round_trips_whatever_the_path_length(api, monkeypatch, segment, count):
    long = "C:\\R\\" + "\\".join([segment] * count) + "\\f.png"
    names = [long, long.replace("f.png", "g.png"), long.replace("f.png", "h.png")]
    _fake_walk(api, monkeypatch, names)
    served, cursor, lengths = [], None, []
    for _ in range(5):
        request = api.MediaListRequest(page_size=1, **({"cursor": cursor} if cursor else {}))  # must validate
        answer = api._media_list_page([], request)
        served += [a["path"] for a in answer["assets"]]
        cursor = answer["paging"]["next_cursor"]
        if cursor is None:
            break
        lengths.append(len(cursor))
    assert sorted(served) == sorted(names)
    assert max(lengths) <= 256  # compact: never grows with the path


def test_the_cursor_names_no_path(api, tmp_path):
    root = tmp_path / "root"
    _library(root, 12)
    answer = _list(api, [root], page_size=5)
    raw = base64.urlsafe_b64decode(answer["paging"]["next_cursor"] + "==")
    assert not any(a["name"].encode() in raw for a in answer["assets"])
    assert str(root).encode() not in raw


@pytest.mark.parametrize("change", ["deleted", "modified"])
def test_a_vanished_position_asks_for_a_restart(api, tmp_path, change):
    root = tmp_path / "root"
    _library(root, 30)
    first = _list(api, [root], page_size=10)
    position = max(first["assets"], key=lambda a: (-a["modified"], a["path"].lower(), a["path"]))  # last served
    if change == "deleted":
        Path(position["path"]).unlink()
    else:
        os.utime(position["path"], (BASE + 77_777, BASE + 77_777))
    answer = _list(api, [root], page_size=10, cursor=first["paging"]["next_cursor"])
    assert answer["reason_code"] == "cursor_position_gone" and answer["assets"] == []
    restart, _ = _pages(lambda **kw: _list(api, [root], **kw), 10)
    assert len(restart) == len({a["path"] for a in restart}) == (29 if change == "deleted" else 30)


# --------------------------------------------------------------------------- scope between pages


def _set_output(api, ref, folder):
    answer = asyncio.run(api.projects_settings_output(api.ProjectOutputWriteRequest(
        project_ref=ref, output_folder=None if folder is None else str(folder))))
    assert answer["ok"] is True, answer


@pytest.mark.parametrize("where", ["nested", "equal"])
def test_output_set_into_a_work_folder_between_pages_refuses_and_a_restart_shows_the_takes(project, where):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    work = folder / "work"
    _mark(api, ref, work)
    first = _list(api, project_ref=ref, page_size=100)
    assert first["paging"]["total"] == 658
    output = work / "pass0" if where == "nested" else work
    _set_output(api, ref, output)
    for index in range(3):
        _touch(output / f"take{index}.mp4", BASE + 1_000 + index, b"\x00" * 32)
    old = _list(api, project_ref=ref, page_size=100, cursor=first["paging"]["next_cursor"])
    assert old["reason_code"] == "cursor_scope_changed" and old["assets"] == []
    assets, answers = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 100)
    paths = [a["path"] for a in assets]
    assert len(paths) == len(set(paths)) == 1761 == answers[0]["paging"]["total"] == _start_count(api, ref)
    assert len([p for p in paths if Path(p).name.startswith("take")]) == 3

    def via_hermes(**kw):
        answer = _hermes(api, "continuo_media_list", {"project_ref": {"project_id": ref.project_id}, **kw})
        assert answer["ok"] is True, answer
        return answer["data"]

    hermes_assets, _ = _pages(via_hermes, 100)
    assert [a["ref"] for a in hermes_assets] == [a["ref"] for a in assets]


def test_output_moved_out_again_between_pages_refuses_and_a_restart_hides_the_work(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    _set_output(api, ref, folder / "work" / "pass0")
    first = _list(api, project_ref=ref, page_size=100)
    assert first["paging"]["total"] == 1758
    _set_output(api, ref, None)
    assert _list(api, project_ref=ref, page_size=100, cursor=first["paging"]["next_cursor"])["reason_code"] == "cursor_scope_changed"
    assets, _ = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 250)
    assert len(assets) == 658 == _start_count(api, ref)


def test_an_output_outside_the_folders_set_between_pages_refuses(project, tmp_path):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    first = _list(api, project_ref=ref, page_size=100)
    outside = tmp_path / "ExtOut"
    for index in range(4):
        _touch(outside / f"take{index}.mp4", BASE + 2 + index, b"\x00" * 32)
    _set_output(api, ref, outside)
    assert _list(api, project_ref=ref, page_size=100, cursor=first["paging"]["next_cursor"])["reason_code"] == "cursor_scope_changed"
    assets, _ = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 300)
    assert len(assets) == 662 == len({a["path"] for a in assets}) == _start_count(api, ref)


def test_a_withdrawn_folder_is_never_paged_on(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    first = _list(api, project_ref=ref, page_size=100)
    grants = api._folder_grants()
    grants.path.parent.mkdir(parents=True, exist_ok=True)
    grants.path.write_text(json.dumps({"schema": api._approved_roots_module.GRANTS_SCHEMA, "granted": [],
                                       "revoked": [str(folder)]}), encoding="utf-8")
    old = _list(api, project_ref=ref, page_size=100, cursor=first["paging"]["next_cursor"])
    assert old.get("reason_code") in ("cursor_scope_changed", "folder_not_approved")
    assert not any(str(folder) in a["path"] for a in old.get("assets", []))


def test_a_removed_work_folder_refuses_the_old_cursor(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    _mark(api, ref, folder / "work")
    first = _list(api, project_ref=ref, page_size=100)
    _mark(api, ref, folder / "work", "remove")
    assert _list(api, project_ref=ref, page_size=100, cursor=first["paging"]["next_cursor"])["reason_code"] == "cursor_scope_changed"
    assets, _ = _pages(lambda **kw: _list(api, project_ref=ref, **kw), 500)
    assert len(assets) == 1758 == _start_count(api, ref)


def test_a_project_cursor_is_refused_in_loose_work(project):
    api, ref, folder = project["api"], project["ref"], project["dir"]
    cursor = _list(api, project_ref=ref, page_size=10)["paging"]["next_cursor"]
    assert _list(api, [folder], page_size=10, cursor=cursor).get("reason_code") in ("cursor_scope_changed", "folder_not_approved")


@pytest.mark.skipif(os.name != "nt", reason="NTFS junction and upper-case spelling")
def test_an_alias_of_the_same_root_continues_the_same_cursor(api, tmp_path):
    root = tmp_path / "LongAliasRootName"
    _library(root, 60)
    api._loose_work_folders().write([str(root)], expected_revision=None)
    junction = tmp_path / "jroot"
    made = subprocess.run(["cmd", "/c", "mklink", "/J", str(junction), str(root)], capture_output=True)
    if made.returncode != 0:
        pytest.skip("cannot create a junction here")
    first = _list(api, [root], page_size=25)
    for alias in (junction, str(root).upper()):
        served, cursor = [a["path"] for a in first["assets"]], first["paging"]["next_cursor"]
        positions = []
        while cursor:
            more = _list(api, [alias], page_size=25, cursor=cursor)
            assert not more.get("reason_code"), (alias, more)
            positions.append(more["paging"]["position"])
            served += [a["path"] for a in more["assets"]]
            cursor = more["paging"]["next_cursor"]
        assert len(served) == len({os.path.normcase(p) for p in served}) == 60 and positions[0] == 25, alias
    assert _list(api, [root, junction], page_size=500)["paging"]["total"] == 60


@pytest.mark.parametrize("budget", [25, 37, 61])
def test_a_scan_budget_walk_pages_consistently_and_says_so_on_every_page(api, tmp_path, monkeypatch, budget):
    root = tmp_path / "root"
    _library(root, 120)
    monkeypatch.setattr(api, "MEDIA_LIST_SCAN_BUDGET", budget)
    assets, answers = _pages(lambda **kw: _list(api, [root], **kw), 7)
    paths = [a["path"] for a in assets]
    default = _list(api, [root])
    assert len(paths) == len(set(paths)) == answers[0]["paging"]["total"] == default["summary"]["files_found"]
    assert default["summary"]["truncated_reason"] == "scan_budget"
    assert all(a["paging"]["complete"] is False and a["paging"]["incomplete_reason"] == "scan_budget" for a in answers)
    assert not any(a["paging"]["inventory_changed"] for a in answers)  # an incomplete walk is not a change


def test_a_time_budget_walk_says_so(api, tmp_path, monkeypatch):
    root = tmp_path / "root"
    _library(root, 30)
    monkeypatch.setattr(api, "MEDIA_LIST_TIME_BUDGET_S", 0.0)
    answer = _list(api, [root], page_size=10)
    assert answer["paging"]["complete"] is False and answer["paging"]["incomplete_reason"] == "time_budget"
