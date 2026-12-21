"""CUT-129: the place-job record of a submit made for a place (pure model, no I/O).

* register(..., request=) records which generation request made the job ({id, kind}: the client request id of a Video
  take or the operation id of an Image picture); the same request again is a no-op, another request under the same job
  id is refused (job_bound_elsewhere), so a replay can never rebind elsewhere;
* withdraw removes a pending job whose submit made no job (refused before a job existed, or failed at once); a job that
  finished, attached or was refused is never withdrawn;
* records written before this key (no "request") still read; an invalid request key is refused.
"""
from __future__ import annotations

import pytest

from tests.backend.test_r4_place_jobs_model import P, _binding
from tests.backend.test_r4_place_jobs_model import jobs as model
from tests.backend.test_r4_place_model import code_of

J = "studio:" + "1" * 32
K = "studio:" + "2" * 32
REQ = {"id": "loop-request-1", "kind": "video"}


def test_register_records_the_request_and_a_replay_is_a_no_op():
    _state, binding = _binding()
    ledger, entry = model.register(model.empty(P), J, binding, "hermes", request=REQ)
    assert entry["request"] == REQ and model.check(ledger, P) is ledger
    again, same = model.register(ledger, J, binding, "hermes", request=REQ)
    assert again is ledger and same == entry
    assert code_of(model.register, ledger, J, binding, "hermes", request={"id": "other", "kind": "video"}) == "job_bound_elsewhere"
    assert model.public(entry)["request"] == REQ


def test_without_a_request_the_record_is_as_before():
    _state, binding = _binding()
    ledger, entry = model.register(model.empty(P), J, binding, "hermes")
    assert "request" not in entry and "request" not in model.public(entry)


@pytest.mark.parametrize("bad", [{"id": "", "kind": "video"}, {"id": "x", "kind": "music"}, {"id": "x"}, "x", {"id": "x" * 200, "kind": "image"}])
def test_an_invalid_request_is_refused(bad):
    _state, binding = _binding()
    ledger, _ = model.register(model.empty(P), J, binding, "hermes", request=REQ)
    broken = {**ledger, "jobs": [{**ledger["jobs"][0], "request": bad}]}
    assert code_of(model.check, broken, P) == "invalid_timeline"


def test_withdraw_removes_only_a_pending_job():
    _state, binding = _binding()
    ledger, _ = model.register(model.empty(P), J, binding, "hermes", request=REQ)
    ledger, _ = model.register(ledger, K, binding, "hermes", request={"id": "loop-request-2", "kind": "video"})
    out = model.withdraw(ledger, J)
    assert [e["job_id"] for e in out["jobs"]] == [K] and [e["job_id"] for e in ledger["jobs"]] == [J, K]
    finished, _ = model.finish(ledger, K, K)
    assert model.withdraw(finished, K) is finished, "a finished job is never withdrawn"
    assert model.withdraw(ledger, "studio:" + "3" * 32) is ledger, "an unknown job: nothing to withdraw"


def test_the_in_flight_mark_is_kept_with_the_request_and_dropped_when_submitted():
    _state, binding = _binding()
    ledger, entry = model.register(model.empty(P), J, binding, "hermes", request=REQ, submitting="123:456")
    assert entry["submitting"] == {"owner": "123:456"} and model.check(ledger, P) is ledger
    done = model.submitted(ledger, J)
    assert "submitting" not in done["jobs"][0] and model.submitted(done, J) is done
    plain, plain_entry = model.register(model.empty(P), K, binding, "hermes", submitting="123:456")
    assert "submitting" not in plain_entry, "only a submit for a place (with its request) carries the mark"
    broken = {**ledger, "jobs": [{**ledger["jobs"][0], "submitting": {"owner": ""}}]}
    assert code_of(model.check, broken, P) == "invalid_timeline"


def test_an_ended_job_is_refused_without_a_result_and_makes_room():
    _state, binding = _binding()
    ledger, _ = model.register(model.empty(P), J, binding, "hermes", request=REQ, submitting="1:2")
    out = model.ended(ledger, J, "job_failed", "the take ended failed: execution_failed")
    entry = out["jobs"][0]
    assert (entry["status"], entry["result"], entry["outcome"]["code"]) == ("refused", None, "job_failed") and "submitting" not in entry
    assert model.check(out, P) is out and model.ended(out, J, "job_failed", "x") is out
    assert code_of(model.ended, ledger, J, "place_gone", "x") == "invalid_op"
    broken = {**out, "jobs": [{**entry, "outcome": {"code": "place_gone", "message": "x"}}]}
    assert code_of(model.check, broken, P) == "invalid_timeline", "only an ended job is refused without a result"
