"""Place job record rules (timeline/place_jobs.py) and accept on a shared place: pure, no store, no route."""
from __future__ import annotations

import copy

import pytest

from tests.backend.test_r4_place_model import TC, abc, code_of, place, v1
from tests.backend.test_r4_place_model import ops as _ops
import importlib

jobs = importlib.import_module(place.__name__.rsplit(".", 1)[0] + ".place_jobs")
P = "p_synthetic"
J1, J2 = "studio:" + "1" * 32, "studio:" + "2" * 32
R1 = "studio:" + "e" * 32


def _binding():
    state, _ = place.bind(abc(), {"clip": v1(abc())["C"]["id"]})
    return state, place.binding(state, {"clip": v1(state)["C"]["id"]}, project_id=P, revision=3)


def test_register_finish_settle_and_their_no_ops():
    _state, binding = _binding()
    ledger = jobs.empty(P)
    one, entry = jobs.register(ledger, J1, binding, "hermes")
    assert entry["status"] == "pending" and ledger["jobs"] == [], "the input is not changed"
    same, _ = jobs.register(one, J1, binding, "hermes")
    assert same is one
    assert code_of(jobs.register, one, J1, {**binding, "clip": "c1"}, "hermes") == "job_bound_elsewhere"
    assert code_of(jobs.register, one, "C:/x.mp4", binding, "hermes") == "invalid_op"
    done, entry = jobs.finish(one, J1, R1)
    assert entry["status"] == "finished" and jobs.finish(done, J1, R1)[0] is done
    assert code_of(jobs.finish, done, J1, "studio:" + "f" * 32) == "job_result_differs"
    assert code_of(jobs.finish, done, J2, R1) == "job_unknown"
    assert code_of(jobs.finish, one, J1, "C:/x.mp4") == "unverified_ref"
    attached = jobs.settle(done, J1, revision=4)
    assert jobs.entry_of(attached, J1)["attached_revision"] == 4 and jobs.settle(attached, J1, revision=9) is attached
    jobs.check({**attached, "revision": 1}, P)


def test_one_result_for_two_jobs_is_recorded_as_refused():
    _state, binding = _binding()
    ledger, _ = jobs.register(jobs.empty(P), J1, binding, "hermes")
    ledger, _ = jobs.register(ledger, J2, binding, "artist")
    ledger, _ = jobs.finish(ledger, J1, R1)
    ledger, entry = jobs.finish(ledger, J2, R1)
    assert entry["status"] == "refused" and entry["outcome"]["code"] == "result_bound_elsewhere"


@pytest.mark.parametrize("mutate", [
    lambda l: l.update(project_id="other"), lambda l: l["jobs"][0].update(status="attached"),
    lambda l: l["jobs"][0].update(result="C:/x.mp4", status="finished"), lambda l: l["jobs"][0].update(extra=1),
    lambda l: l["jobs"].append(copy.deepcopy(l["jobs"][0])), lambda l: l["jobs"][0]["binding"].update(project_id="other"),
    lambda l: l["jobs"][0].update(status="refused", result=R1), lambda l: l["jobs"][0].update(by="someone"),
])
def test_a_hand_edited_job_record_is_refused(mutate):
    _state, binding = _binding()
    ledger, _ = jobs.register(jobs.empty(P), J1, binding, "hermes")
    bad = copy.deepcopy(ledger)
    mutate(bad)
    assert code_of(jobs.check, bad, P) == "invalid_timeline"


def test_accept_refuses_a_place_a_split_now_shares():
    state, binding = _binding()
    clip = v1(state)["C"]["id"]
    item = v1(state)["C"]
    middle = sum(i["duration_frames"] for i in state["timelines"][0]["tracks"][0]["items"][:2]) + item["duration_frames"] // 2
    split, _ = _ops.apply_ops(state, [{"op": "split", "at_frame": middle}])
    assert place.alternatives(split, {"clip": clip})["shared"] is True
    assert code_of(place.accept, split, binding, R1, project_id=P) == "place_changed"
    assert place.accept(state, binding, R1, project_id=P)[1]["added"] is True and binding["source_ref"] == TC
