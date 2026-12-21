"""Offline approved roots must be absolute local directory paths.

Windows needs an explicit drive: a rooted Windows path without a drive (``\\missing``) is not offline.
POSIX has no drive letters; a network-style path is not a local POSIX path. A path under an existing file
cannot be an offline folder on either platform.
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.helpers import load_repository_plugin_api


@pytest.fixture(scope="module")
def _api():
    return load_repository_plugin_api()


@pytest.fixture()
def home(_api, tmp_path):
    hermes_home = tmp_path / "hermes-home"
    hermes_home.mkdir()
    (tmp_path / "la").mkdir()
    recent = _api.studio_core.RecentProjectStore(hermes_home=hermes_home)
    patches = [
        mock.patch.object(_api, "_recent_project_store_factory", return_value=recent),
        mock.patch.object(_api, "_project_store_factory", return_value=recent.project_store),
        mock.patch.object(_api, "_image_film_root", return_value=mock.Mock()),
        mock.patch.dict(os.environ, {"LOCALAPPDATA": str(tmp_path / "la")}),
    ]
    for patch in patches:
        patch.start()
    yield recent
    for patch in reversed(patches):
        patch.stop()


def _open_with(api, recent, folder: Path, extra: str):
    folder.mkdir(parents=True, exist_ok=True)
    recent.create_project(folder, "Harbour")
    manifest = json.loads((folder / "project.json").read_text(encoding="utf-8"))
    manifest["approved_roots"] = [".", extra]
    (folder / "project.json").write_text(json.dumps(manifest), encoding="utf-8")
    before = (folder / "project.json").read_bytes()
    opened = asyncio.run(api.projects_open(api.ProjectOpenRequest(directory=str(folder))))
    assert (folder / "project.json").read_bytes() == before
    return opened


def _not_found(api):
    return api.studio_core.ProjectError("project_not_found", "path does not exist")


def test_a_path_without_a_local_absolute_root_is_never_offline(_api, home, tmp_path):
    root_offline = _api.studio_core.project_store._root_offline
    assert root_offline("\\missing", _not_found(_api)) is False
    assert root_offline("/missing" if os.name == "nt" else "//host/share", _not_found(_api)) is False
    opened = _open_with(_api, home, tmp_path / "a", "\\missing")
    assert "project" not in opened, opened


def test_a_missing_folder_below_an_existing_file_is_never_offline(_api, home, tmp_path):
    afile = tmp_path / "afile.txt"
    afile.write_text("x", encoding="utf-8")
    below = str(afile).replace("\\", "/") + "/sub"
    root_offline = _api.studio_core.project_store._root_offline
    assert root_offline(below, _not_found(_api)) is False
    assert root_offline(str(afile / "sub" / "deeper"), _not_found(_api)) is False
    opened = _open_with(_api, home, tmp_path / "b", below)
    assert "project" not in opened, opened


def test_an_unplugged_drive_and_a_missing_local_folder_stay_offline(_api, home, tmp_path):
    if os.path.exists("Z:/"):
        pytest.fail("this machine has a Z: drive; the fixture needs an unmounted letter")
    root_offline = _api.studio_core.project_store._root_offline
    gone = str(tmp_path / "gone")
    assert root_offline("Z:/missing", _not_found(_api)) is True
    assert root_offline(gone, _not_found(_api)) is True
    for name, extra in (("c", "Z:/missing"), ("d", gone)):
        opened = _open_with(_api, home, tmp_path / name, extra)
        assert "project" in opened, opened
        assert [f["path"] for f in opened["folders"] if f["state"] == "offline"] == [extra], opened["folders"]
