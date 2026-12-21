"""A job a cancel ended here because its engine was gone has its prompt stopped on that engine once it answers again.

Since #56 a cancel ends a job here when the engine it was posted to is not the address in use and does not answer
(``comfy_endpoint.engine_gone``). The prompt may still wait or run on that engine; when the engine comes back it would
render it into its own output folder while new work sent there waits behind it (review of #56). The plugin keeps a
tombstone (that engine, that prompt id) and asks that engine, and no other address, to stop exactly that prompt
(``comfy_endpoint.stop_prompt``). This file covers the stop itself and the image coordinator's part (core tier: stand-in
engines on 127.0.0.1 that keep every request); test_tombstone_of_a_job_ended_here_routes.py covers the tombstones of
video takes and image jobs through the real routes and the watcher.
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from tests.backend.test_job_stays_on_its_engine import _Engine, _image_side, _module, _move_to, _snapshot, engines  # noqa: F401


class _Comfy:
    """A stand-in ComfyUI that keeps every request (method, path, body) and holds prompts that wait or run.

    ``POST /api/jobs/<id>/cancel`` answers ``{"cancelled": true}`` and drops the prompt when it waits or runs there,
    ``{"cancelled": false}`` otherwise, as ComfyUI does; without the jobs endpoint (``jobs_api`` the status 404 or 405
    instead of True) it answers that status. ``GET /queue`` lists the prompts; ``POST /queue`` with ``{"delete": [...]}`` drops the waiting prompts
    named; ``POST /interrupt`` with a ``prompt_id`` stops that prompt only while it runs, without one whatever runs.
    ``reply`` answers the jobs endpoint, ``queue_reply`` both ``/queue`` requests and ``interrupt_reply`` ``/interrupt``
    instead (a status, ``"text"`` for a body that is no JSON, ``"json"`` for JSON without an answer, or a function that
    writes the whole answer itself); ``on_request`` runs before each answer."""

    def __init__(self, name: str, port: int = 0, *, jobs_api: bool | int = True) -> None:
        self.name, self.jobs_api = name, jobs_api
        self.requests: list[tuple[str, str, bytes]] = []
        self.waiting: list[str] = []
        self.running: list[str] = []
        self.reply = self.queue_reply = self.interrupt_reply = None
        self.on_request = None
        comfy = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args) -> None:
                return None

            def _send(self, code: int, data: bytes, kind: str = "application/json") -> None:
                self.send_response(code)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                if 300 <= code < 400:
                    self.send_header("Location", "http://127.0.0.1:1/elsewhere")
                self.end_headers()
                self.wfile.write(data)

            def _json(self, payload, code: int = 200) -> None:
                self._send(code, json.dumps(payload).encode("utf-8"))

            def _instead(self, reply) -> bool:
                if reply is None:
                    return False
                if reply == "text":
                    self._send(200, b"ok", "text/plain")
                elif reply == "json":
                    self._json({"status": "ok"})
                elif callable(reply):
                    reply(self)
                else:
                    self._json({}, reply)
                return True

            def do_GET(self) -> None:  # noqa: N802 - http.server hook
                comfy.requests.append(("GET", self.path, b""))
                if comfy.on_request is not None:
                    comfy.on_request("GET", self.path)
                if self.path == "/system_stats":
                    return self._json({"system": {"os": "linux", "comfyui_version": "0.45.1"}, "devices": []})
                if self.path == "/queue":
                    if self._instead(comfy.queue_reply):
                        return None
                    return self._send(200, comfy.queue_answer())
                return self._json({}, 404)

            def do_POST(self) -> None:  # noqa: N802 - http.server hook
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                comfy.requests.append(("POST", self.path, body))
                if comfy.on_request is not None:
                    comfy.on_request("POST", self.path)
                if self.path.startswith("/api/jobs/") and self.path.endswith("/cancel"):
                    if comfy.jobs_api is not True:  # no jobs endpoint: the status it is given (404, 405)
                        return self._json({"error": "not found"}, comfy.jobs_api)
                    if self._instead(comfy.reply):
                        return None
                    pid = self.path[len("/api/jobs/"):-len("/cancel")]
                    known = pid in comfy.waiting or pid in comfy.running
                    comfy.waiting = [p for p in comfy.waiting if p != pid]
                    comfy.running = [p for p in comfy.running if p != pid]
                    return self._json({"cancelled": known})
                if self.path == "/queue":
                    if self._instead(comfy.queue_reply):
                        return None
                    named = json.loads(body).get("delete") or []
                    comfy.waiting = [p for p in comfy.waiting if p not in named]
                    return self._send(200, b"")
                if self.path == "/interrupt":
                    if self._instead(comfy.interrupt_reply):
                        return None
                    named = json.loads(body or b"{}").get("prompt_id")
                    comfy.running = [p for p in comfy.running if named is not None and p != named]
                    return self._send(200, b"")
                return self._json({}, 404)

        self.server = _Quiet(("127.0.0.1", port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_address[1]
        self.origin = f"http://127.0.0.1:{self.port}"
        self.closed = False

    def queue_answer(self) -> bytes:
        """The body of its answer to ``GET /queue``."""
        return json.dumps({"queue_running": [[1, pid, {}, {}, []] for pid in self.running],
                           "queue_pending": [[2, pid, {}, {}, []] for pid in self.waiting]}).encode("utf-8")

    def asked(self) -> list[tuple[str, str]]:
        return [(method, path) for method, path, _body in self.requests]

    def close(self) -> None:
        if not self.closed:
            self.closed = True
            self.server.shutdown()
            self.server.server_close()


class _Quiet(ThreadingHTTPServer):
    def handle_error(self, request, client_address) -> None:  # a client that gave up waiting closed its connection
        return None


@pytest.fixture
def comfies(monkeypatch):
    """``comfies(name)`` starts a stand-in (``port`` reuses a closed one's: the same engine back); the first one is the
    address in use."""
    endpoint = _module("comfy_endpoint")
    started: list[_Comfy] = []

    def start(name: str, port: int = 0, *, jobs_api: bool | int = True) -> _Comfy:
        started.append(_Comfy(name, port, jobs_api=jobs_api))
        if len(started) == 1:
            monkeypatch.setenv("FILM_SUITE_COMFY_URL", started[0].origin)
        return started[-1]

    endpoint.forget()
    yield start
    endpoint.forget()
    for one in started:
        one.close()


def _stop(origin, prompt_id):
    return _module("comfy_endpoint").stop_prompt(origin, prompt_id)


# ---------------------------------------------------------------------------------------- the stop on the job's engine

def test_a_waiting_prompt_leaves_its_engines_queue_and_nothing_else_is_touched(comfies):
    b, a = comfies("b"), comfies("a")  # B is the address in use; A took the job
    a.waiting, a.running = ["a-1", "other-2"], ["other-1"]
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel")]
    assert (a.waiting, a.running) == (["other-2"], ["other-1"])  # the prompts of other work stay as they were
    assert b.requests == []


def test_a_running_prompt_is_stopped_only_through_the_jobs_endpoint(comfies):
    b, a = comfies("b"), comfies("a")
    a.running, a.waiting = ["a-1"], ["other-1"]
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel")]  # it interrupts a prompt only while that one runs
    assert (a.running, a.waiting) == ([], ["other-1"]) and b.requests == []


def test_an_engine_that_started_anew_without_the_prompt_answers_once_and_that_ends_it(comfies):
    comfies("b")
    a = comfies("a")
    a.running = ["other-1"]
    assert _stop(a.origin, "a-1") is True  # {"cancelled": false}: nothing of it waits or runs there
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel")] and a.running == ["other-1"]


@pytest.mark.parametrize("status", [404, 405])
@pytest.mark.parametrize("where", ["waiting", "running", "nowhere"])
def test_an_engine_without_the_jobs_endpoint_is_asked_for_its_queue_and_stops_only_that_prompt(comfies, where, status):
    """Only a waiting prompt is deleted by id; a running prompt is not safe to interrupt via the fallback."""
    b = comfies("b")
    a = comfies("a", jobs_api=status)
    a.running, a.waiting = {"waiting": (["other-1"], ["a-1"]), "running": (["a-1"], ["other-2"]),
                            "nowhere": (["other-1"], ["other-2"])}[where]
    assert _stop(a.origin, "a-1") is True
    asked = [("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue")]
    if where == "waiting":
        assert a.asked() == asked + [("POST", "/queue")] and json.loads(a.requests[2][2]) == {"delete": ["a-1"]}
        assert (a.waiting, a.running) == ([], ["other-1"])
    elif where == "running":
        assert a.asked() == asked
        assert (a.waiting, a.running) == (["other-2"], ["a-1"])
    else:
        assert a.asked() == asked and (a.waiting, a.running) == (["other-2"], ["other-1"])
    assert b.requests == []


def test_legacy_queue_snapshot_does_not_authorize_interrupting_the_next_prompt(comfies):
    other = comfies("other-engine")
    original = comfies("original-engine", jobs_api=404)
    original.running = ["old-prompt"]
    other.running = ["old-prompt"]  # identical ID on a different origin

    def last_snapshot(handler):
        snapshot = original.queue_answer()
        original.running = ["next-prompt"]  # the old prompt finished after this snapshot
        handler._send(200, snapshot)

    def global_interrupt(handler):
        original.running.clear()  # older ComfyUI ignores the prompt_id in the POST
        handler._send(200, b"")

    original.queue_reply = last_snapshot
    original.interrupt_reply = global_interrupt
    result = _stop(original.origin, "old-prompt")
    assert original.running == ["next-prompt"]
    assert original.asked() == [("POST", "/api/jobs/old-prompt/cancel"), ("GET", "/queue")]
    assert other.requests == [] and other.running == ["old-prompt"]
    assert result is True  # unsupported: do not retry an unsafe stop


def _not_http(handler) -> None:
    """What answers on the port is no web server (here: an SSH server's greeting)."""
    handler.wfile.write(b"SSH-2.0-OpenSSH_9.6\r\n")


@pytest.mark.parametrize("reply", ["closed", "hangs", "not http", 500, 503, 408, 429, "queue 500", "queue 429",
                                   "queue hangs", "delete 500", "delete 403", "delete 408", "delete 429"])
def test_without_an_answer_the_engine_is_asked_again_later(comfies, reply):
    """No answer, a reply that is not HTTP, a server error or 'try later' (408, 429); or the queue listed the prompt and
    its delete was not taken (a proxy may let reads through and refuse writes): the tombstone stays for the
    next look."""
    comfies("b")
    a = comfies("a", jobs_api=404 if isinstance(reply, str) and reply.split()[0] in ("queue", "delete") else True)
    a.waiting = ["a-1"]
    hang = threading.Event()
    if reply == "closed":
        a.close()
    elif reply in ("hangs", "queue hangs"):
        a.on_request = lambda _method, path: hang.wait(10) if reply == "hangs" or path == "/queue" else None
    elif reply == "not http":
        a.reply = _not_http
    elif isinstance(reply, int):
        a.reply = reply
    elif reply.startswith("queue"):
        a.queue_reply = int(reply.split()[1])
    else:
        refused = int(reply.split()[1])
        a.on_request = lambda method, path: setattr(a, "queue_reply", refused) if (method, path) == ("POST", "/queue") else None
    try:
        assert _module("comfy_endpoint").stop_prompt(a.origin, "a-1", timeout=0.5) is False
    finally:
        hang.set()


@pytest.mark.parametrize("reply", [302, 403, "text", "json", "queue 404", "queue text", "queue json"])
def test_what_answers_without_a_queue_that_could_hold_the_prompt_ends_it_without_more(comfies, reply):
    """Something answers there, but not as a ComfyUI that could hold this prompt (the port was taken by something
    else, or it refuses us): this tombstone ends, and its address is not asked for it again."""
    comfies("b")
    a = comfies("a", jobs_api=404 if str(reply).startswith("queue") else True)
    a.waiting = ["a-1"]
    if str(reply).startswith("queue"):
        part = reply.split(" ", 1)[1]
        a.queue_reply = int(part) if part.isdigit() else part
    else:
        a.reply = reply
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == ([("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue")] if str(reply).startswith("queue")
                         else [("POST", "/api/jobs/a-1/cancel")])


def _queue_of(engine: _Comfy, size: int) -> bytes:
    """The engine's queue: a-1 waiting and one more waiting prompt whose id makes its answer ``size`` bytes long."""
    engine.waiting, engine.running = ["a-1", ""], []
    engine.waiting[1] = "x" * (size - len(engine.queue_answer()))
    answer = engine.queue_answer()
    assert len(answer) == size
    return answer


def _framed(body: bytes, length: int | str | None):
    """An answer to send instead: ``body`` with ``length`` as its Content-Length (None: none, so the answer ends with
    the connection)."""
    def answer(handler) -> None:
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json")
        if length is not None:
            handler.send_header("Content-Length", str(length))
        handler.end_headers()
        handler.wfile.write(body)
    return answer


_LONGEST = 16 * 1024 * 1024  # the longest JSON answer ComfyUIClient reads (MAX_JSON_BYTES)


def test_a_queue_answer_as_long_as_the_client_reads_still_has_the_waiting_prompt_deleted(comfies):
    """An engine without the jobs endpoint with much work waiting answers a long queue (a prompt from ComfyUI's own
    page carries its whole workflow). Its answer is read as far as ComfyUIClient reads one (16 MiB), and the prompt is
    found in it."""
    assert _module("comfyui_client").MAX_JSON_BYTES == _LONGEST
    comfies("b")
    a = comfies("a", jobs_api=404)
    _queue_of(a, _LONGEST)
    padding = a.waiting[1]
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue"), ("POST", "/queue")]
    assert json.loads(a.requests[2][2]) == {"delete": ["a-1"]} and a.waiting == [padding]


@pytest.mark.parametrize("framing", ["longer", "longer without a length", "cut", "cut to nothing"])
def test_a_queue_answer_not_read_whole_is_no_answer(comfies, framing):
    """A queue answer longer than ComfyUIClient reads, or shorter than its Content-Length (the connection ended
    early), cannot tell whether the prompt is there: the tombstone stays for the next look, nothing is deleted. Each
    answer lists a-1 as waiting as far as it goes."""
    comfies("b")
    a = comfies("a", jobs_api=404)
    body = _queue_of(a, _LONGEST + 1 if framing.startswith("longer") else 4096)
    a.queue_reply = {"longer": _framed(body, len(body)), "longer without a length": _framed(body, None),
                     "cut": _framed(body[:2048], len(body)), "cut to nothing": _framed(b"", len(body))}[framing]
    assert _stop(a.origin, "a-1") is False
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue")] and "a-1" in a.waiting


def test_a_content_length_that_is_no_number_is_ignored_as_http_client_ignores_it(comfies):
    """A Content-Length that is no number (here a superscript two, a digit to str.isdigit but none to int) is ignored:
    the answer ends with the connection, it is read whole and the prompt's delete is sent; nothing raises out of the
    stop."""
    comfies("b")
    a = comfies("a", jobs_api=404)
    a.queue_reply = _framed(_queue_of(a, 4096), "\u00b2")
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue"), ("POST", "/queue")]
    assert json.loads(a.requests[2][2]) == {"delete": ["a-1"]}


@pytest.mark.parametrize("items", [[[1]], [{"prompt_id": "a-1"}], ["a-1"], [None]])
def test_queue_items_of_another_shape_are_never_taken_for_the_prompt(comfies, items):
    """An engine without the jobs endpoint lists its queue as [number, prompt id, ...]; an item of any other shape is
    not this prompt, and nothing is deleted or interrupted for it."""
    comfies("b")
    a = comfies("a", jobs_api=404)
    queue = json.dumps({"queue_running": items, "queue_pending": items}).encode("utf-8")
    a.queue_reply = _framed(queue, len(queue))
    assert _stop(a.origin, "a-1") is True
    assert a.asked() == [("POST", "/api/jobs/a-1/cancel"), ("GET", "/queue")]


def test_the_prompt_id_goes_into_the_path_quoted(comfies):
    """The id is quoted into the path, so no id can name another path, a query or a fragment."""
    b, a = comfies("b"), comfies("a")
    assert _stop(a.origin, "a/../b?c#d") is True
    assert a.asked() == [("POST", "/api/jobs/a%2F..%2Fb%3Fc%23d/cancel")] and b.requests == []


def test_only_the_jobs_engine_is_asked_never_the_address_in_use_nor_an_address_never_asked(comfies, monkeypatch):
    endpoint = _module("comfy_endpoint")
    b, a, c = comfies("b"), comfies("a"), comfies("c")
    for one in (a, c):
        one.waiting = ["p-1"]
    monkeypatch.setattr(endpoint._STATE, "blocked", endpoint._STATE.blocked | {a.origin})
    assert _stop(a.origin, "p-1") is False and a.requests == []  # an address this process never asks
    monkeypatch.setenv(endpoint.NO_PROBE_ENV, "1")
    monkeypatch.setattr(endpoint, "LOCAL_CANDIDATES", (c.origin,))
    assert _stop(c.origin, "p-1") is False and c.requests == []  # a local port the test session never asks
    for origin in (None, "", "not an address", c.origin + "/path", 8188):
        assert _stop(origin, "p-1") is False
    for prompt_id in (None, "", 7, "x" * 129):
        assert _stop(b.origin, prompt_id) is False
    assert b.requests == [] and c.requests == []


def test_stopping_a_prompt_does_not_read_the_address_in_use(comfies, monkeypatch):
    """With no address saved the address in use is found by asking this machine's ports; a stop asks the job's engine
    only, so that probe never runs for it."""
    endpoint = _module("comfy_endpoint")
    local, a = comfies("local"), comfies("a")
    monkeypatch.delenv("FILM_SUITE_COMFY_URL")
    monkeypatch.setattr(endpoint._STATE, "candidates", (local.origin,))
    endpoint.forget()
    a.waiting = ["a-1"]
    assert _stop(a.origin, "a-1") is True and a.asked() == [("POST", "/api/jobs/a-1/cancel")]
    assert local.requests == []


# ------------------------------------------------------------------------------------- the image coordinator's part

def test_a_cancel_that_ends_an_image_job_here_tells_its_engine_and_prompt(engines, tmp_path):
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    store, coordinator = side[0], side[1]
    job_id = asyncio.run(coordinator.submit("t-1", _snapshot(), client_request_id="t-1"))["image_producer_job_id"]
    a.close()
    _move_to(b)
    told: list[tuple[str, str]] = []
    cancelled = asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))
    assert cancelled["state"] == "cancelled" and told == [(a.origin, "a-1")]
    assert store.engine_of(job_id) == a.origin and b.paths() == []


