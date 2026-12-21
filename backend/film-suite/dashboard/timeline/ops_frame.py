"""Per-clip framing in Cut (lane w46-d, issue #4; ``studio.timeline/1.1``).

Twin of ``desktop/film-suite/src/timeline/ops/timeline-frame.js``; the shared fixture suite
``tests/backend/fixtures/timeline/frame.json`` runs against both.

A V1 picture clip (take, picture or footage) may carry ``frame {fit?, zoom, x, y, move?}``:

- ``fit`` (fit | fill | stretch, optional) overrides the cut's ``format.fit`` for this clip only;
- ``zoom`` in permille of the fitted size (1000 = as fitted, 1000..8000);
- ``x``, ``y`` in permille of the frame, the picture's centre from the frame's centre (x right, y down,
  -1000..1000);
- ``move {zoom, x, y, ease linear|smooth}`` (optional) is the value on the clip's LAST frame; the
  clip's own ``zoom/x/y`` is the value on its first. A move always spans the whole clip, so trims,
  fit_to_beats and fit_to_fill keep it valid with no extra rule.

Values are integers so the document stays exact in both twins. A split (lane w47-p3, #8) keeps the
ORIGINAL move on both parts and records which of its frames each part shows: ``move.part {at, of}``
(``of`` the original move's frames, ``at`` the original index of the part's first frame); every frame of
both parts is then exactly the unsplit clip's (frame_math.values_at). A clip without ``part`` runs its move
over itself, exactly as before. A trim of a part's in edge moves ``at`` with it; editing zoom, position or
the move of a part rebases it (its own first and last frame become start and end, ``part`` is dropped), and
so does an edit that leaves the part reaching outside the original move. A frame that says nothing (no fit,
zoom 1000, x 0, y 0, no move) is removed, so a cut without framing stays byte-identical.

``set_frame {clip, fit? (null = the cut's fit), zoom?, x?, y?, move? {zoom?, x?, y?, ease?} | null}``
sets it; keys not given keep their value, a move's missing keys take the clip's start values and
``ease`` defaults to ``smooth``. A slow push-in: ``zoom 1000, move {zoom 1080}``.

Cut part 2 (lane l130-cut2; frame_math.py has the shape and the ranges): set_frame also takes ``rotate``,
``opacity``, ``crop {left?, top?, right?, bottom?} | null``, ``shake {amp, freq, seed} | null``, ``keys {name: [keys] |
null}`` (whole tracks), ``key {name, frame, value, ease?}`` (one key added or replaced; ease defaults to the replaced
key's, else smooth) and ``remove_key {name, frame}``. A key on zoom, x or y of a clip with a move turns the move into
the same keys first (frame_math.migrate, exact on every frame). A split gives the right part the keys moved by the
left part's length and continues the shake (frame_math.shift_keys); a trim of the in edge moves them the same way.
Neutral values (rotate 0, opacity 1000, crop 0, a shake of amp 0 without keys) are dropped, so a part-1 document
stays byte-identical.
"""
from __future__ import annotations

from typing import Any

from .schema import FITS, fail
from .frame_math import (FRAME_EASES, NEUTRAL, SHIFT_MAX, ZOOM_MAX, ZOOM_MIN, check_frame, part_fits,  # noqa: F401
                         part_span, rebase, value_at)  # (schema reads check_frame here)
from .frame_math import (CROP_EDGES, CROP_MAX, FRAME_KEYS, KEY_EASES, KEYABLE, OPACITY_MAX, ROTATE_MAX, SEED_MAX,
                         SHAKE_AMP_MAX, SHAKE_FREQ_MAX, SHAKE_FREQ_MIN, migrate, shift_keys)


def _o():
    from . import ops_core  # the kernel's helpers (ops.py imports this module)
    return ops_core


def _tidy(frame: dict[str, Any]) -> dict[str, Any] | None:
    """Drop a move that goes nowhere and part-2 values that say nothing; None for a frame that says nothing."""
    move = frame.get("move")
    if move is not None and all(move[key] == frame[key] for key in NEUTRAL):
        frame.pop("move")
    if frame.get("rotate") == 0:
        frame.pop("rotate")
    if frame.get("opacity") == OPACITY_MAX:
        frame.pop("opacity")
    if "crop" in frame and not any(frame["crop"].values()):
        frame.pop("crop")
    if not frame.get("keys", True):
        frame.pop("keys")
    if "shake" in frame and not frame["shake"]["amp"] and "shake_amp" not in (frame.get("keys") or {}):
        frame.pop("shake")
    if not any(key in frame for key in ("fit", "move", "rotate", "opacity", "crop", "shake", "keys")) \
            and all(frame[key] == value for key, value in NEUTRAL.items()):
        return None
    return frame


