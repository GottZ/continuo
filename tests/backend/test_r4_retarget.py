"""A swap keeps the clip's source time (timeline/retarget.py; JS twin src/timeline/ops/timeline-retarget.js).

Two oracles, both written here without the kernel:
* the shared cases (tests/backend/fixtures/retarget/cases.json) carry hand-worked answers, and every answer is checked
  again from first principles: t = in / rate; an ok answer keeps ``in/rate - offset`` of the target equal to the anchor
  of the current source; a refusal is the first rule the request breaks (too short, no exact frame, out of the media);
* for clips made of the measured proxy/final facts, the continuous source time at every record frame is integrated
  here (Simpson per key segment, exact for the cubic ease) and must agree after the swap up to the stored offset;
  the frame the cut shows (speed_curve.source_map) must be the floor of that time on the source's own grid.

Pure: no I/O beyond the fixture file; the kernel is not a verb, nothing is stored.
"""
from __future__ import annotations

import importlib
import importlib.util
import json
import sys
from fractions import Fraction
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "tests" / "backend" / "fixtures" / "retarget" / "cases.json").read_text(encoding="utf-8"))["cases"]
_PACKAGE = "film_suite_timeline_under_test"


def _load():
    if _PACKAGE not in sys.modules:
        directory = ROOT / "backend" / "film-suite" / "dashboard" / "timeline"
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return (importlib.import_module(_PACKAGE + ".retarget"), importlib.import_module(_PACKAGE + ".schema"),
            importlib.import_module(_PACKAGE + ".speed_curve"))


retarget, schema, speed_curve = _load()
RECORD = {"num": 24, "den": 1}
# Measured facts of the synthetic media (ffprobe exact packet count): name -> (frames, rate).
MEDIA = {"proxy": (100, {"num": 24, "den": 1}), "final48": (200, {"num": 48, "den": 1}),
         "final25": (104, {"num": 25, "den": 1}), "final48_short": (72, {"num": 48, "den": 1}),
         "alt_short": (50, {"num": 24, "den": 1})}


def frac(value):
    return None if value is None else Fraction(value["num"], value["den"])


# --- oracle 1: the shared cases, re-derived --------------------------------------------------------------------