def test_after_a_retry_by_an_older_version_no_tombstone_names_the_engine_of_an_earlier_attempt(engines, tmp_path):
    """Attempt 1 went to A. After a downgrade, an older version retried the job and posted it to B, the address in use;
    it notes no engine, so the engine columns still name A for attempt 1. A is gone. The cancel goes to B and ends the
    job there: nothing is kept to stop on A, whose attempt this is not."""
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    store, coordinator = side[0], side[1]
    job_id = asyncio.run(coordinator.submit("t-7", _snapshot(), client_request_id="t-7"))["image_producer_job_id"]
    store.transition(job_id, "failed", reason="provider-failed")
    store.retry(job_id, "older-writer-retry")  # the older version's ledger steps, without an engine binding
    store.mark_submitting(job_id)
    store.record_submission_attempt(job_id)
    store.bind_provider_prompt(job_id, "b-1")
    a.close()
    _move_to(b)
    told: list[tuple[str, str]] = []
    cancelled = asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))
    assert (cancelled["attempt"], cancelled["state"], told) == (2, "cancelled", [])
    assert [r for r in b.requests if r[1] != "/system_stats"] == [("POST", "/api/jobs/b-1/cancel")]


@pytest.mark.parametrize("case", ["answers", "broken", "unchanged", "local", "malformed"])
def test_a_cancel_that_does_not_end_an_image_job_here_tells_nothing(engines, tmp_path, case):
    """The engine takes the cancel, answers it with an error, or is the address in use and gone (the job waits, as
    before), or the job never reached an engine, or the engine's answer to the cancel cannot be read (the job is
    quarantined, as before): nothing to stop later."""
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    store, coordinator = side[0], side[1]
    if case == "local":
        job_id = store.accept("t-2", _snapshot(), "t-2")[0]["image_producer_job_id"]
    else:
        job_id = asyncio.run(coordinator.submit("t-2", _snapshot(), client_request_id="t-2"))["image_producer_job_id"]
    if case == "broken":
        a.broken = True
    if case == "malformed":
        async def unreadable(_prompt_id):
            return _module("krea2_create_adapter").CancelOutcome("malformed", reason="invalid_cancel_receipt")
        coordinator.adapter.cancel = unreadable
    if case == "unchanged":
        a.close()
    else:
        _move_to(b)
    told: list[tuple[str, str]] = []
    state = asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))["state"]
    expected = {"answers": "cancelled", "broken": "queued", "unchanged": "queued", "local": "cancelled", "malformed": "quarantined"}
    assert (state, told) == (expected[case], [])
    assert b.paths() == []


