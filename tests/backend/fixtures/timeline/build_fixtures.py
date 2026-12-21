"""Write the shared timeline fixture suite (run once after a deliberate algebra change).

    python tests/backend/fixtures/timeline/build_fixtures.py

Each case is ``before`` + ``ops`` -> ``after`` (+ per-op ``results``), or a refusal
``error: {code, op_index}``. ``after`` is computed by the Python algebra, so it is
not evidence on its own: every case also carries hand-written ``expect`` spot values
(worked out from the clip numbers below, not from the code) that both runners assert,
and the JS twin must reproduce ``after`` byte for byte. A changed ``after`` therefore
shows in review as a fixture diff and is caught by the spot values.

Media used throughout (24/1): t1 121 f, t2 361 f, t3 121 f, t4 361 f, t5 200 f.
"""
from __future__ import annotations

import copy
import json
import sys
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[3] / "backend" / "film-suite" / "dashboard"))

from timeline import document, ops, schema  # noqa: E402

MAP_ID = "a" * 64
TRACK_SHA = "b" * 64


def info(frames):
    return {"frames": frames, "width": 1280, "height": 704, "has_audio": frames is not None}


def clip(ident, ref, frames, source_in, duration, *, kind="take", slot=None, start=None, attach=None):
    source = {"kind": kind, "ref": ref}
    if slot:
        source["slot"] = slot
    item = {
        "id": ident, "type": "clip", "duration_frames": duration, "source": source,
        "source_in_frame": source_in, "source_rate": {"num": 24, "den": 1}, "media_info": info(frames),
        "audio": "off", "enabled": True, "label": "", "note": "", "anchors": {"in": None, "out": None},
    }
    if start is not None:
        item["record_start_frame"] = start
    if attach is not None:
        item["attach"] = attach
    return item


def marker(ident, frame, attach_clip=None, name=""):
    m = {"id": ident, "frame": frame, "duration_frames": 0, "name": name, "note": "", "kind": "note",
         "color": "", "shot_id": None, "by": "artist"}
    if attach_clip:
        m["attach_clip"] = attach_clip
    return m


def base():
    """c1 0-96 | c2 96-216 | c3 216-288 | c4 288-438 | c5 (still) 438-486 on V1.
    V2: o1 120-168 attached to c2 (+24), o2 300-324 free. m1 at 96 on c2, m2 at 300 free."""
    state = schema.default_state()
    timeline = state["timelines"][0]
    timeline["tracks"][0]["items"] = [
        clip("c1", "t1", 121, 1, 96),
        clip("c2", "t2", 361, 40, 120),
        clip("c3", "t3", 121, 1, 72, slot="s1"),
        clip("c4", "t4", 361, 100, 150),
        clip("c5", "imgjob_" + "1" * 32, None, 0, 48, kind="picture"),
    ]
    timeline["tracks"][1]["items"] = [
        clip("o1", "t3", 121, 10, 48, start=120, attach={"clip": "c2", "offset_frames": 24}),
        clip("o2", "t1", 121, 0, 24, start=300),
    ]
    timeline["markers"] = [marker("m1", 96, "c2", "Shot 2"), marker("m2", 300)]
    state["slots"] = [{"id": "s1", "name": "Shot 3", "shot_id": None, "takes": ["t3"], "selected": "t3"}]
    schema.validate_state(state)
    return state


def music_map(bpm=112, seconds=40):
    """A studio.music-map/1 subset: beats every 60/bpm s, a downbeat every 4 beats."""
    beat = Fraction(60, bpm)
    beats, downbeats = [], []
    i = 0
    while beat * i < seconds:
        t = float(beat * i)
        beats.append({"event_id": f"beat.{i + 1:06d}", "time_seconds": t})
        if i % 4 == 0:
            downbeats.append({"event_id": f"downbeat.{i // 4 + 1:06d}", "time_seconds": t})
        i += 1
    sections = [{"section_id": "section.intro", "start_seconds": 0, "end_seconds": float(beat * 32), "label": "Intro"},
                {"section_id": "section.verse", "start_seconds": float(beat * 32), "end_seconds": seconds, "label": "Verse"}]
    return {"schema": "studio.music-map/1", "map_id": MAP_ID, "track_sha256": TRACK_SHA,
            "beats": beats, "downbeats": downbeats, "sections": sections}


PLACE_MUSIC = {"op": "place_music", "track_sha256": TRACK_SHA, "map_id": MAP_ID, "duration_frames": 960}


def new_take(ref, frames, duration=None, source_in=0):
    spec = {"source": {"kind": "take", "ref": ref}, "media_info": info(frames), "source_in_frame": source_in}
    if duration is not None:
        spec["duration_frames"] = duration
    return spec


def run(name, before, op_list, expect=(), steps=False):
    state = copy.deepcopy(before)
    results, each = [], []
    for op in op_list:
        state, result = ops.apply_op(state, op)
        results.append(result)
        each.append(copy.deepcopy(state))
    case = {"name": name, "before": before, "ops": op_list, "after": state, "results": results,
            "summary": document.summarize(before, state), "expect": list(expect)}
    if steps:
        case["after_each"] = each
    return case


def refuse(name, before, op_list, code, op_index):
    try:
        ops.apply_ops(before, op_list)
    except schema.TimelineError as exc:
        assert exc.code == code, (name, exc.code, str(exc))
        assert getattr(exc, "op_index", None) == op_index, (name, exc.op_index)
        return {"name": name, "before": before, "ops": op_list, "error": {"code": code, "op_index": op_index}}
    raise AssertionError(f"{name}: expected {code}")


def invalid(name, state, code):
    try:
        schema.validate_state(state)
    except schema.TimelineError as exc:
        assert exc.code == code, (name, exc.code, str(exc))
        return {"name": name, "state": state, "error": {"code": code}}
    raise AssertionError(f"{name}: expected {code}")


# expect rows: [item_id, field, value]; item_id "@total" is the storyline length,
# "@start:<id>" a record start, "@marker:<id>" a marker frame, "@result:<i>:<key>" a result field.

