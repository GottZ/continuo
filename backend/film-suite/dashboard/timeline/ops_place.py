"""Alternatives per clip occurrence (part of VID-222/VID-223).

The legacy Video shot (ops_shot.py) is one slot per project: every take of the shot that sits in the cut
shares its ``takes`` and its one ``selected``, so choosing a take for one clip moves the choice of every other.
A *place* is a slot that belongs to one clip occurrence: ``source.slot`` names it, its ``takes`` list the
alternatives with the clip's original first, and its ``selected`` is that occurrence's choice. A place uses the
existing slot shape ({id, name, shot_id, takes, selected}) so every document stays valid for both twins and older
readers; only the id prefix ``place_`` marks it.

Rules this module keeps:
* binding is an explicit edit: a read never binds, links or migrates, and an unbound clip and the legacy
  ``video-shot`` slot stay exactly as they are (a bound clip leaves the legacy slot untouched);
* an alternative is only a ref the resolver can verify inside the project (a take id, a picture job id or a
  registered footage ``file:<sha256>``); a path, a nested cut or any other text is refused;
* selecting accepts only the clip's own alternatives: another place's ref or an unknown ref is refused, never
  appended (swap_take alone would append it);
* a split or a copied cut leaves several occurrences on one place; the occurrence that is edited first gets its
  own copy of the place (same alternatives, own selection), the others keep theirs;
* a job's result joins the place its binding names exactly once, never selects itself and never lands on a
  place whose clip is gone or now names another place;
* a clip on a locked track changes nothing: no bind, no fork of a shared place, no new alternative, no select and
  no new job result; what is already there (an own place, a stored alternative or result) answers as a no-op;
* a full place (200 alternatives) refuses a new one with too_many_alternatives; every refusal is a coded
  TimelineError (wrong or missing arguments: invalid_op) and leaves the input as it was.

Pure: no I/O, the input document is never changed, every answer is schema-valid. Two of them are public verbs of
``ops.OPS`` (PLACE_OPS below; renderer twin src/timeline/ops/timeline-alternatives.js): ``bind_place {clip}`` and
``add_alternative {clip, ref}``. The verbs take no kind and no media facts from the caller; the apply route
verifies the ref inside the project first (projects/timeline_1.py, _timeline_place_check). Selecting stays
swap_take (it guards places); select, binding and accept wait for the job layer.
"""
from __future__ import annotations

import copy
from typing import Any, Callable

from . import ops_core as _ops  # the kernel; never ``ops`` at load time (ops.py imports this module)
from .schema import TimelineError, fail, validate_state

PLACE_PREFIX = "place_"
DUPLICATE_CODE = "duplicate_of"  # a job result with exactly the bytes of an alternative of its place
MAX_ALTERNATIVES = 200  # the schema's limit of one slot's takes
BINDING_KEYS = ("project_id", "timeline", "clip", "place", "revision", "source_ref")


def ref_kind(ref: Any) -> str | None:
    """The clip kind of a ref the resolver can verify in the project, or None."""
    if type(ref) is not str:
        return None
    from .resolver import FILE_RE, PICTURE_RE, TAKE_RE  # at call time: ops.py loads this module, not the resolver
    if TAKE_RE.fullmatch(ref):
        return "take"
    if FILE_RE.fullmatch(ref):
        return "media"
    if PICTURE_RE.fullmatch(ref):
        return "picture"
    return None


def is_place(slot_id: Any) -> bool:
    return type(slot_id) is str and slot_id.startswith(PLACE_PREFIX)