def test_a_job_the_ledger_does_not_end_here_tells_nothing(engines, tmp_path, monkeypatch):
    """The engine is gone, but the ledger refuses the end (it changed meanwhile): the cancel fails as it does, and no
    tombstone is asked for, since the job did not end here."""
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    store, coordinator = side[0], side[1]
    job_id = asyncio.run(coordinator.submit("t-5", _snapshot(), client_request_id="t-5"))["image_producer_job_id"]
    a.close()
    _move_to(b)

    def refused(*_args, **_kwargs):
        raise _module("image_contract").ContractError("cancel-terminal")
    monkeypatch.setattr(store, "cancel", refused)
    told: list[tuple[str, str]] = []
    with pytest.raises(_module("image_contract").ContractError):
        asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))
    assert told == [] and b.paths() == []


def test_with_the_address_unchanged_an_image_jobs_requests_are_those_of_before(engines, tmp_path):
    """One engine, the address never changed: it goes away during a cancel and comes back. Every request it gets is
    the one #56 sends (the cancel is refused and the job waits; nothing is kept to stop later)."""
    a = engines("a")
    side = _image_side(tmp_path)
    coordinator = side[1]
    job_id = asyncio.run(coordinator.submit("t-3", _snapshot(), client_request_id="t-3"))["image_producer_job_id"]
    port = a.server.server_address[1]
    a.close()
    told: list[tuple[str, str]] = []
    assert asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))["state"] == "queued"
    back = engines("a", port=port)
    back.prompts["a-1"] = a.prompts["a-1"]
    assert asyncio.run(coordinator.cancel(job_id, ended_here=lambda engine, prompt: told.append((engine, prompt))))["state"] == "cancelled"
    assert told == [] and [p for p in a.paths() if p != "/system_stats"] == ["/prompt"]
    assert back.requests == [("POST", "/api/jobs/a-1/cancel")]