def suites():
    b = base()
    out = {}
    out["ripple"] = [
        run("trim out +5 ripples later clips, attached overlay and marker", b, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 5}],
            [["c1", "duration_frames", 101], ["@start:c2", None, 101], ["@start:o1", None, 125], ["@start:o2", None, 300],
             ["@marker:m1", None, 101], ["@marker:m2", None, 300], ["@total", None, 491]]),
        run("trim in +10 shortens the head, source follows, storyline closes", b, [{"op": "trim", "clip": "c2", "edge": "in", "delta": 10}],
            [["c2", "source_in_frame", 50], ["c2", "duration_frames", 110], ["@start:c3", None, 206], ["@start:o1", None, 120], ["@total", None, 476]]),
        run("trim in -100 clamps to the 40 head frames", b, [{"op": "trim", "clip": "c2", "edge": "in", "delta": -100}],
            [["@result:0:applied", None, -40], ["c2", "source_in_frame", 0], ["c2", "duration_frames", 160]]),
        run("trim out +500 clamps to the media tail (121-1-96 = 24)", b, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 500}],
            [["@result:0:applied", None, 24], ["c1", "duration_frames", 120]]),
        run("trim out -500 keeps one frame", b, [{"op": "trim", "clip": "c1", "edge": "out", "delta": -500}],
            [["@result:0:applied", None, -95], ["c1", "duration_frames", 1]]),
        run("ripple delete closes the gap; attachments to the deleted clip are released in place", b, [{"op": "delete", "clips": ["c2"]}],
            [["@start:c3", None, 96], ["@start:o1", None, 120], ["o1", "attach", None], ["@marker:m1", None, 96], ["@total", None, 366]]),
        run("lift on the storyline leaves an explicit gap", b, [{"op": "delete", "clips": ["c2"], "ripple": False}],
            [["g1", "duration_frames", 120], ["@start:c3", None, 216], ["@total", None, 486]]),
        run("two adjacent lifts merge into one gap", b, [{"op": "delete", "clips": ["c2", "c3"], "ripple": False}],
            [["g1", "duration_frames", 192], ["@start:c4", None, 288]]),
        run("overlay delete is a lift", b, [{"op": "delete", "clips": ["o2"]}], [["@total", None, 486]]),
    ]
    out["roll"] = [
        run("roll -10 moves the cut, length conserved", b, [{"op": "roll", "left": "c1", "right": "c2", "delta": -10}],
            [["c1", "duration_frames", 86], ["c2", "source_in_frame", 30], ["c2", "duration_frames", 130], ["@total", None, 486],
             ["@start:c3", None, 216], ["@start:o1", None, 110]]),
        run("roll -200 clamps to the right clip's 40 head frames", b, [{"op": "roll", "left": "c1", "delta": -200}],
            [["@result:0:applied", None, -40], ["c1", "duration_frames", 56], ["c2", "source_in_frame", 0], ["@total", None, 486]]),
        run("roll +100 clamps to the left clip's 24 tail frames", b, [{"op": "roll", "left": "c1", "delta": 100}],
            [["@result:0:applied", None, 24], ["c1", "duration_frames", 120], ["c2", "duration_frames", 96], ["c2", "source_in_frame", 64], ["@total", None, 486]]),
        run("roll into a still is bounded by one frame only", b, [{"op": "roll", "left": "c4", "delta": -1000}],
            [["@result:0:applied", None, -149], ["c4", "duration_frames", 1], ["c5", "duration_frames", 197], ["c5", "source_in_frame", 0], ["@total", None, 486]]),
        refuse("roll needs the named right neighbour", b, [{"op": "roll", "left": "c1", "right": "c3", "delta": 1}], "not_adjacent", 0),
        refuse("roll on V2 needs touching clips", b, [{"op": "roll", "left": "o1", "delta": 1}], "not_adjacent", 0),
    ]
    out["slip"] = [
        run("slip +500 clamps to the last legal in (361-120 = 241)", b, [{"op": "slip", "clip": "c2", "delta": 500}],
            [["@result:0:applied", None, 201], ["c2", "source_in_frame", 241], ["c2", "duration_frames", 120], ["@total", None, 486]]),
        run("slip -1000 clamps to frame 0", b, [{"op": "slip", "clip": "c2", "delta": -1000}],
            [["@result:0:applied", None, -40], ["c2", "source_in_frame", 0]]),
        run("slip on a still changes nothing", b, [{"op": "slip", "clip": "c5", "delta": 5}],
            [["@result:0:applied", None, 0], ["c5", "source_in_frame", 0]]),
    ]
    out["split"] = [
        run("split keeps source continuity", b, [{"op": "split", "at_frame": 150, "tracks": ["V1"]}],
            [["c2", "source_in_frame", 40], ["c2", "duration_frames", 54], ["c6", "source_in_frame", 94], ["c6", "duration_frames", 66],
             ["@start:c6", None, 150], ["@total", None, 486]]),
        run("split under the playhead cuts every unlocked track", b, [{"op": "split", "at_frame": 130}],
            [["c2", "duration_frames", 34], ["c6", "source_in_frame", 74], ["o1", "duration_frames", 10], ["c7", "source_in_frame", 20],
             ["c7", "duration_frames", 38], ["@start:c7", None, 130], ["c7", "attach", {"clip": "c2", "offset_frames": 34}]]),
        run("split a still: both halves start at 0", b, [{"op": "split", "at_frame": 450}],
            [["c5", "duration_frames", 12], ["c6", "duration_frames", 36], ["c6", "source_in_frame", 0]]),
        refuse("split on a cut finds nothing to cut", b, [{"op": "split", "at_frame": 96}], "nothing_to_split", 0),
    ]
    out["insert"] = [
        run("append at the end of the storyline", b, [{"op": "append", "clip": new_take("t5", 200, 48)}],
            [["c6", "duration_frames", 48], ["@start:c6", None, 486], ["@total", None, 534]]),
        run("append without a duration uses the whole take", b, [{"op": "append", "clip": new_take("t5", 200, source_in=1)}],
            [["c6", "duration_frames", 199], ["c6", "source_in_frame", 1]]),
        run("insert inside a clip splits it and ripples right", b, [{"op": "insert", "at_frame": 150, "clip": new_take("t5", 200, 24)}],
            [["c2", "duration_frames", 54], ["c6", "source_in_frame", 94], ["@start:c7", None, 150], ["@start:c6", None, 174],
             ["@start:o1", None, 120], ["@marker:m1", None, 96], ["@total", None, 510]]),
        run("insert on a cut ripples the attached overlay and marker", b, [{"op": "insert", "at_frame": 96, "clip": new_take("t5", 200, 24)}],
            [["@start:c6", None, 96], ["@start:c2", None, 120], ["@start:o1", None, 144], ["@marker:m1", None, 120], ["@marker:m2", None, 300]]),
        run("insert on V2 attached to a storyline clip", b, [{"op": "insert", "track": "V2", "at_frame": 200, "attach": "c3", "clip": new_take("t5", 200, 24)}],
            [["@start:c6", None, 200], ["c6", "attach", {"clip": "c3", "offset_frames": -16}]]),
        refuse("insert past the end of the storyline", b, [{"op": "insert", "at_frame": 487, "clip": new_take("t5", 200, 24)}], "out_of_range", 0),
    ]
    out["overlap"] = [
        refuse("V2 refuses an overlapping insert", b, [{"op": "insert", "track": "V2", "at_frame": 150, "clip": new_take("t5", 200, 24)}], "overlap", 0),
        run("V2 overwrite trims the clip it lands on", b, [{"op": "overwrite", "at_frame": 100, "clip": new_take("t5", 200, 40)}],
            [["@start:c6", None, 100], ["@start:o1", None, 140], ["o1", "duration_frames", 28], ["o1", "source_in_frame", 30],
             ["o1", "attach", {"clip": "c2", "offset_frames": 44}]]),
        run("V2 overwrite inside a clip splits it around the new one", b, [{"op": "overwrite", "at_frame": 130, "clip": new_take("t5", 200, 10)}],
            [["o1", "duration_frames", 10], ["@start:c7", None, 140], ["c7", "duration_frames", 28], ["c7", "source_in_frame", 30]]),
        refuse("overwrite never lands on the storyline", b, [{"op": "overwrite", "track": "V1", "at_frame": 0, "clip": new_take("t5", 200, 10)}], "not_on_storyline", 0),
        refuse("moving o2 onto o1 overlaps", b, [{"op": "move", "clips": ["o2"], "delta": -150}], "overlap", 0),
    ]
    stills = copy.deepcopy(b)
    out["stills"] = [
        run("a still trims to any length", b, [{"op": "trim", "clip": "c5", "edge": "out", "delta": 1000}],
            [["@result:0:applied", None, 1000], ["c5", "duration_frames", 1048]]),
        run("a still extends its head without media", b, [{"op": "trim", "clip": "c5", "edge": "in", "delta": -100}],
            [["@result:0:applied", None, -100], ["c5", "duration_frames", 148], ["c5", "source_in_frame", 0]]),
        refuse("a still needs a duration", b, [{"op": "append", "clip": {"source": {"kind": "picture", "ref": "imgjob_" + "2" * 32}, "media_info": info(None)}}], "invalid_op", 0),
    ]
    stills["timelines"][0]["tracks"][0]["items"][4]["source_in_frame"] = 1
    took = copy.deepcopy(b)
    took["timelines"][0]["tracks"][0]["items"][0]["media_info"]["frames"] = None
    pic = copy.deepcopy(b)
    pic["timelines"][0]["tracks"][0]["items"][4]["media_info"]["frames"] = 10
    past = copy.deepcopy(b)
    past["timelines"][0]["tracks"][0]["items"][1]["duration_frames"] = 322
    lapped = copy.deepcopy(b)
    lapped["timelines"][0]["tracks"][1]["items"][1]["record_start_frame"] = 150
    dup = copy.deepcopy(b)
    dup["timelines"][0]["markers"][1]["id"] = "c1"
    floaty = copy.deepcopy(b)
    floaty["timelines"][0]["tracks"][0]["items"][0]["duration_frames"] = 96.5
    zero = copy.deepcopy(b)
    zero["timelines"][0]["tracks"][0]["items"][0]["duration_frames"] = 0
    extra = copy.deepcopy(b)
    extra["timelines"][0]["tracks"][0]["items"][0]["start_seconds"] = 0
    v2gap = copy.deepcopy(b)
    v2gap["timelines"][0]["tracks"][1]["items"].append({"id": "g9", "type": "gap", "duration_frames": 5})
    out["invalid"] = [
        invalid("a still starts at source frame 0", stills, "invalid_timeline"),
        invalid("a take has a frame count", took, "invalid_timeline"),
        invalid("a picture is a still", pic, "invalid_timeline"),
        invalid("source range past the media end (40 + 322 > 361)", past, "invalid_timeline"),
        invalid("overlap within V2", lapped, "overlap"),
        invalid("ids are unique across clips and markers", dup, "invalid_timeline"),
        invalid("frames are integers, never floats", floaty, "invalid_timeline"),
        invalid("a duration is at least one frame", zero, "invalid_timeline"),
        invalid("unknown keys are refused", extra, "invalid_timeline"),
        invalid("gaps are explicit on the storyline only", v2gap, "invalid_timeline"),
    ]
    out["swap"] = [
        # A swap keeps the source time of the first shown frame; one that would need another in point
        # (40 + 120 > 121) is refused instead of clamped, and a take at another rate is moved to the same time.
        refuse("a take that would need its in point moved (40 + 120 > 121) is refused, never clamped", b,
               [{"op": "swap_take", "clip": "c2", "ref": "t6", "media_info": info(121)}], "needs_entry", 0),
        run("a take at 48 fps shows the same first time: in 40 at 24 fps is 80", b,
            [{"op": "swap_take", "clip": "c2", "ref": "t6", "media_info": info(400), "source_rate": {"num": 48, "den": 1}}],
            [["c2", "source_in_frame", 80], ["c2", "duration_frames", 120], ["@start:c3", None, 216], ["@total", None, 486]]),
        run("swap take keeps source_in when it fits and selects the take in its slot", b,
            [{"op": "swap_take", "clip": "c3", "ref": "t5", "media_info": info(200)}],
            [["c3", "source_in_frame", 1], ["@slot:s1:selected", None, "t5"], ["@slot:s1:takes", None, ["t3", "t5"]]]),
        # A still keeps no source time until the way back can be stored, so a clip at 40/24 s is refused;
        # from source time 0 the swap makes a still as before.
        refuse("a clip at 40/24 s to a kept picture is refused until its time can be kept", b,
               [{"op": "swap_take", "clip": "c2", "ref": "imgjob_" + "3" * 32, "kind": "picture", "media_info": info(None)}], "needs_storage", 0),
        run("swap to a kept picture makes a still (from source time 0)", b,
            [{"op": "slip", "clip": "c2", "delta": -40},
             {"op": "swap_take", "clip": "c2", "ref": "imgjob_" + "3" * 32, "kind": "picture", "media_info": info(None)}],
            [["c2", "source_in_frame", 0], ["c2", "duration_frames", 120]]),
        refuse("a take shorter than the clip is refused", b, [{"op": "swap_take", "clip": "c3", "ref": "t7", "media_info": info(60)}], "take_too_short", 0),
    ]
    out["move"] = [
        run("storyline reorder; the attached overlay and marker follow c2", b, [{"op": "move", "clips": ["c2"], "to_index": 0}],
            [["@start:c2", None, 0], ["@start:c1", None, 120], ["@start:o1", None, 24], ["@marker:m1", None, 0], ["@total", None, 486]]),
        run("overlay move in time", b, [{"op": "move", "clips": ["o2"], "delta": -100}], [["@start:o2", None, 200]]),
        refuse("overlay move before frame 0", b, [{"op": "move", "clips": ["o2"], "delta": -301}], "out_of_range", 0),
    ]
    out["markers"] = [
        run("add, move and remove markers", b, [
            {"op": "add_marker", "frame": 240, "name": "Chorus in", "by": "hermes"},
            {"op": "move_marker", "id": "m2", "frame": 10},
            {"op": "remove_marker", "id": "m1"},
        ], [["@marker:m3", None, 240], ["@marker:m2", None, 10]]),
    ]
    mapped = ops.apply_op(b, PLACE_MUSIC)[0]
    m = music_map()
    out["fit"] = [
        run("fit four clips to downbeats: cuts on frames 103, 206, 257, 411", mapped,
            [{"op": "fit_to_beats", "clips": ["c1", "c2", "c3", "c4"], "grid": "downbeat", "map": m}],
            [["@start:c2", None, 103], ["@start:c3", None, 206], ["@start:c4", None, 257], ["@start:c5", None, 411],
             ["c1", "anchors", {"in": None, "out": {"map_id": MAP_ID, "kind": "downbeat", "index": 2, "offset_frames": 0, "residual_ppm": -142857}}],
             ["c2", "anchors", {"in": None, "out": {"map_id": MAP_ID, "kind": "downbeat", "index": 4, "offset_frames": 0, "residual_ppm": -285714}}]]),
        run("an anchor follows a ripple as offset; a moved edge leaves its beat", mapped, [
            {"op": "fit_to_beats", "clips": ["c1", "c2"], "grid": "downbeat", "map": m},
            {"op": "trim", "clip": "c1", "edge": "out", "delta": -3},
        ], [["c1", "anchors", {"in": None, "out": None}],
            ["c2", "anchors", {"in": None, "out": {"map_id": MAP_ID, "kind": "downbeat", "index": 4, "offset_frames": -3, "residual_ppm": -285714}}]]),
        run("every 2nd beat", mapped, [{"op": "fit_to_beats", "clips": ["c1"], "grid": "beat", "every": 2, "map": m}],
            [["c1", "duration_frames", 103]]),
        # P3S-11 spec change (was: any other map_id refused): a tempo fix is a new map of the SAME song; Fit to beats
        # follows it and re-pins the placed song's map_id in the same op. A map of another song is still refused.
        run("a new map of the same song (tempo fix) fits and re-pins the song's map_id", mapped,
            [{"op": "fit_to_beats", "clips": ["c1"], "grid": "beat", "every": 2, "map": {**m, "map_id": "c" * 64}}],
            [["c1", "duration_frames", 103],
             ["c1", "anchors", {"in": None, "out": {"map_id": "c" * 64, "kind": "beat", "index": 8, "offset_frames": 0, "residual_ppm": -142857}}]]),
        refuse("a map of another song is refused", mapped,
               [{"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": {**m, "map_id": "c" * 64, "track_sha256": "d" * 64}}], "music_map_mismatch", 0),
        refuse("fit needs music on the timeline", b, [{"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": m}], "no_music_lane", 0),
        # w31-fix4 item 4 (HER-090): a clip left alone says why (here: c3 starts at 216, the 100-frame song ends at 100).
        run("a clip after the song's end is skipped with its reason", ops.apply_op(b, {**PLACE_MUSIC, "duration_frames": 100})[0],
            [{"op": "fit_to_beats", "clips": ["c1", "c3"], "grid": "beat", "map": m}],
            [["@result:0:skipped", None, [{"clip": "c3", "reason": "past_song_end", "song_last_frame": 100}]]]),
    ]
    locked = copy.deepcopy(b)
    locked["timelines"][0]["tracks"][0]["locked"] = True
    out["batch"] = [
        run("undo round trip: every snapshot is kept byte-identical", b, [
            {"op": "split", "at_frame": 150}, {"op": "trim", "clip": "c1", "edge": "out", "delta": 7},
            {"op": "roll", "left": "c2", "delta": -10}, {"op": "delete", "clips": ["c3"]},
            {"op": "set_audio", "clip": "c4", "audio": "on"}, {"op": "set_label", "clip": "c4", "label": "Street"},
            {"op": "add_timeline", "name": "Cut 2", "activate": False},
        ], [["c4", "audio", "on"], ["c4", "label", "Street"]], steps=True),
        refuse("a batch is atomic: the failing op is named", b, [{"op": "split", "at_frame": 150}, {"op": "split", "at_frame": 96, "tracks": ["V1"]}], "nothing_to_split", 1),
        refuse("unknown verbs are refused", b, [{"op": "ripple_everything"}], "unknown_op", 0),
        refuse("unknown arguments are refused", b, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 1, "seconds": 1}], "invalid_op", 0),
        refuse("a locked track refuses edits", locked, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 1}], "locked", 0),
        refuse("a float delta is refused", b, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 1.5}], "invalid_op", 0),
    ]
    out["audio"] = audio_cases(b)
    out["music-source"] = music_source_cases(b)
    out["continue"] = continue_cases()
    from volume_cases import volume_cases  # lane fs-duck: volume keys + auto_duck
    out["volume"] = volume_cases(audio_base(b), sound, SONG, ops, schema, run, refuse, invalid)
    out["format"] = format_cases(b)
    out["retime"] = retime_cases(b)
    out["transitions"] = transition_cases(b)
    from cut_cases import cut_cases  # lane w2-cutdel: lift_range, extract_range, slide
    out["cut"] = cut_cases(b, audio_base(b), ops, run, refuse)
    from nest_cases import nest_cases  # lane w23-bins: nested cuts, delete_timeline
    out["nest"] = nest_cases(b, ops, run, refuse)
    from frame_cases import frame_cases  # lane w46-d: per-clip framing (set_frame)
    out["frame"] = frame_cases(b, ops, schema, run, refuse, invalid)
    return out