def split_frame(left: dict[str, Any], right: dict[str, Any], whole: int) -> None:
    """After a split (durations already set): both parts keep the original move; ``part`` names their frames of it."""
    frame = left.get("frame")
    if frame is None:
        return
    move = frame.get("move")
    if move is not None:
        at, of = part_span(move, 0, whole)
        left["frame"] = {**frame, "move": {**move, "part": {"at": at, "of": of}}}
        right["frame"] = {**frame, "move": {**move, "part": {"at": at + left["duration_frames"], "of": of}}}
    right["frame"] = shift_keys(right["frame"], left["duration_frames"])  # lane l130-cut2: keys and shake go on


def shift_part(item: dict[str, Any], applied: int) -> None:
    """The clip's in edge moved ``applied`` record frames later: its first frame is that much further into the move."""
    frame = item.get("frame")
    if frame is None or not applied:
        return
    part = (frame.get("move") or {}).get("part")
    if part is not None:
        part["at"] += applied
    item["frame"] = shift_keys(frame, applied)  # lane l130-cut2: keys and shake stay on their record frames


def fix_parts(timeline: dict[str, Any] | None) -> None:
    """After any verb: a part whose clip now reaches outside the original move is rebased onto the clip."""
    for track in (timeline or {}).get("tracks", ()):
        for item in track.get("items") or ():
            if item.get("type") == "clip" and not part_fits(item.get("frame"), item["duration_frames"]):
                tidy = _tidy(rebase(item["frame"], item["duration_frames"]))
                if tidy is None:
                    item.pop("frame")
                else:
                    item["frame"] = tidy


def _shift(value: Any, name: str) -> int:
    return _o()._int(value, name, -SHIFT_MAX, SHIFT_MAX)


def op_set_frame(state, args, ctx):
    o = _o()
    o._args(args, ("clip",), SETTABLE)
    if not any(key in args for key in SETTABLE):
        o._bad("set_frame takes " + ", ".join(SETTABLE[:-1]) + " and/or " + SETTABLE[-1])
    timeline = o._timeline(state, args)
    track, _index, item = o._picture(timeline, args["clip"])
    if track["role"] != "storyline":
        fail("not_framable", f"{item['id']} is on {track['id']}; framing is for picture clips on V1")
    if item["source"]["kind"] == "cut":
        fail("not_framable", f"{item['id']} is a nested cut; it keeps the framing of its own clips")
    o._unlocked(track)
    frame = dict(item.get("frame") or NEUTRAL)
    if any(key in args for key in ("zoom", "x", "y", "move")):  # lane w47-p3: a part of a split move becomes its own move
        frame = dict(rebase(frame, item["duration_frames"]))
    if "fit" in args:
        if args["fit"] is None:
            frame.pop("fit", None)
        elif type(args["fit"]) is not str or args["fit"] not in FITS:
            o._bad("fit must be " + " | ".join(FITS) + " or null")
        else:
            frame["fit"] = args["fit"]
    if "zoom" in args:
        frame["zoom"] = o._int(args["zoom"], "zoom", ZOOM_MIN, ZOOM_MAX)
    for key in ("x", "y"):
        if key in args:
            frame[key] = _shift(args[key], key)
    if "move" in args:
        move = args["move"]
        if move is None:
            frame.pop("move", None)
        else:
            if type(move) is not dict or set(move) - {"zoom", "x", "y", "ease"}:
                o._bad("move must be {zoom?, x?, y?, ease?} or null")
            old = frame.get("move") or {}
            ease = move.get("ease", old.get("ease", "smooth"))
            if type(ease) is not str or ease not in FRAME_EASES:
                o._bad("move.ease must be " + " | ".join(FRAME_EASES))
            frame["move"] = {
                "zoom": o._int(move.get("zoom", old.get("zoom", frame["zoom"])), "move.zoom", ZOOM_MIN, ZOOM_MAX),
                "x": _shift(move.get("x", old.get("x", frame["x"])), "move.x"),
                "y": _shift(move.get("y", old.get("y", frame["y"])), "move.y"),
                "ease": ease,
            }
    frame = _part2(o, frame, args, item)
    tidy = _tidy({key: frame[key] for key in FRAME_KEYS if key in frame})
    if tidy is not None:
        why = check_frame(tidy, f"{item['id']}.frame", item["duration_frames"])
        if why:
            o._bad(why)
    if tidy is None:
        item.pop("frame", None)
    else:
        item["frame"] = tidy
    return {"op": "set_frame", "clip": item["id"], "frame": None if tidy is None else dict(tidy)}


SETTABLE = ("fit", "zoom", "x", "y", "move", "rotate", "opacity", "crop", "shake", "keys", "key", "remove_key")
_KEY_NAMES = " | ".join(KEYABLE)


def _unit(o, value: Any, name: str, low: int, high: int, unit: str) -> int:
    if type(value) is not int or not low <= value <= high:
        o._bad(f"{name} must be an integer in {low}..{high} ({unit})")
    return value


def _key_track_check(o, name: Any, where: str) -> str:
    if type(name) is not str or name not in KEYABLE:
        o._bad(f"{where} must be one of {_KEY_NAMES}")
    return name


