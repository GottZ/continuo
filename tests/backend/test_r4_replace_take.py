"""CUT-129: replace_take, the way back from Cut to generation, one verb for hand and Hermes.

Same synthetic project and fake ledger as test_r4_place_jobs.py (A and C takes of the Video shot, B registered footage;
B and C bound with three alternatives). continuo_timeline_replace_take {expected_revision, clip, timeline?, job_id?}:
* a clip without its own place is bound first (one revision, labelled; nothing visible changes, nothing is selected);
* the answer is the context a generator needs: project, timeline, clip, place, revision, source take, the clip's shown
  source range (in, frames read, out), its length, source rate and the cut's rate, its neighbours' ids;
* with job_id the pending job binding is registered (the same record continuo_timeline_place_job_bind writes);
* a clip that already has its own place writes nothing; a stale revision is refused first; the page (by artist) and
  Hermes get the same context.
"""
from __future__ import annotations

import asyncio
import json

from tests.backend.test_r4_place_jobs import J, _jobs_read, _ledger, jobs  # noqa: F401
from tests.backend.test_r4_place_route import TA, TC, _abc, _file, _read, _v1, api, env, media  # noqa: F401
from tests.backend.test_agent_route_tools import load_tools


def _replace(env, clip, revision, **extra):
    return env.call("continuo_timeline_replace_take", project_ref=env.ref, expected_revision=revision, clip=clip, **extra)


def test_replace_take_binds_an_unbound_clip_once_and_answers_the_generator_context(jobs):
    env, p = jobs.env, jobs.p
    a = p.clips["A"]["id"]
    before_state = _read(env)[1]
    out = _replace(env, a, p.revision, job_id=J[0])
    assert out["ok"], out
    data = out["data"]
    revision, state = _read(env)
    assert revision == p.revision + 1 and data["revision"] == revision and data["bound"] == {"place": "place_3", "created": True}
    rows = env.call("continuo_timeline_revisions", project_ref=env.ref)["data"]["revisions"]
    assert rows[0]["label"] == "Hermes: Own alternatives"
    clip = _v1(state)["A"]
    assert {k: v for k, v in clip.items() if k != "source"} == {k: v for k, v in _v1(before_state)["A"].items() if k != "source"}
    assert clip["source"] == {"kind": "take", "ref": TA, "slot": "place_3"}, "nothing visible changes"
    assert next(s for s in state["slots"] if s["id"] == "place_3") == {"id": "place_3", "name": "A", "shot_id": None, "takes": [TA], "selected": TA}
    assert data["context"] == {
        "project_id": env.ref["project_id"], "timeline": "tl_1", "clip": a, "place": "place_3", "revision": revision,
        "source_ref": TA, "kind": "take", "source_in_frame": 10, "source_frames": 48, "source_out_frame": 58, "duration_frames": 48,
        "source_rate": {"num": 24, "den": 1}, "timeline_rate": {"num": 24, "den": 1}, "media_frames": 121,
        "previous_clip": None, "next_clip": p.clips["B"]["id"], "alternatives": [TA], "selected": TA,
        "retime": None, "reverse": False, "speed": {"num": 1, "den": 1}, "speed_curve": None}
    assert data["job"]["job_id"] == J[0] and data["job"]["status"] == "pending" and data["job"]["place"] == "place_3"
    assert _jobs_read(env)[J[0]]["revision"] == revision


def test_a_bound_clip_writes_nothing_and_hand_equals_hermes(jobs):
    env, p = jobs.env, jobs.p
    c = p.clips["C"]["id"]
    files = (_file(env), _ledger(env))
    hermes = _replace(env, c, p.revision)
    assert hermes["ok"] and hermes["data"]["bound"] == {"place": "place_2", "created": False}, hermes
    assert (_file(env), _ledger(env)) == files and _read(env)[0] == p.revision, "no job id, already bound: nothing written"
    ctx = hermes["data"]["context"]
    assert (ctx["previous_clip"], ctx["next_clip"], ctx["alternatives"][0], ctx["selected"]) == (p.clips["B"]["id"], None, TC, TC)
    request = env.api.TimelineReplaceTakeRequest(project_ref=env.ref, expected_revision=p.revision, clip=c, by="artist")
    hand = asyncio.run(env.api.projects_timeline_replace_take(request))
    assert hand == hermes["data"], "the page gets the same answer"


def test_stale_revision_first_and_refusals_write_nothing(jobs):
    env, p = jobs.env, jobs.p
    files = (_file(env), _ledger(env))
    stale = _replace(env, p.clips["A"]["id"], p.revision - 1, job_id=J[1])
    assert stale["data"]["error"]["code"] == "timeline_conflict"
    assert _replace(env, "c99", p.revision)["data"]["error"]["code"] == "not_found"
    assert _replace(env, p.clips["A"]["id"], p.revision, job_id="C:/x.mp4")["data"]["error"]["code"] == "invalid_op"
    assert (_file(env), _ledger(env)) == files


def test_the_tool_is_described_for_hermes():
    names = {name: d for name, _m, _p, d in load_tools().ROUTE_TOOLS}
    text = names["continuo_timeline_replace_take"]
    assert "never selects" in text and "job_id" in text and "source_in_frame" in text
