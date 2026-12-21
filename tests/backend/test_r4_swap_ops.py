"""swap_take keeps the time of the first frame the cut shows (the retarget kernel inside the real op).

The shared cases (tests/backend/fixtures/retarget/swap_ops.json, also run by the JS twin in
checks/swap-retarget-ops.cjs) go through ops.apply_ops; on top of the hand-worked spots this file checks, from
speed_curve.source_map of the documents themselves, that every successful timed swap shows the same first source
time, that a refusal leaves the input byte for byte, and that place.select is the same swap (no second system).
"""
from __future__ import annotations

import copy
import importlib
import importlib.util
import json
import sys
from fractions import Fraction
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SUITE = json.loads((ROOT / "tests" / "backend" / "fixtures" / "retarget" / "swap_ops.json").read_text(encoding="utf-8"))
CASES = SUITE["cases"]
_PACKAGE = "film_suite_timeline_under_test"


def _load():
    if _PACKAGE not in sys.modules:
        directory = ROOT / "backend" / "film-suite" / "dashboard" / "timeline"
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return tuple(importlib.import_module(f"{_PACKAGE}.{name}") for name in ("ops", "schema", "speed_curve", "ops_place"))


ops, schema, speed_curve, place = _load()
RECORD = {"num": 24, "den": 1}


def expand(case):
    """The case's document: each clip spec on V1 of a default cut, its slots, the lock, then ``before``."""
    state = schema.default_state()
    items = []
    for spec in case["clips"]:
        footage = spec["ref"].startswith(("file:", "imgjob_"))
        source = {"kind": spec["kind"], "ref": spec["ref"]}
        if spec.get("slot"):
            source["slot"] = spec["slot"]
        items.append({"id": spec["id"], "type": "clip", "duration_frames": spec["dur"], "source": source,
                      "source_in_frame": spec["in"], "source_rate": {"num": spec["rate"], "den": 1},
                      "media_info": {"frames": spec["frames"], "width": 1920 if footage else 1280, "height": 1080 if footage else 704,
                                     "has_audio": not footage},
                      "audio": "off", "enabled": True, "label": spec["id"], "note": "", "anchors": {"in": None, "out": None}})
    v1 = state["timelines"][0]["tracks"][0]
    v1["items"] = items
    state["slots"] = copy.deepcopy(case.get("slots", []))
    if case.get("before"):
        state, _ = ops.apply_ops(state, case["before"])
    if case.get("locked"):
        state["timelines"][0]["tracks"][0]["locked"] = True
    schema.validate_state(state)
    return state


def clip(state, ident):
    return next(i for i in state["timelines"][0]["tracks"][0]["items"] if i["id"] == ident)


def dig(value, path):
    for key in path.split("."):
        value = value[key]
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def first_time(item):
    if item["media_info"]["frames"] is None:
        return None
    return Fraction(speed_curve.source_map(item, RECORD, 0, 1)[0] * item["source_rate"]["den"], item["source_rate"]["num"])


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_swap_take_follows_the_shared_case(case):
    before = expand(case)
    frozen = canonical(before)
    expect = case["expect"]
    if "code" in expect:
        with pytest.raises(schema.TimelineError) as caught:
            ops.apply_ops(before, case["ops"])
        assert caught.value.code == expect["code"]
        assert getattr(caught.value, "choice", None) == expect.get("choice"), "the kernel's bounds ride on the refusal"
        assert canonical(before) == frozen, "a refusal changes nothing"
        return
    after, _results = ops.apply_ops(before, case["ops"])
    assert canonical(before) == frozen, "the input is never changed"
    if expect.get("identical"):
        assert canonical(after) == frozen
    for ident, path, value in expect.get("spots", []):
        assert dig(clip(after, ident), path) == value, (ident, path)
    if "slots" in expect:
        assert after["slots"] == expect["slots"]
    for op in case["ops"]:
        if op["op"] == "swap_take" and len(case["ops"]) == 1:
            old, new = clip(before, op["clip"]), clip(after, op["clip"])
            if old["media_info"]["frames"] is not None and new["media_info"]["frames"] is not None:
                assert first_time(new) == first_time(old), "the first shown source time is kept"
            assert new.get("retime") == old.get("retime") and new["duration_frames"] == old["duration_frames"]


def test_every_rule_is_covered():
    codes = {c["expect"].get("code") for c in CASES}
    assert {"entry_not_exact", "needs_entry", "take_too_short", "needs_storage", "not_an_alternative", "place_reserved", "locked"} <= codes


# --- place.select is the same swap --------------------------------------------------------------------------

PX, F48, F25 = "file:" + "a" * 64, "file:" + "b" * 64, "file:" + "c" * 64


def _place_doc(shared=False):
    case = next(c for c in CASES if c["name"].startswith("place shared by a split: the swapped"))
    state = expand(case)
    if not shared:
        state["timelines"][0]["tracks"][0]["items"].pop()  # only c1 on place_1
    return state


def test_place_select_is_swap_take_with_the_place_rules():
    state = _place_doc()
    frozen = canonical(state)
    info48 = {"frames": 200, "width": 1920, "height": 1080, "has_audio": False}
    selected, result = place.select(state, {"clip": "c1", "ref": F48, "media_info": info48, "source_rate": {"num": 48, "den": 1}})
    direct, _ = ops.apply_op(state, {"op": "swap_take", "clip": "c1", "ref": F48, "kind": "media", "media_info": info48,
                                     "source_rate": {"num": 48, "den": 1}})
    assert canonical(selected) == canonical(direct) and result["place"] == "place_1" and "forked_from" not in result
    assert clip(selected, "c1")["source_in_frame"] == 20 and canonical(state) == frozen


def test_place_select_on_a_shared_place_forks_through_swap_take_and_reports_it():
    state = _place_doc(shared=True)
    info48 = {"frames": 200, "width": 1920, "height": 1080, "has_audio": False}
    selected, result = place.select(state, {"clip": "c2", "ref": F48, "media_info": info48, "source_rate": {"num": 48, "den": 1}})
    assert result["place"] == "place_2" and result["forked_from"] == "place_1"
    assert clip(selected, "c2")["source_in_frame"] == 116 and clip(selected, "c1")["source"]["slot"] == "place_1"


def test_place_select_refuses_off_grid_without_a_fork_or_change():
    state = _place_doc(shared=True)
    state["slots"][0]["takes"].append(F25)
    frozen = canonical(state)
    info25 = {"frames": 104, "width": 1920, "height": 1080, "has_audio": False}
    with pytest.raises(schema.TimelineError) as caught:
        place.select(state, {"clip": "c2", "ref": F25, "media_info": info25, "source_rate": {"num": 25, "den": 1}})
    assert caught.value.code == "entry_not_exact" and canonical(state) == frozen
