"""A picture clip's own framing in the film (lane w46-d, issue #4): fit, zoom, position and one move.

The clip's ``frame {fit?, zoom, x, y, move?}`` (timeline/ops_frame.py) becomes one ffmpeg chain:

1. ``pre``: the source is scaled to its fitted size at the sequence format (fit = inside the frame,
   fill = covering it, stretch = the frame exactly), centred on a canvas that holds both the frame and the
   fitted picture, with a black border of ``BORDER`` pixels;
2. ``post``: ffmpeg ``perspective`` (sense destination, evaluated per frame) sends the canvas's corners to
   the canvas scaled by the zoom about its centre and shifted by x/y, so the picture moves by fractions of
   a pixel (no stepping); outside the picture the black border is repeated; then the frame is cut from
   the canvas's centre.

Record frame ``k`` of the clip (counted over the clip's whole length, ``offset`` included, see PlanClip)
shows the move's share ``progress(ease, k, duration)``: frames before the first or after the last hold.
A split clip's ``move.part {at, of}`` (lane w47-p3) is read by model._clip as offset ``at`` into a move of ``of``
frames, so each part draws exactly the frames of the original move it shows.
A frame with zoom 1000, x 0, y 0 and no move is only a fit, rendered by the cut's own fit chain with the
clip's fit, exactly as a cut-wide fit renders it; a clip without ``frame`` is not touched at all.

Cut part 2 (lane l130-cut2): a frame with rotate, crop, opacity, shake or keys (frame_math.py) gets ``part2_chain``
in place of ``post``, drawn per record frame from the same numbers as frame_math.transform_at:

1. crop: one black box per cut edge laid over the canvas (``overlay`` at yuv444, so odd pixels stay exact), its
   position an expression of the frame (keys) or a constant;
2. ``perspective`` sends the canvas corners to ``centre + (x, y) + shake + zoom * R(rotate) * corner``: zoom, x, y
   from keys or the part-1 move, rotate clockwise about the picture's centre, the shake's three sines per axis with
   the seed's phases inlined;
3. the frame is cut from the canvas's centre, then ``eq`` scales the picture towards black by the opacity
   (luma ``16 + (Y - 16) * a``, chroma towards neutral).

The frame index of a key is the clip's own record frame: ``in - 1`` (perspective) or ``round(t * rate)`` (overlay, eq) plus the
piece's offset into the clip (a range, a nested piece, a transition handle), minus a split move's ``part.at``.
A part-1 frame never takes this path, so its chain stays byte for byte what it was.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any, Mapping

# Also loaded by path without the dashboard package.
_lazy_module_spec = importlib.util.spec_from_file_location(
    "film_suite_lazy_module", Path(__file__).resolve().parents[1] / "lazy_module.py"
)
_lazy_module = importlib.util.module_from_spec(_lazy_module_spec)
_lazy_module_spec.loader.exec_module(_lazy_module)

BORDER = 4
_RANGE = "out_range=tv"


def frame_math():
    """dashboard/timeline/frame_math.py, the one place of the move's numbers (loaded by path, like speed_curve)."""
    name = "film_suite_frame_math"
    path = Path(__file__).resolve().parents[1] / "timeline" / "frame_math.py"
    return _lazy_module.load(importlib.util.spec_from_file_location(name, path))


def read_frame(raw: Any, item_id: str, invalid) -> dict[str, Any] | None:
    """The clip's frame from the document (None when absent); ``invalid(message)`` builds the refusal."""
    if raw is None:
        return None
    why = frame_math().check_frame(raw, f"{item_id}.frame")
    if why:
        raise invalid(why[:1].upper() + why[1:] + ".")
    return dict(raw)


def moves1(frame: Mapping[str, Any] | None) -> bool:
    """True when a part-1 frame moves: zoom, position or a move (what part 1's interchange notes name)."""
    if not frame:
        return False
    return frame.get("move") is not None or (frame["zoom"], frame["x"], frame["y"]) != (1000, 0, 0)


def part2(frame: Mapping[str, Any] | None) -> bool:
    """True when the frame carries a Cut part 2 value: rotate, crop, opacity, shake or keys (lane l130-cut2)."""
    return bool(frame) and any(key in frame for key in ("rotate", "crop", "opacity", "shake", "keys"))


def moves(frame: Mapping[str, Any] | None) -> bool:
    """True when the frame needs the per-frame chain (zoom, position, a move or a part-2 value), not only a fit."""
    return moves1(frame) or part2(frame)


