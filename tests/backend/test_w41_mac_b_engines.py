"""w41-mac-b item 2 (PR #2 by @ShawnCRMer, 3261870): the engines on Apple Silicon.

Nothing here can run on a Mac: the platform is faked through ``sys.platform``; torch, uv and the network are never
reached (a fake runner stands for uv / python, a fake opener for urllib).  What stays unproven: the macOS wheels
install and run, MPS answers, ioreg's real output on every Apple GPU.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DASH = ROOT / "backend" / "film-suite" / "dashboard"
LOCKS = ROOT / "scripts" / "engine-locks"
ENGINES = ("song-analysis", "scene-analysis", "beat-this")
TORCH = {"torch", "torchaudio", "torchvision"}
# sha256 of scripts/engine-locks/<engine>.macos.txt as pub/pr2 (5caa4d8) carries them.
PR_LOCK_SHA256 = {
    "beat-this": "50b395ab9d2feff1f8f088dff198a8504a239bb357244fef1a4c15302af4d67c",
    "song-analysis": "57e1b2bfc5603756d975df4d49d8d48bdc17af928c6d9109d7b8b5584de5d502",
    "scene-analysis": "ee47a96e6fc09bf5680d5b64a0eb68ac360c47f5725f03092cd9b8320536ce4a",
}


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def env_mod():
    return _load("w41macb2_engine_env", ROOT / "scripts" / "engine_env.py")


@pytest.fixture(scope="module")
def engines():
    return {
        "beat": (_load("w41macb2_beat", DASH / "music_core" / "beat_engine.py"), "FILM_SUITE_BEAT_DEVICE"),
        "song": (_load("w41macb2_song", DASH / "music_core" / "song_map.py"), "FILM_SUITE_SONG_DEVICE"),
        "scene": (_load("w41macb2_scene", DASH / "scene_core" / "scene_engine.py"), "FILM_SUITE_SCENE_DEVICE"),
        "lama": (_load("w41macb2_lama", DASH / "inpaint_core" / "lama_engine.py"), "FILM_SUITE_INPAINT_DEVICE"),
    }


# --- device choice -------------------------------------------------------------------------------------------------

def _expected(engine: str, platform_name: str, queue: str, forced: str | None) -> str:
    if forced in {"cuda", "mps", "cpu"}:
        return forced
    gpu = "mps" if platform_name == "darwin" else "cuda"
    if platform_name == "darwin" and engine == "beat":
        return "cpu"  # his measurement: no faster on Metal, identical beats
    if engine == "beat":
        return gpu if queue == "empty" else "cpu"  # under a second per minute of audio on the CPU
    # AUD-065 (w45-s16, the artist): ComfyUI not running leaves the GPU free; only a busy queue sends the job to the CPU.
    return "cpu" if queue == "busy" else gpu


@pytest.mark.parametrize("platform_name", ["win32", "linux", "darwin"])
def test_device_table(engines, monkeypatch, platform_name):
    monkeypatch.setattr(sys, "platform", platform_name)
    for engine, (module, var) in engines.items():
        for queue in ("empty", "busy", "unreachable", "not_checked"):
            for forced in (None, "cuda", "mps", "cpu", "rocm", ""):
                if forced is None:
                    monkeypatch.delenv(var, raising=False)
                else:
                    monkeypatch.setenv(var, forced)
                got = module.choose_device(queue)
                assert got == _expected(engine, platform_name, queue, forced), (engine, platform_name, queue, forced)


def test_windows_and_linux_never_ask_for_mps_unforced(engines, monkeypatch):
    for platform_name in ("win32", "linux"):
        monkeypatch.setattr(sys, "platform", platform_name)
        for _engine, (module, var) in engines.items():
            monkeypatch.delenv(var, raising=False)
            assert {module.choose_device(q) for q in ("empty", "busy")} == {"cuda", "cpu"}


# --- runners -------------------------------------------------------------------------------------------------------

RUNNERS = ("music_core/beat_runner.py", "music_core/song_map_runner.py", "scene_core/scene_runner.py",
           "inpaint_core/lama_runner.py")


@pytest.mark.parametrize("rel", RUNNERS)
def test_runner_falls_back_to_the_cpu_when_mps_is_missing_and_sets_metal_fallback_only_on_macos(rel, monkeypatch):
    text = (DASH / rel).read_text(encoding="utf-8")
    # mps is accepted only when torch says it is available, else the CPU: the same rule as cuda beside it.
    assert re.search(r'mps" and (not \()?getattr\(torch\.backends, "mps", None\) is not None and '
                     r'torch\.backends\.mps\.is_available\(\)', text), rel
    for platform_name, expect in (("darwin", "1"), ("win32", None), ("linux", None)):
        # A child process: the runners set their own variables at import time (HF_HUB_OFFLINE ...); none may leak here.
        code = ("import importlib.util, json, os, sys\n"
                f"sys.platform = {platform_name!r}\n"
                "os.environ.pop('PYTORCH_ENABLE_MPS_FALLBACK', None)\n"
                "spec = importlib.util.spec_from_file_location('runner_probe', sys.argv[1])\n"
                "spec.loader.exec_module(importlib.util.module_from_spec(spec))\n"
                "print(json.dumps(os.environ.get('PYTORCH_ENABLE_MPS_FALLBACK')))\n")
        done = subprocess.run([sys.executable, "-c", code, str(DASH / rel)], capture_output=True, text=True, timeout=60)
        assert done.returncode == 0, done.stderr[-800:]
        assert json.loads(done.stdout.strip().splitlines()[-1]) == expect, (rel, platform_name)


# --- locks ---------------------------------------------------------------------------------------------------------

def test_lock_path_for_the_three_machines(env_mod, monkeypatch, tmp_path):
    for engine in ENGINES:
        assert env_mod.lock_path(engine, False, tmp_path, macos=False, linux=False) == tmp_path / f"{engine}.txt"
        assert env_mod.lock_path(engine, True, tmp_path, macos=False) == tmp_path / f"{engine}.cpu.txt"
        for cpu in (False, True):  # --cpu-only does not apply on macOS: one lock, MPS or CPU at run time
            assert env_mod.lock_path(engine, cpu, tmp_path, macos=True) == tmp_path / f"{engine}.macos.txt"
        # Linux with CUDA has its own lock since PR #10 (torch's CUDA runtime wheels); --cpu-only keeps the CPU twin.
        for platform_name, want in (("win32", f"{engine}.txt"), ("linux", f"{engine}.linux.txt"),
                                    ("darwin", f"{engine}.macos.txt")):
            monkeypatch.setattr(sys, "platform", platform_name)
            assert env_mod.lock_path(engine, False, tmp_path) == tmp_path / want, platform_name
        with pytest.raises(env_mod.EnvError):
            env_mod.lock_path("nope", macos=True)


def test_macos_twin_drops_only_the_torch_local_tag(env_mod):
    pins = {"torch": "2.8.0+cu128", "torchaudio": "2.8.0+cpu", "torchvision": "0.23.0+cu128", "numpy": "2.2.6",
            "other": "1.0+cu128"}
    assert env_mod.macos_twin(pins) == {"torch": "2.8.0", "torchaudio": "2.8.0", "torchvision": "0.23.0",
                                       "numpy": "2.2.6", "other": "1.0+cu128"}


def test_write_locks_compiles_three_flavours_without_the_network(env_mod, tmp_path):
    """The real write_locks with a fake runner for uv / python: one compile per flavour, right platform and index."""
    calls = []
    freeze = "numpy==2.2.6\ntorch==2.8.0+cu128\ntorchaudio==2.8.0+cu128\n"

    def runner(argv):
        argv = [str(a) for a in argv]
        calls.append(argv)
        if argv[1:3] == ["pip", "freeze"]:
            return subprocess.CompletedProcess(argv, 0, freeze, "")
        if argv[1:2] == ["-c"]:
            return subprocess.CompletedProcess(argv, 0, "3.10.11\n", "")
        if argv[1:] == ["--version"]:
            return subprocess.CompletedProcess(argv, 0, "uv 0.12.17\n", "")
        if argv[1:3] == ["pip", "compile"]:
            src, dst = Path(argv[3]), Path(argv[argv.index("-o") + 1])
            body = "".join(f"{line} \\\n    --hash=sha256:{'a' * 64}\n" for line in src.read_text(encoding="utf-8").split())
            dst.write_text(body, encoding="utf-8")
            return subprocess.CompletedProcess(argv, 0, "", "")
        raise AssertionError(f"unexpected call {argv}")

    out = env_mod.write_locks("beat-this", tmp_path / "engine", exclude_newer="2026-11-01T00:00:00Z",
                              lock_dir=tmp_path / "locks", runner=runner)
    assert [p.name for p in out] == ["beat-this.freeze.txt", "beat-this.txt", "beat-this.cpu.txt", "beat-this.macos.txt",
                                     "beat-this.linux.txt"]
    compiles = [c for c in calls if c[1:3] == ["pip", "compile"]]
    seen = [(c[c.index("--python-platform") + 1], c[c.index("--extra-index-url") + 1]) for c in compiles]
    assert seen == [("x86_64-pc-windows-msvc", "https://download.pytorch.org/whl/cu128"),
                    ("x86_64-pc-windows-msvc", "https://download.pytorch.org/whl/cpu"),
                    ("aarch64-apple-darwin", "https://download.pytorch.org/whl/cpu"),
                    ("x86_64-unknown-linux-gnu", "https://download.pytorch.org/whl/cu128")]
    header, _ = env_mod.read_lock(out[3])
    assert header["platform"] == "aarch64-apple-darwin" and header["source"].endswith("no local tag")
    assert env_mod.lock_pins(out[3]) == {"numpy": "2.2.6", "torch": "2.8.0", "torchaudio": "2.8.0"}
    assert env_mod.lock_pins(out[1])["torch"] == "2.8.0+cu128" and env_mod.lock_pins(out[2])["torch"] == "2.8.0+cpu"


@pytest.mark.parametrize("engine", ENGINES)
def test_the_contributors_macos_lock_is_complete_and_matches_ours(env_mod, engine):
    mac = LOCKS / f"{engine}.macos.txt"
    data = mac.read_bytes()
    assert hashlib.sha256(data).hexdigest() == PR_LOCK_SHA256[engine]  # byte for byte the PR's
    assert b"\r\n" not in data
    mac_h, mac_reqs = env_mod.read_lock(mac)
    win_h, win_reqs = env_mod.read_lock(LOCKS / f"{engine}.txt")
    for key in env_mod.HEADER_KEYS:
        assert mac_h.get(key), key
    for key in ("engine", "python", "index-url", "index-strategy", "exclude-newer", "exceptions"):
        assert mac_h[key] == win_h[key], key
    assert mac_h["platform"] == "aarch64-apple-darwin"
    assert mac_h["extra-index-url"] == "https://download.pytorch.org/whl/cpu"
    assert all(hashes for _v, hashes in mac_reqs.values())
    want = env_mod.macos_twin({name: version for name, (version, _h) in win_reqs.items()})
    assert {name: version for name, (version, _h) in mac_reqs.items()} == want


def test_git_keeps_the_macos_locks_lf():
    out = subprocess.run(["git", "-C", str(ROOT), "check-attr", "eol", "--",
                          *(f"scripts/engine-locks/{e}.macos.txt" for e in ENGINES)],
                         capture_output=True, text=True, check=True).stdout
    assert out.count(": eol: lf") == 3, out


# --- beat checkpoint mirror ----------------------------------------------------------------------------------------

class _Response:
    def __init__(self, data: bytes):
        self._data = data

    def read(self, n=-1):
        data, self._data = (self._data, b"") if n is None or n < 0 else (self._data[:n], self._data[n:])
        return data

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def beat_installer(monkeypatch):
    module = _load("w41macb2_install_beat", ROOT / "scripts" / "install-beat-engine.py")
    good = b"the real checkpoint"
    monkeypatch.setattr(module, "CHECKPOINT_SHA256", hashlib.sha256(good).hexdigest())
    return module, good


def _opener(answers: dict, seen: list):
    def urlopen(url, timeout=None):
        seen.append(url)
        answer = answers[url]
        if isinstance(answer, Exception):
            raise answer
        return _Response(answer)
    return urlopen


def test_the_mirror_is_pinned_and_disclosed(beat_installer):
    module, _good = beat_installer
    assert module.CHECKPOINT_MIRRORS and all(re.search(r"/resolve/[0-9a-f]{40}/", u) for u in module.CHECKPOINT_MIRRORS)
    hosts = json.loads((ROOT / "scripts" / "catalog-disclosures.json").read_text(encoding="utf-8"))["network_hosts"]
    for url in (module.CHECKPOINT_URL, *module.CHECKPOINT_MIRRORS):
        host = re.match(r"https://([^/]+)/", url).group(1)
        assert host in hosts and "Beat This!" in hosts[host], host


def test_jku_fails_and_the_mirror_with_the_right_hash_is_taken(beat_installer, monkeypatch, tmp_path):
    module, good = beat_installer
    import urllib.error
    seen = []
    monkeypatch.setattr(module.urllib.request, "urlopen", _opener(
        {module.CHECKPOINT_URL: urllib.error.HTTPError(module.CHECKPOINT_URL, 500, "x", None, None),
         module.CHECKPOINT_MIRRORS[0]: good}, seen))
    target = tmp_path / "final0.ckpt"
    module.fetch_checkpoint(target, None)
    assert target.read_bytes() == good and seen == [module.CHECKPOINT_URL, module.CHECKPOINT_MIRRORS[0]]


def test_a_wrong_hash_from_the_mirror_is_refused(beat_installer, monkeypatch, tmp_path):
    module, _good = beat_installer
    seen = []
    monkeypatch.setattr(module.urllib.request, "urlopen", _opener(
        {module.CHECKPOINT_URL: OSError("timed out"), module.CHECKPOINT_MIRRORS[0]: b"someone else's file"}, seen))
    target = tmp_path / "final0.ckpt"
    with pytest.raises(SystemExit, match="sha256 mismatch"):
        module.fetch_checkpoint(target, None)
    assert not target.exists() and not target.with_suffix(".part").exists()


def test_a_wrong_hash_from_jku_moves_on_and_a_good_one_never_asks_the_mirror(beat_installer, monkeypatch, tmp_path):
    module, good = beat_installer
    seen = []
    monkeypatch.setattr(module.urllib.request, "urlopen", _opener(
        {module.CHECKPOINT_URL: b"tampered", module.CHECKPOINT_MIRRORS[0]: good}, seen))
    module.fetch_checkpoint(tmp_path / "a.ckpt", None)
    assert seen == [module.CHECKPOINT_URL, module.CHECKPOINT_MIRRORS[0]]
    seen.clear()
    monkeypatch.setattr(module.urllib.request, "urlopen", _opener({module.CHECKPOINT_URL: good}, seen))
    module.fetch_checkpoint(tmp_path / "b.ckpt", None)
    assert seen == [module.CHECKPOINT_URL]


def test_an_explicit_source_is_the_only_one_tried(beat_installer, monkeypatch, tmp_path):
    module, _good = beat_installer
    seen = []
    monkeypatch.setattr(module.urllib.request, "urlopen", _opener({"https://example.invalid/x": OSError("down")}, seen))
    with pytest.raises(SystemExit, match="download failed"):
        module.fetch_checkpoint(tmp_path / "c.ckpt", "https://example.invalid/x")
    assert seen == ["https://example.invalid/x"]


# --- the GPU line --------------------------------------------------------------------------------------------------

IOREG = ('+-o AGXAcceleratorG16X  <class AGXAcceleratorG16X, id 0x1000004a1>\n'
         '    {\n      "model" = "Apple M4 Pro"\n      "PerformanceStatistics" = {"In use system memory"=6442450944,'
         '"Alloc system memory"=9000000000}\n    }\n')


@pytest.fixture
def bridge():
    module = _load("w41macb2_suite_bridge", DASH / "routes" / "shared" / "suite_bridge.py")
    module._GPU_CACHE.update({"at": None, "value": None})
    return module


def test_parse_apple_gpu(bridge):
    gb48 = str(48 * 2**30)
    assert bridge.parse_apple_gpu(IOREG, gb48) == [
        {"name": "Apple M4 Pro", "memory_used_mb": 6144, "memory_total_mb": 49152, "unified": True}]
    assert bridge.parse_apple_gpu(IOREG, str(4 * 2**30))[0]["memory_used_mb"] == 4096  # never more than the total
    for ioreg, memsize in ((None, gb48), (IOREG, None), (IOREG, "x"), (IOREG, "0"), ('"model" = "M"', gb48),
                           ('"In use system memory"=1', gb48)):
        assert bridge.parse_apple_gpu(ioreg, memsize) == [], (ioreg, memsize)


def test_gpu_status_asks_ioreg_on_macos_and_nvidia_smi_elsewhere(bridge, monkeypatch):
    for platform_name, first, source in (("darwin", "/usr/sbin/ioreg", "ioreg"), ("win32", "nvidia-smi", "nvidia-smi"),
                                         ("linux", "nvidia-smi", "nvidia-smi")):
        monkeypatch.setattr(sys, "platform", platform_name)
        bridge._GPU_CACHE.update({"at": None, "value": None})
        asked = []

        def run(argv, timeout):
            asked.append(argv[0])
            return {"/usr/sbin/ioreg": IOREG, "/usr/sbin/sysctl": str(48 * 2**30) + "\n",
                    "nvidia-smi": "NVIDIA GeForce RTX 4090, 2048, 24564\n"}[argv[0]]

        value = bridge.gpu_status(run, clock=lambda: 100.0)
        assert asked[0] == first and value["source"] == source and value["available"] is True, platform_name
        if platform_name == "darwin":
            assert asked == ["/usr/sbin/ioreg", "/usr/sbin/sysctl"] and value["gpus"][0]["unified"] is True
        else:
            assert asked == ["nvidia-smi"] and "unified" not in value["gpus"][0]


def test_the_page_reads_only_name_and_memory_so_an_apple_gpu_renders():
    """frame-jobs.js gpuLine reads name, memory_used_mb and memory_total_mb; the extra field changes nothing there."""
    src = (ROOT / "desktop" / "film-suite" / "src" / "page" / "frame" / "frame-jobs.js").read_text(encoding="utf-8")
    body = src[src.index("function gpuLine(payload)"):]
    body = body[:body.index("\n}\n")]
    assert set(re.findall(r"\bg\.(\w+)", body)) == {"name", "memory_used_mb", "memory_total_mb"}
    assert "unified" not in body
