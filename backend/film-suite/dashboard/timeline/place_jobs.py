"""Generation jobs for a clip's own place: the job record and its binding.

A generation request made for a bound clip (one with its own, unshared place) records here, by the job's id, the
binding ops_place.binding answers: project, timeline, clip, place, revision and the source take the clip played.
The ledger is state/timeline.place-jobs.json, its own file next to the timeline (the timeline document and its
schema do not change). A job moves pending -> finished (its result take is known) -> attached (the result joined
that place, once, in one timeline revision) or refused (with the visible code: place_gone, place_changed, locked,
too_many_alternatives, source_offline, result_bound_elsewhere, duplicate_of ...). Nothing is matched by file name or
order: a result names its job id, a job names its binding; only exactly the same bytes (sha256) as an alternative of
its place make a result a duplicate.

Pure: no I/O; every function returns a new ledger (or the same object when nothing changes) and refuses with a
coded TimelineError, leaving its input as it was. The route (projects/timeline_place_jobs_1.py) owns reading,
writing (with the ledger's own revision) and applying the result to the timeline.
"""
from __future__ import annotations

import copy
import json
from typing import Any

from .schema import TimelineError, fail

SCHEMA = "studio.place-jobs/1"
MAX_JOBS = 200
MAX_BYTES = 1 << 20
STATUSES = ("pending", "finished", "attached", "refused")
ENTRY_KEYS = {"job_id", "binding", "by", "status", "result", "outcome", "attached_revision"}
# The revision an attach is about to write, recorded before the timeline write (absent in records written
# before it). With it a later reconcile tells "attached at N, removed by the artist since" from "never attached".
INTENT_KEY = "attach_at"
BINDING_KEYS = {"project_id", "timeline", "clip", "place", "revision", "source_ref"}
# The generation request a submit made for a place (Video client_request_id, Image operation_id) and its
# kind, recorded with the job (absent in records written without it). A replay of the request is matched by it.
REQUEST_KEY = "request"
REQUEST_KINDS = ("video", "image")
# A submit for a place in flight: {owner: the process token (pid:start)} from the registration until the
# submit answered; reconcile never withdraws while that process lives. Absent in every other record.
SUBMIT_KEY = "submitting"
# A job that ended without a result (failed, cancelled) is refused with one of these codes and no result;
# like every refusal it is settled (never attached) and the oldest settled records make room under MAX_JOBS.
END_CODES = ("job_failed", "job_cancelled")
# A finished result whose file has exactly the bytes of an alternative already at its place is refused with this code;
# its outcome also names that alternative ({code, message, existing}); the result stays in Media, nothing is deleted.
DUPLICATE_CODE = "duplicate_of"


def empty(project_id: str) -> dict[str, Any]:
    return {"schema": SCHEMA, "project_id": project_id, "revision": 0, "jobs": []}


def _invalid(path: str, what: str) -> None:
    fail("invalid_timeline", f"place jobs {path}: {what}")


def _text(value: Any, path: str, maximum: int = 4096) -> None:
    if type(value) is not str or not 1 <= len(value) <= maximum:
        _invalid(path, f"must be text of 1..{maximum} characters")


