"""What a take for a place gets from the place when the caller did not set it (real /submit).

* length: a target with a length setting and no duration_seconds from the caller gets the shortest length on the
  target's own grid that holds the clip's shown range (generation/take_length.py, the rules Hermes and the page read);
  the answer names wanted (shot) and actual (take) frames and seconds, holds_shot and the note - never rounded silently;
* a caller's own duration_seconds is kept; the answer still names what the clip shows;
* an H3 continuation target gets its source from the neighbour the role means (extend: the previous clip's take and
  its last shown frame; prepend: the next clip's take and its first shown frame); a footage neighbour is left to the
  caller, with the reason; the prompt is never touched;
* a replay derives the same args, so it stays the same request.
"""
from __future__ import annotations

from tests.backend.test_r4_loop_video import ARGS, _place, engine, submit  # noqa: F401
from tests.backend.test_r4_place_jobs_real import real  # noqa: F401
from tests.backend.test_r4_place_route import TA, _read, api, env, media  # noqa: F401

NO_LENGTH = {k: v for k, v in ARGS.items() if k != "duration_seconds"}


def test_the_length_is_derived_on_the_targets_grid_and_named(real, engine):
    env, p = real.env, real.p
    out = submit(env, "loop-len", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]), args=NO_LENGTH)
    length = out["place"]["defaults"]["length"]
    assert length == {"set_by": "place", "wanted_frames": 48, "wanted_seconds": 2.0, "take_frames": 107, "take_seconds": 4.458,
                      "holds_shot": True, "args": {"duration_seconds": 4}, "note": length["note"]}, length
    assert "4.46 s (107 frames" in length["note"]
    assert env.api._read_ledger_row(out["details"]["id"]).request["args"]["duration_seconds"] == 4
    assert out["details"]["requested"]["prompt"] == ARGS["prompt"], "the prompt is never touched"


def test_a_callers_length_is_kept(real, engine):
    env, p = real.env, real.p
    out = submit(env, "loop-len-own", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]))
    length = out["place"]["defaults"]["length"]
    assert (length["set_by"], length["wanted_frames"], length["args"]) == ("caller", 48, {"duration_seconds": 5}), length
    assert env.api._read_ledger_row(out["details"]["id"]).request["args"]["duration_seconds"] == 5


def test_a_replay_derives_the_same_args(real, engine):
    env, p = real.env, real.p
    target = _place(env, _read(env)[0], p.clips["B"]["id"])
    first = submit(env, "loop-len-r", for_place=target, args=NO_LENGTH, requested_basename="b-len.mp4")
    again = submit(env, "loop-len-r", for_place=target, args=NO_LENGTH, requested_basename="b-len.mp4")
    assert again["details"]["id"] == first["details"]["id"], again


def test_a_continuation_takes_its_source_from_the_neighbour_its_role_means(real, engine):
    env, p = real.env, real.p
    scalar = {"prompt": "on from A", "seed": 1, "steps": 8, "sampler_name": "res_multistep", "scheduler": "simple"}
    extend = submit(env, "loop-ext", for_place=_place(env, _read(env)[0], p.clips["B"]["id"]), args=scalar,
                    target_id="minimax-h3-extend-mctx-v1")
    derived = extend["place"]["defaults"]["continuation"]
    assert derived == {"role": "extend", "source": {"clip": p.clips["A"]["id"], "ref": TA, "frame": 57}}, extend["place"]["defaults"]
    prepend = submit(env, "loop-pre", for_place=_place(env, _read(env)[0], p.clips["A"]["id"]), args=scalar,
                     target_id="minimax-h3-prepend-mctx-v1")
    left = prepend["place"]["defaults"]
    assert left["continuation"] is None and any(item["arg"] == "source" for item in left["left_to_caller"]), left
    assert prepend["place"]["job"] is None, "no source: the submit made no job and the registration is withdrawn"


# The frame a continuation starts from is the neighbour's last / first SHOWN
# frame (speed_curve.source_map), for a faster, reversed, ramped or held neighbour; a caller's own source is never
# overwritten; a bridge with one side missing derives nothing.
import pytest  # noqa: E402

