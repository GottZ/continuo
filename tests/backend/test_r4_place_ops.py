"""Public place verbs (part of VID-222/VID-223): bind_place and add_alternative in the edit algebra.

The shared cases (tests/backend/fixtures/place/place_ops.json, also run by the JS twin in checks/place-ops.cjs) go
through ops.apply_ops, the path of /projects/timeline/apply and of Hermes. A-B-C: A and C are takes of the legacy
Video shot, B registered footage. B and C each get three alternatives with their original first; nothing is
selected by adding; the Video shot slot and A stay as they were; a refusal leaves the input byte for byte. On top:
the verbs are the place model of ops_place.py (same answers as its functions), the editor's words and the agent
description name them, and timing memory stays off.
"""
from __future__ import annotations

import copy
import importlib
import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SUITE = json.loads((ROOT / "tests" / "backend" / "fixtures" / "place" / "place_ops.json").read_text(encoding="utf-8"))
CASES = SUITE["cases"]
DOCUMENTS = SUITE["documents"]
ORIGINALS = SUITE["originals"]
_PACKAGE = "film_suite_timeline_under_test"


def _load():
    if _PACKAGE not in sys.modules:
        directory = ROOT / "backend" / "film-suite" / "dashboard" / "timeline"
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return tuple(importlib.import_module(f"{_PACKAGE}.{name}") for name in ("ops", "schema", "ops_place", "words"))


ops, schema, place, words = _load()


def canonical(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def expand(case):
    """The case's document: each clip spec on V1 of a default cut, its slots, then ``before``, then the lock."""
    state = raw(case)
    schema.validate_state(state)
    if case.get("before"):
        state, _ = ops.apply_ops(state, case["before"])
    if case.get("locked"):
        state["timelines"][0]["tracks"][0]["locked"] = True
    schema.validate_state(state)
    return state


def raw(case):
    """Each clip spec on V1 of a default cut and the case's slots, not validated."""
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
    state["timelines"][0]["tracks"][0]["items"] = items
    state["slots"] = copy.deepcopy(case.get("slots", []))
    return state


def clip(state, ident):
    return next(i for i in state["timelines"][0]["tracks"][0]["items"] if i["id"] == ident)


def dig(value, dotted):
    for key in dotted.split("."):
        value = value[key]
    return value


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_case(case):
    before = expand(case)
    frozen = canonical(before)
    expect = case["expect"]
    if "code" in expect:
        with pytest.raises(schema.TimelineError) as caught:
            ops.apply_ops(before, case["ops"], reserved_places=case.get("reserved", ()))
        assert caught.value.code == expect["code"], str(caught.value)
        assert canonical(before) == frozen, "a refusal changes nothing"
        return
    after, results = ops.apply_ops(before, case["ops"], reserved_places=case.get("reserved", ()))
    assert canonical(before) == frozen, "the input is never changed"
    if expect.get("identical"):
        assert canonical(after) == frozen, "a no-op leaves the document byte for byte"
    if "results" in expect:
        assert results == expect["results"]
    for ident, dotted, value in expect.get("spots", []):
        assert dig(clip(after, ident), dotted) == value, (ident, dotted)
    if "slots" in expect:
        assert after["slots"] == expect["slots"]


@pytest.mark.parametrize("document", DOCUMENTS, ids=[d["name"] for d in DOCUMENTS])
def test_shared_document(document):
    """R2: a place's structure holds in every document, whoever wrote it (write, Undo, apply)."""
    state = raw(document)
    if document["code"] is None:
        assert schema.validate_state(state) is state
        return
    with pytest.raises(schema.TimelineError) as caught:
        schema.validate_state(state)
    assert caught.value.code == document["code"], str(caught.value)


@pytest.mark.parametrize("pair", ORIGINALS, ids=[o["name"] for o in ORIGINALS])
def test_shared_original(pair):
    """F3: a place that stays keeps takes[0] (apply checks it after every verb; the write route against the cut)."""
    before, after = {"slots": pair["before"]}, {"slots": pair["after"]}
    if pair["code"] is None:
        place.check_originals(before, after)
        return
    with pytest.raises(schema.TimelineError) as caught:
        place.check_originals(before, after)
    assert caught.value.code == pair["code"]


def test_the_verbs_are_the_place_model():
    """bind_place / add_alternative by name answer what ops_place.bind / add_alternative answer, document for document."""
    case = CASES[0]
    state = expand(case)
    by_model = state
    for op in case["ops"]:
        args = {k: v for k, v in op.items() if k != "op"}
        by_model, _ = (place.bind if op["op"] == "bind_place" else place.add_alternative)(by_model, args)
    by_verb, _ = ops.apply_ops(state, case["ops"])
    assert canonical(by_verb) == canonical(by_model)


def test_no_timing_memory_and_no_selection_by_adding():
    after, _ = ops.apply_ops(expand(CASES[0]), CASES[0]["ops"])
    for item in after["timelines"][0]["tracks"][0]["items"]:
        assert "sync" not in item, "timing memory stays off"
    assert {s["id"]: s["selected"] for s in after["slots"]} == {"video-shot": "studio:" + "a" * 32, "place_1": "file:" + "b" * 64,
                                                                "place_2": "studio:" + "c" * 32}
    assert set(after) == set(schema.default_state()), "no new document field"
    assert all(set(s) == {"id", "name", "shot_id", "takes", "selected"} for s in after["slots"]), "a place is an ordinary slot"


def test_the_editor_words_name_both_verbs():
    assert words.OP_PHRASES["bind_place"] == "Own alternatives"
    assert words.OP_PHRASES["add_alternative"] == "Add alternative"
    assert words.label_for(CASES[0]["ops"], "hermes") == "Hermes: Own alternatives, Add alternative"


def test_the_route_keeps_only_the_kernel_shape_of_a_choice():
    """error_body answers ``choice`` only in the exact shape the kernel gives (else it is left out)."""
    document = importlib.import_module(f"{_PACKAGE}.document")
    good = {"needs_entry": {"min": 0, "max": 48}, "entry_not_exact": {"below": 10, "above": 11, "min": 0, "max": 71},
            "take_too_short": {"frames": 40, "needs": 48}}
    for code, choice in good.items():
        assert document.error_body(code, "m", 0, choice)["choice"] == choice
    bad = [("needs_entry", {"min": 5, "max": 4}), ("needs_entry", {"min": -1, "max": 4}), ("needs_entry", {"min": 0, "max": 2**53}),
           ("needs_entry", {"min": 0, "max": True}), ("needs_entry", {"min": 0, "max": 4, "path": "C:/x"}),
           ("entry_not_exact", {"below": 10, "above": 12, "min": 0, "max": 71}), ("take_too_short", {"frames": 48, "needs": 48}),
           ("take_too_short", {"frames": 0, "needs": 48}), ("locked", {"min": 0, "max": 4}), ("needs_entry", None), ("needs_entry", [0, 4])]
    for code, choice in bad:
        assert "choice" not in document.error_body(code, "m", None, choice), (code, choice)


def test_place_refusals_have_a_public_code():
    """A refusal through the route keeps its code: every place code is a known error (else timeline_unavailable)."""
    document = importlib.import_module(f"{_PACKAGE}.document")
    for code in ("unverified_ref", "not_an_alternative", "too_many_alternatives", "place_reserved", "source_mismatch"):
        assert code in document.ERRORS, code