def check(value: Any, project_id: str) -> dict[str, Any]:
    """Validate a whole ledger; returns it unchanged."""
    from .ops_place import ref_kind
    if type(value) is not dict or set(value) != {"schema", "project_id", "revision", "jobs"}:
        _invalid("", "must be {schema, project_id, revision, jobs}")
    if value["schema"] != SCHEMA or value["project_id"] != project_id:
        _invalid("schema", "names another schema or project")
    if type(value["revision"]) is not int or value["revision"] < 0:
        _invalid("revision", "must be an integer >= 0")
    jobs = value["jobs"]
    if type(jobs) is not list or len(jobs) > MAX_JOBS:
        _invalid("jobs", f"must be a list of at most {MAX_JOBS}")
    seen: set[str] = set()
    for index, entry in enumerate(jobs):
        path = f"jobs[{index}]"
        if type(entry) is not dict or set(entry) - {INTENT_KEY, REQUEST_KEY, SUBMIT_KEY} != ENTRY_KEYS:
            _invalid(path, "has other fields")
        if SUBMIT_KEY in entry and (type(entry[SUBMIT_KEY]) is not dict or set(entry[SUBMIT_KEY]) != {"owner"} or REQUEST_KEY not in entry):
            _invalid(path + "." + SUBMIT_KEY, "must be {owner} of a submit for a place")
        if SUBMIT_KEY in entry:
            _text(entry[SUBMIT_KEY]["owner"], path + "." + SUBMIT_KEY + ".owner", 64)
        if REQUEST_KEY in entry:
            _request(entry[REQUEST_KEY], path + "." + REQUEST_KEY)
        intent = entry.get(INTENT_KEY)
        if intent is not None and (type(intent) is not int or intent < 1 or entry["status"] != "finished"):
            _invalid(path + "." + INTENT_KEY, "only a finished job names the revision its attach writes")
        if ref_kind(entry["job_id"]) not in ("take", "picture") or entry["job_id"] in seen:
            _invalid(path + ".job_id", "must be a take or picture id (the job's own result), once")
        seen.add(entry["job_id"])
        binding = entry["binding"]
        if type(binding) is not dict or set(binding) != BINDING_KEYS or binding["project_id"] != project_id:
            _invalid(path + ".binding", "must be a binding of this project")
        for key in ("timeline", "clip", "place"):
            _text(binding[key], f"{path}.binding.{key}", 64)
        if type(binding["revision"]) is not int or binding["revision"] < 0 or ref_kind(binding["source_ref"]) is None:
            _invalid(path + ".binding", "revision and source_ref are invalid")
        if entry["by"] not in ("artist", "hermes") or entry["status"] not in STATUSES:
            _invalid(path, "by or status is invalid")
        ended = entry["status"] == "refused" and (entry["outcome"] or {}).get("code") in END_CODES and entry["result"] is None
        if ((entry["result"] is None) != (entry["status"] == "pending") and not ended) or (entry["result"] is not None and ref_kind(entry["result"]) is None):
            _invalid(path + ".result", "a result is a verified id, exactly when the job finished")
        outcome = entry["outcome"]
        if (outcome is None) != (entry["status"] != "refused"):
            _invalid(path + ".outcome", "only a refused job has an outcome")
        if outcome is not None and (type(outcome) is not dict or set(outcome) - {"existing"} != {"code", "message"}
                                    or ("existing" in outcome) != (outcome.get("code") == DUPLICATE_CODE)
                                    or ("existing" in outcome and ref_kind(outcome["existing"]) is None)):
            _invalid(path + ".outcome", "must be {code, message} (a duplicate_of also names the existing alternative)")
        if outcome is not None:
            _text(outcome["code"], path + ".outcome.code", 64)
            _text(outcome["message"], path + ".outcome.message", 400)
        attached = entry["attached_revision"]
        if (attached is None) != (entry["status"] != "attached") or (attached is not None and (type(attached) is not int or attached < 0)):
            _invalid(path + ".attached_revision", "only an attached job names the revision it landed in")
    return value


def _request(value: Any, path: str) -> None:
    if type(value) is not dict or set(value) != {"id", "kind"} or value["kind"] not in REQUEST_KINDS:
        _invalid(path, "must be {id, kind} of a video or image request")
    _text(value["id"], path + ".id", 128)


def payload(ledger: dict[str, Any]) -> bytes:
    return (json.dumps(ledger, ensure_ascii=False, sort_keys=True, indent=1) + "\n").encode("utf-8")


def entry_of(ledger: dict[str, Any], job_id: Any) -> dict[str, Any]:
    found = next((e for e in ledger["jobs"] if e["job_id"] == job_id), None)
    if found is None:
        fail("job_unknown", f"{str(job_id)[:80]!r} is not a job of a place of this project")
    return found


