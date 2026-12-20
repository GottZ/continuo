"""Swap a clip to another source keeping its source time (the kernel; JS twin src/timeline/ops/timeline-retarget.js).

A clip shows source *time*. What an exchange keeps is the time of the first frame the cut shows of the clip:
``current.shown`` is that source frame as the caller reads it from speed_curve.source_map (for a forward clip its
in point, for a reversed clip the last frame it reads, in + used - 1). Swapping to the same footage at another rate,
or to another alternative of the same place, must show the same time first, so the new in point is worked out, never
copied as a frame number and never clamped:

* ``anchor`` t0 = the first shown frame in seconds minus the current alternative's offset (a still has no time in
  its in point; it carries the anchor as ``base``, and without one it starts at source time 0, its stored in point);
* the target's first shown frame is (t0 + its offset) * rate; that must be a whole frame, else ``entry_not_exact``
  names the in points below and above (no guessed rounding). Its in point is that frame, or for a reversed target
  (``target.reverse``) that frame - used + 1; it must fit the target's frames with the source frames the clip reads
  (``used``), else ``needs_entry`` gives the range of in points (a reversed clip near frame 0 can need a negative in
  point: it asks), or ``take_too_short`` when nothing fits;
* the artist may choose the in point (``confirm_in``); the answer then gives the offset of the first frame it shows
  to keep for that alternative, so the way back is exact (10 -> 2 -> 10);
* offsets are relative to the anchor, never absolute in points: a slip, trim or split made while another source
  plays moves the anchor, and every alternative follows it (an edit in between is kept, nothing stale returns).

Pure and total: one request in, one answer out ({status: ok|refused, ...}), no exception, the request untouched.
Rationals are {num, den} reduced with den > 0; every integer stays within 2**53 - 1 so the JS twin computes the
same answers exactly. Nothing here is stored or a verb yet: the caller (place select, swap_take) adopts it later.
"""
from __future__ import annotations

from fractions import Fraction
from math import gcd
from typing import Any

MAX_INT = 2**53 - 1
MAX_RATE = 2**31 - 1


class _Invalid(Exception):
    def __init__(self, field: str) -> None:
        super().__init__(field)
        self.field = field


def _int(value: Any, field: str, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= MAX_INT:
        raise _Invalid(field)
    return value


def _rational(value: Any, field: str, *, limit: int = MAX_INT, positive: bool = False) -> Fraction | None:
    if value is None and not positive:
        return None
    if type(value) is not dict or set(value) != {"num", "den"}:
        raise _Invalid(field)
    num, den = value["num"], value["den"]
    if type(num) is not int or type(den) is not int or not 1 <= den <= limit or abs(num) > limit or gcd(num, den) != 1:
        raise _Invalid(field)
    if positive and num < 1:
        raise _Invalid(field)
    return Fraction(num, den)


def _exact(value: Any, field: str, keys: set[str], optional: set[str] = frozenset()) -> dict[str, Any]:
    if type(value) is not dict or not keys <= set(value) <= keys | optional:
        raise _Invalid(field)
    return value


def _out(value: Fraction | None) -> dict[str, int] | None:
    if value is None:
        return None
    if abs(value.numerator) > MAX_INT or value.denominator > MAX_INT:
        raise _Invalid("result")
    return {"num": value.numerator, "den": value.denominator}


def _floor(value: Fraction) -> int:
    return value.numerator // value.denominator


def _answer(request: Any) -> dict[str, Any]:
    request = _exact(request, "request", {"current", "target"}, {"confirm_in"})
    current = _exact(request["current"], "current", {"shown", "rate", "offset", "base"})
    target = _exact(request["target"], "target", {"frames", "rate", "offset", "used", "reverse"})
    rate = None if current["rate"] is None else _rational(current["rate"], "current.rate", limit=MAX_RATE, positive=True)
    if rate is None:
        if current["shown"] is not None:
            raise _Invalid("current.shown")
    else:
        shown = _int(current["shown"], "current.shown")
    offset = _rational(current["offset"], "current.offset")
    base = _rational(current["base"], "current.base")
    if rate is not None and base is not None:
        raise _Invalid("current.base")
    if type(target["reverse"]) is not bool:
        raise _Invalid("target.reverse")
    target_rate = None if target["rate"] is None else _rational(target["rate"], "target.rate", limit=MAX_RATE, positive=True)
    target_offset = _rational(target["offset"], "target.offset")
    used = _int(target["used"], "target.used", 1)
    if target_rate is None:
        if target["frames"] is not None:
            raise _Invalid("target.frames")
    else:
        _int(target["frames"], "target.frames", 1)
    confirm = request.get("confirm_in")
    if "confirm_in" in request and (target_rate is None or type(confirm) is not int or not 0 <= confirm <= MAX_INT):
        raise _Invalid("confirm_in")

    anchor = (base if base is not None else Fraction(0)) if rate is None else Fraction(shown) / rate - (offset or 0)
    if target_rate is None:
        return {"status": "ok", "in": 0, "anchor": _out(anchor), "offset": _out(target_offset), "base": _out(anchor), "confirmed": False}
    frames = target["frames"]
    if frames < used:
        return {"status": "refused", "code": "take_too_short", "frames": frames, "needs": used}
    room = frames - used
    back = used - 1 if target["reverse"] else 0  # a reversed clip shows its last read frame first
    if confirm is not None:
        if confirm > room:
            return {"status": "refused", "code": "needs_entry", "min": 0, "max": room}
        chosen = Fraction(confirm + back) / target_rate - anchor
        return {"status": "ok", "in": confirm, "anchor": _out(anchor), "offset": _out(chosen), "base": None, "confirmed": True}
    first = (anchor + (target_offset or 0)) * target_rate
    if first.denominator != 1:
        below = _floor(first) - back
        return {"status": "refused", "code": "entry_not_exact", "below": below, "above": below + 1, "min": 0, "max": room}
    entry = first.numerator - back
    if entry < 0 or entry > room:
        return {"status": "refused", "code": "needs_entry", "min": 0, "max": room}
    return {"status": "ok", "in": entry, "anchor": _out(anchor), "offset": _out(target_offset), "base": None, "confirmed": False}


def retarget(request: Any) -> dict[str, Any]:
    """The target's in point for the current source time, or the refusal that says what to choose."""
    try:
        return _answer(request)
    except _Invalid as exc:
        return {"status": "refused", "code": "invalid_retarget", "field": exc.field}