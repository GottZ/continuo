"""VID-222/VID-223 (part): alternatives per clip occurrence in the cut model (timeline/ops_place.py).

Pure algebra on synthetic documents, no project store, no route:
* an explicit bind gives one clip occurrence (a take or a registered media clip) its own place slot that holds
  the original first; the shared legacy Video shot slot and every unbound clip stay as they were;
* two places each hold three alternatives and select independently; an alternative of another place, an unknown
  ref and a bare file path are refused and change nothing;
* a split or a copied cut shares a place until one occurrence is edited; then that occurrence gets its own copy;
* a finished job's result joins exactly the place its binding names, once; a deleted clip takes no late result;
* reads (binding, alternatives, link_takes on a bound cut) never change the document.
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
_PACKAGE = "film_suite_timeline_under_test"


def _load():
    if _PACKAGE not in sys.modules:
        directory = ROOT / "backend" / "film-suite" / "dashboard" / "timeline"
        spec = importlib.util.spec_from_file_location(_PACKAGE, directory / "__init__.py", submodule_search_locations=[str(directory)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return (importlib.import_module(_PACKAGE + ".ops"), importlib.import_module(_PACKAGE + ".schema"),
            importlib.import_module(_PACKAGE + ".ops_shot"), importlib.import_module(_PACKAGE + ".ops_place"))


ops, schema, shot, place = _load()

TA = "studio:" + "a" * 32
TC = "studio:" + "c" * 32
FB = "file:" + "b" * 64
B2 = "studio:" + "b2" * 16
B3 = "file:" + "3" * 64
C2 = "studio:" + "c2" * 16
C3 = "imgjob_" + "c3" * 16
RATE = {"num": 24, "den": 1}


def info(frames=121):
    return {"frames": frames, "width": 1280, "height": 704, "has_audio": False}


def canonical(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")


def clip(kind, ref, label):
    return {"source": {"kind": kind, "ref": ref}, "label": label, "duration_frames": 48, "source_in_frame": 10,
            "media_info": info(), "source_rate": dict(RATE)}


def abc():
    """A (take), B (registered media), C (take); A and C are takes of the legacy Video shot, linked as on read."""
    state, _ = ops.apply_ops(schema.default_state(), [{"op": "append", "clip": clip("take", TA, "A")},
                                                       {"op": "append", "clip": clip("media", FB, "B")},
                                                       {"op": "append", "clip": clip("take", TC, "C")}])
    return shot.link_takes(state, [TA, TC])


def v1(state, timeline=None):
    timeline = timeline or state["active"]
    tl = next(t for t in state["timelines"] if t["id"] == timeline)
    return {item["label"] or item["id"]: item for item in next(t for t in tl["tracks"] if t["id"] == "V1")["items"]}


def slot(state, ident):
    return next(s for s in state["slots"] if s["id"] == ident)


def code_of(call, *args, **kwargs):
    with pytest.raises(schema.TimelineError) as caught:
        call(*args, **kwargs)
    return caught.value.code


def two_places():
    """B and C each bound to their own place with three alternatives (the original first)."""
    state = abc()
    clips = v1(state)
    state, _ = place.add_alternative(state, {"clip": clips["B"]["id"], "ref": B2})
    state, _ = place.add_alternative(state, {"clip": clips["B"]["id"], "ref": B3})
    state, _ = place.add_alternative(state, {"clip": clips["C"]["id"], "ref": C2})
    state, _ = place.add_alternative(state, {"clip": clips["C"]["id"], "ref": C3})
    return state


def test_the_legacy_shared_slot_is_the_red_case_one_selection_for_every_take_of_the_project():
    """Today (ops_shot + swap_take): A and C share video-shot, so a swap on C moves the one selection of A too."""
    state = abc()
    clips = v1(state)
    assert clips["A"]["source"]["slot"] == clips["C"]["source"]["slot"] == "video-shot"
    swapped, _ = ops.apply_op(state, {"op": "swap_take", "clip": clips["C"]["id"], "ref": TA, "media_info": info()})
    assert slot(swapped, "video-shot")["selected"] == TA  # C's swap is recorded as the shot's one choice


def test_bind_gives_one_occurrence_its_own_place_and_keeps_legacy_data():
    state = abc()
    legacy = copy.deepcopy(slot(state, "video-shot"))
    clips = v1(state)
    bound, result = place.bind(state, {"clip": clips["C"]["id"]})
    assert result == {"op": "bind_place", "place": "place_1", "created": True}
    after = v1(bound)
    assert after["C"]["source"] == {"kind": "take", "ref": TC, "slot": "place_1"}
    assert slot(bound, "place_1") == {"id": "place_1", "name": "C", "shot_id": None, "takes": [TC], "selected": TC}
    assert slot(bound, "video-shot") == legacy, "the legacy shot slot is not reclassified"
    assert after["A"] == clips["A"] and after["B"] == clips["B"], "unbound clips stay as they were"
    for key in ("duration_frames", "source_in_frame", "media_info", "source_rate", "label"):
        assert after["C"][key] == clips["C"][key]
    again, repeat = place.bind(bound, {"clip": after["C"]["id"]})
    assert repeat == {"op": "bind_place", "place": "place_1", "created": False} and canonical(again) == canonical(bound)
    assert canonical(state) == canonical(abc()), "the input document is never changed"


def test_a_registered_media_clip_without_slot_or_shoot_job_can_be_a_place():
    state = abc()
    bound, _ = place.bind(state, {"clip": v1(state)["B"]["id"]})
    assert v1(bound)["B"]["source"] == {"kind": "media", "ref": FB, "slot": "place_1"}
    assert slot(bound, "place_1")["takes"] == [FB]


def test_two_places_with_three_alternatives_select_independently():
    state = two_places()
    clips = v1(state)
    pb, pc = clips["B"]["source"]["slot"], clips["C"]["source"]["slot"]
    assert pb != pc and "video-shot" not in (pb, pc)
    assert slot(state, pb)["takes"] == [FB, B2, B3] and slot(state, pb)["selected"] == FB
    assert slot(state, pc)["takes"] == [TC, C2, C3] and slot(state, pc)["selected"] == TC
    legacy = copy.deepcopy(slot(state, "video-shot"))
    state, result = place.select(state, {"clip": clips["B"]["id"], "ref": B3, "media_info": info(200), "source_rate": dict(RATE)})
    assert result["op"] == "select_alternative" and result["place"] == pb
    # The retarget kernel supersedes the still selection here: C shows source time 10/24 s, a still keeps no time until the way
    # back can be stored, so the picture alternative is refused and nothing changes; C plays its take alternative.
    frozen = json.dumps(state, sort_keys=True)
    with pytest.raises(schema.TimelineError) as caught:
        place.select(state, {"clip": clips["C"]["id"], "ref": C3, "media_info": info(None)})
    assert caught.value.code == "needs_storage" and json.dumps(state, sort_keys=True) == frozen
    state, _ = place.select(state, {"clip": clips["C"]["id"], "ref": C2, "media_info": info(), "source_rate": dict(RATE)})
    after = v1(state)
    assert after["B"]["source"] == {"kind": "media", "ref": B3, "slot": pb}
    assert after["C"]["source"] == {"kind": "take", "ref": C2, "slot": pc}
    assert after["C"]["source_in_frame"] == clips["C"]["source_in_frame"], "same rate: the same first frame"
    assert slot(state, pb)["selected"] == B3 and slot(state, pc)["selected"] == C2
    assert after["A"] == clips["A"] and slot(state, "video-shot") == legacy
    # Back to the original of C: the original stays first and selectable.
    state, _ = place.select(state, {"clip": clips["C"]["id"], "ref": TC, "media_info": info(), "source_rate": dict(RATE)})
    assert v1(state)["C"]["source"] == {"kind": "take", "ref": TC, "slot": pc}
    assert slot(state, pc)["takes"] == [TC, C2, C3] and slot(state, pb)["selected"] == B3


def test_a_swap_across_places_or_to_an_unknown_ref_is_refused_and_changes_nothing():
    state = two_places()
    clips = v1(state)
    frozen = canonical(state)
    assert code_of(place.select, state, {"clip": clips["B"]["id"], "ref": C2, "media_info": info()}) == "not_an_alternative"
    assert code_of(place.select, state, {"clip": clips["B"]["id"], "ref": "studio:" + "9" * 32, "media_info": info()}) == "not_an_alternative"
    assert code_of(place.select, state, {"clip": clips["A"]["id"], "ref": TC, "media_info": info()}) == "not_bound"
    assert canonical(state) == frozen


@pytest.mark.parametrize("ref", ["C:/footage/b.mp4", "/srv/footage/b.mp4", "../b.mp4", "file:" + "B" * 64, "media:b", "tl_2", ""])
def test_no_path_or_unregistered_ref_becomes_an_alternative(ref):
    state = two_places()
    frozen = canonical(state)
    assert code_of(place.add_alternative, state, {"clip": v1(state)["B"]["id"], "ref": ref}) == "unverified_ref"
    assert canonical(state) == frozen


def test_a_clip_whose_own_ref_is_unverified_or_a_nested_cut_is_not_bound():
    state = abc()
    loose, _ = ops.apply_op(state, {"op": "append", "clip": clip("media", "C:/footage/loose.mp4", "Loose")})
    assert code_of(place.bind, loose, {"clip": v1(loose)["Loose"]["id"]}) == "unverified_ref"
    with_cut, _ = ops.apply_ops(state, [{"op": "add_timeline", "name": "Inner", "activate": False},
                                        {"op": "append", "timeline": "tl_2", "clip": clip("take", TA, "Inner A")},
                                        {"op": "append", "clip": {**clip("cut", "tl_2", "Nest"), "source_rate": dict(RATE)}}])
    assert code_of(place.bind, with_cut, {"clip": v1(with_cut)["Nest"]["id"]}) == "unverified_ref"


def test_a_split_shares_the_place_until_one_part_is_edited_then_that_part_gets_its_own():
    state = two_places()
    pb = v1(state)["B"]["source"]["slot"]
    state, _ = place.select(state, {"clip": v1(state)["B"]["id"], "ref": B2, "media_info": info()})
    starts = 48  # B starts after A
    split, _ = ops.apply_op(state, {"op": "split", "at_frame": starts + 24})
    parts = [item for item in next(t for t in split["timelines"][0]["tracks"] if t["id"] == "V1")["items"]
             if item["source"].get("slot") == pb]
    assert len(parts) == 2
    left, right = parts
    chosen, result = place.select(split, {"clip": right["id"], "ref": B3, "media_info": info()})
    own = result["place"]
    assert own != pb and result["forked_from"] == pb
    assert slot(chosen, own) == {"id": own, "name": "B", "shot_id": None, "takes": [FB, B2, B3], "selected": B3}
    assert slot(chosen, pb) == slot(split, pb), "the other occurrence keeps its place and selection"
    left_after = next(i for t in chosen["timelines"] for tr in t["tracks"] for i in tr.get("items") or () if i["id"] == left["id"])
    assert left_after["source"] == {"kind": "take", "ref": B2, "slot": pb}


def test_a_copied_cut_selects_on_its_own_occurrence():
    state = two_places()
    pc = v1(state)["C"]["source"]["slot"]
    copied, _ = ops.apply_op(state, {"op": "duplicate_timeline", "name": "Cut 2"})
    copy_c = v1(copied, copied["active"])["C"]
    assert copy_c["source"]["slot"] == pc
    chosen, result = place.select(copied, {"clip": copy_c["id"], "ref": C2, "media_info": info(), "timeline": copied["active"]})
    assert result["forked_from"] == pc
    assert v1(chosen, "tl_1")["C"]["source"]["ref"] == TC and slot(chosen, pc)["selected"] == TC
    assert slot(chosen, result["place"])["selected"] == C2


def test_a_job_binding_is_read_only_and_its_result_joins_its_place_exactly_once():
    state = two_places()
    pc = v1(state)["C"]["source"]["slot"]
    frozen = canonical(state)
    binding = place.binding(state, {"clip": v1(state)["C"]["id"]}, project_id="p_synthetic", revision=7)
    assert binding == {"project_id": "p_synthetic", "timeline": "tl_1", "clip": v1(state)["C"]["id"], "place": pc,
                       "revision": 7, "source_ref": TC}
    assert canonical(state) == frozen, "taking a binding writes nothing"
    fresh = "studio:" + "d" * 32
    once, first = place.accept(state, binding, fresh, project_id="p_synthetic")
    assert first == {"op": "accept_alternative", "place": pc, "added": True}
    assert slot(once, pc)["takes"] == [TC, C2, C3, fresh] and slot(once, pc)["selected"] == TC, "no automatic selection"
    assert v1(once)["C"]["source"]["ref"] == TC, "the clip is not replaced by a result"
    twice, second = place.accept(once, binding, fresh, project_id="p_synthetic")
    assert second["added"] is False and canonical(twice) == canonical(once)
    assert code_of(place.accept, state, binding, fresh, project_id="p_other") == "wrong_project"
    other = dict(binding, place=v1(state)["B"]["source"]["slot"])
    assert code_of(place.accept, state, other, fresh, project_id="p_synthetic") == "place_changed"
    assert code_of(place.accept, state, binding, "C:/out/take.mp4", project_id="p_synthetic") == "unverified_ref"


def test_unbound_clip_has_no_binding():
    state = abc()
    assert code_of(place.binding, state, {"clip": v1(state)["A"]["id"]}, project_id="p", revision=1) == "not_bound"


def test_a_deleted_clip_takes_no_late_result_and_undo_brings_its_place_back():
    state = two_places()
    c_id = v1(state)["C"]["id"]
    binding = place.binding(state, {"clip": c_id}, project_id="p", revision=3)
    deleted, _ = ops.apply_op(state, {"op": "delete", "clips": [c_id]})
    assert code_of(place.accept, deleted, binding, "studio:" + "e" * 32, project_id="p") == "place_gone"
    assert slot(deleted, binding["place"]) == slot(state, binding["place"]), "an orphaned place keeps its alternatives"
    restored = copy.deepcopy(state)  # undo restores the previous document
    back, result = place.accept(restored, binding, "studio:" + "e" * 32, project_id="p")
    assert result["added"] is True


def test_reads_never_change_a_bound_cut():
    state = two_places()
    frozen = canonical(state)
    listed = place.alternatives(state, {"clip": v1(state)["B"]["id"]})
    assert listed == {"clip": v1(state)["B"]["id"], "timeline": "tl_1", "place": v1(state)["B"]["source"]["slot"],
                      "original": FB, "takes": [FB, B2, B3], "selected": FB, "shared": False}
    assert place.alternatives(state, {"clip": v1(state)["A"]["id"]}) is None
    relinked = shot.link_takes(state, [TA, TC, C2])
    assert v1(relinked)["C"]["source"]["slot"] == v1(state)["C"]["source"]["slot"], "the read link leaves a place alone"
    assert slot(relinked, v1(state)["C"]["source"]["slot"]) == slot(state, v1(state)["C"]["source"]["slot"])
    assert canonical(state) == frozen


def test_every_result_document_is_schema_valid_and_round_trips_json():
    state = two_places()
    state, _ = place.select(state, {"clip": v1(state)["B"]["id"], "ref": B2, "media_info": info()})
    schema.validate_state(json.loads(canonical(state)))


# --- refusals in words, kind/ref identity, records, split, full place, locked tracks ------------------

TD = "studio:" + "d" * 32
TE = "studio:" + "e" * 32
DASHED = "studio:12345678-1234-1234-1234-123456789abc"


def items(state, timeline=None):
    tl = next(t for t in state["timelines"] if t["id"] == (timeline or state["active"]))
    return [i for tr in tl["tracks"] for i in tr.get("items") or () if i.get("type") == "clip"]


def by_id(state, ident, timeline=None):
    return next(i for i in items(state, timeline) if i["id"] == ident)


def refused_unchanged(call, state, *args, **kwargs):
    frozen = canonical(state)
    code = code_of(call, state, *args, **kwargs)
    assert canonical(state) == frozen, f"{code}: the refusal changed the input"
    return code


def lock_v1(state):
    locked = copy.deepcopy(state)
    next(t for t in locked["timelines"][0]["tracks"] if t["id"] == "V1")["locked"] = True
    return locked


def bound_c():
    state = two_places()
    c_id = v1(state)["C"]["id"]
    return state, c_id, place.binding(state, {"clip": c_id}, project_id="p", revision=1)


@pytest.mark.parametrize("call,args", [
    ("bind", {}), ("bind", None), ("bind", ["c3"]), ("bind", {"clip": "c3", "ref": TD}),
    ("add_alternative", None), ("add_alternative", {"clip": "c3"}), ("add_alternative", {"ref": TD}),
    ("add_alternative", {"clip": "c3", "ref": TD, "kind": "take"}),
    ("select", {"clip": "c3", "ref": C2}), ("select", {"clip": "c3", "ref": C2, "media_info": {"frames": 121, "width": 1, "height": 1, "has_audio": False}, "kind": "take"}),
    ("select", None), ("alternatives", {}), ("alternatives", None), ("alternatives", {"clip": "c3", "extra": 1}),
    ("binding", {}), ("binding", None),
])
def test_missing_unknown_or_no_arguments_are_refused_in_words_without_a_change(call, args):
    state = two_places()
    kwargs = {"project_id": "p", "revision": 1} if call == "binding" else {}
    assert refused_unchanged(getattr(place, call), state, args, **kwargs) == "invalid_op"


@pytest.mark.parametrize("kind,ref,ok", [("take", FB, False), ("media", TA, False), ("picture", FB, False), ("media", C3, False),
                                         ("picture", C3, True), ("take", DASHED, True), ("media", FB, True)])
def test_bind_needs_the_clip_kind_to_match_its_ref(kind, ref, ok):
    picture = {"media_info": info(None), "source_in_frame": 0} if kind == "picture" else {}
    state, _ = ops.apply_op(schema.default_state(), {"op": "append", "clip": {**clip(kind, ref, "X"), **picture}})
    x = v1(state)["X"]["id"]
    if ok:
        assert place.bind(state, {"clip": x})[1]["created"] is True
    else:
        assert refused_unchanged(place.bind, state, {"clip": x}) == "unverified_ref"


@pytest.mark.parametrize("mutate,code", [
    (lambda r: {**r, "extra": 1}, "invalid_binding"),
    (lambda r: {k: v for k, v in r.items() if k != "revision"}, "invalid_binding"),
    (lambda r: "not a record", "invalid_binding"),
    (lambda r: {**r, "project_id": "q"}, "wrong_project"),
    (lambda r: {**r, "source_ref": TA}, "place_changed"),
    (lambda r: {**r, "timeline": "tl_9"}, "place_gone"),
    (lambda r: {**r, "clip": "c99"}, "place_gone"),
    (lambda r: {**r, "place": "video-shot"}, "place_gone"),
    (lambda r: {**r, "place": ["place_2"]}, "place_gone"),
])
def test_accept_refuses_a_bad_binding_record_without_a_change(mutate, code):
    state, _c_id, record = bound_c()
    assert refused_unchanged(place.accept, state, mutate(record), TD, project_id="p") == code


def test_accept_needs_the_source_take_still_in_the_place():
    state, c_id, record = bound_c()
    rewritten = copy.deepcopy(state)
    slot(rewritten, record["place"])["takes"].remove(TC)
    slot(rewritten, record["place"])["selected"] = C2
    by_id(rewritten, c_id)["source"].update({"ref": C2})
    assert refused_unchanged(place.accept, rewritten, record, TD, project_id="p") == "place_changed"


def test_a_three_way_split_forks_only_the_edited_part_and_a_shared_place_gives_no_binding():
    state = two_places()
    pb, b_id = v1(state)["B"]["source"]["slot"], v1(state)["B"]["id"]
    split, _ = ops.apply_op(state, {"op": "split", "at_frame": 48 + 16})
    split, _ = ops.apply_op(split, {"op": "split", "at_frame": 48 + 32})
    parts = [i for i in items(split) if i["source"].get("slot") == pb]
    assert len(parts) == 3 and parts[0]["id"] == b_id
    assert refused_unchanged(place.binding, split, {"clip": parts[1]["id"]}, project_id="p", revision=1) == "place_shared"
    after, result = place.add_alternative(split, {"clip": b_id, "ref": TE})
    assert result["place"] != pb and slot(after, result["place"])["takes"] == [FB, B2, B3, TE]
    assert slot(after, pb) == slot(split, pb)
    assert [by_id(after, p["id"])["source"]["slot"] for p in parts] == [result["place"], pb, pb]
    after2, second = place.bind(after, {"clip": parts[1]["id"]})
    assert second["created"] and second["forked_from"] == pb
    after3, third = place.bind(after2, {"clip": parts[2]["id"]})
    assert third == {"op": "bind_place", "place": pb, "created": False} and after3 is after2


def full_c():
    state, c_id, record = bound_c()
    full = copy.deepcopy(state)
    takes = slot(full, record["place"])["takes"]
    takes.extend("studio:" + f"{n:032x}" for n in range(1000, 1000 + 200 - len(takes)))
    assert len(takes) == 200
    schema.validate_state(full)
    return full, c_id, record


def test_a_full_place_refuses_a_new_alternative_or_job_result_in_words():
    full, c_id, record = full_c()
    assert refused_unchanged(place.add_alternative, full, {"clip": c_id, "ref": TD}) == "too_many_alternatives"
    assert refused_unchanged(place.accept, full, record, TD, project_id="p") == "too_many_alternatives"
    same, result = place.accept(full, record, C2, project_id="p")
    assert result["added"] is False and same is full, "a result already stored stays a no-op"


def test_a_locked_track_refuses_every_change_of_its_clips_places():
    state = two_places()
    clips = v1(state)
    locked = lock_v1(state)
    assert refused_unchanged(place.bind, locked, {"clip": clips["A"]["id"]}) == "locked"
    assert refused_unchanged(place.add_alternative, locked, {"clip": clips["C"]["id"], "ref": TD}) == "locked"
    assert refused_unchanged(place.add_alternative, locked, {"clip": clips["A"]["id"], "ref": TD}) == "locked"
    assert refused_unchanged(place.select, locked, {"clip": clips["C"]["id"], "ref": C2, "media_info": info()}) == "locked"
    # Nothing to change is no change: an own place stays bound, a stored alternative stays stored.
    same, result = place.bind(locked, {"clip": clips["C"]["id"]})
    assert result["created"] is False and same is locked
    same, result = place.add_alternative(locked, {"clip": clips["C"]["id"], "ref": C2})
    assert result["added"] is False and same is locked
    assert place.alternatives(locked, {"clip": clips["C"]["id"]})["takes"] == [TC, C2, C3]


def test_a_locked_track_refuses_the_fork_of_a_shared_place():
    state = two_places()
    pc, c_id = v1(state)["C"]["source"]["slot"], v1(state)["C"]["id"]
    split, _ = ops.apply_op(state, {"op": "split", "at_frame": 96 + 24})
    right = [i for i in items(split) if i["source"].get("slot") == pc][1]
    locked = lock_v1(split)
    assert refused_unchanged(place.bind, locked, {"clip": right["id"]}) == "locked"
    assert refused_unchanged(place.add_alternative, locked, {"clip": c_id, "ref": C2}) == "locked"
    assert refused_unchanged(place.select, locked, {"clip": right["id"], "ref": C2, "media_info": info()}) == "locked"


def test_a_locked_track_takes_no_new_job_result_but_a_stored_one_stays_a_no_op():
    state, _c_id, record = bound_c()
    once, _ = place.accept(state, record, TD, project_id="p")
    locked = lock_v1(once)
    assert refused_unchanged(place.accept, locked, record, TE, project_id="p") == "locked"
    same, result = place.accept(locked, record, TD, project_id="p")
    assert result["added"] is False and same is locked
    same, result = place.accept(locked, record, TC, project_id="p")
    assert result["added"] is False and same is locked