def check_places(state: dict[str, Any]) -> None:
    """R2: the structural rules of places in every document, whoever wrote it (an apply, a whole write, Undo);
    validate_state calls it last; JS twin placeProblem in src/timeline/ops/timeline-place-rules.js, same codes in the
    same order. A place lists only verified ref forms, each once; a clip that names a place names one that exists,
    plays a ref of its own kind, and that ref is one of the place's alternatives. A legacy slot keeps what it lists."""
    places: dict[str, set[str]] = {}
    for index, slot in enumerate(state["slots"]):
        if not is_place(slot["id"]):
            continue
        seen: set[str] = set()
        for t_index, ref in enumerate(slot["takes"]):
            path = f"state.slots[{index}].takes[{t_index}]"
            if ref_kind(ref) is None:
                fail("unverified_ref", f"{path}: a place lists take, picture or footage ids only")
            if ref in seen:
                fail("invalid_timeline", f"{path}: listed twice")
            seen.add(ref)
        places[slot["id"]] = seen
    for ti, timeline in enumerate(state["timelines"]):
        for tri, track in enumerate(timeline["tracks"]):
            for ii, item in enumerate(track.get("items") or ()):
                if item.get("type") != "clip" or not is_place(item["source"].get("slot")):
                    continue
                path = f"state.timelines[{ti}].tracks[{tri}].items[{ii}].source"
                source = item["source"]
                if source["slot"] not in places:
                    fail("invalid_timeline", f"{path}.slot: names no place")
                if source["kind"] == "cut" or ref_kind(source["ref"]) != source["kind"]:
                    fail("unverified_ref", f"{path}: a place plays a take, picture or footage of its own kind")
                if source["ref"] not in places[source["slot"]]:
                    fail("not_an_alternative", f"{path}.ref: not one of the alternatives of {source['slot']}")


def check_originals(before: dict[str, Any], after: dict[str, Any]) -> None:
    """F3: a place that stays keeps its original (takes[0]); apply checks it after every verb, the write route against
    the current cut. A place that goes away or a new one is no change of an original; legacy slots are not looked at.
    JS twin placeOriginalProblem (timeline-place-rules.js)."""
    held = {slot["id"]: slot["takes"][:1] for slot in before.get("slots") or () if is_place(slot.get("id"))}
    for index, slot in enumerate(after.get("slots") or ()):
        if is_place(slot.get("id")) and slot["id"] in held and slot["takes"][:1] != held[slot["id"]]:
            fail("place_original", f"state.slots[{index}].takes[0]: {slot['id']} keeps its original {str(held[slot['id']][:1])[:90]}")


def _verified(ref: Any) -> str:
    kind = ref_kind(ref)
    if kind is None:
        fail("unverified_ref", "an alternative is a take id, a picture job id or registered footage (file:<sha256>), not a path")
    return kind


def _slot(state: dict[str, Any], ident: Any) -> dict[str, Any] | None:
    return next((s for s in state["slots"] if s["id"] == ident), None) if is_place(ident) else None


def _occurrences(state: dict[str, Any], place: str) -> int:
    return sum(1 for timeline in state["timelines"] for track in timeline["tracks"] for item in track.get("items") or ()
               if item.get("type") == "clip" and item["source"].get("slot") == place)


def _checked(args: Any, verb: str, required: tuple[str, ...], optional: tuple[str, ...] = ()) -> None:
    """The verbs' own argument rule: an object, no unknown and no missing argument (invalid_op, nothing changed)."""
    if type(args) is not dict:
        _ops._bad(f"{verb}: arguments must be an object")
    _ops._args({**args, "op": verb}, required, optional)


