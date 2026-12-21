"""macOS process identity primitives used by generation/take_owner.py."""
from __future__ import annotations

import importlib.util
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest


pytestmark = pytest.mark.skipif(sys.platform != "darwin", reason="macOS process metadata")


_MODULE_PATH = Path(__file__).resolve().parents[2] / "backend" / "film-suite" / "dashboard" / "generation" / "take_owner.py"
_SPEC = importlib.util.spec_from_file_location("test_take_owner_module", _MODULE_PATH)
assert _SPEC is not None and _SPEC.loader is not None
_OWNER = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_OWNER)


def test_process_started_is_positive_stable_and_distinguishes_a_child() -> None:
    current = _OWNER.process_started(os.getpid())
    assert isinstance(current, int) and current > 0
    assert _OWNER.process_started(os.getpid()) == current

    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(5)"])
    try:
        child_started = _OWNER.process_started(child.pid)
        assert isinstance(child_started, int) and child_started > 0
        assert child_started != current
    finally:
        child.terminate()
        child.wait(timeout=10)


def test_process_started_rejects_pids_outside_native_range() -> None:
    pid = os.getpid()
    assert _OWNER.process_started(pid + 2**32) is None
    assert _OWNER.process_started(pid - 2**32) is None


def test_boot_time_matches_macos_sysctl() -> None:
    boot = _OWNER.boot_time()
    raw = subprocess.check_output(["sysctl", "-n", "kern.boottime"], text=True)
    match = re.search(r"sec\s*=\s*(\d+)", raw)
    assert boot is not None and boot > 0
    assert match is not None
    assert abs(boot - float(match.group(1))) < 5