def test_a_tombstone_keeper_that_fails_never_fails_the_cancel(engines, tmp_path):
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    coordinator = side[1]
    job_id = asyncio.run(coordinator.submit("t-4", _snapshot(), client_request_id="t-4"))["image_producer_job_id"]
    a.close()
    _move_to(b)

    def busy(_engine, _prompt):
        raise OSError("the store is busy")
    assert asyncio.run(coordinator.cancel(job_id, ended_here=busy))["state"] == "cancelled"
    assert coordinator.retry(job_id, "t-4-again")["state"] == "accepted"


def test_a_tombstone_keeper_that_waits_for_its_store_waits_off_the_event_loop(engines, tmp_path):
    """The caller's tombstone keeper may wait for a busy store: the cancel's event loop runs on meanwhile (here it is
    that loop that frees the store), and the keeper is told once it is free."""
    a, b = engines("a"), engines("b")
    side = _image_side(tmp_path)
    coordinator = side[1]
    job_id = asyncio.run(coordinator.submit("t-6", _snapshot(), client_request_id="t-6"))["image_producer_job_id"]
    a.close()
    _move_to(b)
    entered, freed, told = threading.Event(), threading.Event(), []

    def busy_store(engine, prompt) -> None:
        entered.set()
        told.append((freed.wait(5.0), engine, prompt))

    async def cancel_while_busy() -> dict:
        async def free_when_waited_for() -> None:
            while not entered.is_set():
                await asyncio.sleep(0.01)
            freed.set()
        freeing = asyncio.ensure_future(free_when_waited_for())
        try:
            return await coordinator.cancel(job_id, ended_here=busy_store)
        finally:
            freeing.cancel()
    assert asyncio.run(cancel_while_busy())["state"] == "cancelled"
    assert told == [(True, a.origin, "a-1")]