# --- studio.timeline/1.1: sequence format, retime / freeze, transitions (lane fs-tlpro) ---------------
# Spot values worked out by hand from base(): c1 t1 in 1 x96 | c2 t2 (361 f) in 40 x120 at 96 |
# c3 t3 in 1 x72 at 216 | c4 t4 (361 f) in 100 x150 at 288 | c5 still x48 at 438; total 486.

def format_cases(b):
    empty = schema.default_state()
    return [
        run("1920x1080 fill: size and fit change, the rate stays", b, [{"op": "set_format", "width": 1920, "height": 1080, "fit": "fill"}],
            [["@timeline:format", None, {"width": 1920, "height": 1080, "fit": "fill"}], ["@timeline:rate", None, {"num": 24, "den": 1}],
             ["@result:0:format", None, {"width": 1920, "height": 1080, "fit": "fill"}], ["@total", None, 486]]),
        run("1080x1920 vertical with stretch", b, [{"op": "set_format", "width": 1080, "height": 1920, "fit": "stretch"}],
            [["@timeline:format", None, {"width": 1080, "height": 1920, "fit": "stretch"}]]),
        run("an empty cut takes a new rate (23.976)", empty, [{"op": "set_format", "rate": {"num": 24000, "den": 1001}}],
            [["@timeline:rate", None, {"num": 24000, "den": 1001}]]),
        run("the same rate on a full cut is no change", b, [{"op": "set_format", "rate": {"num": 24, "den": 1}, "width": 2560, "height": 1080}],
            [["@timeline:format", None, {"width": 2560, "height": 1080, "fit": "fit"}]]),
        refuse("a cut with clips keeps its rate", b, [{"op": "set_format", "rate": {"num": 25, "den": 1}}], "not_empty", 0),
        refuse("an odd width is refused", b, [{"op": "set_format", "width": 1919}], "invalid_op", 0),
        refuse("fit is fit, fill or stretch", b, [{"op": "set_format", "fit": "crop"}], "invalid_op", 0),
        refuse("set_format names something to set", b, [{"op": "set_format"}], "invalid_op", 0),
    ]