def _locate(state: dict[str, Any], args: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    timeline = _ops._timeline(state, args)
    track, _index, item = _ops._picture(timeline, args["clip"])
    return timeline, track, item


def _full(slot: dict[str, Any]) -> None:
    if len(slot["takes"]) >= MAX_ALTERNATIVES:
        fail("too_many_alternatives", f"a place keeps at most {MAX_ALTERNATIVES} alternatives")


def _own_place(work: dict[str, Any], args: dict[str, Any], reserved: frozenset[str] = frozenset()) -> dict[str, Any]:
    """Give the clip of ``args`` a place of its own inside ``work`` (changed in place); answers the bind result.
    A clip on a locked track keeps what it has: making or forking a place is an edit of that clip."""
    _timeline, track, item = _locate(work, args)
    source = item["source"]
    if source["kind"] == "cut" or ref_kind(source["ref"]) != source["kind"]:
        fail("unverified_ref", f"{item['id']} plays {source['kind']} {source['ref'][:80]!r}; only a take, a picture or registered footage can have alternatives")
    current = _slot(work, source.get("slot"))
    if current is not None and _occurrences(work, current["id"]) == 1:
        return {"op": "bind_place", "place": current["id"], "created": False}
    _ops._unlocked(track)
    takes = list(current["takes"]) if current is not None else []
    if source["ref"] not in takes:
        takes.append(source["ref"])
    ident = _ops.new_id(work, PLACE_PREFIX, reserved)  # never an id the project's history used
    work["slots"].append({"id": ident, "name": (item.get("label") or "Clip")[:120], "shot_id": None,
                          "takes": takes, "selected": source["ref"]})
    source["slot"] = ident
    result = {"op": "bind_place", "place": ident, "created": True}
    if current is not None:
        result["forked_from"] = current["id"]
    return result


def bind(state: dict[str, Any], args: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """``{clip, timeline?}``: the clip's own place, made when it has none (or shares one); its original first."""
    _checked(args, "bind_place", ("clip",))
    work = copy.deepcopy(state)
    result = _own_place(work, args)
    if not result["created"]:
        return state, result
    validate_state(work)
    return work, result


def _add(work: dict[str, Any], args: dict[str, Any], reserved: frozenset[str] = frozenset()) -> tuple[dict[str, Any], dict[str, Any]]:
    """The ref of ``args`` joins the clip's own place inside ``work`` (changed in place); (bind result, answer)."""
    bound = _own_place(work, args, reserved)
    slot = _slot(work, bound["place"])
    added = args["ref"] not in slot["takes"]
    if added:
        _ops._unlocked(_locate(work, args)[1])
        _full(slot)
        slot["takes"].append(args["ref"])
    return bound, {"op": "add_alternative", "place": bound["place"], "added": added}


def add_alternative(state: dict[str, Any], args: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """``{clip, ref, timeline?}``: a verified ref joins the clip's own place (bound first); the selection stays."""
    _checked(args, "add_alternative", ("clip", "ref"))
    _verified(args["ref"])
    work = copy.deepcopy(state)
    bound, result = _add(work, args)
    if not result["added"] and not bound["created"]:
        return state, result
    validate_state(work)
    return work, result


def select(state: dict[str, Any], args: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """``{clip, ref, media_info, source_rate?, timeline?}``: play one of the clip's own alternatives.

    The swap itself is swap_take (one implementation): it keeps the first shown source time, refuses instead of
    clamping, refuses a foreign ref and copies a shared place for this clip only when the swap succeeds."""
    _checked(args, "select_alternative", ("clip", "ref", "media_info"), ("source_rate",))
    _timeline, track, item = _locate(state, args)
    slot = _slot(state, item["source"].get("slot"))
    if slot is None:
        fail("not_bound", f"{item['id']} has no place of its own")
    if args["ref"] not in slot["takes"]:
        fail("not_an_alternative", f"{str(args['ref'])[:80]!r} is not an alternative of {slot['id']}")
    kind = _verified(args["ref"])
    _ops._unlocked(track)
    swap = {"op": "swap_take", "clip": args["clip"], "ref": args["ref"], "media_info": copy.deepcopy(args["media_info"]), "kind": kind}
    for key in ("source_rate", "timeline"):
        if key in args:
            swap[key] = copy.deepcopy(args[key])
    from . import ops  # at call time: the whole verb table lives in ops.py, which imports this module
    after, swapped = ops.apply_op(state, swap)
    _after_timeline, _track, moved = _locate(after, args)
    result = {"op": "select_alternative", "place": moved["source"]["slot"], "source_in_frame": swapped["source_in_frame"]}
    if moved["source"]["slot"] != slot["id"]:
        result["forked_from"] = slot["id"]
    return after, result


def alternatives(state: dict[str, Any], args: dict[str, Any]) -> dict[str, Any] | None:
    """Read only: the clip's place (original, takes, selected, shared) or None when it has none."""
    _checked(args, "alternatives", ("clip",))
    timeline, _track, item = _locate(state, args)
    slot = _slot(state, item["source"].get("slot"))
    if slot is None:
        return None
    return {"clip": item["id"], "timeline": timeline["id"], "place": slot["id"], "original": slot["takes"][0] if slot["takes"] else None,
            "takes": list(slot["takes"]), "selected": slot["selected"], "shared": _occurrences(state, slot["id"]) > 1}


def binding(state: dict[str, Any], args: dict[str, Any], *, project_id: str, revision: int) -> dict[str, Any]:
    """Read only: what a generation job records to hand its result back to exactly this place."""
    _checked(args, "place_binding", ("clip",))
    timeline, _track, item = _locate(state, args)
    slot = _slot(state, item["source"].get("slot"))
    if slot is None:
        fail("not_bound", f"{item['id']} has no place of its own")
    if _occurrences(state, slot["id"]) > 1:
        fail("place_shared", f"{slot['id']} is used by more than one clip, {item['id']} among them")
    return {"project_id": project_id, "timeline": timeline["id"], "clip": item["id"], "place": slot["id"],
            "revision": revision, "source_ref": item["source"]["ref"]}


def accept(state: dict[str, Any], record: Any, ref: Any, *, project_id: str,
           same_bytes: Callable[[str, list[str]], str | None] | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """A finished job's ``ref`` joins the place of its binding ``record``, once; never selected, never elsewhere.
    A result already stored stays a no-op even on a locked track or a full place; a new one needs both free.
    ``same_bytes(ref, alternatives)`` (the route's file identity lookup) names the alternative of THIS place whose file
    has exactly the result's bytes: such a result is refused with duplicate_of (``existing`` names that alternative)."""
    if type(record) is not dict or set(record) != set(BINDING_KEYS):
        fail("invalid_binding", "a binding names " + ", ".join(BINDING_KEYS))
    if record["project_id"] != project_id:
        fail("wrong_project", "the job belongs to another project")
    _verified(ref)
    timeline = next((t for t in state["timelines"] if t["id"] == record["timeline"]), None)
    track, item = None, None
    for candidate in (timeline or {}).get("tracks") or ():
        found = next((i for i in candidate.get("items") or () if i["id"] == record["clip"] and i.get("type") == "clip"), None)
        if found is not None:
            track, item = candidate, found
            break
    slot = _slot(state, record["place"])
    if item is None or slot is None:
        fail("place_gone", f"the clip {record['clip']} or its place {record['place']} is no longer in the cut")
    if item["source"].get("slot") != record["place"] or record["source_ref"] not in slot["takes"]:
        fail("place_changed", f"{record['clip']} no longer plays place {record['place']} with {str(record['source_ref'])[:80]!r}")
    if _occurrences(state, record["place"]) > 1:  # split or copied since the request: whose result is it? refused, kept by the job
        fail("place_changed", f"{record['place']} of {record['clip']} is now shared by more than one clip")
    if ref in slot["takes"]:
        return state, {"op": "accept_alternative", "place": slot["id"], "added": False}
    existing = same_bytes(ref, list(slot["takes"])) if same_bytes is not None else None
    if existing is not None:
        refusal = TimelineError(DUPLICATE_CODE, f"this version already exists at {slot['id']} as {str(existing)[:80]}")
        refusal.existing = existing
        raise refusal
    _ops._unlocked(track)
    _full(slot)
    work = copy.deepcopy(state)
    _slot(work, record["place"])["takes"].append(ref)
    validate_state(work)
    return work, {"op": "accept_alternative", "place": slot["id"], "added": True}

# --- the public verbs (ops.OPS) -------------------------------------------------------------------------------------
# apply_op hands them a copy, runs the post-pass and validates; the same model as bind / add_alternative above.

def op_bind_place(state, args, ctx):
    _ops._args(args, ("clip",))
    return _own_place(state, args, ctx.get("reserved_places", frozenset()))


def op_add_alternative(state, args, ctx):
    _ops._args(args, ("clip", "ref"))
    _verified(args["ref"])
    return _add(state, args, ctx.get("reserved_places", frozenset()))[1]


PLACE_OPS = {"bind_place": op_bind_place, "add_alternative": op_add_alternative}
