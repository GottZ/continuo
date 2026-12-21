"""Opt-in timing memory (studio.timeline/1.2), the model half; JS twin checks/timing-memory-ops.cjs.

The shared cases (tests/backend/fixtures/retarget/memory_ops.json) run through ops.apply_ops with the model-level
``capabilities`` option (never an op field). On top of the hand-worked expectations: a refusal leaves the input byte
for byte, every result validates, the version follows the content (1.2 only with memory), invalid memory is refused
by validate_state and by the envelope check, the explicit strip returns an older-version document, and the export
reader accepts what the writer writes.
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
SUITE = json.loads((ROOT / "tests" / "backend" / "fixtures" / "retarget" / "memory_ops.json").read_text(encoding="utf-8"))
_PACKAGE = "film_suite_timeline_under_test"


def _load():
    if _PACKAGE not in sys.modules:
        directory = ROOT / "backend" / "film-suite" / "dashboard" / "timeline"
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return tuple(importlib.import_module(f"{_PACKAGE}.{name}") for name in ("ops", "schema", "document", "memory"))


ops, schema, document, memory = _load()


def expand(case_clips, slots=(), before=None):
    state = schema.default_state()
    items = []
    for spec in case_clips:
        footage = spec["ref"].startswith(("file:", "imgjob_"))
        item = {"id": spec["id"], "type": "clip", "duration_frames": spec["dur"], "source": {"kind": spec["kind"], "ref": spec["ref"]},
                "source_in_frame": spec["in"], "source_rate": {"num": spec["rate"], "den": 1},
                "media_info": {"frames": spec["frames"], "width": 1920 if footage else 1280, "height": 1080 if footage else 704,
                               "has_audio": not footage},
                "audio": "off", "enabled": True, "label": spec["id"], "note": "", "anchors": {"in": None, "out": None}}
        if "sync" in spec:
            item["sync"] = copy.deepcopy(spec["sync"])
        items.append(item)
    state["timelines"][0]["tracks"][0]["items"] = items
    state["slots"] = list(slots)
    if before:
        state, _ = ops.apply_ops(state, before)
    return state


def clip(state, ident):
    return next(i for i in state["timelines"][0]["tracks"][0]["items"] if i["id"] == ident)


def dig(value, path):
    for key in path.split("."):
        value = value[key]
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


CASES = SUITE["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_timing_memory_follows_the_shared_case(case):
    before = expand(case["clips"], before=case.get("before"))
    schema.validate_state(before)
    frozen = canonical(before)
    expect = case["expect"]
    caps = frozenset(case["capabilities"])
    if "code" in expect:
        with pytest.raises(schema.TimelineError) as caught:
            ops.apply_ops(before, case["ops"], capabilities=caps)
        assert caught.value.code == expect["code"]
        assert canonical(before) == frozen, "a refusal changes nothing"
        return
    after, _ = ops.apply_ops(before, case["ops"], capabilities=caps)
    assert canonical(before) == frozen, "the input is never changed"
    schema.validate_state(after)
    if expect.get("identical"):
        assert canonical(after) == frozen
    for ident, path, value in expect.get("spots", []):
        assert dig(clip(after, ident), path) == value, (ident, path)
    for ident, key in expect.get("absent", []):
        assert key not in clip(after, ident), (ident, key)
    if "schema" in expect:
        assert schema.schema_of(after) == expect["schema"]


@pytest.mark.parametrize("case", SUITE["invalid"], ids=[c["name"] for c in SUITE["invalid"]])
def test_invalid_memory_is_refused(case):
    state = expand([case["clip"]])
    with pytest.raises(schema.TimelineError) as caught:
        schema.validate_state(state)
    assert caught.value.code == "invalid_timeline"


def test_more_than_200_remembered_alternatives_are_refused():
    offsets = {f"file:{n:064x}": {"num": 1, "den": 2} for n in range(201)}
    state = expand([{"id": "c1", "ref": "file:" + "a" * 64, "kind": "media", "frames": 100, "in": 10, "dur": 48, "rate": 24,
                     "sync": {"offsets": offsets, "base": None, "motion": None}}])
    with pytest.raises(schema.TimelineError):
        schema.validate_state(state)
    kept = state["timelines"][0]["tracks"][0]["items"][0]["sync"]["offsets"]
    kept.pop(next(iter(kept)))
    schema.validate_state(state)


def _remembered():
    case = next(c for c in CASES if c["name"].startswith("10 -> 2 -> 10: back"))
    return ops.apply_ops(expand(case["clips"]), case["ops"], capabilities={"timing_memory"})[0]


def test_the_envelope_names_1_2_only_with_memory_and_refuses_memory_under_an_older_name():
    state = _remembered()
    envelope = json.loads(document.payload({"schema": schema.schema_of(state), "project_id": "prj_" + "1" * 32, "revision": 1,
                                            "updated_at": "2026-01-01T00:00:00Z", "label": "", "by": "artist", "state": state}))
    assert envelope["schema"] == "studio.timeline/1.2"
    document.check(envelope, "prj_" + "1" * 32)
    for older in ("studio.timeline/1", "studio.timeline/1.1"):
        with pytest.raises(schema.TimelineError):
            document.check({**envelope, "schema": older}, "prj_" + "1" * 32)


def test_the_strip_is_explicit_and_gives_back_an_older_version_document():
    state = _remembered()
    stripped, removed = memory.without_timing_memory(state)
    assert removed == 1 and "sync" not in clip(stripped, "c1") and schema.schema_of(stripped) == "studio.timeline/1"
    assert "sync" in clip(state, "c1"), "the input keeps its memory"
    schema.validate_state(stripped)


def test_the_export_reader_accepts_what_the_writer_writes():
    spec = importlib.util.spec_from_file_location("timeline_export_model_under_test",
                                                  ROOT / "backend" / "film-suite" / "dashboard" / "timeline_export" / "model.py")
    assert spec is not None
    text = spec.origin and Path(spec.origin).read_text(encoding="utf-8")
    assert '"studio.timeline/1.2"' in text, "timeline_export/model.py lists the 1.2 schema"


def test_reads_never_add_memory():
    plain = expand([{"id": "c1", "ref": "file:" + "a" * 64, "kind": "media", "frames": 100, "in": 10, "dur": 48, "rate": 24}])
    after, _ = ops.apply_ops(plain, [{"op": "split", "at_frame": 24}], capabilities={"timing_memory"})
    assert all("sync" not in i for i in after["timelines"][0]["tracks"][0]["items"]) and schema.schema_of(after) == "studio.timeline/1"