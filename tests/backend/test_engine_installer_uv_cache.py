"""The engine installers hand uv's own download folder on, and nothing else new (a report from a Mac with a small disk)."""
import importlib.util
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"


def _module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_uv_cache", SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("name", ["install-beat-engine", "install-song-engine", "install-scene-engine", "engine_env"])
def test_uv_gets_the_download_folder_the_person_named(monkeypatch, tmp_path, name):
    module = _module(name)
    seen = []
    monkeypatch.setattr(module.subprocess, "run", lambda argv, **kwargs: seen.append(kwargs["env"]))
    run = module._run if name == "engine_env" else module.run
    monkeypatch.delenv("UV_CACHE_DIR", raising=False)
    monkeypatch.setenv("UV_INDEX_URL", "https://example.invalid/simple")
    run(["uv", "--version"])
    monkeypatch.setenv("UV_CACHE_DIR", str(tmp_path))
    run(["uv", "--version"])
    before, after = ({key.upper(): value for key, value in env.items() if key.upper().startswith("UV_")} for env in seen)
    assert (before, after) == ({}, {"UV_CACHE_DIR": str(tmp_path)})