def expected_from_first_principles(request):
    """Only for valid requests: the answer the rules give, computed without the kernel."""
    cur, tgt = request["current"], request["target"]
    t0 = (frac(cur["base"]) or Fraction(0)) if cur["rate"] is None else Fraction(cur["shown"]) / frac(cur["rate"]) - (frac(cur["offset"]) or 0)
    back = tgt["used"] - 1 if tgt["reverse"] else 0  # a reversed clip shows its last read frame first
    if tgt["rate"] is None:
        return {"status": "ok", "in": 0, "anchor": t0, "base": t0}
    rate, frames, used = frac(tgt["rate"]), tgt["frames"], tgt["used"]
    if frames < used:
        return {"status": "refused", "code": "take_too_short"}
    if "confirm_in" in request:
        chosen = request["confirm_in"]
        if chosen + used > frames:
            return {"status": "refused", "code": "needs_entry", "max": frames - used}
        return {"status": "ok", "in": chosen, "anchor": t0, "offset": Fraction(chosen + back) / rate - t0}
    first = (t0 + (frac(tgt["offset"]) or 0)) * rate
    if first.denominator != 1:
        return {"status": "refused", "code": "entry_not_exact", "below": first.numerator // first.denominator - back}
    entry = first - back
    if entry < 0 or entry + used > frames:
        return {"status": "refused", "code": "needs_entry", "max": frames - used}
    return {"status": "ok", "in": int(entry), "anchor": t0, "offset": frac(tgt["offset"])}


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_the_shared_case_gives_its_hand_worked_answer(case):
    before = json.dumps(case["request"], sort_keys=True)
    assert retarget.retarget(case["request"]) == case["answer"]
    assert json.dumps(case["request"], sort_keys=True) == before, "the request is never changed"


@pytest.mark.parametrize("case", [c for c in CASES if c["answer"]["code" if "code" in c["answer"] else "status"] != "invalid_retarget"],
                         ids=lambda c: c["name"])
def test_the_hand_worked_answer_follows_from_source_time(case):
    answer, want = case["answer"], expected_from_first_principles(case["request"])
    for key, value in want.items():
        got = answer[key]
        assert (frac(got) if isinstance(got, dict) else got) == value, key
    target = case["request"]["target"]
    if answer["status"] == "ok" and target["rate"] is not None:
        first = answer["in"] + (target["used"] - 1 if target["reverse"] else 0)
        assert Fraction(first) / frac(target["rate"]) - (frac(answer["offset"]) or 0) == frac(answer["anchor"]), "the first shown time is kept"


def test_the_cases_cover_every_rule():
    codes = {c["answer"].get("code", "ok") for c in CASES}
    assert codes == {"ok", "entry_not_exact", "needs_entry", "take_too_short", "invalid_retarget"}
    assert any(c["answer"].get("confirmed") for c in CASES) and any(c["request"]["target"]["rate"] is None for c in CASES)
    assert any(c["request"]["target"]["reverse"] and c["answer"]["status"] == "ok" for c in CASES)


# --- oracle 2: continuous source time at every record frame ---------------------------------------------------

def _segment_speed(keys, i, x):
    """Percent of key segment i at record offset x: linear/smooth towards the next key; step, the last key and a
    segment that starts or ends at 0 % (a hold) stay at the key's own percent."""
    key = keys[i]
    a = Fraction(key["percent"])
    if i + 1 == len(keys) or key["ease"] == "step" or a == 0 or keys[i + 1]["percent"] == 0:
        return a
    b, t = Fraction(keys[i + 1]["percent"]), (Fraction(x) - key["frame"]) / (keys[i + 1]["frame"] - key["frame"])
    return a + (b - a) * (3 * t ** 2 - 2 * t ** 3 if key["ease"] == "smooth" else t)


def _integral(keys, k):
    """Record-frame integral of speed/100 over [0, k]: Simpson on each key segment (exact up to the cubic ease)."""
    total = Fraction(0)
    for i, key in enumerate(keys):
        lo = Fraction(key["frame"])
        hi = Fraction(k) if i + 1 == len(keys) else min(Fraction(k), Fraction(keys[i + 1]["frame"]))
        if hi <= lo:
            continue
        f = lambda x: _segment_speed(keys, i, x)  # noqa: E731
        total += (hi - lo) * (f(lo) + 4 * f((lo + hi) / 2) + f(hi)) / 6
    return total / 100


def keys_of(item):
    retime = item.get("retime")
    if retime is None:
        return [{"frame": 0, "percent": 100, "ease": "linear"}]
    if retime.get("curve"):
        return retime["curve"]
    return [{"frame": 0, "percent": Fraction(retime["speed"]["num"], retime["speed"]["den"]) * 100, "ease": "linear"}]


def seconds(item, k):
    """Source time (s) the record frame k reaches: in/rate plus the speed integral over k record frames."""
    return Fraction(item["source_in_frame"]) / frac(item["source_rate"]) + _integral(keys_of(item), k) / frac(RECORD)


def clip(name, source_in, duration, retime=None):
    frames, rate = MEDIA[name]
    item = {"id": "c1", "type": "clip", "duration_frames": duration, "source": {"kind": "media", "ref": "file:" + "0" * 64},
            "source_in_frame": source_in, "source_rate": dict(rate), "media_info": {"frames": frames, "width": 640, "height": 360, "has_audio": False},
            "audio": "off", "enabled": True, "label": name, "note": "", "anchors": None}
    if retime is not None:
        item["retime"] = retime
    return item


def swapped(item, name, **extra):
    frames, rate = MEDIA[name]
    probe = {**item, "source_rate": dict(rate), "media_info": {**item["media_info"], "frames": frames}}
    used = schema.clip_source_frames(probe, RECORD)
    request = {"current": {"shown": speed_curve.source_map(item, RECORD)[0], "rate": item["source_rate"], "offset": extra.pop("offset", None), "base": None},
               "target": {"frames": frames, "rate": dict(rate), "offset": extra.pop("target_offset", None), "used": used,
                          "reverse": bool((item.get("retime") or {}).get("reverse"))}, **extra}
    answer = retarget.retarget(request)
    assert answer["status"] == "ok", answer
    return {**probe, "source_in_frame": answer["in"]}, answer, request


def curve(*keys):
    return {"speed": {"num": 1, "den": 1}, "reverse": False, "sampling": "nearest",
            "curve": [{"frame": f, "percent": p, "ease": e} for f, p, e in keys]}


SHOTS = {
    "P1 in 10 x48": lambda: clip("proxy", 10, 48),
    "P2 trimmed in 30 x24": lambda: clip("proxy", 30, 24),
    "R 50 %": lambda: clip("proxy", 10, 48, {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "flow"}),
    "K ramp 100->50 linear": lambda: clip("proxy", 4, 40, curve((0, 100, "linear"), (20, 50, "linear"))),
    "S ramp 100->200 smooth": lambda: clip("proxy", 2, 30, curve((0, 100, "smooth"), (12, 200, "linear"))),
    "H hold 6 frames": lambda: clip("proxy", 8, 30, curve((0, 100, "linear"), (10, 0, "linear"), (16, 100, "linear"))),
    "F freeze": lambda: clip("proxy", 40, 24, {"speed": {"num": 0, "den": 1}, "reverse": False, "sampling": "nearest"}),
}


@pytest.mark.parametrize("shot", SHOTS)
@pytest.mark.parametrize("there,back", [("final48", "proxy")])
def test_every_record_frame_keeps_its_source_time_there_and_back(shot, there, back):
    original = SHOTS[shot]()
    final, answer, _ = swapped(original, there)
    home, answer_back, _ = swapped(final, back)
    for k in range(original["duration_frames"]):
        assert seconds(final, k) == seconds(original, k), (shot, k)
    assert home["source_in_frame"] == original["source_in_frame"] and home == {**original, "media_info": home["media_info"]}


@pytest.mark.parametrize("shot", SHOTS)
def test_the_frame_the_cut_shows_is_the_floor_of_the_source_time_on_its_grid(shot):
    """Separate from the swap: speed_curve.source_map against the oracle, for proxy and final."""
    for item in (SHOTS[shot](), swapped(SHOTS[shot](), "final48")[0]):
        rate = frac(item["source_rate"])
        shown = speed_curve.source_map(item, RECORD)
        oracle = [int((seconds(item, k) * rate) // 1) for k in range(item["duration_frames"])]
        assert shown == oracle, shot


def test_a_confirmed_offset_moves_every_frame_by_exactly_that_offset():
    original = clip("proxy", 10, 48)
    frames, rate = MEDIA["final25"]
    probe = {**original, "source_rate": dict(rate), "media_info": {**original["media_info"], "frames": frames}}
    used = schema.clip_source_frames(probe, RECORD)
    answer = retarget.retarget({"current": {"shown": 10, "rate": original["source_rate"], "offset": None, "base": None},
                                "target": {"frames": frames, "rate": dict(rate), "offset": None, "used": used, "reverse": False}, "confirm_in": 10})
    final = {**probe, "source_in_frame": answer["in"]}
    for k in range(48):
        assert seconds(final, k) - seconds(original, k) == frac(answer["offset"])
    back = retarget.retarget({"current": {"shown": 10, "rate": dict(rate), "offset": answer["offset"], "base": None},
                              "target": {"frames": 100, "rate": original["source_rate"], "offset": None, "used": 48, "reverse": False}})
    assert back["in"] == 10

# --- reversed clips: the first displayed source time (source_map[0]) is what an exchange keeps ---------------

def reversed_shown(item):
    """Independent sampling oracle for a reversed clip: from the first displayed frame's end time, the speed integral
    runs backwards; the frame shown is the one whose interval (f/r, (f+1)/r] holds that time."""
    rate = frac(item["source_rate"])
    first = speed_curve.source_map(item, RECORD)[0]
    top = Fraction(first + 1) / rate
    out = []
    for k in range(item["duration_frames"]):
        v = (top - _integral(keys_of(item), k) / frac(RECORD)) * rate
        out.append(-((-v.numerator) // v.denominator) - 1)
    return out


def reverse(percent=100, curve_keys=None):
    retime = {"speed": {"num": percent, "den": 100}, "reverse": True, "sampling": "nearest"}
    if curve_keys:
        retime = {**curve(*curve_keys), "reverse": True}
    return retime


REVERSED = {
    "V reverse 100 %": lambda: clip("proxy", 20, 30, reverse()),
    "W reverse 50 %": lambda: clip("proxy", 20, 40, reverse(50)),
    "Q reverse ramp 100->50": lambda: clip("proxy", 10, 40, reverse(curve_keys=((0, 100, "linear"), (20, 50, "linear")))),
    "Z reverse smooth ramp": lambda: clip("proxy", 10, 30, reverse(curve_keys=((0, 100, "smooth"), (12, 200, "linear")))),
    "Y reverse hold": lambda: clip("proxy", 20, 30, reverse(curve_keys=((0, 100, "linear"), (10, 0, "linear"), (16, 100, "linear")))),
}


@pytest.mark.parametrize("shot", REVERSED)
def test_a_reversed_exchange_keeps_the_first_displayed_time_and_comes_back_byte_identical(shot):
    original = REVERSED[shot]()
    final, answer, _ = swapped(original, "final48")
    first = lambda item: Fraction(speed_curve.source_map(item, RECORD)[0]) / frac(item["source_rate"])  # noqa: E731
    assert first(final) == first(original), shot
    home, _, _ = swapped(final, "proxy")
    assert home == {**original, "media_info": home["media_info"]}


@pytest.mark.parametrize("shot", REVERSED)
def test_reversed_frames_after_the_first_follow_the_sampling_oracle(shot):
    """Separate from the swap: source_map of a reversed clip against the oracle, on both grids."""
    for item in (REVERSED[shot](), swapped(REVERSED[shot](), "final48")[0]):
        assert speed_curve.source_map(item, RECORD) == reversed_shown(item), shot


def _reverse_request(item, name, **extra):
    frames, rate = MEDIA[name]
    probe = {**item, "source_rate": dict(rate), "media_info": {**item["media_info"], "frames": frames}}
    return {"current": {"shown": speed_curve.source_map(item, RECORD)[0], "rate": item["source_rate"], "offset": None, "base": None},
            "target": {"frames": frames, "rate": dict(rate), "offset": None, "used": schema.clip_source_frames(probe, RECORD), "reverse": True}, **extra}


def test_a_reversed_first_frame_the_target_cannot_show_asks_and_never_shifts():
    final = {**clip("final48", 40, 30, reverse()), "media_info": {"frames": 200, "width": 640, "height": 360, "has_audio": False}}
    assert speed_curve.source_map(final, RECORD)[0] == 99  # 99/48 s: between proxy frames 49 and 50
    answer = retarget.retarget(_reverse_request(final, "proxy"))
    assert answer == {"status": "refused", "code": "entry_not_exact", "below": 20, "above": 21, "min": 0, "max": 70}
    chosen = retarget.retarget(_reverse_request(final, "proxy", confirm_in=20))
    assert chosen["status"] == "ok" and chosen["offset"] == {"num": -1, "den": 48}


def test_a_reversed_clip_from_frame_0_would_need_a_negative_in_point_and_asks_with_the_range():
    item = clip("proxy", 0, 30, reverse())
    answer = retarget.retarget(_reverse_request(item, "final48"))
    assert answer == {"status": "refused", "code": "needs_entry", "min": 0, "max": 140}