def retime_cases(b):
    slow = ops.apply_op(b, {"op": "set_retime", "clip": "c2", "percent": 50})[0]
    back = ops.apply_op(slow, {"op": "set_retime", "clip": "c2", "reverse": True})[0]
    linked = ops.apply_op(audio_base(b), {"op": "link_sound", "clip": "c2", "track": "A2"})[0]
    still_retime = copy.deepcopy(b)
    still_retime["timelines"][0]["tracks"][0]["items"][4]["retime"] = {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "blend"}
    # lane w6-tempo: one speed of 50 .. 200 % forward keeps the clip's own sound (pitch-corrected); 25 % does not.
    quarter = ops.apply_op(b, {"op": "set_retime", "clip": "c2", "percent": 25})[0]
    loud_retime = copy.deepcopy(quarter)
    loud_retime["timelines"][0]["tracks"][0]["items"][1]["audio"] = "on"
    noop_retime = copy.deepcopy(b)
    noop_retime["timelines"][0]["tracks"][0]["items"][1]["retime"] = {"speed": {"num": 1, "den": 1}, "reverse": False, "sampling": "blend"}
    return [
        # 50 %: the 120 source frames 40..159 now fill 240 record frames; the cut grows by 120.
        run("50 % doubles the length, keeps the source frames and ripples", b, [{"op": "set_retime", "clip": "c2", "percent": 50}],
            [["c2", "duration_frames", 240], ["c2", "source_in_frame", 40], ["c2", "retime", {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "flow"}],
             ["@start:c3", None, 336], ["@total", None, 606], ["@start:o1", None, 120], ["@result:0:duration_frames", None, 240]]),
        refuse("link_sound refuses a retimed clip (its sound is not retimed yet)", ops.apply_op(audio_base(b), {"op": "set_retime", "clip": "c2", "percent": 50})[0],
               [{"op": "link_sound", "clip": "c2", "track": "A2"}], "retimed", 0),
        run("200 % halves the length", b, [{"op": "set_retime", "clip": "c2", "speed": {"num": 2, "den": 1}, "sampling": "nearest"}],
            [["c2", "duration_frames", 60], ["@total", None, 426], ["c2", "retime", {"speed": {"num": 2, "den": 1}, "reverse": False, "sampling": "nearest"}]]),
        run("reverse at 100 % keeps the length", b, [{"op": "set_retime", "clip": "c2", "percent": 100, "reverse": True}],
            [["c2", "duration_frames", 120], ["c2", "source_in_frame", 40], ["@total", None, 486]]),
        run("100 % forward removes the retime", slow, [{"op": "set_retime", "clip": "c2", "percent": 100}],
            [["c2", "retime", None], ["c2", "duration_frames", 120]]),
        run("speed is reduced to lowest terms (50/100 = 1/2)", b, [{"op": "set_retime", "clip": "c2", "speed": {"num": 50, "den": 100}}],
            [["c2", "retime", {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "flow"}]]),
        # Trim in +10 at 50 %: 230 frames show ceil(230/2) = 115 source frames ending at 159 -> in 45.
        run("trim in on a 50 % clip moves its first source frame", slow, [{"op": "trim", "clip": "c2", "edge": "in", "delta": 10}],
            [["c2", "source_in_frame", 45], ["c2", "duration_frames", 230], ["@total", None, 596]]),
        run("trim out on a 50 % clip keeps its in", slow, [{"op": "trim", "clip": "c2", "edge": "out", "delta": 20}],
            [["c2", "source_in_frame", 40], ["c2", "duration_frames", 260]]),
        # Head of a 50 % clip: 40 source frames = 80 record frames.
        run("trim in -500 on a 50 % clip clamps to 80 record frames of head", slow, [{"op": "trim", "clip": "c2", "edge": "in", "delta": -500}],
            [["@result:0:applied", None, -80], ["c2", "source_in_frame", 0], ["c2", "duration_frames", 320]]),
        # Reversed: the in edge shows the highest frame, so trimming it keeps source_in.
        run("trim in on a reversed clip drops its last source frames", back, [{"op": "trim", "clip": "c2", "edge": "in", "delta": 10}],
            [["c2", "source_in_frame", 40], ["c2", "duration_frames", 230]]),
        run("trim out on a reversed clip moves its lowest source frame", back, [{"op": "trim", "clip": "c2", "edge": "out", "delta": -10}],
            [["c2", "source_in_frame", 45], ["c2", "duration_frames", 230]]),
        # Split at 156 = 60 frames into the 50 % clip: the left part shows 30 source frames (40..69).
        run("split a 50 % clip: the right part starts 30 source frames later", slow, [{"op": "split", "at_frame": 156, "tracks": ["V1"]}],
            [["c2", "duration_frames", 60], ["c6", "source_in_frame", 70], ["c6", "duration_frames", 180], ["c6", "retime", {"speed": {"num": 1, "den": 2}, "reverse": False, "sampling": "flow"}]]),
        run("split a reversed clip: the left part keeps the high frames", back, [{"op": "split", "at_frame": 156, "tracks": ["V1"]}],
            [["c2", "source_in_frame", 130], ["c2", "duration_frames", 60], ["c6", "source_in_frame", 40], ["c6", "duration_frames", 180]]),
        # Freeze at 120 = 24 frames into c2 -> source frame 64, held 24 frames; c2 is cut there.
        run("freeze frame holds the frame under the playhead and ripples", b, [{"op": "freeze_frame", "clip": "c2", "at_frame": 120, "duration_frames": 24}],
            [["c7", "duration_frames", 24], ["c7", "source_in_frame", 64], ["c7", "retime", {"speed": {"num": 0, "den": 1}, "reverse": False, "sampling": "nearest"}],
             ["c2", "duration_frames", 24], ["c6", "source_in_frame", 64], ["@start:c7", None, 120], ["@start:c6", None, 144], ["@total", None, 510],
             ["@result:0:source_frame", None, 64]]),
        run("freeze at a clip's first frame inserts before it", b, [{"op": "freeze_frame", "clip": "c2", "at_frame": 96, "duration_frames": 12}],
            [["c6", "source_in_frame", 40], ["@start:c6", None, 96], ["@start:c2", None, 108], ["c2", "duration_frames", 120]]),
        # 10 frames into the 50 % clip = 5 source frames -> frame 45.
        run("freeze inside a 50 % clip reads the slowed frame", slow, [{"op": "freeze_frame", "clip": "c2", "at_frame": 106, "duration_frames": 8}],
            [["c7", "source_in_frame", 45], ["c6", "source_in_frame", 45], ["c6", "duration_frames", 230]]),
        run("a freeze can be trimmed to any length", b, [{"op": "freeze_frame", "clip": "c2", "at_frame": 96, "duration_frames": 12}, {"op": "trim", "clip": "c6", "edge": "out", "delta": 500}],
            [["c6", "duration_frames", 512], ["c6", "source_in_frame", 40]]),
        # Fit to fill: 120 source frames into 60 record frames = 200 %; into 180 = 2/3.
        run("fit to fill 60 frames is 200 %", b, [{"op": "fit_to_fill", "clip": "c2", "duration_frames": 60}],
            [["@result:0:speed", None, {"num": 2, "den": 1}], ["c2", "duration_frames", 60], ["@total", None, 426]]),
        run("fit to fill 180 frames is 2/3", b, [{"op": "fit_to_fill", "clip": "c2", "duration_frames": 180}],
            [["@result:0:speed", None, {"num": 2, "den": 3}], ["c2", "duration_frames", 180], ["c2", "source_in_frame", 40]]),
        run("a retimed clip's own sound goes off below 50 %", ops.apply_op(b, {"op": "set_audio", "clip": "c2", "audio": "on"})[0],
            [{"op": "set_retime", "clip": "c2", "percent": 25}], [["c2", "audio", "off"]]),
        run("at 50 % the clip keeps its own sound (pitch-corrected at export)", ops.apply_op(b, {"op": "set_audio", "clip": "c2", "audio": "on"})[0],
            [{"op": "set_retime", "clip": "c2", "percent": 50}], [["c2", "audio", "on"], ["c2", "duration_frames", 240]]),
        run("reverse turns the own sound off", ops.apply_op(b, {"op": "set_audio", "clip": "c2", "audio": "on"})[0],
            [{"op": "set_retime", "clip": "c2", "percent": 100, "reverse": True}], [["c2", "audio", "off"]]),
        refuse("a still has no speed", b, [{"op": "set_retime", "clip": "c5", "percent": 50}], "invalid_op", 0),
        refuse("a retimed clip's sound stays off below 50 %", quarter, [{"op": "set_audio", "clip": "c2", "audio": "on"}], "retimed", 0),
        run("a 50 % clip's sound can be turned on", slow, [{"op": "set_audio", "clip": "c2", "audio": "on"}], [["c2", "audio", "on"]]),
        refuse("a freeze is freeze_frame, not 0 %", b, [{"op": "set_retime", "clip": "c2", "percent": 0}], "invalid_op", 0),
        refuse("speed is at most 10 000 %", b, [{"op": "set_retime", "clip": "c2", "percent": 10001}], "invalid_op", 0),
        refuse("freeze_frame needs a frame inside the clip", b, [{"op": "freeze_frame", "clip": "c2", "at_frame": 216, "duration_frames": 4}], "invalid_op", 0),
        refuse("a clip with linked sound is not retimed", linked, [{"op": "set_retime", "clip": "c2", "percent": 50}], "linked", 0),
        refuse("a retimed clip's sound is not linked", slow, [{"op": "add_audio_track", "role": "dialogue"}, {"op": "link_sound", "clip": "c2", "track": "A1"}], "retimed", 1),
        invalid("a still has no retime", still_retime, "invalid_timeline"),
        invalid("a 25 % clip has no sound on", loud_retime, "invalid_timeline"),
        invalid("100 % forward is no retime", noop_retime, "invalid_timeline"),
    ]


