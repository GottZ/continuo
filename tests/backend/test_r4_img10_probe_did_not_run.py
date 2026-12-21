"""R4 lane img10: a sound check that could not run never says the file is silent.

Real run on ComfyUI 0.49.0 (phase C, 18:23): the take files were fine (they decode later, flac 24 kHz mono), but the
ffprobe / ffmpeg child processes came back empty (same hour as Windows 0xC0000142 child start failures under load).
Continuo then answered "The file has no sound." (timeline/footage.probe_audio, used by the voice takes) and "The take
has no sample rate" (music_gen/runner.measure_samples). Both blame the file for a tool that did not answer. This file
covers the sound file probe; test_r4_img10_take_measure_did_not_run covers the music take. A tool that fails or
answers nothing gets a plain fact naming the tool; "The file has no sound." stays for a file ffprobe read.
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


class FootageProbeAudioTests(unittest.TestCase):
    def setUp(self) -> None:
        self.footage = _load("r4_img10_footage", "timeline/footage.py")

    def _probe(self, answer: subprocess.CompletedProcess) -> str:
        with mock.patch.object(self.footage.subprocess, "run", return_value=answer):
            with self.assertRaises(self.footage.FootageError) as caught:
                self.footage.probe_audio("C:/takes/voice.flac", ffprobe="C:/ffmpeg/bin/ffprobe.exe")
        return str(caught.exception)

    def test_ffprobe_that_did_not_start_is_not_a_silent_file(self) -> None:
        message = self._probe(_answer(START_FAILED))
        self.assertNotEqual(message, "The file has no sound.")
        self.assertEqual(message, "ffprobe could not read the file.")

    def test_ffprobe_failing_with_empty_output_is_not_a_silent_file(self) -> None:
        self.assertEqual(self._probe(_answer(1, stderr="")), "ffprobe could not read the file.")

    def test_a_file_ffprobe_read_without_a_sound_stream_still_has_no_sound(self) -> None:
        self.assertEqual(self._probe(_answer(0, stdout='{"programs": [], "streams": []}')), "The file has no sound.")


if __name__ == "__main__":
    unittest.main()