def _part2(o, frame: dict[str, Any], args: dict[str, Any], item: dict[str, Any]) -> dict[str, Any]:
    """Lane l130-cut2: rotate, opacity, crop, shake, whole key tracks, one key and its removal."""
    ident = item["id"]
    keyed = frame.get("keys") or {}
    for name in ("zoom", "x", "y"):
        if name in args and name in keyed:
            o._bad(f"{ident} has keys on {name}; its value on each frame comes from them")
    if args.get("move") is not None and any(name in keyed for name in ("zoom", "x", "y")):
        o._bad(f"{ident} has keys on zoom, x or y, and a move cannot join them")
    if "rotate" in args:
        frame["rotate"] = _unit(o, args["rotate"], "rotate", -ROTATE_MAX, ROTATE_MAX, "hundredths of a degree")
    if "opacity" in args:
        frame["opacity"] = _unit(o, args["opacity"], "opacity", 0, OPACITY_MAX, "permille")
    if "crop" in args:
        crop = args["crop"]
        if crop is None:
            frame.pop("crop", None)
        else:
            if type(crop) is not dict or not crop or set(crop) - set(CROP_EDGES):
                o._bad("crop holds left, top, right and/or bottom (pixels 0..8192) or null")
            old = frame.get("crop") or {edge: 0 for edge in CROP_EDGES}
            frame["crop"] = {edge: _unit(o, crop.get(edge, old[edge]), f"crop.{edge}", 0, CROP_MAX, "pixels") for edge in CROP_EDGES}
    if "shake" in args:
        shake = args["shake"]
        if shake is None:
            frame.pop("shake", None)
        else:
            old = frame.get("shake") or {}
            if type(shake) is not dict or set(shake) - {"amp", "freq", "seed"} or not {"amp", "freq", "seed"} <= set(old) | set(shake):
                o._bad("shake holds amp, freq, seed (pixels 0..500, hundredths of a hertz 1..3000, 0..2147483647) or null")
            new = {"amp": _unit(o, shake.get("amp", old.get("amp")), "shake.amp", 0, SHAKE_AMP_MAX, "pixels"),
                   "freq": _unit(o, shake.get("freq", old.get("freq")), "shake.freq", SHAKE_FREQ_MIN, SHAKE_FREQ_MAX, "hundredths of a hertz"),
                   "seed": _unit(o, shake.get("seed", old.get("seed")), "shake.seed", 0, SEED_MAX, "a whole number")}
            if old.get("at"):
                new["at"] = old["at"]
            frame["shake"] = new
    touched = [name for name in ("keys", "key", "remove_key") if name in args]
    if not touched:
        return frame
    names: set[str] = set()
    if "keys" in args:
        if type(args["keys"]) is not dict or not args["keys"]:
            o._bad("keys holds one key list (or null) per value: " + _KEY_NAMES)
        names |= {_key_track_check(o, name, "keys names") for name in args["keys"]}
    for name in ("key", "remove_key"):
        if name in args:
            spec = args[name]
            want = {"name", "frame", "value"} if name == "key" else {"name", "frame"}
            extra = {"ease"} if name == "key" else set()
            if type(spec) is not dict or not want <= set(spec) or set(spec) - want - extra:
                o._bad(f"{name} holds " + ("name, frame, value and optionally ease" if name == "key" else "name and frame"))
            names.add(_key_track_check(o, spec["name"], f"{name}.name"))
    if names & {"zoom", "x", "y"} and frame.get("move") is not None:
        frame = dict(migrate(frame, item["duration_frames"]))  # the move becomes the same keys, exact on every frame
    keys = {name: [dict(k) for k in track] for name, track in (frame.get("keys") or {}).items()}
    if "keys" in args:
        for name, track in args["keys"].items():
            if track is None:
                keys.pop(name, None)
            else:
                keys[name] = track
    if "key" in args:
        spec = args["key"]
        low, high, unit = KEYABLE[spec["name"]]
        at = _unit(o, spec["frame"], "key.frame", -2 ** 40, 2 ** 40, "record frames from the clip's first frame")
        value = _unit(o, spec["value"], f"key.value of {spec['name']}", low, high, unit)
        track = keys.setdefault(spec["name"], [])
        same = next((k for k in track if k["frame"] == at), None)
        ease = spec.get("ease", same["ease"] if same else "smooth")
        if type(ease) is not str or ease not in KEY_EASES:
            o._bad("key.ease must be " + " | ".join(KEY_EASES))
        track[:] = sorted([k for k in track if k["frame"] != at] + [{"frame": at, "value": value, "ease": ease}], key=lambda k: k["frame"])
    if "remove_key" in args:
        spec = args["remove_key"]
        track = keys.get(spec["name"]) or []
        if not any(k["frame"] == spec["frame"] for k in track):
            o._bad(f"{ident} has no {spec['name']} key on frame {spec['frame']}")
        track = [k for k in track if k["frame"] != spec["frame"]]
        if track:
            keys[spec["name"]] = track
        else:
            keys.pop(spec["name"])
    frame["keys"] = {name: keys[name] for name in KEYABLE if name in keys}
    return frame


FRAME_OPS = {"set_frame": op_set_frame}
