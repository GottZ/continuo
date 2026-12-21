"""Lane p12-aud item 1 (AUD-003, AUD-059): a song opens without the analysis engine.

Reference: charter audio F4 / owner decision 4 and 10 ("playback, IN-OUT, hand markers, stems, Use in Cut work without
it"; a missing package is a fact at Analyse). /music/open answers length, waveform peaks and the playback proxy even when
the engine (numpy, librosa) cannot load, and names the missing package as analysis_error.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import httpx
from fastapi import FastAPI

from tests.backend.helpers import load_repository_plugin_api

_FFMPEG = os.environ.get("FFMPEG_PATH") or shutil.which("ffmpeg") or "C:/ffmpeg/bin/ffmpeg.exe"


class MusicOpenWithoutEngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.songs = self.root / "songs"
        self.songs.mkdir()
        self.song = self.songs / "tone.wav"
        subprocess.run([_FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*220*t)':s=22050:d=6",
                        "-ac", "1", str(self.song)], check=True, capture_output=True, timeout=60)

    def _open(self) -> dict:
        async def go() -> httpx.Response:
            app = FastAPI()
            app.include_router(self.api.router)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                return await client.post("/music/open", json={"path": str(self.song), "approved_roots": [str(self.songs)]})
        response = asyncio.run(go())
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_open_without_numpy_gives_waveform_length_and_proxy(self) -> None:
        missing = ModuleNotFoundError("No module named 'numpy'", name="numpy")
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.root / "la")}), \
                mock.patch.dict(sys.modules, {"numpy": None}), \
                mock.patch.object(self.api, "music_analysis", None), \
                mock.patch.object(self.api, "_load_music_analysis", side_effect=missing):  # red10: no private Hermes API to patch
            opened = self._open()
        self.assertTrue(opened.get("ok"), opened)
        # The missing-state message names process availability without guessing whether installation is in progress.
        self.assertEqual(opened["analysis_error"], "Audio analysis needs librosa and soundfile, which this Hermes has not set up. Hermes Desktop sets up plugin packages when it starts.")
        self.assertFalse(opened["analysed"])
        self.assertIsNone(opened["analysis"])
        self.assertAlmostEqual(opened["duration"], 6.0, places=2)
        self.assertEqual(opened["buckets_per_sec"], 200)
        import wave
        with wave.open(opened["proxy_path"], "rb") as handle:
            frames, rate = handle.getnframes(), handle.getframerate()
        size = round(rate / 200)
        self.assertEqual(len(opened["peaks"]), -(-frames // size))
        # 0.5 sine, mono upmixed to the stereo proxy at -3 dB: peak 0.5 / sqrt(2) = 0.3535 (16-bit)
        self.assertEqual(max(hi for _lo, hi in opened["peaks"]), 0.3535)
        self.assertRegex(opened["track_sha256"], r"^[0-9a-f]{64}$")
        proxy = Path(opened["proxy_path"])
        self.assertTrue(proxy.is_file())
        self.assertEqual(proxy.read_bytes()[:4], b"RIFF")


if __name__ == "__main__":
    unittest.main()
