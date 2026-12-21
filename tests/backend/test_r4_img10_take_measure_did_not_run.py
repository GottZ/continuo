"""R4 lane img10: a take measure that could not run never says the take has no sample rate.

Real run on ComfyUI 0.49.0 (phase C, 18:23): the take files were fine (they decode later, flac 24 kHz mono), but the
ffprobe / ffmpeg child processes came back empty (same hour as Windows 0xC0000142 child start failures under load).
Continuo then answered "The file has no sound." (timeline/footage.probe_audio, used by the voice takes) and "The take
has no sample rate" (music_gen/runner.measure_samples). Both blame the file for a tool that did not answer. This file
covers the music take; test_r4_img10_probe_did_not_run covers the sound file probe. A tool that fails or answers
nothing gets a plain fact naming the tool; the no-sample-rate message stays for a take the tool read.
"""
from __future__ import annotations

import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.helpers import repository_root

DASHBOARD = repository_root() / "backend" / "film-suite" / "dashboard"
START_FAILED = 3221225794  # 0xC0000142: the child process could not start; no output at all


def _load(name: str, relative: str):
    spec = importlib.util.spec_from_file_location(name, DASHBOARD / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _answer(returncode: int, stdout: str = "", stderr: str = "") -> subprocess.CompletedProcess:
    return subprocess.CompletedProcess(["tool"], returncode, stdout, stderr)


class MusicRunnerMeasureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.runner = _load("r4_img10_music_runner", "music_gen/runner.py")

    def _measure(self, answer: subprocess.CompletedProcess) -> str:
        with mock.patch.object(self.runner.subprocess, "run", return_value=answer), \
                mock.patch.object(self.runner.subprocess, "Popen", side_effect=AssertionError("decode must not start")):
            with self.assertRaises(self.runner.MusicRunError) as caught:
                self.runner.measure_samples(Path("C:/takes/take.flac"), "C:/ffmpeg/bin/ffmpeg.exe")
        return str(caught.exception)

    def test_ffmpeg_that_did_not_start_is_not_a_take_without_sample_rate(self) -> None:
        message = self._measure(_answer(START_FAILED))
        self.assertNotEqual(message, "The take has no sample rate")
        self.assertEqual(message, "ffmpeg could not read the take")

    def test_a_take_ffmpeg_read_without_sound_still_has_no_sample_rate(self) -> None:
        # ffmpeg -i without an output always exits 1; what it read is in stderr.
        read = ("Input #0, flac, from 'C:/takes/take.flac':\n  Duration: 00:00:01.80, bitrate: 1 kb/s\n"
                "  Stream #0:0: Video: png, rgb24, 64x64\nAt least one output file must be specified\n")
        self.assertEqual(self._measure(_answer(1, stderr=read)), "The take has no sample rate")


if __name__ == "__main__":
    unittest.main()
