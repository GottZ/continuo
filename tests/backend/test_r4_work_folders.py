"""A project's work folders: a saved, reversible, project-only role that keeps derived files out of the library.

PUT /projects/settings/work-folders adds or removes ONE folder (expected_revision guards stale writes);
POST /projects/settings/work-folders/read answers the list with each folder's status. Hermes has the same two routes
(continuo_project_work_folders_read / _write). The role lives in <project>/media_roles.json (it travels with the
folder; an old project without it has no roles), is accepted only for a folder inside the project's approved folders
and never approves, moves or deletes anything. Start's count and cover and /media/list for the project (Hermes'
continuo_media_list too) read the saved roles on the server; a request cannot send its own filter.
Synthetic tmp_path projects only.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import time
from pathlib import Path
from unittest import mock

import pytest
from PIL import Image

from tests.backend.test_p5_prj_media_roots import _api, _hermes  # noqa: F401 - shared module fixture

BASE = time.time() - 10_000


def _touch(path: Path, mtime: float, data: bytes = b"x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))
    return path


def _png(path: Path, mtime: float) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 8), (20, 120, 60)).save(path)
    os.utime(path, (mtime, mtime))
    return path


def _make_project(api, folder: Path, name: str) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    made = asyncio.run(api.projects_create(api.ProjectCreateRequest(directory=str(folder), name=name)))
    assert "project" in made, made
    project = made["project"]
    return {"id": project["project_id"], "dir": folder, "revision": project["revision"], "name": name,
            "ref": api.ProjectReference(project_id=project["project_id"])}


def _approve(api, project: dict, roots: list[Path]) -> None:
    meta = asyncio.run(api.projects_metadata(api.ProjectMetadataRequest(
        project_ref=project["ref"], expected_revision=project["revision"], name=project["name"],
        approved_roots=[str(r) for r in roots])))
    assert not meta.get("error"), meta


@pytest.fixture()
def studio(_api, monkeypatch, tmp_path, request):  # noqa: F811
    api = _api
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    monkeypatch.setattr(api, "MEDIA_PROBE_CACHE", {})
    home = tmp_path / "home"
    home.mkdir()
    recent = api.studio_core.RecentProjectStore(hermes_home=home)
    patches = [
        mock.patch.object(api, "_recent_project_store_factory", return_value=recent),
        mock.patch.object(api, "_project_store_factory", return_value=recent.project_store),
        mock.patch.object(api, "_image_film_root", return_value=mock.Mock()),
    ]
    for p in patches:
        p.start()
    shared = tmp_path / getattr(request, "param", "shared")
    a = _make_project(api, tmp_path / "OneSecA", "A")
    b = _make_project(api, tmp_path / "B", "B")
    a_dir = a["dir"]
    # Project A: its own folder is approved; work/ holds many NEWER derived pictures, stills/ the real media.
    for index in range(30):
        _png(a_dir / "work" / f"pass{index % 2}" / f"tile{index:03d}.png", BASE + 5_000 + index)
    for index in range(4):
        _png(a_dir / "stills" / f"still{index}.png", BASE + 100 + index)
    _touch(a_dir / "clips" / "old.mp4", BASE, b"\x00" * 64)
    _png(shared / "renders" / "r.png", BASE + 9_000)
    _png(shared / "keep.png", BASE + 50)
    _approve(api, a, [a_dir, shared])
    _approve(api, b, [shared])
    yield {"api": api, "a": a, "b": b, "shared": shared, "tmp": tmp_path}
    for p in patches:
        p.stop()


def _read(api, project) -> dict:
    return asyncio.run(api.projects_work_folders_read(api.ProjectWorkFoldersReadRequest(project_ref=project["ref"])))


def _write(api, project, action: str, folder: str, revision: int | None = None) -> dict:
    if revision is None:
        revision = _read(api, project)["revision"]
    return asyncio.run(api.projects_work_folders_write(api.ProjectWorkFoldersWriteRequest(
        project_ref=project["ref"], expected_revision=revision, action=action, folder=folder)))


def _listed(api, project) -> dict:
    return asyncio.run(api.media_list(api.MediaListRequest(project_ref=project["ref"])))


def _row(api, project) -> dict:
    return next(r for r in asyncio.run(api.projects_recent())["projects"] if r["project_id"] == project["id"])


def _under(path: str, folder: Path) -> bool:
    return os.path.normcase(os.path.realpath(path)).startswith(os.path.normcase(os.path.realpath(folder)) + os.sep)


# --------------------------------------------------------------------------- old projects and reads

def test_an_old_project_has_no_roles_and_reading_never_writes(studio):
    api, a = studio["api"], studio["a"]
    before = {p.name: p.read_bytes() for p in a["dir"].iterdir() if p.is_file()}

    answer = _read(api, a)
    _listed(api, a)
    _row(api, a)
    asyncio.run(api.projects_state(api.ProjectStateReadRequest(project_ref=a["ref"])))

    assert answer["ok"] is True and answer["revision"] == 0 and answer["work_folders"] == []
    assert not (a["dir"] / "media_roles.json").exists()
    assert {p.name: p.read_bytes() for p in a["dir"].iterdir() if p.is_file()} == before  # manifest included


# --------------------------------------------------------------------------- end to end

def test_mark_reload_unmark_drives_start_media_and_hermes_alike(studio):
    api, a = studio["api"], studio["a"]
    work = a["dir"] / "work"
    unmarked_list = _listed(api, a)
    unmarked_row = _row(api, a)
    assert unmarked_list["summary"]["files_found"] == 37 and unmarked_row["item_count"] == 37
    assert "dirs_excluded" not in unmarked_list["summary"]["per_root"][0]  # no role: the old answer shape

    marked = _write(api, a, "add", str(work))
    assert marked["ok"] is True and marked["revision"] == 1
    assert [w["status"] for w in marked["work_folders"]] == ["active"]
    stored = json.loads((a["dir"] / "media_roles.json").read_text(encoding="utf-8"))
    assert stored["work_folders"][0]["path"] == "work"  # relative: it travels with the project folder

    # reload: a fresh read of everything, nothing cached
    listed = _listed(api, a)
    row = _row(api, a)
    hermes = _hermes(api, "continuo_media_list", {"project_ref": {"project_id": a["id"]}})
    assert listed["summary"]["files_found"] == 7 == row["item_count"]
    assert hermes["ok"] is True and hermes["data"]["summary"]["files_found"] == 7
    assert not any(_under(x["path"], work) for x in listed["assets"] + hermes["data"]["assets"])
    assert not _under(row["cover"]["path"], work)
    assert any(x["name"] == "old.mp4" for x in listed["assets"])
    assert all(Path(p).is_file() for p in [str(t) for t in work.rglob("*.png")])  # nothing deleted
    assert len(list(work.rglob("*.png"))) == 30

    unmarked = _write(api, a, "remove", str(work))
    assert unmarked["ok"] is True and unmarked["revision"] == 2 and unmarked["work_folders"] == []
    assert _listed(api, a)["summary"]["files_found"] == 37 and _row(api, a)["item_count"] == 37


def test_a_second_project_sharing_a_folder_is_not_affected(studio):
    api, a, b, shared = studio["api"], studio["a"], studio["b"], studio["shared"]
    assert _write(api, a, "add", str(shared / "renders"))["ok"] is True

    assert _read(api, b)["work_folders"] == []
    assert {x["name"] for x in _listed(api, b)["assets"]} == {"r.png", "keep.png"}
    assert _row(api, b)["item_count"] == 2 and _row(api, b)["cover"]["path"].endswith("r.png")
    assert "r.png" not in {x["name"] for x in _listed(api, a)["assets"]}


def test_hermes_reads_and_writes_the_same_roles(studio):
    api, a = studio["api"], studio["a"]
    ref = {"project_id": a["id"]}
    read = _hermes(api, "continuo_project_work_folders_read", {"project_ref": ref})
    assert read["ok"] is True and read["data"]["revision"] == 0
    wrote = _hermes(api, "continuo_project_work_folders_write",
                    {"project_ref": ref, "expected_revision": 0, "action": "add", "folder": str(a["dir"] / "work")})
    assert wrote["ok"] is True and wrote["data"]["revision"] == 1
    assert _read(api, a)["work_folders"][0]["by"] == "hermes"
    assert _listed(api, a)["summary"]["files_found"] == 7


# --------------------------------------------------------------------------- the request cannot filter

def test_a_list_request_cannot_send_its_own_filter(studio):
    api, a = studio["api"], studio["a"]
    sent = {"project_ref": {"project_id": a["id"]}, "excluded_dirs": [str(a["dir"] / "stills")]}
    try:
        request = api.MediaListRequest.model_validate(sent)
    except Exception:  # noqa: BLE001 - refusing the field is as good as ignoring it
        request = None
    if request is not None:
        assert asyncio.run(api.media_list(request))["summary"]["files_found"] == 37
    hermes = _hermes(api, "continuo_media_list", sent)
    assert hermes["ok"] is False or hermes["data"]["summary"]["files_found"] == 37
    loose = asyncio.run(api.media_list(api.MediaListRequest(approved_roots=[str(a["dir"])])))
    assert "dirs_excluded" not in json.dumps(loose["summary"])  # without a project no role applies


# --------------------------------------------------------------------------- refusals

def test_refusals_never_grant_and_never_write(studio):
    api, a, tmp = studio["api"], studio["a"], studio["tmp"]
    outside = tmp / "Documents"
    _png(outside / "private.png", BASE)
    cases = {
        "folder_not_in_project": str(outside),
        "folder_missing": str(a["dir"] / "nowhere"),
        "folder_invalid": "work",
        "folder_holds_project": str(a["dir"]),
    }
    for code, folder in cases.items():
        answer = _write(api, a, "add", folder)
        assert answer["ok"] is False and answer["reason_code"] == code, (code, answer)
    assert _write(api, a, "add", str(a["dir"] / "media"))["reason_code"] in ("folder_holds_project", "folder_missing")
    assert _write(api, a, "remove", str(a["dir"] / "stills"))["reason_code"] == "folder_not_marked"
    assert not (a["dir"] / "media_roles.json").exists()
    listed = asyncio.run(api.media_list(api.MediaListRequest(approved_roots=[str(outside)], project_ref=a["ref"])))
    assert not any(_under(x["path"], outside) for x in listed.get("assets", []))  # nothing was approved on the way
    hermes = _hermes(api, "continuo_media_list", {"approved_roots": [str(outside)], "project_ref": {"project_id": a["id"]}})
    assert hermes["ok"] is False and hermes["data"]["reason_code"] == "folder_not_approved"


def test_the_project_output_folder_cannot_be_hidden(studio):
    api, a = studio["api"], studio["a"]
    output = Path(api._project_output_dir(str(a["dir"]), a["id"], create=True))
    _touch(output / "film.mp4", BASE, b"\x00" * 64)
    assert _write(api, a, "add", str(output))["reason_code"] == "folder_holds_project"
    assert _write(api, a, "add", str(output.parent))["reason_code"] == "folder_holds_project"


def test_a_stale_revision_is_refused(studio):
    api, a = studio["api"], studio["a"]
    assert _write(api, a, "add", str(a["dir"] / "work"), revision=0)["ok"] is True
    stale = _write(api, a, "add", str(a["dir"] / "stills"), revision=0)
    assert stale["ok"] is False and stale["reason_code"] == "stale_revision" and stale["revision"] == 1
    assert [w["folder"] for w in _read(api, a)["work_folders"]] == [str(Path(os.path.realpath(a["dir"] / "work")))]


def test_adding_twice_or_by_another_spelling_keeps_one_role(studio):
    api, a = studio["api"], studio["a"]
    work = a["dir"] / "work"
    assert _write(api, a, "add", str(work))["revision"] == 1
    again = _write(api, a, "add", str(work).replace("\\", "/") + "/")
    assert again["ok"] is True and again["revision"] == 1 and len(again["work_folders"]) == 1
    if os.name == "nt":
        assert _write(api, a, "remove", str(work).upper())["ok"] is True


def test_a_corrupt_role_file_hides_nothing_and_is_not_overwritten(studio):
    api, a = studio["api"], studio["a"]
    (a["dir"] / "media_roles.json").write_text("{not json", encoding="utf-8")
    assert _read(api, a)["ok"] is False and _read(api, a)["reason_code"] == "work_folders_unreadable"
    assert _listed(api, a)["summary"]["files_found"] == 37
    assert _write(api, a, "add", str(a["dir"] / "work"), revision=0)["reason_code"] == "work_folders_unreadable"
    assert (a["dir"] / "media_roles.json").read_text(encoding="utf-8") == "{not json"


def test_a_role_outside_the_project_folders_is_reported_and_not_applied(studio):
    api, a, tmp = studio["api"], studio["a"], studio["tmp"]
    (a["dir"] / "media_roles.json").write_text(json.dumps({
        "schema": "studio.media-roles/1", "revision": 3,
        "work_folders": [{"path": str(tmp), "by": "artist"}, {"path": "../elsewhere", "by": "artist"}]}), encoding="utf-8")
    statuses = [w["status"] for w in _read(api, a)["work_folders"]]
    assert statuses == ["outside_project", "outside_project"]
    assert _listed(api, a)["summary"]["files_found"] == 37  # an ancestor of every root never hides the project


# --------------------------------------------------------------------------- move, alias, offline

def test_a_copied_project_keeps_its_relative_role(studio):
    api, a = studio["api"], studio["a"]
    assert _write(api, a, "add", str(a["dir"] / "work"))["ok"] is True
    copy = studio["tmp"] / "copy"
    shutil.copytree(a["dir"], copy)
    view = api._project_work_folders_view(str(copy), a["id"])
    # the saved relative role resolves inside the copy, never at the original (the copy approves its own folder the
    # same relative way, so the role applies there)
    assert [w["folder"] for w in view["work_folders"]] == [os.path.realpath(copy / "work")]
    assert view["work_folders"][0]["status"] == "active"
    assert api._project_work_dirs(str(copy), a["id"]) == [os.path.realpath(copy / "work")]
    assert api._project_work_dirs(str(a["dir"]), a["id"]) == [os.path.realpath(a["dir"] / "work")]


@pytest.mark.skipif(os.name != "nt", reason="NTFS junction")
def test_a_role_set_through_a_junction_is_stored_as_the_real_folder(studio):
    api, a, tmp = studio["api"], studio["a"], studio["tmp"]
    link = tmp / "alias"
    done = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(a["dir"])], capture_output=True)
    if done.returncode != 0 or not link.is_dir():
        pytest.skip("cannot create a junction here")
    answer = _write(api, a, "add", str(link / "work"))
    assert answer["ok"] is True
    assert json.loads((a["dir"] / "media_roles.json").read_text(encoding="utf-8"))["work_folders"][0]["path"] == "work"
    assert _listed(api, a)["summary"]["files_found"] == 7
    assert _write(api, a, "remove", str(link / "work"))["ok"] is True


def test_a_missing_marked_folder_is_reported_and_can_be_removed(studio):
    api, a = studio["api"], studio["a"]
    assert _write(api, a, "add", str(a["dir"] / "stills"))["ok"] is True
    for f in (a["dir"] / "stills").iterdir():
        f.unlink()
    (a["dir"] / "stills").rmdir()
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["missing"]
    assert _listed(api, a)["summary"]["files_found"] == 33
    assert _write(api, a, "remove", str(a["dir"] / "stills"))["ok"] is True


def test_access_to_a_file_in_a_work_folder_is_unchanged(studio):
    api, a = studio["api"], studio["a"]
    tile = next((a["dir"] / "work").rglob("*.png"))
    assert _write(api, a, "add", str(a["dir"] / "work"))["ok"] is True
    thumb = asyncio.run(api.media_thumb(api.MediaThumbRequest(path=str(tile), project_ref=a["ref"], size=32)))
    assert thumb.status_code == 200
    assert tile.is_file()


def test_a_write_announces_media_changed_for_the_project(studio):
    api, a = studio["api"], studio["a"]
    sent = []
    with mock.patch.object(api.film_events, "_send", lambda event, payload: sent.append((event, payload)) or True):
        _write(api, a, "add", str(a["dir"] / "work"))
    assert [p["owner_scope"] for e, p in sent if e == "media.changed"] == ["film_owner:" + a["id"]]
    sent.clear()
    with mock.patch.object(api.film_events, "_send", lambda event, payload: sent.append((event, payload)) or True):
        _write(api, a, "add", str(a["dir"] / "work"))  # already a work folder: no change, no event
    assert sent == []


@pytest.mark.parametrize("studio", ["shared", "Plate?A"] if os.name == "posix" else ["shared"], indirect=True)
def test_a_role_in_an_offline_folder_is_kept_and_reported(studio):
    api, a, shared = studio["api"], studio["a"], studio["shared"]
    assert _write(api, a, "add", str(shared / "renders"))["ok"] is True
    stored = {a["dir"] / name: (a["dir"] / name).read_bytes() for name in ("project.json", "media_roles.json")}
    unplugged = shared.with_name("shared-unplugged")
    shared.rename(unplugged)  # the drive holding the approved folder is gone for now
    try:
        offline = _read(api, a)
        assert offline["ok"] is True, offline
        assert [w["status"] for w in offline["work_folders"]] == ["offline"]
        assert _listed(api, a)["summary"]["files_found"] == 35  # the project's own folder still lists
        assert _write(api, a, "add", str(shared / "keep"))["reason_code"] == "folder_missing"
        assert all(path.read_bytes() == before for path, before in stored.items())
    finally:
        unplugged.rename(shared)
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["active"]
    assert "r.png" not in {x["name"] for x in _listed(api, a)["assets"]}


def test_a_reference_naming_another_projects_folder_is_refused(studio):
    api, a, b = studio["api"], studio["a"], studio["b"]
    crossed = {"ref": api.ProjectReference(project_id=a["id"], directory=str(b["dir"]))}
    answer = asyncio.run(api.projects_work_folders_read(api.ProjectWorkFoldersReadRequest(project_ref=crossed["ref"])))
    assert answer["ok"] is False
    wrote = asyncio.run(api.projects_work_folders_write(api.ProjectWorkFoldersWriteRequest(
        project_ref=crossed["ref"], expected_revision=0, action="add", folder=str(studio["shared"] / "renders"))))
    assert wrote["ok"] is False
    assert not (b["dir"] / "media_roles.json").exists() and not (a["dir"] / "media_roles.json").exists()


@pytest.mark.parametrize("content", [
    {"schema": "other/1", "revision": 1, "work_folders": []},
    {"schema": "studio.media-roles/1", "revision": 1, "work_folders": [{"path": 7}]},
    {"schema": "studio.media-roles/1", "revision": True, "work_folders": []},
    "big",
])
def test_a_role_file_this_version_cannot_read_hides_nothing(studio, content):
    api, a = studio["api"], studio["a"]
    path = a["dir"] / "media_roles.json"
    path.write_text(" " * (300 * 1024) if content == "big" else json.dumps(content), encoding="utf-8")
    assert _read(api, a)["reason_code"] == "work_folders_unreadable"
    assert _listed(api, a)["summary"]["files_found"] == 37 and _row(api, a)["item_count"] == 37
    assert api._project_work_dirs_of(api.ProjectReference(project_id="prj_" + "0" * 32)) == []


def test_the_number_of_work_folders_is_bounded(studio, monkeypatch):
    api, a = studio["api"], studio["a"]
    monkeypatch.setattr(api, "WORK_FOLDERS_MAX", 1)
    assert _write(api, a, "add", str(a["dir"] / "work"))["ok"] is True
    assert _write(api, a, "add", str(a["dir"] / "stills"))["reason_code"] == "work_folders_full"


def test_a_failed_save_changes_nothing(studio, monkeypatch):
    api, a = studio["api"], studio["a"]
    assert _write(api, a, "add", str(a["dir"] / "work"))["ok"] is True
    before = (a["dir"] / "media_roles.json").read_bytes()

    def refuse(*_args, **_kwargs):
        raise PermissionError("locked")

    monkeypatch.setattr(api._win_io, "replace", refuse)
    with mock.patch.object(api.film_events, "media_changed", side_effect=AssertionError("no event for a failed save")):
        answer = _write(api, a, "add", str(a["dir"] / "stills"))
    assert answer["ok"] is False and answer["reason_code"] == "work_folders_write_failed"
    assert (a["dir"] / "media_roles.json").read_bytes() == before
    assert not list(a["dir"].glob(".media_roles.json.*.tmp"))
    monkeypatch.undo()
    with mock.patch.object(api.film_events, "media_changed", side_effect=RuntimeError("event bus down")):
        assert _write(api, a, "add", str(a["dir"] / "stills"))["ok"] is True  # an event never fails the write


# --------------------------------------------------------------------------- the output folder set later
# A role is checked when it is added AND on every read: an output folder set later into a marked folder (or onto it)
# turns that role into "holds_project" - reported, kept, removable, never applied - so the takes stay in the library.

def _set_output(api, project, folder) -> dict:
    return asyncio.run(api.projects_settings_output(api.ProjectOutputWriteRequest(
        project_ref=project["ref"], output_folder=None if folder is None else str(folder))))


def _files(folder: Path) -> dict:
    return {str(p): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def _everywhere(api, project) -> tuple[dict, dict, dict]:
    hermes = _hermes(api, "continuo_media_list", {"project_ref": {"project_id": project["id"]}})
    assert hermes["ok"] is True, hermes
    return _listed(api, project), _row(api, project), hermes["data"]


@pytest.mark.parametrize("where", ["inside", "equal"])
def test_an_output_folder_set_into_a_marked_folder_later_is_never_hidden(studio, where):
    api, a = studio["api"], studio["a"]
    marked = a["dir"] / ("work" if where == "inside" else "stills")
    output = marked / "pass0" if where == "inside" else marked
    assert _write(api, a, "add", str(marked))["ok"] is True
    assert _set_output(api, a, output)["ok"] is True  # the artist's real Project settings › Output folder
    for index in range(3):
        _touch(output / f"take{index}.mp4", BASE + 20_000 + index, b"\x00" * 64)
    before = _files(a["dir"])

    view = _read(api, a)
    listed, row, hermes = _everywhere(api, a)

    assert (listed["summary"]["files_found"], row["item_count"], hermes["summary"]["files_found"]) == (40, 40, 40)
    assert [w["status"] for w in view["work_folders"]] == ["holds_project"] and view["revision"] == 1
    for answer in (listed, hermes):
        takes = {x["name"] for x in answer["assets"] if _under(x["path"], output)}
        assert takes >= {"take0.mp4", "take1.mp4", "take2.mp4"}
    assert _files(a["dir"]) == before  # reads never write: role file, manifest and takes as they were
    assert json.loads((a["dir"] / "media_roles.json").read_text(encoding="utf-8"))["revision"] == 1


def test_explicit_work_folders_beside_or_inside_the_output_stay_applied(studio):
    api, a = studio["api"], studio["a"]
    work = a["dir"] / "work"
    assert _write(api, a, "add", str(work))["ok"] is True
    assert _write(api, a, "add", str(work / "pass1"))["ok"] is True
    assert _set_output(api, a, work / "pass0")["ok"] is True
    _png(work / "pass0" / "cache" / "c.png", BASE + 7_000)
    assert _write(api, a, "add", str(work / "pass0" / "cache"))["ok"] is True  # inside the output: an explicit choice

    statuses = {Path(w["folder"]).name: w["status"] for w in _read(api, a)["work_folders"]}
    listed, row, hermes = _everywhere(api, a)

    assert statuses == {"work": "holds_project", "pass1": "active", "cache": "active"}
    assert listed["summary"]["files_found"] == 22 == row["item_count"] == hermes["summary"]["files_found"]  # 37 - 15
    hidden = (work / "pass1", work / "pass0" / "cache")
    assert not any(_under(x["path"], folder) for x in listed["assets"] for folder in hidden)
    assert sum(1 for x in listed["assets"] if _under(x["path"], work / "pass0")) == 15


def test_unmark_and_reactivate_follow_the_output_folder(studio):
    api, a = studio["api"], studio["a"]
    work = a["dir"] / "work"
    assert _write(api, a, "add", str(work))["ok"] is True
    assert _set_output(api, a, work / "pass0")["ok"] is True
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["holds_project"]

    assert _set_output(api, a, None)["ok"] is True  # Reset: <project>/output, outside the marked folder again
    (a["dir"] / "output").rmdir()  # the Reset made it; the reads below must not make it again
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["active"]  # reactivated, nothing rewritten
    listed, row, hermes = _everywhere(api, a)
    assert listed["summary"]["files_found"] == 7 == row["item_count"] == hermes["summary"]["files_found"]
    assert not (a["dir"] / "output").exists()

    assert _set_output(api, a, work / "pass0")["ok"] is True
    removed = _write(api, a, "remove", str(work))  # a holds_project role is removable
    assert removed["ok"] is True and removed["revision"] == 2 and removed["work_folders"] == []
    listed, row, hermes = _everywhere(api, a)
    assert listed["summary"]["files_found"] == 37 == row["item_count"] == hermes["summary"]["files_found"]


def test_a_role_in_a_revoked_folder_is_reported_and_not_applied(studio):
    api, a, shared = studio["api"], studio["a"], studio["shared"]
    assert _write(api, a, "add", str(shared / "renders"))["ok"] is True
    grants = api._folder_grants()
    grants.path.parent.mkdir(parents=True, exist_ok=True)
    grants.path.write_text(json.dumps({"schema": api._approved_roots_module.GRANTS_SCHEMA, "granted": [],
                                       "revoked": [str(shared)]}), encoding="utf-8")
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["outside_project"]
    assert api._project_work_dirs(str(a["dir"]), a["id"]) == []
    assert _write(api, a, "remove", str(shared / "renders"))["ok"] is True


def test_a_relative_role_climbing_out_of_the_project_is_not_applied(studio):
    api, a, shared = studio["api"], studio["a"], studio["shared"]
    # ../shared/renders lies inside an approved folder, but a relative role belongs to the project folder only
    (a["dir"] / "media_roles.json").write_text(json.dumps({
        "schema": "studio.media-roles/1", "revision": 1,
        "work_folders": [{"path": "../" + shared.name + "/renders", "by": "artist"}]}), encoding="utf-8")
    assert [w["status"] for w in _read(api, a)["work_folders"]] == ["outside_project"]
    assert "r.png" in {x["name"] for x in _listed(api, a)["assets"]}
    assert _row(api, a)["item_count"] == 37


def test_a_project_without_a_role_file_is_not_read_again(studio):
    api, a = studio["api"], studio["a"]
    with mock.patch.object(api, "_project_work_folders_view", wraps=api._project_work_folders_view) as view:
        assert api._project_work_dirs(str(a["dir"]), a["id"]) == []
        assert _row(api, a)["item_count"] == 37 and _listed(api, a)["summary"]["files_found"] == 37
    assert view.call_count == 0  # Start reads this per recent project: no manifest or grants read without the file
    assert _write(api, a, "add", str(a["dir"] / "work"))["ok"] is True
    assert api._project_work_dirs(str(a["dir"]), a["id"]) == [os.path.realpath(a["dir"] / "work")]


def test_the_tool_descriptions_name_every_status():
    from tests.backend.test_p5_prj_media_roots import _tools
    described = {name: text for name, _verb, _path, text, *_ in _tools().ROUTE_TOOLS}
    for status in ("active", "missing", "offline", "outside_project", "holds_project"):
        assert status in described["continuo_project_work_folders_read"], status
    assert "holds_project" in described["continuo_project_work_folders_write"]
