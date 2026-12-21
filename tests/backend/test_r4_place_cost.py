"""Q1 and Q3: what a place verb costs on a large cut with a full history (synthetic, ffmpeg media).

Fixture: 300 footage clips on V1, each on its own place with two alternatives, then 100
more revisions (the kept history is full). Timings are medians of dry runs through the real apply route.
* Q1: a place verb (swap_take on a place, add_alternative, replace_take on a bound clip) costs at most a fixed budget
  relative to set_label (before the place mark: 3.2 s / 3.1 s / 3.0 s against 0.24 s);
* Q3: a batch of place verbs grows linearly: 300 binds in one apply cost at most 20 times 30 binds (the quadratic replay
  took 290 s), the answer equals the model's answer for the same ops, and the real apply is one revision.
Measured values are written to $R4_COST_OUT (JSON) when set.
"""
from __future__ import annotations

import json
import os
import statistics
import time

import pytest

from tests.backend.test_r4_place_route import _apply, _footage, _read, api, env, media  # noqa: F401

CLIPS = 300
OUT: dict = {}


def _median(fn, n=3):
    times = []
    for _ in range(n):
        start = time.perf_counter()
        out = fn()
        times.append(time.perf_counter() - start)
        assert out["ok"], out
    return statistics.median(times)


def _save():
    path = os.environ.get("R4_COST_OUT")
    if path:
        old = json.loads(open(path, encoding="utf-8").read()) if os.path.exists(path) else {}
        old.update(OUT)
        open(path, "w", encoding="utf-8").write(json.dumps(old, indent=1))


def _cut(env, bound):
    fb, c3, b3 = _footage(env, "b", "c3", "b3")
    out = _apply(env, 0, [{"op": "append", "clip": {"source": {"kind": "media", "ref": fb}, "label": f"k{i}", "duration_frames": 24,
                                                   "source_in_frame": 0}} for i in range(CLIPS)], by="artist")
    assert out["ok"], out
    revision, state = _read(env)
    ids = [i["id"] for i in state["timelines"][0]["tracks"][0]["items"]]
    if bound:
        ops = env.api._timeline_module("ops")
        state, _ = ops.apply_ops(state, [{"op": "add_alternative", "clip": c, "ref": c3} for c in ids])
        written = env.store.write_timeline(env.directory, project_id=env.ref["project_id"], expected_revision=revision, state=state, label="bound")
        revision = written["revision"]
        for n in range(100):
            item = state["timelines"][0]["tracks"][0]["items"][n]
            item["label"] = f"L{n}"
            revision = env.store.write_timeline(env.directory, project_id=env.ref["project_id"], expected_revision=revision, state=state,
                                                label="rename")["revision"]
    return ids, fb, c3, b3


def test_q1_a_place_verb_costs_a_fixed_budget_relative_to_set_label(env):
    ids, _fb, c3, b3 = _cut(env, bound=True)
    assert len(env.call("continuo_timeline_revisions", project_ref=env.ref)["data"]["revisions"]) == 100

    def apply(ops):
        return lambda: env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=_read(env)[0], ops=ops, dry_run=True)

    label = _median(apply([{"op": "set_label", "clip": ids[1], "label": "x"}]))
    swap = _median(apply([{"op": "swap_take", "clip": ids[2], "ref": c3}]))
    add = _median(apply([{"op": "add_alternative", "clip": ids[3], "ref": b3}]))
    replace = _median(lambda: env.call("continuo_timeline_replace_take", project_ref=env.ref, expected_revision=_read(env)[0], clip=ids[5]))
    OUT.update({"set_label_s": round(label, 3), "swap_take_s": round(swap, 3), "add_alternative_s": round(add, 3),
                "replace_take_bound_s": round(replace, 3)})
    _save()
    budget = 3 * label + 0.3
    assert swap <= budget and add <= budget and replace <= budget, OUT


def test_q3_a_batch_of_place_verbs_is_near_linear_and_answers_as_the_model(env):
    ids, fb, c3, _b3 = _cut(env, bound=False)
    revision, state = _read(env)

    def batch(n):
        return [{"op": "add_alternative", "clip": c, "ref": c3} for c in ids[:n]]

    start = time.perf_counter()
    small = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=revision, ops=batch(30), dry_run=True)
    t30 = time.perf_counter() - start
    start = time.perf_counter()
    large = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=revision, ops=batch(CLIPS), dry_run=True)
    t300 = time.perf_counter() - start
    OUT.update({"batch_30_s": round(t30, 3), "batch_300_s": round(t300, 3)})
    _save()
    assert small["ok"] and large["ok"], (small, large)
    model, results = env.api._timeline_module("ops").apply_ops(state, batch(CLIPS))
    assert large["data"]["results"] == results, "the route answers what the model answers"
    assert t300 <= 20 * t30, OUT
    landed = env.call("continuo_timeline_apply", project_ref=env.ref, expected_revision=revision, ops=batch(CLIPS))
    assert landed["ok"] and landed["data"]["revision"] == revision + 1 and _read(env)[0] == revision + 1