def fitted_size(width: int, height: int, src_w: int, src_h: int, fit: str) -> tuple[int, int]:
    """The picture's size at the sequence format (even pixels, as the cut-wide fit scales it)."""
    if fit == "stretch":
        return width, height
    if fit == "fill":
        scale_w, scale_h = width * src_h, height * src_w  # compare width/src_w with height/src_h exactly
        if scale_w >= scale_h:
            w, h = width, -(-src_h * width // src_w)
        else:
            w, h = -(-src_w * height // src_h), height
    else:
        if width * src_h <= height * src_w:
            w, h = width, src_h * width // src_w
        else:
            w, h = src_w * height // src_h, height
    return w + (w % 2), h + (h % 2)


def canvas(width: int, height: int, fitted: tuple[int, int]) -> tuple[int, int]:
    """Canvas holding the frame and the fitted picture, plus the black border on every side."""
    return max(width, fitted[0]) + 2 * BORDER, max(height, fitted[1]) + 2 * BORDER


def pre_chain(width: int, height: int, src_w: int, src_h: int, fit: str) -> tuple[str, tuple[int, int]]:
    """Scale to the fitted size and centre on the bordered canvas; returns the chain and the canvas size."""
    fw, fh = fitted_size(width, height, src_w, src_h, fit)
    cw, ch = canvas(width, height, (fw, fh))
    chain = (f"scale={fw}:{fh}:flags=lanczos:{_RANGE},setsar=1,"
             f"pad={cw}:{ch}:{(cw - fw) // 2}:{(ch - fh) // 2}:color=black")
    return chain, (cw, ch)


def _num(value: Any) -> str:
    text = f"{float(value):.9f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def post_chain(width: int, height: int, size: tuple[int, int], frame: Mapping[str, Any], offset: int, duration: int) -> str:
    """Per-frame zoom and shift on the canvas, then the frame cut from its centre (record frame k = offset + in - 1)."""
    cw, ch = size
    move = frame.get("move")
    z0, x0, y0 = frame["zoom"] / 1000, frame["x"] * width / 1000, frame["y"] * height / 1000
    if move is None or duration <= 1:
        z, ox, oy = _num(z0), _num(x0), _num(y0)
        evaluate = "init"
    else:
        z1, x1, y1 = move["zoom"] / 1000, move["x"] * width / 1000, move["y"] * height / 1000
        t = f"clip((in-1+{offset})/{duration - 1}\\,0\\,1)"  # perspective counts in from 1 (measured, ffmpeg 7.1.1)
        p = f"({t}*{t}*(3-2*{t}))" if move["ease"] == "smooth" else f"({t})"
        z = f"({_num(z0)}+{_num(z1 - z0)}*{p})"
        ox = f"({_num(x0)}+{_num(x1 - x0)}*{p})"
        oy = f"({_num(y0)}+{_num(y1 - y0)}*{p})"
        evaluate = "frame"
    left, right = f"{cw / 2:g}+{ox}-{cw / 2:g}*{z}", f"{cw / 2:g}+{ox}+{cw / 2:g}*{z}"
    top, bottom = f"{ch / 2:g}+{oy}-{ch / 2:g}*{z}", f"{ch / 2:g}+{oy}+{ch / 2:g}*{z}"
    corners = {"x0": left, "y0": top, "x1": right, "y1": top, "x2": left, "y2": bottom, "x3": right, "y3": bottom}
    spec = ":".join(f"{key}='{value}'" for key, value in corners.items())
    return (f"perspective={spec}:sense=destination:eval={evaluate}:interpolation=cubic,"
            f"crop={width}:{height}:{(cw - width) // 2}:{(ch - height) // 2},setsar=1,format=yuv420p")


def clip_fit(frame: Mapping[str, Any] | None, plan_fit: str) -> str:
    return (frame or {}).get("fit") or plan_fit


def chain_for(width: int, height: int, src_w: int, src_h: int, frame: Mapping[str, Any], plan_fit: str,
              offset: int, duration: int, rate: Any = 24) -> str:
    """The whole per-clip chain (pre + post) for a clip that moves()."""
    fit = clip_fit(frame, plan_fit)
    pre, size = pre_chain(width, height, src_w, src_h, fit)
    if part2(frame):
        return f"{pre},{part2_chain(width, height, size, fitted_size(width, height, src_w, src_h, fit), frame, offset, duration, rate)}"
    return f"{pre},{post_chain(width, height, size, frame, offset, duration)}"


# --- Cut part 2 (lane l130-cut2) ------------------------------------------------------------------------------------

def key_offset(frame: Mapping[str, Any], offset: int) -> int:
    """The clip's own record frame of a piece's first frame: the piece offset minus a split move's part.at."""
    part = (frame.get("move") or {}).get("part")
    return offset - (part["at"] if part else 0)


def track_expr(track: list[Mapping[str, Any]], k: str) -> str:
    """A key track as an ffmpeg expression of the frame index ``k`` (frame_math.key_value, commas escaped)."""
    first = track[0]
    out = _num(track[-1]["value"])
    for a, b in reversed(list(zip(track, track[1:]))):
        t = f"(({k})-({a['frame']}))/{b['frame'] - a['frame']}"
        delta = b["value"] - a["value"]
        if a["ease"] == "hold" or not delta:
            seg = _num(a["value"])
        elif a["ease"] == "smooth":
            seg = f"({a['value']}+{delta}*{t}*{t}*(3-2*{t}))"
        else:
            seg = f"({a['value']}+{delta}*{t})"
        out = f"if(lt({k}\\,{b['frame']})\\,{seg}\\,{out})"
    return f"if(lte({k}\\,{first['frame']})\\,{_num(first['value'])}\\,{out})"


def _value(frame: Mapping[str, Any], name: str, k: str, static: Any) -> str:
    keys = frame.get("keys") or {}
    return f"({track_expr(keys[name], k)})" if name in keys else _num(static)


def _pz(frame: Mapping[str, Any], name: str, k_move: str, k_keys: str, offset: int, duration: int) -> str:
    """zoom, x or y (permille) on the frame: keys, the part-1 move (frame_math.progress) or the static value."""
    keys = frame.get("keys") or {}
    if name in keys:
        return f"({track_expr(keys[name], k_keys)})"
    move = frame.get("move")
    if move is None or duration <= 1 or move[name] == frame[name]:
        return _num(frame[name])
    t = f"clip(({k_move})/{duration - 1}\\,0\\,1)"
    p = f"({t}*{t}*(3-2*{t}))" if move["ease"] == "smooth" else f"({t})"
    return f"({frame[name]}+{move[name] - frame[name]}*{p})"


def _shake(frame: Mapping[str, Any], axis: int, k: str, rate: Any) -> str:
    """The shake's pixels on one axis (frame_math.shake_offset), as an expression of ``k``."""
    from fractions import Fraction
    shake = frame.get("shake")
    fm = frame_math()
    if shake is None:
        return "0"
    amp = _value(frame, "shake_amp", k, shake["amp"])
    if amp == "0":
        return "0"
    r = Fraction(rate) if not isinstance(rate, Fraction) else rate
    t = f"((({k})+{shake.get('at', 0)})*{_num(Fraction(r.denominator, r.numerator))})"
    phases = fm._phases(shake["seed"])
    f = shake["freq"] / 100
    terms = "+".join(f"{w!r}*sin({2 * 3.141592653589793 * f * m!r}*{t}+{phases[3 * axis + i]!r})"
                     for i, (w, m) in enumerate(fm.SHAKE_PARTS))
    return f"({amp}*({terms}))"


def part2_chain(width: int, height: int, size: tuple[int, int], fitted: tuple[int, int], frame: Mapping[str, Any],
                offset: int, duration: int, rate: Any = 24) -> str:
    """Crop boxes, perspective (zoom, position, rotation, shake), the frame's cut and the opacity, per record frame."""
    from fractions import Fraction
    cw, ch = size
    fw, fh = fitted
    left, top = (cw - fw) // 2, (ch - fh) // 2
    ko = key_offset(frame, offset)
    kp_move, kp_keys = f"in-1+{offset}", f"in-1+{ko}"  # perspective counts in from 1 (measured, ffmpeg 7.1.1 and 9.0.1)
    # overlay and eq read the frame from its time (overlay's n counted from 1 here, measured on ffmpeg 7.1.1; time is
    # also what survives a graph re-initialisation, CUT-207): frame = round(t * rate)
    kn = f"round(t*{Fraction(rate).numerator}/{Fraction(rate).denominator})+{ko}"
    r = Fraction(rate)
    rate_text = f"{r.numerator}/{r.denominator}"
    crop = frame.get("crop") or {}
    keys = frame.get("keys") or {}
    parts, label = [], "cut2p0"
    boxes = []
    for edge in ("left", "top", "right", "bottom"):
        if not crop.get(edge) and f"crop_{edge}" not in keys:
            continue
        v = _value(frame, f"crop_{edge}", kn, crop.get(edge, 0))
        pos = {"left": (f"{left}+{v}-{cw}", "0"), "right": (f"{left + fw}-{v}", "0"),
               "top": ("0", f"{top}+{v}-{ch}"), "bottom": ("0", f"{top + fh}-{v}")}[edge]
        boxes.append(tuple(f"floor({expr}+0.5)" for expr in pos))
    chain = ""
    if boxes:
        chain = f"format=yuv444p[{label}]"
        for index, (x, y) in enumerate(boxes):
            box, nxt = f"cut2b{index}", f"cut2p{index + 1}"
            chain += (f";color=c=black:s={cw}x{ch}:r={rate_text},format=yuv444p[{box}];"
                      f"[{label}][{box}]overlay=x='{x}':y='{y}':eval=frame:format=yuv444:shortest=1[{nxt}]")
            label = nxt
        chain += f";[{label}]"
    zoom = _pz(frame, "zoom", kp_move, kp_keys, offset, duration)
    ox = _pz(frame, "x", kp_move, kp_keys, offset, duration)
    oy = _pz(frame, "y", kp_move, kp_keys, offset, duration)
    rotate = _value(frame, "rotate", kp_keys, frame.get("rotate", 0))
    sx, sy = _shake(frame, 0, kp_keys, r), _shake(frame, 1, kp_keys, r)
    head = (f"st(0\\,{zoom}/1000);st(1\\,{rotate}*{_num(3.141592653589793 / 18000)});"
            f"st(2\\,{_num((cw - 1) / 2)}+{ox}*{_num(width / 1000)}+{sx});st(3\\,{_num((ch - 1) / 2)}+{oy}*{_num(height / 1000)}+{sy});")
    # perspective maps pixel INDEX coordinates (its identity sends the corners 0 and W to 0 and W), so the picture's
    # centre is ((cw - 1) / 2, (ch - 1) / 2) and the corners lie half a pixel further on the right and bottom
    # (measured: a quarter turn about cw / 2 put the mark one pixel off, ffmpeg 7.1.1).
    corners = {}
    lo_x, hi_x, lo_y, hi_y = -(cw - 1) / 2, (cw + 1) / 2, -(ch - 1) / 2, (ch + 1) / 2
    for index, (px, py) in enumerate(((lo_x, lo_y), (hi_x, lo_y), (lo_x, hi_y), (hi_x, hi_y))):
        corners[f"x{index}"] = f"{head}ld(2)+ld(0)*({_num(px)}*cos(ld(1))-({_num(py)})*sin(ld(1)))"
        corners[f"y{index}"] = f"{head}ld(3)+ld(0)*({_num(px)}*sin(ld(1))+({_num(py)})*cos(ld(1)))"
    spec = ":".join(f"{key}='{value}'" for key, value in corners.items())
    chain += (f"perspective={spec}:sense=destination:eval=frame:interpolation=cubic,"
              f"crop={width}:{height}:{(cw - width) // 2}:{(ch - height) // 2},setsar=1,format=yuv420p")
    if "opacity" in frame or "opacity" in keys:
        a = f"({_value(frame, 'opacity', kn, frame.get('opacity', 1000))}/1000)"
        # eq: Y' = (Y - 128) * contrast + 128 + 256 * brightness; contrast a and brightness -112 (1 - a) / 256 give
        # 16 + (Y - 16) * a (black stays black, measured on ffmpeg 7.1.1 and 9.0.1); saturation a pulls chroma to neutral.
        evaluate = "frame" if "opacity" in keys else "init"
        chain += f",eq=contrast='{a}':brightness='-0.4375*(1-{a})':saturation='{a}':eval={evaluate},format=yuv420p"
    return chain


def post_any(width: int, height: int, size: tuple[int, int], fitted: tuple[int, int], frame: Mapping[str, Any],
             offset: int, duration: int, rate: Any = 24) -> str:
    """The per-frame chain after pre_chain: part 2's when the frame has a part-2 value, else part 1's (unchanged)."""
    if part2(frame):
        return part2_chain(width, height, size, fitted, frame, offset, duration, rate)
    return post_chain(width, height, size, frame, offset, duration)