def transition_cases(b):
    x1 = ops.apply_op(b, {"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 12})[0]
    lifted = ops.apply_op(b, {"op": "delete", "clips": ["c2"], "ripple": False})[0]
    back = ops.apply_op(b, {"op": "set_retime", "clip": "c2", "percent": 100, "reverse": True})[0]
    long_pair = copy.deepcopy(b)
    long_pair["timelines"][0]["transitions"] = [
        {"id": "x1", "left": "c2", "right": "c3", "kind": "dissolve", "duration_frames": 40, "alignment": "start"},
        {"id": "x2", "left": "c3", "right": "c4", "kind": "dissolve", "duration_frames": 40, "alignment": "end"},
    ]
    skip = copy.deepcopy(b)
    skip["timelines"][0]["transitions"] = [{"id": "x1", "left": "c1", "right": "c3", "kind": "dissolve", "duration_frames": 4, "alignment": "center"}]
    return [
        run("dissolve 12 centred on c1|c2", b, [{"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 12}],
            [["@tr:x1:right", None, "c2"], ["@tr:x1:alignment", None, "center"], ["@transitions", None, 1], ["@total", None, 486], ["@result:0:created", None, ["x1"]]]),
        # Start at the cut: all 24 frames come out of c1's tail (121 - 1 - 96 = 24 frames).
        run("dip to black starting at the cut uses c1's 24-frame tail", b, [{"op": "add_transition", "left": "c1", "kind": "dip_black", "duration_frames": 24, "alignment": "start"}],
            [["@tr:x1:kind", None, "dip_black"], ["@tr:x1:duration_frames", None, 24]]),
        refuse("a start-aligned 25-frame dip needs 25 frames of c1's tail", b, [{"op": "add_transition", "left": "c1", "kind": "dip_white", "duration_frames": 25, "alignment": "start"}], "no_handles", 0),
        run("ending at the cut uses c2's 40-frame head", b, [{"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 40, "alignment": "end"}],
            [["@tr:x1:alignment", None, "end"]]),
        refuse("ending at the cut needs c2's head", b, [{"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 41, "alignment": "end"}], "no_handles", 0),
        # Reversed at 100 %: c2 shows 159 .. 40, its head is what lies after 159 (361 - 160 = 201 > 90; c1 holds 96).
        run("a reversed clip's head is its source tail", back, [{"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 90, "alignment": "end"}],
            [["@tr:x1:duration_frames", None, 90]]),
        run("a still into a take: the still has any length", b, [{"op": "add_transition", "left": "c4", "kind": "dissolve", "duration_frames": 48, "alignment": "center", "id": "fade"}],
            [["@tr:fade:right", None, "c5"]]),
        refuse("no transition onto a gap", lifted, [{"op": "add_transition", "left": "c1", "kind": "dissolve", "duration_frames": 4}], "not_adjacent", 0),
        refuse("the last clip has no cut after it", b, [{"op": "add_transition", "left": "c5", "kind": "dissolve", "duration_frames": 4}], "not_adjacent", 0),
        refuse("one transition per cut", x1, [{"op": "add_transition", "left": "c1", "kind": "dip_black", "duration_frames": 4}], "invalid_op", 0),
        run("set_transition changes kind and length", x1, [{"op": "set_transition", "id": "x1", "kind": "dip_white", "duration_frames": 20}],
            [["@tr:x1:kind", None, "dip_white"], ["@tr:x1:duration_frames", None, 20]]),
        refuse("set_transition keeps to the handles", x1, [{"op": "set_transition", "id": "x1", "duration_frames": 50}], "no_handles", 0),
        run("remove_transition", x1, [{"op": "remove_transition", "id": "x1"}], [["@transitions", None, 0], ["@result:0:removed", None, ["x1"]]]),
        run("splitting the left clip hands the cut to its new right part", x1, [{"op": "split", "at_frame": 50, "tracks": ["V1"]}],
            [["@tr:x1:left", None, "c6"], ["@tr:x1:right", None, "c2"]]),
        run("deleting a clip of the cut removes its transition", x1, [{"op": "delete", "clips": ["c2"]}], [["@transitions", None, 0]]),
        run("moving a clip of the cut away removes its transition", x1, [{"op": "move", "clips": ["c2"], "to_index": 4}], [["@transitions", None, 0]]),
        run("trimming the left clip shorter keeps the transition", x1, [{"op": "trim", "clip": "c1", "edge": "out", "delta": -10}],
            [["@transitions", None, 1], ["c1", "duration_frames", 86]]),
        # c1's tail is 24 frames; a centred 12 needs 6 after the cut, so a roll of +20 leaves 4: refused.
        refuse("an edit that eats the handle a transition uses is refused", x1, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 20}], "no_handles", 0),
        invalid("two transitions longer than the clip between them", long_pair, "invalid_timeline"),
        run("set_marker renames a marker and keeps its frame", b, [{"op": "set_marker", "id": "m1", "name": "Drop", "note": "big"}],
            [["@marker:m1", None, 96]]),
        refuse("set_marker names something to change", b, [{"op": "set_marker", "id": "m1"}], "invalid_op", 0),
        refuse("set_marker needs a marker", b, [{"op": "set_marker", "id": "m9", "name": "x"}], "not_found", 0),
        # The copy of the cut with x1: c1..c5 -> c6..c10, o1/o2 -> c11/c12, m1/m2 -> m3/m4, x1 -> x2; tl_1 -> tl_2.
        run("duplicate_timeline copies clips, markers and transitions with new ids", x1, [{"op": "duplicate_timeline", "name": "Cut 1 copy"}],
            [["@transitions", None, 1], ["@tr:x2:left", None, "c6"], ["@tr:x2:right", None, "c7"], ["@start:c7", None, 96], ["@total", None, 486],
             ["@marker:m3", None, 96], ["@result:0:created", None, ["tl_2"]]]),
        invalid("a transition joins adjacent clips", skip, "invalid_timeline"),
    ]


VOICE = "file:" + "d" * 64
SONG = "file:" + "e" * 64
SFX = "file:" + "f" * 64


def sound(ident, ref, frames, source_in, duration, start, *, gain=0, fade_in=0, fade_out=0, kind="media", attach=None, link=None):
    item = {
        "id": ident, "type": "clip", "duration_frames": duration, "source": {"kind": kind, "ref": ref},
        "source_in_frame": source_in, "source_rate": {"num": 24, "den": 1},
        "media_info": {"frames": frames, "sample_rate": 48000 if kind == "media" else None, "channels": 2 if kind == "media" else None},
        "record_start_frame": start, "gain_db": gain, "fade_in_frames": fade_in, "fade_out_frames": fade_out,
        "enabled": True, "label": "", "note": "",
    }
    if attach is not None:
        item["attach"] = attach
    if link is not None:
        item["link"] = link
    return item


def audio_base(b, roles=("dialogue", "music", "effects")):
    """b + A1 dialogue: a1 voice 30-78 (in 0 of 120 f, -3.5 dB, fades 6/8), a2 voice 200-224;
    A2 music: empty; A3 effects: a3 sfx 300-310 attached to c4 (+12). c2 sounds on (t2 has sound)."""
    state = copy.deepcopy(b)
    timeline = state["timelines"][0]
    timeline["tracks"][0]["items"][1]["audio"] = "on"
    tracks = [schema.new_audio_track(f"A{n + 1}", role) for n, role in enumerate(roles)]
    tracks[0]["items"] = [sound("a1", VOICE, 120, 0, 48, 30, gain=-3.5, fade_in=6, fade_out=8), sound("a2", VOICE, 120, 60, 24, 200)]
    if len(tracks) > 2:
        tracks[2]["items"] = [sound("a3", SFX, 40, 5, 10, 300, attach={"clip": "c4", "offset_frames": 12})]
    timeline["tracks"] += tracks
    schema.validate_state(state)
    return state


def new_sound(ref, frames, duration=None, **extra):
    spec = {"source": {"kind": "media", "ref": ref}, "media_info": {"frames": frames, "sample_rate": 48000, "channels": 2}, **extra}
    if duration is not None:
        spec["duration_frames"] = duration
    return spec


def music_source_cases(b):
    state = audio_base(b)
    track = state["timelines"][0]["tracks"][4]
    original, replacement = "file:" + TRACK_SHA, "file:" + "c" * 64
    keys = [{"source_frame": 12, "gain_db": -3, "auto": False}, {"source_frame": 60, "gain_db": -6, "auto": True}]
    a = sound("theme_a", original, 100, 4, 24, 0, gain=-4, fade_in=3, fade_out=5)
    a.update(source_rate={"num": 25, "den": 1}, map_id=MAP_ID, label="Theme", volume_keys=keys)
    # This valid saved attachment has not been synced to the picture. A source swap must not move it.
    b = sound("theme_b", original, 100, 0, 24, 160, attach={"clip": "c4", "offset_frames": 20})
    b["map_id"] = MAP_ID
    track["items"] = [a, b]
    info = {"frames": 60, "sample_rate": 44100, "channels": 1}
    op = {"op": "swap_music_source", "clip": a["id"], "ref": replacement, "media_info": info}
    locked = copy.deepcopy(state)
    locked["timelines"][0]["tracks"][4]["locked"] = True
    linked, link = ops.apply_op(audio_base(base()), {"op": "link_sound", "clip": "c2", "track": "A2"})
    return [
        run("replace only one use; no post-pass moves the other", state, [op],
            [["theme_a", "source", {"kind": "media", "ref": replacement}], ["theme_a", "media_info", info],
             ["theme_a", "record_start_frame", 0], ["theme_a", "duration_frames", 24], ["theme_a", "source_in_frame", 4],
             ["theme_a", "source_rate", {"num": 25, "den": 1}], ["theme_a", "label", "Theme"], ["theme_a", "gain_db", -4],
             ["theme_a", "fade_in_frames", 3], ["theme_a", "fade_out_frames", 5], ["theme_a", "volume_keys", keys],
             ["theme_a", "map_id", None],
             ["theme_b", "source", {"kind": "media", "ref": original}], ["theme_b", "record_start_frame", 160],
             ["theme_b", "map_id", MAP_ID], ["@result:0:clip", None, "theme_a"], ["@result:0:ref", None, replacement]]),
        run("same source keeps the pinned analysis", state, [{**op, "ref": original}], [["theme_a", "map_id", MAP_ID]]),
        refuse("locked music track", locked, [op], "locked", 0),
        refuse("linked sound on a music track", linked, [{**op, "clip": link["created"][0]}], "linked", 0),
        refuse("dialogue is not music", state, [{**op, "clip": "a1"}], "invalid_op", 0),
        refuse("picture is not music", state, [{**op, "clip": "c1"}], "invalid_op", 0),
        refuse("unknown clip", state, [{**op, "clip": "missing"}], "not_found", 0),
        refuse("not a sound file ref", state, [{**op, "ref": "t2"}], "no_sound", 0),
        refuse("file ends before the used range at the clip's source rate", state,
               [{**op, "media_info": {**info, "frames": 28}}], "out_of_range", 0),
        refuse("file fits the clip but not the last volume key", state,
               [{"op": "set_gain", "clip": "theme_b", "gain_db": 3}, {**op, "media_info": {**info, "frames": 59}}], "out_of_range", 1),
        refuse("derived media facts required by the kernel", state,
               [{k: v for k, v in op.items() if k != "media_info"}], "invalid_op", 0),
        refuse("extra arguments are rejected", state, [{**op, "source_rate": a["source_rate"]}], "invalid_op", 0),
    ]


def audio_cases(b):
    """A1-A3. Numbers: a1 30-78 src 0 of 120 (tail 72), a2 200-224 src 60, a3 300-310 on c4 (288) +12.
    c1 0-96, c2 96-216 (src 40 of 361), c4 288-438."""
    a = audio_base(b)
    one = audio_base(b, roles=("dialogue",))
    linked = ops.apply_op(a, {"op": "link_sound", "clip": "c2", "track": "A2"})[0]  # a4 on A2 96-216
    blank = copy.deepcopy(b)
    full_doc = copy.deepcopy(a)
    full_doc["timelines"][0]["tracks"].append(schema.new_audio_track("A4", "effects"))
    tenth = copy.deepcopy(a)
    tenth["timelines"][0]["tracks"][3]["items"][0]["gain_db"] = -3.55
    long_fades = copy.deepcopy(a)
    long_fades["timelines"][0]["tracks"][3]["items"][0]["fade_out_frames"] = 43
    lapped = copy.deepcopy(a)
    lapped["timelines"][0]["tracks"][3]["items"][1]["record_start_frame"] = 70
    gap = copy.deepcopy(a)
    gap["timelines"][0]["tracks"][4]["items"].append({"id": "g9", "type": "gap", "duration_frames": 5})
    orphan = copy.deepcopy(a)
    orphan["timelines"][0]["tracks"][5]["items"][0]["attach"]["clip"] = "c99"
    loud = copy.deepcopy(a)
    loud["timelines"][0]["tracks"][3]["gain_db"] = 24.5
    return [
        run("a cut without sound tracks still reads (A1-A3 are optional)", blank, [{"op": "set_label", "clip": "c1", "label": "x"}], [["c1", "label", "x"]]),
        run("add_audio_track names the first free A<n>", blank, [{"op": "add_audio_track", "role": "music"}, {"op": "add_audio_track", "role": "effects"}],
            [["@result:0:created", None, ["A1"]], ["@result:1:created", None, ["A2"]]]),
        refuse("a fourth sound track is refused", a, [{"op": "add_audio_track", "role": "music"}], "track_full", 0),
        run("place_audio by role lands on that role's track", a, [{"op": "place_audio", "role": "music", "at_frame": 0, "clip": new_sound(SONG, 960, 240)}],
            [["@result:0:track", None, "A2"], ["@start:a4", None, 0], ["a4", "duration_frames", 240], ["a4", "gain_db", 0], ["@total", None, 486]]),
        run("place_audio for a role without a track makes it (A2 effects)", one, [{"op": "place_audio", "role": "effects", "at_frame": 12, "clip": new_sound(SFX, 40)}],
            [["@result:0:track", None, "A2"], ["a3", "duration_frames", 40], ["@start:a3", None, 12]]),
        run("place_audio without a duration takes the rest of the file from source_in", a, [{"op": "place_audio", "track": "A1", "at_frame": 100, "clip": new_sound(VOICE, 120, source_in_frame=30)}],
            [["a4", "duration_frames", 90], ["a4", "source_in_frame", 30]]),
        refuse("sound clips do not overlap on a track", a, [{"op": "place_audio", "track": "A1", "at_frame": 60, "clip": new_sound(VOICE, 120, 24)}], "overlap", 0),
        refuse("place_audio on a picture track is refused", a, [{"op": "place_audio", "track": "V2", "at_frame": 0, "clip": new_sound(VOICE, 120, 24)}], "invalid_op", 0),
        run("set_gain in 0.1 dB steps", a, [{"op": "set_gain", "clip": "a1", "gain_db": 6.5}, {"op": "set_gain", "clip": "a2", "gain_db": -60}],
            [["a1", "gain_db", 6.5], ["a2", "gain_db", -60], ["@result:0:gain_db", None, 6.5]]),
        refuse("a gain finer than 0.1 dB is refused", a, [{"op": "set_gain", "clip": "a1", "gain_db": -3.45}], "invalid_op", 0),
        refuse("a gain above +24 dB is refused", a, [{"op": "set_gain", "clip": "a1", "gain_db": 24.1}], "invalid_op", 0),
        run("set_fades clamps so both fades fit (48 f clip, fade out 8 -> in 40)", a, [{"op": "set_fades", "clip": "a1", "fade_in_frames": 100}, {"op": "set_fades", "clip": "a1", "fade_out_frames": 30}],
            [["@result:0:fade_in_frames", None, 40], ["@result:0:fade_out_frames", None, 8], ["@result:1:fade_out_frames", None, 8], ["a1", "fade_in_frames", 40]]),
        run("set_track: mute, solo, gain, role, lock", a, [{"op": "set_track", "track": "A2", "mute": True, "solo": True, "gain_db": -6, "role": "effects", "locked": True}],
            []),
        run("trim a sound clip's tail clamps to its file (120 - 48 = 72)", a, [{"op": "trim", "clip": "a1", "edge": "out", "delta": 500}],
            [["@result:0:applied", None, 72], ["a1", "duration_frames", 120], ["@total", None, 486]]),
        run("trim a sound clip's head moves source and start; the fade in shrinks with it", a, [{"op": "trim", "clip": "a1", "edge": "in", "delta": 45}],
            [["a1", "source_in_frame", 45], ["a1", "duration_frames", 3], ["@start:a1", None, 75], ["a1", "fade_in_frames", 3], ["a1", "fade_out_frames", 0]]),
        run("move a sound clip in time (V2 algebra)", a, [{"op": "move", "clips": ["a1"], "delta": 100}], [["@start:a1", None, 130]]),
        refuse("move a sound clip before frame 0", a, [{"op": "move", "clips": ["a1"], "delta": -31}], "out_of_range", 0),
        run("move to another sound track keeps its frames", a, [{"op": "move", "clips": ["a1"], "to_track": "A3", "delta": 2}],
            [["@start:a1", None, 32]]),
        refuse("move to a track where it overlaps", a, [{"op": "move", "clips": ["a2"], "to_track": "A3", "delta": 100}], "overlap", 0),
        run("split cuts a sound clip; the left keeps the fade in, the right the fade out", a, [{"op": "split", "at_frame": 50, "tracks": ["A1"]}],
            [["a1", "duration_frames", 20], ["a1", "fade_in_frames", 6], ["a1", "fade_out_frames", 0], ["a4", "source_in_frame", 20],
             ["a4", "duration_frames", 28], ["@start:a4", None, 50], ["a4", "fade_in_frames", 0], ["a4", "fade_out_frames", 8]]),
        run("split under the playhead cuts sound tracks too", a, [{"op": "split", "at_frame": 205}], [["a2", "duration_frames", 5], ["@start:c6", None, 205], ["a4", "source_in_frame", 65], ["a4", "duration_frames", 19]]),
        run("delete a sound clip leaves the picture alone", a, [{"op": "delete", "clips": ["a2"]}], [["@total", None, 486], ["@start:a1", None, 30]]),
        run("a sound clip attached to c4 follows a ripple; a free one stays", a, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 5}],
            [["@start:a3", None, 305], ["@start:a1", None, 30], ["a3", "attach", {"clip": "c4", "offset_frames": 12}]]),
        run("link_sound: c2's own sound on A2, c2 audio off", a, [{"op": "link_sound", "clip": "c2", "track": "A2"}],
            [["@start:a4", None, 96], ["a4", "duration_frames", 120], ["a4", "source_in_frame", 40], ["a4", "link", {"clip": "c2", "offset_frames": 0}],
             ["c2", "audio", "off"], ["@result:0:track", None, "A2"]]),
        refuse("link_sound needs a picture with sound (a still has none)", a, [{"op": "link_sound", "clip": "c5", "track": "A2"}], "no_sound", 0),
        refuse("link_sound twice is refused", linked, [{"op": "link_sound", "clip": "c2", "track": "A3"}], "already_linked", 0),
        run("a linked sound follows a ripple of its picture", linked, [{"op": "trim", "clip": "c1", "edge": "out", "delta": 5}], [["@start:a4", None, 101], ["@start:c2", None, 101]]),
        run("a linked sound follows a trim of its picture (in +10)", linked, [{"op": "trim", "clip": "c2", "edge": "in", "delta": 10}],
            [["a4", "source_in_frame", 50], ["a4", "duration_frames", 110], ["@start:a4", None, 96]]),
        run("a linked sound follows a reorder", linked, [{"op": "move", "clips": ["c2"], "to_index": 0}], [["@start:a4", None, 0]]),
        run("a split picture splits its linked sound", linked, [{"op": "split", "at_frame": 150, "tracks": ["V1"]}],
            [["a4", "duration_frames", 54], ["a5", "duration_frames", 66], ["a5", "source_in_frame", 94], ["@start:a5", None, 150],
             ["a5", "link", {"clip": "c6", "offset_frames": 0}]]),
        run("deleting the picture removes its linked sound", linked, [{"op": "delete", "clips": ["c2"]}], [["@total", None, 366]]),
        run("a picture swapped to a still releases its sound in place (from source time 0, R4/08)", linked,
            [{"op": "slip", "clip": "c2", "delta": -40},
             {"op": "swap_take", "clip": "c2", "ref": "imgjob_" + "3" * 32, "kind": "picture", "media_info": info(None)}], [["a4", "link", None], ["@start:a4", None, 96]]),
        refuse("a linked picture at 40/24 s is not swapped to a still until its time can be kept (R4/08)", linked,
               [{"op": "swap_take", "clip": "c2", "ref": "imgjob_" + "3" * 32, "kind": "picture", "media_info": info(None)}], "needs_storage", 0),
        refuse("a linked sound's own edges are not edited", linked, [{"op": "trim", "clip": "a4", "edge": "out", "delta": -5}], "linked", 0),
        run("unlink, then trim the sound on its own", linked, [{"op": "unlink_sound", "clip": "a4"}, {"op": "trim", "clip": "a4", "edge": "out", "delta": -5}],
            [["a4", "link", None], ["a4", "duration_frames", 115], ["c2", "duration_frames", 120]]),
        run("gain and fades of a linked sound are its own", linked, [{"op": "set_gain", "clip": "a4", "gain_db": -2.5}, {"op": "set_fades", "clip": "a4", "fade_in_frames": 12}],
            [["a4", "gain_db", -2.5], ["a4", "fade_in_frames", 12]]),
        refuse("set_audio is for picture clips", a, [{"op": "set_audio", "clip": "a1", "audio": "on"}], "invalid_op", 0),
        refuse("set_gain is for sound clips", a, [{"op": "set_gain", "clip": "c1", "gain_db": 1}], "invalid_op", 0),
        refuse("a sound track with clips is not removed", a, [{"op": "remove_audio_track", "track": "A1"}], "not_empty", 0),
        run("an empty sound track is removed", a, [{"op": "remove_audio_track", "track": "A2"}], [["@result:0:removed", None, ["A2"]]]),
        run("undo round trip over sound verbs", a, [
            {"op": "place_audio", "role": "music", "at_frame": 0, "clip": new_sound(SONG, 960, 240)},
            {"op": "set_gain", "clip": "a4", "gain_db": -12}, {"op": "set_fades", "clip": "a4", "fade_in_frames": 24, "fade_out_frames": 48},
            {"op": "set_track", "track": "A3", "solo": True}, {"op": "link_sound", "clip": "c2", "track": "A3"},
            {"op": "split", "at_frame": 150, "tracks": ["V1"]}, {"op": "delete", "clips": ["c6"]},
        ], [["a4", "fade_out_frames", 48], ["@start:a5", None, 96], ["a5", "duration_frames", 54]], steps=True),
        invalid("at most three sound tracks", full_doc, "invalid_timeline"),
        invalid("a gain is a 0.1 dB step", tenth, "invalid_timeline"),
        invalid("a track gain is at most +24 dB", loud, "invalid_timeline"),
        invalid("both fades fit in the clip", long_fades, "invalid_timeline"),
        invalid("sound clips do not overlap", lapped, "overlap"),
        invalid("a sound track holds no gaps", gap, "invalid_timeline"),
        invalid("attach names a picture clip", orphan, "invalid_timeline"),
    ]


def continue_base():
    """Proof-take numbers (lane fs-obvb, 960x544 H3 takes, 24/1): p1 = root take A (124 f) 0-124 with
    sound on, p2 = an unrelated 200 f take 124-324, p3 = root take B (124 f) 324-448. m1 at 124 on p2."""
    state = schema.default_state()
    timeline = state["timelines"][0]
    timeline["tracks"][0]["items"] = [clip("p1", "tA", 124, 0, 124), clip("p2", "tX", 200, 0, 200), clip("p3", "tB", 124, 0, 124)]
    timeline["tracks"][0]["items"][0]["audio"] = "on"
    timeline["tracks"][1]["items"] = [clip("o1", "tX", 200, 0, 24, start=500)]
    timeline["markers"] = [marker("m1", 124, "p2", "Shot 2")]
    schema.validate_state(state)
    return state


def continue_cases():
    """place_with_parent. Seams are the parent's source frames from the take's .mctx header:
    extend exit 120 (A_extend: 55 new frames), prepend entry 5 (A_prepend: 56), bridge exit 120 of A and
    entry 5 of B (AB_bridge: 72). Spot values worked out by hand from those numbers."""
    c = continue_base()
    ext = {"op": "place_with_parent", "clip": "p1", "relation": "extends", "seams": {"exit": 120}, "take": new_take("tE", 55)}
    pre = {"op": "place_with_parent", "clip": "p1", "relation": "prepends", "seams": {"entry": 5}, "take": new_take("tP", 56)}
    bri = {"op": "place_with_parent", "clip": "p1", "next": "p3", "relation": "bridges", "seams": {"exit": 120, "entry": 5}, "take": new_take("tG", 72)}
    locked = copy.deepcopy(c)
    locked["timelines"][0]["tracks"][0]["locked"] = True
    still = copy.deepcopy(c)
    still["timelines"][0]["tracks"][0]["items"][1] = clip("p2", "imgjob_" + "2" * 32, None, 0, 200, kind="picture")
    return [
        run("extend: the parent exits at its seam frame 120, the take follows, the cut ripples", c, [ext],
            [["p1", "duration_frames", 120], ["p1", "source_in_frame", 0], ["@start:c1", None, 120], ["c1", "duration_frames", 55],
             ["c1", "audio", "on"], ["@start:p2", None, 175], ["@marker:m1", None, 175], ["@result:0:joins", None, [120]],
             ["@result:0:created", None, ["c1"]], ["@total", None, 499]]),
        run("prepend: the take plays whole, the parent enters at its seam frame 5", c, [pre],
            [["@start:c1", None, 0], ["c1", "duration_frames", 56], ["@start:p1", None, 56], ["p1", "source_in_frame", 5],
             ["p1", "duration_frames", 119], ["@start:p2", None, 175], ["@result:0:joins", None, [56]], ["@total", None, 499]]),
        run("bridge: A exits at 120, the take, B enters at 5 right after it; the clip between moves on", c, [bri],
            [["p1", "duration_frames", 120], ["@start:c1", None, 120], ["c1", "duration_frames", 72], ["@start:p3", None, 192],
             ["p3", "source_in_frame", 5], ["p3", "duration_frames", 119], ["@start:p2", None, 311], ["@marker:m1", None, 311],
             ["@result:0:joins", None, [120, 192]], ["@total", None, 511]]),
        run("the take's own audio choice wins over the parent's", c, [{**ext, "take": {**new_take("tE", 55), "audio": "off"}}],
            [["c1", "audio", "off"], ["@start:c1", None, 120]]),
        run("extend then undo-able second extend of the new take chains seams", c,
            [ext, {"op": "place_with_parent", "clip": "c1", "relation": "extends", "seams": {"exit": 51}, "take": new_take("tF", 55)}],
            [["c1", "duration_frames", 51], ["@start:c2", None, 171], ["c2", "duration_frames", 55], ["@start:p2", None, 226], ["@result:1:joins", None, [171]]],
            steps=True),
        refuse("extend needs seams.exit", c, [{**ext, "seams": {"entry": 5}}], "invalid_op", 0),
        refuse("next is for bridges only", c, [{**ext, "next": "p3"}], "invalid_op", 0),
        refuse("a bridge needs next", c, [{k: v for k, v in bri.items() if k != "next"}], "invalid_op", 0),
        refuse("a bridge to itself is refused", c, [{**bri, "next": "p1"}], "invalid_op", 0),
        refuse("a seam past the parent's frames is out of range", c, [{**ext, "seams": {"exit": 125}}], "out_of_range", 0),
        refuse("a seam at the parent's in point leaves nothing", c, [{**ext, "seams": {"exit": 0}}], "out_of_range", 0),
        refuse("an unknown relation is refused", c, [{**ext, "relation": "loops"}], "invalid_op", 0),
        refuse("a parent on the overlay track is refused", c, [{**ext, "clip": "o1"}], "invalid_op", 0),
        refuse("a still has no continuation", still, [{**ext, "clip": "p2"}], "invalid_op", 0),
        refuse("a locked storyline refuses", locked, [ext], "locked", 0),
        refuse("an unknown parent is not found", c, [{**ext, "clip": "zz"}], "not_found", 0),
    ]


def main():
    for name, cases in suites().items():
        # A ``before`` shared by several cases is stored once under ``states``;
        # a case names it by label. One JSON line per state/case keeps diffs readable.
        states: dict[str, dict] = {}
        for case in cases:
            key = "before" if "before" in case else "state"
            text = json.dumps(case[key], sort_keys=True)
            label = next((k for k, v in states.items() if json.dumps(v, sort_keys=True) == text), None)
            if label is None:
                label = f"s{len(states) + 1}"
                states[label] = case[key]
            case[key] = label
        dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))  # noqa: E731
        lines = ["{", f' "suite": {dump(name)},', ' "states": {']
        lines += [f"  {dump(k)}: {dump(v)}" + ("," if i < len(states) - 1 else "") for i, (k, v) in enumerate(states.items())]
        lines += [" },", ' "cases": [']
        lines += [f"  {dump(c)}" + ("," if i < len(cases) - 1 else "") for i, c in enumerate(cases)]
        lines += [" ]", "}"]
        path = HERE / f"{name}.json"
        path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        json.loads(path.read_text(encoding="utf-8"))
        print(path.name, len(cases))


if __name__ == "__main__":
    main()