from tests.backend.test_r4_place_route import _apply  # noqa: E402

CALLER = {"prompt": "P", "seed": 3, "steps": 8, "sampler_name": "res_multistep", "scheduler": "simple"}
EDITS = {"200": [{"op": "set_retime", "clip": "A", "percent": 200}], "reverse": [{"op": "set_retime", "clip": "A", "percent": 100, "reverse": True}],
         "ramp": [{"op": "set_speed_curve", "clip": "A", "keys": [{"frame": 0, "percent": 100, "ease": "linear"}, {"frame": 20, "percent": 30, "ease": "smooth"}]}],
         "hold": [{"op": "add_hold", "clip": "A", "frame": 40, "duration_frames": 6}], "reverseC": [{"op": "set_retime", "clip": "C", "percent": 100, "reverse": True}],
         "200C": [{"op": "set_retime", "clip": "C", "percent": 200}]}


def _derive(env, state, clip, target, args):
    a = env.api
    request = a.SubmitRequest(schema="studio.generation-request/1", provider_id="comfyui-local", target_id=target, client_request_id="d",
                              args=args, project_id=env.ref["project_id"], project_ref=a.ProjectReference(**env.ref))
    context = a._timeline_replace_context(state, {"clip": clip}, env.ref["project_id"], 0)
    return a._place_submit_defaults(request, context, state)


@pytest.mark.parametrize("edit", sorted(EDITS))
def test_l5_the_source_frame_is_the_neighbours_shown_frame(real, edit):
    env, p = real.env, real.p
    a = env.api
    ids = {k: p.clips[k]["id"] for k in "ABC"}
    ops = [{**op, "clip": ids[op["clip"]]} for op in EDITS[edit]]
    out = _apply(env, _read(env)[0], ops)
    assert out["ok"], out
    state = a._timeline_shot_link(_read(env)[1], env.store, str(env.directory), env.ref["project_id"])
    items = {i["id"]: i for i in state["timelines"][0]["tracks"][0]["items"]}
    rate = state["timelines"][0]["rate"]
    shown = a._timeline_module("speed_curve").source_map
    req, d = _derive(env, state, ids["B"], "minimax-h3-extend-mctx-v1", dict(CALLER))
    assert req.args["source_frame"] == shown(items[ids["A"]], rate)[-1], (edit, d)
    if items[ids["C"]]["source"]["kind"] == "take":
        req, d = _derive(env, state, ids["B"], "minimax-h3-prepend-mctx-v1", dict(CALLER))
        assert req.args["source_frame"] == shown(items[ids["C"]], rate)[0], (edit, d)
    assert all(req.args[k] == v for k, v in CALLER.items())


def test_a_callers_own_source_is_never_overwritten_and_half_a_bridge_derives_nothing(real):
    env, p = real.env, real.p
    assert _apply(env, _read(env)[0], [{"op": "bind_place", "clip": p.clips["A"]["id"]}])["ok"]
    state = env.api._timeline_shot_link(_read(env)[1], env.store, str(env.directory), env.ref["project_id"])
    req, d = _derive(env, state, p.clips["B"]["id"], "minimax-h3-extend-mctx-v1", dict(CALLER, source="C:/mine.mp4"))
    assert req.args["source"] == "C:/mine.mp4" and "source_frame" not in req.args and d["continuation"] is None, d
    assert _apply(env, _read(env)[0], [{"op": "delete", "clips": [p.clips["C"]["id"]]}])["ok"]  # B: a take before, nothing after
    state = env.api._timeline_shot_link(_read(env)[1], env.store, str(env.directory), env.ref["project_id"])
    req, d = _derive(env, state, p.clips["B"]["id"], "minimax-h3-bridge-mctx-v1", dict(CALLER))
    assert d["continuation"] is None and "source" not in req.args and "target" not in req.args, d
    assert [x["arg"] for x in d["left_to_caller"]] == ["target"], d