def _with(ledger: dict[str, Any], job_id: str, **changes: Any) -> dict[str, Any]:
    out = copy.deepcopy(ledger)
    entry = next(e for e in out["jobs"] if e["job_id"] == job_id)
    entry.update(copy.deepcopy(changes))
    return out


def register(ledger: dict[str, Any], job_id: Any, binding: dict[str, Any], by: str,
             request: dict[str, Any] | None = None, submitting: str | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """A generation request for a bound clip records its binding under the job id; the same request again is a no-op,
    another binding or another request for the same job id is refused (job_bound_elsewhere). ``request``:
    the submit that made the job, {id, kind}."""
    from .ops_place import ref_kind
    if ref_kind(job_id) not in ("take", "picture"):
        fail("invalid_op", "job_id must be the take or picture id of the generation job")
    if request is not None:
        _request(request, REQUEST_KEY)
    old = next((e for e in ledger["jobs"] if e["job_id"] == job_id), None)
    if old is not None:
        if old["binding"] != binding or old.get(REQUEST_KEY) != request:
            fail("job_bound_elsewhere", f"{job_id} is bound to {old['binding']['place']} of {old['binding']['clip']}")
        return ledger, old
    out = copy.deepcopy(ledger)
    entry = {"job_id": job_id, "binding": copy.deepcopy(binding), "by": by, "status": "pending", "result": None, "outcome": None,
             "attached_revision": None, **({REQUEST_KEY: copy.deepcopy(request)} if request is not None else {}),
             **({SUBMIT_KEY: {"owner": submitting}} if submitting is not None and request is not None else {})}
    out["jobs"].append(entry)
    _prune(out)
    return out, entry


def _prune(ledger: dict[str, Any]) -> None:
    """At most MAX_JOBS: the oldest settled jobs (attached, refused) go first; open ones are never dropped."""
    while len(ledger["jobs"]) > MAX_JOBS:
        index = next((i for i, e in enumerate(ledger["jobs"]) if e["status"] in ("attached", "refused")), None)
        if index is None:
            fail("too_many_jobs", f"{MAX_JOBS} place jobs are still open")
        ledger["jobs"].pop(index)


def finish(ledger: dict[str, Any], job_id: Any, ref: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """The job's result take is known (the job layer reports it by job id). The same report again is a no-op; another
    result for a finished job is refused (job_result_differs); a result another job of a place already holds is
    recorded as refused (result_bound_elsewhere), never attached a second time."""
    from .ops_place import ref_kind
    entry = entry_of(ledger, job_id)
    if ref_kind(ref) is None:
        fail("unverified_ref", "a job result is a take, picture or footage id")
    if entry["status"] != "pending":
        if entry["result"] != ref:
            fail("job_result_differs", f"{job_id} already finished with another result")
        return ledger, entry
    other = next((e for e in ledger["jobs"] if e["job_id"] != job_id and e["result"] == ref and e["status"] != "refused"), None)
    if other is not None:
        out = _with(ledger, job_id, status="refused", result=ref,
                    outcome={"code": "result_bound_elsewhere", "message": f"{ref[:80]} is the result of {other['job_id']} for {other['binding']['place']}"})
        return out, entry_of(out, job_id)
    out = _with(ledger, job_id, status="finished", result=ref)
    return out, entry_of(out, job_id)


def ended(ledger: dict[str, Any], job_id: str, code: str, message: str) -> dict[str, Any]:
    """L4: a pending job ended without a result (its job failed or was cancelled): refused with ``code`` and the reason,
    never attached; anything but a pending job stays as it is."""
    if code not in END_CODES:
        fail("invalid_op", f"an ended job is {' or '.join(END_CODES)}")
    entry = next((e for e in ledger["jobs"] if e["job_id"] == job_id), None)
    if entry is None or entry["status"] != "pending":
        return ledger
    out = copy.deepcopy(ledger)
    next(e for e in out["jobs"] if e["job_id"] == job_id).pop(SUBMIT_KEY, None)
    return _with(out, job_id, status="refused", outcome={"code": code, "message": (message or code)[:400]})


def submitted(ledger: dict[str, Any], job_id: str) -> dict[str, Any]:
    """L2: the submit for a place answered (or ended): its in-flight mark goes; nothing else changes."""
    entry = next((e for e in ledger["jobs"] if e["job_id"] == job_id), None)
    if entry is None or SUBMIT_KEY not in entry:
        return ledger
    out = copy.deepcopy(ledger)
    next(e for e in out["jobs"] if e["job_id"] == job_id).pop(SUBMIT_KEY)
    return out


def withdraw(ledger: dict[str, Any], job_id: str) -> dict[str, Any]:
    """A pending job whose submit made no job (refused before a job existed, or failed at once) is removed;
    any other job (or an unknown id) stays as it is."""
    entry = next((e for e in ledger["jobs"] if e["job_id"] == job_id), None)
    if entry is None or entry["status"] != "pending":
        return ledger
    out = copy.deepcopy(ledger)
    out["jobs"] = [e for e in out["jobs"] if e["job_id"] != job_id]
    return out


def intend(ledger: dict[str, Any], job_id: str, revision: int) -> dict[str, Any]:
    """F2: a finished job is about to be written as timeline revision ``revision`` (recorded before that write)."""
    entry = entry_of(ledger, job_id)
    if entry["status"] != "finished" or entry.get(INTENT_KEY) == revision:
        return ledger
    return _with(ledger, job_id, **{INTENT_KEY: revision})


def settle(ledger: dict[str, Any], job_id: str, *, revision: int | None = None, refusal: TimelineError | None = None) -> dict[str, Any]:
    """A finished job attached in ``revision`` or refused with ``refusal``'s code and message."""
    entry = entry_of(ledger, job_id)
    if entry["status"] != "finished":
        return ledger
    out = copy.deepcopy(ledger)
    next(e for e in out["jobs"] if e["job_id"] == job_id).pop(INTENT_KEY, None)
    if refusal is not None:
        outcome = {"code": refusal.code, "message": str(refusal)[:400]}
        if refusal.code == DUPLICATE_CODE:
            outcome["existing"] = refusal.existing
        return _with(out, job_id, status="refused", outcome=outcome)
    return _with(out, job_id, status="attached", attached_revision=revision)


def reopen(ledger: dict[str, Any], job_id: str) -> dict[str, Any]:
    """A result refused only because its lane was locked is finished again (reconcile attaches it once the lane is
    unlocked); every other refusal stays final."""
    entry = entry_of(ledger, job_id)
    if entry["status"] != "refused" or (entry["outcome"] or {}).get("code") != "locked":
        return ledger
    return _with(ledger, job_id, status="finished", outcome=None)


def attach_reason(entry: dict[str, Any]) -> str:
    """The revision reason an attach writes; with the intent it identifies the revision that holds the attach."""
    return f"Result of {entry['job_id']} for {entry['binding']['place']}"[:200]


def public(entry: dict[str, Any]) -> dict[str, Any]:
    """What a read answers per job (no private data: ids, place, status, result, the refusal)."""
    binding = entry["binding"]
    out = {"job_id": entry["job_id"], "timeline": binding["timeline"], "clip": binding["clip"], "place": binding["place"],
           "revision": binding["revision"], "source_ref": binding["source_ref"], "by": entry["by"], "status": entry["status"],
           "result": entry["result"]}
    if entry["outcome"] is not None:
        out["refused"] = dict(entry["outcome"])
    if entry["attached_revision"] is not None:
        out["attached_revision"] = entry["attached_revision"]
    if REQUEST_KEY in entry:
        out[REQUEST_KEY] = dict(entry[REQUEST_KEY])
    return out


__all__ = ["DUPLICATE_CODE", "ended", "END_CODES", "submitted", "SUBMIT_KEY", "withdraw", "REQUEST_KEY", "reopen", "INTENT_KEY", "MAX_BYTES", "MAX_JOBS", "SCHEMA", "TimelineError", "attach_reason", "check", "empty", "entry_of", "finish", "intend",
           "payload", "public", "register", "settle"]
