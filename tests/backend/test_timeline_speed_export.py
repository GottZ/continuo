"""Speed curves and holds rendered frame-exactly (lane w6-tempo, item 2).

The source is a 24 fps lossless clip whose frame n shows n as a 10-bit stripe code (one 64 px bar per
bit, black/white), read back from every frame of the rendered film: the source index each record
frame shows must equal speed_curve.source_map (the one mapping), 0 frames off; the hold's frames are
byte-identical; the film has exactly the storyline's frames. ``ai`` (RIFE through the local ComfyUI)
runs only when FILM_SUITE_RIFE_LIVE=1 (it queues on the artist's shared ComfyUI).
"""
from __future__ import annotations

import io
import os
import subprocess
from fractions import Fraction
from pathlib import Path

import numpy as np
import pytest

from tests.backend.fixtures.timeline_export import support
from tests.backend.helpers import ffmpeg_path

FFMPEG = ffmpeg_path()
FFPROBE = FFMPEG.with_name("ffprobe.exe" if FFMPEG.suffix.lower() == ".exe" else "ffprobe")
pytestmark = pytest.mark.skipif(not FFMPEG.is_file() or not FFPROBE.is_file(), reason="ffmpeg is required")
W, H, BITS, FRAMES = 640, 128, 10, 300


def make_coded(path: Path) -> None:
    """Frame n: bar b (64 px wide, full height) is white when bit b of n is set."""
    frames = np.zeros((FRAMES, H, W), np.uint8)
    for n in range(FRAMES):
        for b in range(BITS):
            if n >> b & 1:
                frames[n, :, b * 64:(b + 1) * 64] = 255
    raw = path.with_suffix(".gray")
    raw.write_bytes(frames.tobytes())
    support.run(FFMPEG, "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{W}x{H}", "-framerate", "24", "-i", str(raw),
                "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p", "-g", "48", str(path))
    raw.unlink()


