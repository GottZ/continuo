"""Timing memory of a picture clip (studio.timeline/1.2; JS twin src/timeline/ops/timeline-memory.js).

A swap keeps the source time of the first frame the cut shows (retarget.py). Two things cannot be read back from
the clip afterwards, so a clip may keep them in ``sync``:

* ``offsets`` {ref: seconds}: the artist's chosen in point of an alternative, as the offset of its first shown time
  from the clip's anchor (the original's time). Relative, so a slip, trim or split made later is kept, never undone;
* ``base`` (a still only): the source time the clip showed before it became a still;
* ``motion`` (a still only): the speed, direction or curve the clip had; a still has none, the return restores it.

The field is written only by swap_take when the caller of the model enables the ``timing_memory`` capability
(``apply_ops(..., capabilities=...)``), never by an op argument, a read or an older document. A document with memory
is written as studio.timeline/1.2; without it nothing changes (1 or 1.1 as before). An older reader refuses 1.2 and
never sees the field, so nothing is silently dropped; ``without_timing_memory`` is the explicit way back. The memory
is canonical: no empty memory, no zero offsets or base, reduced and bounded rationals, at most 200 offsets.
"""
from __future__ import annotations

import copy
from math import gcd
from typing import Any

from .schema import fail

CAPABILITY = "timing_memory"
CAPABILITIES = frozenset({CAPABILITY})
MAX_INT = 2**53 - 1
MAX_OFFSETS = 200
KEYS = {"offsets", "base", "motion"}


def _invalid(path: str, what: str) -> None:
    fail("invalid_timeline", f"{path}: {what}")


def _rational(value: Any, path: str) -> None:
    if type(value) is not dict or set(value) != {"num", "den"}:
        _invalid(path, "must be {num, den}")
    num, den = value["num"], value["den"]
    if type(num) is not int or type(den) is not int or not 1 <= den <= MAX_INT or abs(num) > MAX_INT:
        _invalid(path, "must be whole numbers within 2**53 - 1 with den >= 1")
    if num == 0:
        _invalid(path, "zero is no memory (leave it out)")
    if gcd(num, den) != 1:
        _invalid(path, "must be reduced")


def check(item: dict[str, Any], path: str, frames: Any, kind: str) -> None:
    """Validate ``item['sync']`` (called by schema._clip only when the key is present)."""
    from .schema import _retime  # the same retime rule as on the clip
    path += ".sync"
    value = item["sync"]
    if type(value) is not dict or set(value) != KEYS:
        _invalid(path, "must be {offsets, base, motion}")
    if kind == "cut":
        _invalid(path, "a nested cut keeps no timing memory")
    offsets = value["offsets"]
    if type(offsets) is not dict or len(offsets) > MAX_OFFSETS:
        _invalid(path + ".offsets", f"must be an object of at most {MAX_OFFSETS} refs")
    for ref, offset in offsets.items():
        if type(ref) is not str or not 1 <= len(ref) <= 4096:
            _invalid(path + ".offsets", "a ref is text of 1..4096 characters")
        _rational(offset, f"{path}.offsets[{ref[:80]!r}]")
    if value["base"] is not None:
        if frames is not None:
            _invalid(path + ".base", "only a still keeps a base time")
        _rational(value["base"], path + ".base")
    if value["motion"] is not None:
        if frames is not None:
            _invalid(path + ".motion", "only a still keeps the motion of its return")
        _retime(value["motion"], path + ".motion")
    if not offsets and value["base"] is None and value["motion"] is None:
        _invalid(path, "empty memory is no memory (leave it out)")


def uses_1_2(state: dict[str, Any]) -> bool:
    return any("sync" in item for timeline in state.get("timelines") or () for track in timeline.get("tracks") or ()
               for item in track.get("items") or ())


def settle(item: dict[str, Any], offsets: dict[str, Any], base: Any, motion: Any) -> None:
    """Write the clip's memory canonically: zero offsets and a zero base are left out; nothing left -> no field."""
    kept = {ref: off for ref, off in offsets.items() if off is not None and off["num"] != 0}
    base = None if base is None or base["num"] == 0 else base
    if kept or base is not None or motion is not None:
        item["sync"] = {"offsets": kept, "base": base, "motion": copy.deepcopy(motion)}
    else:
        item.pop("sync", None)


def without_timing_memory(state: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """An explicit copy of ``state`` without any timing memory (for an older reader), and how many clips lost it."""
    out = copy.deepcopy(state)
    removed = 0
    for timeline in out["timelines"]:
        for track in timeline["tracks"]:
            for item in track.get("items") or ():
                if item.pop("sync", None) is not None:
                    removed += 1
    return out, removed