def read_codes(path: Path) -> tuple[list[int], list[bytes]]:
    """Stripe codes and the stored luma plane of every frame.

    The frames are decoded to their own yuv420p and only the Y plane is kept, with no conversion: a
    gray conversion depends on the stream's colour tags and on the ffmpeg version (ffmpeg 9 converts
    the bt709-tagged film and the untagged source differently, 7.1 does not), so it could not tell
    whether the film stores the source's pixels."""
    proc = subprocess.run([str(FFMPEG), "-v", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"],
                          capture_output=True, check=True)
    data = np.frombuffer(proc.stdout, np.uint8).reshape(-1, W * H * 3 // 2)[:, :W * H].reshape(-1, H, W)
    codes = []
    for frame in data:
        bars = frame[:, :BITS * 64].reshape(H, BITS, 64).mean(axis=(0, 2))
        codes.append(sum(1 << b for b in range(BITS) if bars[b] > 127))
    return codes, [f.tobytes() for f in data]


def document(clips: list[dict], ref: str = "coded") -> dict:
    items = []
    for ident, source_in, duration, retime in clips:
        item = {"id": ident, "type": "clip", "duration_frames": duration, "source": {"kind": "take", "ref": ref},
                "source_in_frame": source_in, "source_rate": {"num": 24, "den": 1},
                "media_info": {"frames": FRAMES, "width": W, "height": H, "has_audio": False},
                "audio": "off", "enabled": True, "label": ident, "note": "", "anchors": {"in": None, "out": None}}
        if retime is not None:
            item["retime"] = retime
        items.append(item)
    tl = {"id": "tl_01", "name": "Tempo", "rate": {"num": 24, "den": 1}, "format": {"width": W, "height": H, "fit": "fit"},
          "start_tc_frame": 86400,
          "tracks": [{"id": "V1", "kind": "video", "role": "storyline", "enabled": True, "locked": False, "items": items},
                     {"id": "V2", "kind": "video", "role": "overlay", "enabled": True, "locked": False, "items": []},
                     {"id": "M1", "kind": "music", "enabled": True, "locked": False, "music": None}],
          "transitions": [], "markers": []}
    return {"schema": "studio.timeline/1.1", "project_id": "prj_" + "0" * 31 + "1", "revision": 1,
            "updated_at": "2026-10-23T12:00:00Z", "state": {"active": "tl_01", "timelines": [tl], "slots": []}}


RAMP = {"speed": {"num": 1, "den": 1}, "reverse": False, "sampling": "nearest",
        "curve": [{"frame": 0, "percent": 100, "ease": "linear"}, {"frame": 20, "percent": 0, "ease": "linear"},
                  {"frame": 30, "percent": 40, "ease": "smooth"}, {"frame": 60, "percent": 250, "ease": "linear"}]}
BACK = {"speed": {"num": 1, "den": 1}, "reverse": True, "sampling": "nearest",
        "curve": [{"frame": 0, "percent": 200, "ease": "linear"}, {"frame": 16, "percent": 50, "ease": "linear"}]}


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    pkg = support.load_package()
    root = tmp_path_factory.mktemp("tempo")
    coded = root / "coded.mp4"
    make_coded(coded)
    moving = root / "moving.mp4"  # testsrc2: real motion for the in-between tests
    support.run(FFMPEG, "-f", "lavfi", "-i", f"testsrc2=s={W}x{H}:r=24", "-frames:v", str(FRAMES),
                "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p", "-g", "48", str(moving))
    probe = support.submodule("resolver").probe_source
    resolver = pkg.MappingResolver({"coded": probe(FFPROBE, coded), "moving": probe(FFPROBE, moving)})
    return {"pkg": pkg, "root": root, "resolver": resolver, "coded": coded, "moving": moving}


def _clip_items(doc):
    return doc["state"]["timelines"][0]["tracks"][0]["items"]


def _durations(doc):
    """The durations the algebra gives (source range kept): run each curve through set_speed_curve's rule."""
    sc = support.submodule("model").speed_curve()  # the one mapping, loaded by path
    for item in _clip_items(doc):
        keys = (item.get("retime") or {}).get("curve")
        if keys:
            item["duration_frames"] = sc.duration_for(keys, Fraction(1), item["_reads"])
        item.pop("_reads", None)
    return sc


def test_every_rendered_frame_is_the_mapped_source_frame(env):
    doc = document([("a1", 5, 10, None), ("ramp", 30, 0, RAMP), ("back", 150, 0, BACK), ("a2", 260, 6, None)])
    reads = {"ramp": 70, "back": 40}
    for item in _clip_items(doc):
        if item["id"] in reads:
            item["_reads"] = reads[item["id"]]
    sc = _durations(doc)
    plan = env["pkg"].build_plan(doc, env["resolver"])
    expected = []
    for item in _clip_items(doc):
        expected += sc.source_map(item, {"num": 24, "den": 1})
    result = support.submodule("export_package").export_package(plan, env["root"] / "out", "film", ffmpeg=FFMPEG, ffprobe=FFPROBE,
                                                                quality="lossless")
    film = result.folder / result.manifest["files"]["film"]["name"]
    codes, raw = read_codes(film)
    assert len(codes) == plan.total_frames == len(expected)
    off = [(k, c, e) for k, (c, e) in enumerate(zip(codes, expected)) if c != e]
    assert not off, f"{len(off)} frames off the mapping (record, shown, mapped): {off[:12]}"
    # The hold (ramp frames 20..29 at 0 %) shows one source frame: those frames are byte-identical.
    start = 10
    hold = raw[start + 20:start + 30]
    assert len(set(hold)) == 1 and codes[start + 20] == 30 + 20  # 100 % into the hold: P(20) = 20
    # Reverse with a curve counts down from the clip's last source frame.
    back_start = start + _clip_items(doc)[1]["duration_frames"]
    assert codes[back_start] == 150 + 40 - 1


def test_a_ramp_on_flow_takes_in_betweens_only_where_it_is_slow(env):
    """``flow`` on a curve: whole positions (and every frame at >= 100 %) are the source frames
    themselves, byte-exact; slow frames between two source frames are new pictures."""
    curve = {"speed": {"num": 1, "den": 1}, "reverse": False, "sampling": "flow",
             "curve": [{"frame": 0, "percent": 25, "ease": "linear"}, {"frame": 16, "percent": 200, "ease": "linear"}]}
    doc = document([("slow", 40, 0, curve)], "moving")
    _clip_items(doc)[0]["_reads"] = 30
    sc = _durations(doc)
    plan = env["pkg"].build_plan(doc, env["resolver"])
    result = support.submodule("export_package").export_package(plan, env["root"] / "flow", "film", ffmpeg=FFMPEG, ffprobe=FFPROBE,
                                                                quality="lossless")
    codes, raw = read_codes(result.folder / result.manifest["files"]["film"]["name"])
    item = _clip_items(doc)[0]
    assert len(codes) == item["duration_frames"]
    _src_codes, src_raw = read_codes(env["moving"])
    q = Fraction(1)
    keys = item["retime"]["curve"]
    mult = support.submodule("render_film").MULT
    made = 0
    for k in range(item["duration_frames"]):
        p = sc.position(keys, q, k)
        step = sc.position(keys, q, k + 1) - p
        whole = 40 + p.numerator // p.denominator
        tick = p * mult
        tick = (2 * tick.numerator + tick.denominator) // (2 * tick.denominator)
        if p.denominator == 1 or step >= 1:
            assert raw[k] == src_raw[whole], k
        elif tick % mult == 0:  # the nearest in-between is a source frame itself
            assert raw[k] == src_raw[40 + tick // mult], k
        else:
            made += 1
            assert raw[k] != src_raw[whole] and raw[k] != src_raw[whole + 1], k
    assert made >= 6


@pytest.fixture
def ramp_plan(env):
    doc = document([("ramp", 30, 0, RAMP)])
    _clip_items(doc)[0]["_reads"] = 70
    _durations(doc)
    return env["pkg"].build_plan(doc, env["resolver"])


def test_speed_ramp_export_names_missing_encoder(ramp_plan, monkeypatch, tmp_path):
    render_film = support.submodule("render_film")
    export = support.submodule("export_package").export_package
    errors = support.submodule("errors")
    codec = list(render_film._SEGMENT_CODEC)
    codec[codec.index("libx264")] = "libx264absent"
    monkeypatch.setattr(render_film, "_SEGMENT_CODEC", codec)

    with pytest.raises(errors.ExportError) as caught:
        export(ramp_plan, tmp_path, "film", ffmpeg=FFMPEG, ffprobe=FFPROBE, quality="lossless")
    assert caught.value.code == "render_failed"
    assert "ramp" in caught.value.message and "libx264absent" in caught.value.message
    assert "encoder" in caught.value.message.lower()
    assert "encoder not found" in " ".join(caught.value.details["stderr"]).lower()
    assert not list(tmp_path.iterdir())


def test_speed_ramp_export_reports_encoder_start_failure(ramp_plan, monkeypatch, tmp_path):
    export = support.submodule("export_package").export_package
    errors = support.submodule("errors")
    real_popen = subprocess.Popen

    def popen(argv, *args, **kwargs):
        if kwargs.get("stdin") == subprocess.PIPE:
            raise PermissionError(13, "Permission denied", str(FFMPEG))
        return real_popen(argv, *args, **kwargs)

    monkeypatch.setattr(subprocess, "Popen", popen)
    with pytest.raises(errors.ExportError) as caught:
        export(ramp_plan, tmp_path, "film", ffmpeg=FFMPEG, ffprobe=FFPROBE, quality="lossless")
    assert caught.value.code == "render_failed"
    assert "could not start" in caught.value.message.lower()
    assert "permission denied" in caught.value.message.lower()
    assert str(FFMPEG) not in str(caught.value.as_dict())
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("failure", ["write", "close", "exit"])
def test_speed_ramp_encoder_diagnostics_are_bounded_and_path_free(ramp_plan, monkeypatch, tmp_path, failure):
    export = support.submodule("export_package").export_package
    errors = support.submodule("errors")
    real_popen = subprocess.Popen
    own = {}

    class EncoderInput(io.BytesIO):
        def write(self, frame):
            if failure == "write":
                raise BrokenPipeError("pipe closed")
            return super().write(frame)

        def close(self):
            super().close()
            if failure == "close":
                raise OSError("pipe closed during flush")

    class Encoder:
        returncode = None
        stdin = EncoderInput()

        def poll(self):
            return self.returncode

        def wait(self, timeout):
            self.returncode = 1
            return self.returncode

    def popen(argv, *args, **kwargs):
        if kwargs.get("stdin") != subprocess.PIPE:
            return real_popen(argv, *args, **kwargs)
        stderr = kwargs.get("stderr")
        own.update(encoder=Encoder(), stderr=stderr)
        Path(argv[-1]).touch()
        if hasattr(stderr, "write"):
            noise = ("private-clip " + "x" * 600 + "\n") * 80
            target = tmp_path / "fixture folder" / "private-clip.mkv"
            posix = "/" + "/".join(target.parts[-2:])
            windows = "Z:" + "\\" + "\\".join(target.parts[-2:])
            errors_text = f"Error opening output file {windows}\nError opening output file {posix}\nPermission denied\n"
            stderr.write((noise + errors_text * 5).encode())
        return own["encoder"]

    monkeypatch.setattr(subprocess, "Popen", popen)
    with pytest.raises(errors.ExportError) as caught:
        export(ramp_plan, tmp_path, "film", ffmpeg=FFMPEG, ffprobe=FFPROBE, quality="lossless")
    error = caught.value.as_dict()
    assert error["code"] == "render_failed"
    lines = error["details"]["stderr"]
    assert 1 <= len(lines) <= 3
    assert len("\n".join(lines)) <= 400
    assert "permission denied" in " ".join(lines).lower()
    assert "private-clip" not in str(error)
    assert own["encoder"].returncode == 1 and own["encoder"].stdin.closed and own["stderr"].closed
    assert not list(tmp_path.iterdir())


@pytest.mark.skipif(os.environ.get("FILM_SUITE_RIFE_LIVE") != "1", reason="queues on the shared local ComfyUI")
def test_ai_in_betweens_from_rife(env):
    curve = {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "ai"}
    doc = document([("ai", 100, 16, curve)], "moving")
    plan = env["pkg"].build_plan(doc, env["resolver"])
    result = support.submodule("export_package").export_package(plan, env["root"] / "ai", "film", ffmpeg=FFMPEG, ffprobe=FFPROBE,
                                                                quality="lossless")
    codes, raw = read_codes(result.folder / result.manifest["files"]["film"]["name"])
    assert len(raw) == 16
    _src, src_raw = read_codes(env["moving"])
    for k in range(16):
        whole = 100 + k // 2
        if k % 2 == 0:
            assert raw[k] == src_raw[whole], k
        else:  # RIFE's middle frame differs from both neighbours
            assert raw[k] != src_raw[whole] and raw[k] != src_raw[whole + 1], k
    support.submodule("rife_comfy").free_when_idle()
