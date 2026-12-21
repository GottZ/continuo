"""A job stays with the engine that took it: polls, results and cancel go to the address it was posted to.

Before this, every client read the address setting again at each request, so a job posted to engine A and followed by
a saved address change was polled, fetched and cancelled at engine B, which does not know it (#48 review). Each test
here runs two stand-in engines on 127.0.0.1 that keep every request they get, posts a job to A, saves B as the address
and checks that the job's own requests still reach A only, also after a restart of the backend for the jobs the
ledgers keep. A job stored before its address was kept follows the address in use, as before.

The second part is the open point of the #48 merge review: a failed ``/system_stats`` read is kept for
``MISS_SECONDS``; it now ends as soon as a client reads anything else from that address with an answer (readiness
reading ``/object_info``), so readiness and the graph on the wire agree again within that window.
"""
from __future__ import annotations

import asyncio
import importlib
import importlib.util
import json
import os
import socket
import sqlite3
import sys
import threading
import time
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from tests.backend.helpers import repository_root

DASHBOARD = repository_root() / "backend" / "film-suite" / "dashboard"
_PACKAGE = "job_engine_test_generation"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24
KREA2_LORA = "krea2\\krea2_general_edit_v2.safetensors"
HTTP_500 = "http-500"  # a system that makes the stand-in answer /system_stats with HTTP 500


def _generation():
    if _PACKAGE not in sys.modules:
        folder = DASHBOARD / "generation"
        spec = importlib.util.spec_from_file_location(_PACKAGE, folder / "__init__.py", submodule_search_locations=[str(folder)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return sys.modules[_PACKAGE]


def _module(name: str):
    _generation()
    return importlib.import_module(f"{_PACKAGE}.{name}")


class _Engine:
    """A stand-in ComfyUI that keeps every request (method, path) and every prompt posted to it. Its prompts stand as
    ``state`` says (queued, running, done); a done prompt has ``outputs``. ``on_request`` runs before each answer; a
    ``broken`` one answers every request with HTTP 500 (it is there, but fails)."""

    def __init__(self, name: str, system: str = "linux", port: int = 0) -> None:
        self.name, self.system = name, system
        self.requests: list[tuple[str, str]] = []
        self.prompts: dict[str, dict] = {}
        self.state = "queued"
        self.outputs: dict = {"167": {"images": [{"filename": "result.png", "subfolder": "", "type": "temp"}]}}
        self.object_info: dict = {}
        self.on_request = None
        self.drop_prompt_answer = False
        self.broken = False
        engine = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args) -> None:
                return None

            def _send(self, code: int, data: bytes) -> None:
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _json(self, payload, code: int = 200) -> None:
                self._send(code, json.dumps(payload).encode("utf-8"))

            def do_GET(self) -> None:  # noqa: N802 - http.server hook
                engine.requests.append(("GET", self.path))
                if engine.on_request is not None:
                    engine.on_request("GET", self.path)
                if getattr(engine, "offline", False):
                    self.close_connection = True
                    return None
                if engine.broken:
                    return self._json({}, 500)
                path, _, _query = self.path.partition("?")
                if path == "/system_stats":
                    if engine.system == HTTP_500:
                        return self._json({}, 500)
                    return self._json({"system": {"os": engine.system, "comfyui_version": "0.45.1"}, "devices": []})
                if path == "/queue":
                    items = [engine.item(pid) for pid in engine.prompts]
                    return self._json({"queue_running": items if engine.state == "running" else [],
                                       "queue_pending": items if engine.state == "queued" else []})
                if path == "/history":
                    return self._json({pid: engine.entry(pid) for pid in engine.prompts} if engine.state == "done" else {})
                if path.startswith("/history/"):
                    pid = path.rsplit("/", 1)[1]
                    return self._json({pid: engine.entry(pid)} if engine.state == "done" and pid in engine.prompts else {})
                if path.startswith("/object_info/"):
                    name = path[len("/object_info/"):]
                    return self._json({name: engine.object_info.get(name, {"input": {"required": {}}})})
                if path == "/view":
                    return self._send(200, PNG)
                return self._json({}, 404)

            def do_POST(self) -> None:  # noqa: N802 - http.server hook
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                engine.requests.append(("POST", self.path))
                if engine.on_request is not None:
                    engine.on_request("POST", self.path)
                if engine.broken:
                    return self._json({}, 500)
                if self.path == "/prompt":
                    pid = f"{engine.name}-{len(engine.prompts) + 1}"
                    engine.prompts[pid] = json.loads(body)
                    if engine.drop_prompt_answer:  # it took the prompt, the answer never arrives
                        self.close_connection = True
                        return None
                    return self._json({"prompt_id": pid, "number": len(engine.prompts), "node_errors": {}})
                if self.path.startswith("/api/jobs/") and self.path.endswith("/cancel"):
                    if getattr(engine, "remove_cancelled", False):
                        engine.prompts.pop(self.path.split("/")[3], None)
                    return self._json({"cancelled": True})
                if self.path == "/free":
                    return self._json({})
                if self.path == "/obvpm/h3/delete_take":
                    return self._json({"removed": [json.loads(body)["path"]]})
                return self._json({}, 404)

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.origin = f"http://127.0.0.1:{self.server.server_address[1]}"

    def item(self, pid: str) -> list:
        body = self.prompts[pid]
        return [1, pid, body.get("prompt"), body.get("extra_data") or {}, []]

    def entry(self, pid: str) -> dict:
        return {"prompt": self.item(pid), "status": {"status_str": "success", "completed": True}, "outputs": self.outputs}

    def paths(self, method: str | None = None) -> list[str]:
        return [path for verb, path in self.requests if method is None or verb == method]

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def engines(monkeypatch):
    """``engines(name)`` starts a stand-in; the first one is the address in use."""
    endpoint = _module("comfy_endpoint")
    started: list[_Engine] = []

    def start(name: str, system: str = "linux", port: int = 0) -> _Engine:
        started.append(_Engine(name, system, port))
        if len(started) == 1:
            monkeypatch.setenv("FILM_SUITE_COMFY_URL", started[0].origin)
        return started[-1]

    endpoint.forget()
    yield start
    endpoint.forget()
    for one in started:
        one.close()


def _move_to(engine: _Engine) -> None:
    """What saving another address in the settings does: the setting changes and kept answers go."""
    os.environ["FILM_SUITE_COMFY_URL"] = engine.origin
    _module("comfy_endpoint").forget()


def _client(**kwargs):
    return _module("comfyui_client").ComfyUIClient(**kwargs)


# --------------------------------------------------------------------------------------------------- the client

def test_a_client_inside_a_jobs_scope_asks_the_engine_that_took_the_job(engines):
    endpoint = _module("comfy_endpoint")
    a, b = engines("a"), engines("b")
    _move_to(b)
    client = _client()  # a client kept for the process: it follows the address in use

    async def the_jobs_requests() -> None:
        await client.history("a-1")
        await client.queue()
        await client.recent_history(max_items=100)
        await client.view({"filename": "result.png", "subfolder": "", "type": "temp"})
        await client.cancel_prompt("a-1")
        await asyncio.to_thread(lambda: client.origin)  # a thread of the job's task keeps the job's engine

    with endpoint.job_engine(a.origin) as kept:
        assert kept == a.origin and client.origin == a.origin
        asyncio.run(the_jobs_requests())
    assert a.paths() == ["/history/a-1", "/queue", "/history?max_items=100", "/view?filename=result.png&subfolder=&type=temp",
                         "/api/jobs/a-1/cancel"]
    assert b.paths() == [] and client.origin == b.origin  # outside the scope: the address in use
    asyncio.run(client.queue())
    assert b.paths() == ["/queue"]


@pytest.mark.parametrize("stored", [None, "", "not an address", "http://127.0.0.1:1/path"])
def test_a_job_without_a_usable_address_uses_the_address_in_use_as_before(engines, stored):
    endpoint = _module("comfy_endpoint")
    a = engines("a")
    with endpoint.job_engine(stored) as kept:
        assert kept is None
        asyncio.run(_client().queue())
    assert a.paths() == ["/queue"]


def test_a_client_made_for_one_job_keeps_its_address(engines):
    a, b = engines("a"), engines("b")
    one_job, any_job = _client(keep_address=True), _client()
    _move_to(b)
    assert (one_job.origin, any_job.origin) == (a.origin, b.origin)
    asyncio.run(one_job.history("a-1"))
    asyncio.run(any_job.queue())
    assert (a.paths(), b.paths()) == (["/history/a-1"], ["/queue"])


# ------------------------------------------------------------------------------------------- image producer jobs

def _basis() -> dict:
    return {"context_id": "imgctx_" + "1" * 32, "work_id": "imgwork_" + "2" * 32, "basis_kind": "saved_revision",
            "revision_id": "imgrev_" + "3" * 32, "draft_generation": None, "basis_content_sha256": "9" * 64}


def _snapshot(prompt: str = "a lantern") -> dict:
    return _module("image_contract").build_snapshot(prompt, 7, 1024, 768, _basis(),
                                                     {"mode": "current", "owner_token": "owner-token", "expected_revision": 0})


class _Ingestor:
    def __init__(self) -> None:
        self.calls = []

    def ingest_and_publish(self, job_id, **kwargs):
        self.calls.append((job_id, kwargs["stream"]))
        return {"image_producer_job_id": job_id, "state": "published"}


def _image_side(path: Path, adapter_type=None):
    """The image ledger, the Krea 2 Create adapter and coordinator over one client kept for the process (as the
    composition root builds them), and the result collector fetching through that client."""
    store = _module("image_job_store").ImageProducerJobStore(path / "image-producer-jobs.sqlite3")
    client = _client()
    adapter = (adapter_type or _module("krea2_create_adapter").Krea2CreateAdapter)(client)
    coordinator = _module("image_coordinator").ImageProducerCoordinator(store, adapter)
    ingestor = _Ingestor()
    collector = _module("image_collect").ImageResultCollector(job_store=store, ingestor=ingestor, fetch=client.view)
    return store, coordinator, collector, ingestor


def test_an_image_job_is_polled_and_fetched_on_the_engine_that_took_it(engines, tmp_path, monkeypatch):
    a, b = engines("a"), engines("b")
    store, coordinator, collector, ingestor = _image_side(tmp_path)
    ledger_calls = []

    def watch(name):
        real = getattr(store, name)

        def watched(*args):
            try:
                asyncio.get_running_loop()
            except RuntimeError:
                ledger_calls.append((name, False))
            else:
                ledger_calls.append((name, True))
            return real(*args)

        monkeypatch.setattr(store, name, watched)

    watch("keep_engine")
    watch("engine_of")
    job = asyncio.run(coordinator.submit("k-1", _snapshot(), client_request_id="k-1"))
    job_id = job["image_producer_job_id"]
    assert job["provider"]["prompt_id"] == "a-1" and store.engine_of(job_id) == a.origin
    _move_to(b)
    a.state = "running"
    assert asyncio.run(coordinator.status(job_id))["state"] == "running"
    a.state = "done"
    ready = asyncio.run(coordinator.status(job_id))
    assert ready["state"] == "ready"
    asyncio.run(collector.collect(job_id, ready["output_descriptor"]))
    assert ingestor.calls == [(job_id, [PNG])]
    assert b.paths() == []
    assert [p for p in a.paths() if not p.startswith("/system_stats")] == [
        "/prompt", "/history/a-1", "/queue", "/history/a-1", "/view?filename=result.png&subfolder=&type=temp"]
    assert ledger_calls == [("keep_engine", False)] + [("engine_of", False)] * 4


def test_an_image_job_is_cancelled_on_the_engine_that_took_it(engines, tmp_path):
    a, b = engines("a"), engines("b")
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job = asyncio.run(coordinator.submit("k-2", _snapshot(), client_request_id="k-2"))
    _move_to(b)
    cancelled = asyncio.run(coordinator.cancel(job["image_producer_job_id"]))
    assert cancelled["state"] == "cancelled"
    assert ("POST", "/api/jobs/a-1/cancel") in a.requests and b.paths() == []


def test_after_a_restart_an_image_job_is_still_polled_where_it_was_posted(engines, tmp_path):
    a, b = engines("a"), engines("b")
    store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job_id = asyncio.run(coordinator.submit("k-3", _snapshot(), client_request_id="k-3"))["image_producer_job_id"]
    store.close()
    _move_to(b)
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)  # a new process: new ledger, adapter and client
    a.state = "running"
    assert asyncio.run(coordinator.status(job_id))["state"] == "running"
    assert "/history/a-1" in a.paths() and b.paths() == []


def test_an_image_job_stored_before_its_address_was_kept_is_polled_at_the_address_in_use(engines, tmp_path):
    a, b = engines("a"), engines("b")
    store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job_id = asyncio.run(coordinator.submit("k-4", _snapshot(), client_request_id="k-4"))["image_producer_job_id"]
    store.keep_engine(job_id, None)  # what a row written before the column existed reads
    _move_to(b)
    asyncio.run(coordinator.status(job_id))
    assert "/history/a-1" in b.paths() and "/history/a-1" not in a.paths()


def test_a_lost_submit_answer_is_looked_up_on_the_engine_it_was_posted_to(engines, tmp_path):
    a, b = engines("a"), engines("b")
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    a.drop_prompt_answer = True
    lost = asyncio.run(coordinator.submit("k-5", _snapshot(), client_request_id="k-5"))
    assert lost["state"] == "quarantined" and lost["provider"]["prompt_id"] is None
    _move_to(b)
    recovered = asyncio.run(coordinator.recover_submit(lost["image_producer_job_id"]))
    assert recovered["provider"]["prompt_id"] == "a-1"
    assert {"/queue", "/history?max_items=100"} <= set(a.paths()) and b.paths() == []


def test_an_address_saved_while_an_image_job_is_submitted_does_not_split_it(engines, tmp_path):
    """The address is noted before the submit; a change while the adapter compiles and posts does not move it."""
    a, b = engines("a"), engines("b")
    krea = _module("krea2_create_adapter").Krea2CreateAdapter

    class SavedWhileSubmitting(krea):
        async def submit(self, **kwargs):
            _move_to(b)
            return await super().submit(**kwargs)

    store, coordinator, _collector, _ingestor = _image_side(tmp_path, SavedWhileSubmitting)
    job = asyncio.run(coordinator.submit("k-6", _snapshot(), client_request_id="k-6"))
    assert job["provider"]["prompt_id"] == "a-1" and store.engine_of(job["image_producer_job_id"]) == a.origin
    assert "/prompt" in a.paths() and b.paths() == []


def test_a_prompt_that_finishes_between_the_two_reads_is_found_on_its_engine(engines, tmp_path):
    """The coordinator asks once more when history and queue both miss the prompt: that second poll goes to the
    engine that took the job as well, not to the address in use (which would call the job lost)."""
    a, b = engines("a"), engines("b")
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job_id = asyncio.run(coordinator.submit("k-7", _snapshot(), client_request_id="k-7"))["image_producer_job_id"]
    _move_to(b)
    a.state = "running"

    def finishes_while_the_queue_is_read(method: str, path: str) -> None:
        if path == "/queue":
            a.state = "done"  # out of the queue, into the history: the first poll sees it in neither
    a.on_request = finishes_while_the_queue_is_read
    assert asyncio.run(coordinator.status(job_id))["state"] == "ready"
    assert [p for p in a.paths() if p != "/system_stats"] == ["/prompt", "/history/a-1", "/queue", "/history/a-1"]
    assert b.paths() == []


def test_an_invalid_address_at_submit_ends_the_image_job_as_before(engines, tmp_path, monkeypatch):
    engines("a")
    store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", "not an address")  # saved after the client was made: no address now
    job = asyncio.run(coordinator.submit("k-8", _snapshot(), client_request_id="k-8"))
    assert (job["state"], job["quarantine_reason"]) == ("quarantined", "submit-reconciliation-required")
    assert store.engine_of(job["image_producer_job_id"]) is None


# ----------------------------------------------------------------------------------------- Contract-3 video takes

class _Recording:
    """A ComfyUI client that notes the address a real client would ask at each call (comfy_endpoint.job_origin)."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, str]] = []
        self.submit_error: Exception | None = None
        self.history_result: dict = {}

    def _note(self, name: str) -> None:
        self.asked.append((name, _module("comfy_endpoint").job_origin()))

    async def submit(self, prompt, *, client_id=None, extra_data=None):
        self._note("submit")
        if self.submit_error is not None:
            raise self.submit_error
        return {"prompt_id": "h3-1", "number": 1, "node_errors": []}

    async def history(self, prompt_id):
        self._note("history")
        return self.history_result

    async def queue(self):
        self._note("queue")
        return {"queue_running": [[1, "h3-1", {}, {}, []]], "queue_pending": []}

    async def recent_history(self, max_items=None):
        self._note("recent_history")
        return {}

    async def cancel_prompt(self, prompt_id):
        self._note("cancel_prompt")
        return {"cancelled": True}


def _h3():
    folder = repository_root() / "workflows" / "minimax-h3-t2v"
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    return manifest, json.loads((folder / "workflow-api.json").read_text(encoding="utf-8"))


_ARGS = {"prompt": "a lantern", "duration_seconds": 5, "seed": 1, "aspect_ratio": "16:9 (Widescreen)", "megapixels": 1.0}


def _take(provider, store, client, crid: str):
    manifest, graph = _h3()
    return asyncio.run(provider.comfy_submit(job_store=store, client=client, manifest=manifest, graph=graph, args=dict(_ARGS),
                                             client_request_id=crid, workflow_hash=manifest["workflow"]["api_sha256"]))


def test_a_contract3_take_is_polled_published_and_cancelled_where_it_was_posted(engines, tmp_path, monkeypatch):
    a, b = engines("a"), engines("b")
    provider, publishing = _module("comfyui_provider"), _module("publishing")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    client = _Recording()
    record = _take(provider, store, client, "take-1")
    assert client.asked == [("submit", a.origin)] and store.engine_of(record.studio_job_id) == a.origin
    _move_to(b)
    asyncio.run(provider.comfy_poll(job_store=store, client=client, studio_job_id=record.studio_job_id))
    asyncio.run(provider.comfy_cancel(job_store=store, client=client, studio_job_id=record.studio_job_id))
    published = []

    async def publish_ready_output(**kwargs):
        published.append(_module("comfy_endpoint").job_origin())
        return record
    monkeypatch.setattr(publishing, "publish_ready_output", publish_ready_output)
    manifest, _graph = _h3()
    asyncio.run(provider.publish_job_output(job_store=store, client=client, manifest=manifest, studio_job_id=record.studio_job_id))
    assert client.asked[1:] == [("history", a.origin), ("queue", a.origin), ("cancel_prompt", a.origin)]
    assert published == [a.origin]


def test_a_contract3_take_whose_answer_was_lost_is_looked_up_where_it_was_posted(engines, tmp_path):
    a, b = engines("a"), engines("b")
    provider = _module("comfyui_provider")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    client = _Recording()
    client.submit_error = _module("comfyui_client").ComfyClientError("lost", reason_code="unreachable")
    _take(provider, store, client, "take-2")
    _move_to(b)
    client.submit_error = None
    _take(provider, store, client, "take-2")  # the exact retry correlates, never sends again
    assert client.asked == [("submit", a.origin), ("queue", a.origin), ("recent_history", a.origin)]


def test_a_contract3_take_stored_before_its_address_was_kept_is_polled_at_the_address_in_use(engines, tmp_path):
    a, b = engines("a"), engines("b")
    provider = _module("comfyui_provider")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    client = _Recording()
    record = _take(provider, store, client, "take-3")
    store.keep_engine(record.studio_job_id, None)
    _move_to(b)
    asyncio.run(provider.comfy_poll(job_store=store, client=client, studio_job_id=record.studio_job_id))
    assert client.asked[1:] == [("history", b.origin), ("queue", b.origin)]


def test_a_contract3_take_goes_to_the_address_noted_for_it_when_another_is_saved_meanwhile(engines, tmp_path):
    a, b = engines("a"), engines("b")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    noted = store.keep_engine

    def note_then_save_another(studio_job_id, origin):
        noted(studio_job_id, origin)
        _move_to(b)
    store.keep_engine = note_then_save_another
    client = _Recording()
    _take(_module("comfyui_provider"), store, client, "take-4")
    assert client.asked == [("submit", a.origin)]


def test_a_ready_contract3_take_without_its_output_is_completed_from_its_engine(engines, tmp_path):
    a, b = engines("a"), engines("b")
    provider = _module("comfyui_provider")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    client = _Recording()
    record = _take(provider, store, client, "take-5")
    _move_to(b)
    client.history_result = {"h3-1": {"status": {"status_str": "success", "completed": True}}}
    ready = asyncio.run(provider.comfy_poll(job_store=store, client=client, studio_job_id=record.studio_job_id))
    assert ready.state == "ready"
    manifest, _graph = _h3()
    asyncio.run(provider.comfy_poll(job_store=store, client=client, studio_job_id=record.studio_job_id, manifest=manifest))
    assert client.asked[1:] == [("history", a.origin), ("queue", a.origin), ("history", a.origin)]


def test_staged_copies_are_released_on_the_engine_of_their_take(engines):
    a, b = engines("a"), engines("b")
    _move_to(b)
    h3x = _module("h3_continuation")
    with _module("comfy_endpoint").job_engine(a.origin):
        removed = h3x.release_staged([h3x.STAGED + "/take.mp4"])
    assert removed == [h3x.STAGED + "/take.mp4"]
    assert (a.requests, b.requests) == ([("POST", "/obvpm/h3/delete_take")], [])


# --------------------------------------------------------------------------------------------------- the ledgers

@pytest.mark.parametrize("ledger", ["image", "video"])
def test_a_ledger_from_before_gets_the_address_column_and_its_rows_read_none(tmp_path, ledger):
    if ledger == "image":
        store_type, table = _module("image_job_store").ImageProducerJobStore, "image_producer_jobs"
        path = tmp_path / "image.sqlite3"
        store = store_type(path)
        job, _ = store.accept("old-1", _snapshot(), "old-1")
        job_id = job["image_producer_job_id"]
    else:
        store_type, table = _module("job_store").JobStore, "studio_jobs"
        path = tmp_path / "jobs.sqlite3"
        store = store_type(path)
        job_id = _take(_module("comfyui_provider"), store, _Recording(), "old-2").studio_job_id
    store.keep_engine(job_id, "http://127.0.0.1:8188")
    store.close()
    connection = sqlite3.connect(path)
    try:
        connection.execute(f"ALTER TABLE {table} DROP COLUMN engine")  # the ledger as the release before wrote it
        connection.commit()
    finally:
        connection.close()
    reopened = store_type(path)
    assert reopened.engine_of(job_id) is None
    reopened.keep_engine(job_id, "http://127.0.0.1:8000")
    assert reopened.engine_of(job_id) == "http://127.0.0.1:8000"
    with pytest.raises(Exception):
        reopened.keep_engine(job_id, "http://127.0.0.1:8000\n")
    reopened.close()


# ------------------------------------------------------------------------------------------------------- RIFE

# ------------------------------------------------------------------------- a job whose engine is gone (review #56)
# A job's engine that is not the address in use and does not answer at all: a cancel ends the job here. An engine that
# answers (an HTTP error is an answer) and the engine of the address in use are not gone: the job waits as before.

def test_only_an_engine_that_is_not_in_use_and_gives_no_answer_is_gone(engines, monkeypatch):
    endpoint = _module("comfy_endpoint")
    a, b, c, d = engines("a"), engines("b"), engines("c"), engines("d")
    c.broken = True
    monkeypatch.setattr(endpoint._STATE, "blocked", endpoint._STATE.blocked | {d.origin})
    assert endpoint.engine_gone(d.origin) and d.paths() == []  # an address this process never asks: not asked
    e = engines("e")
    monkeypatch.setenv(endpoint.NO_PROBE_ENV, "1")
    monkeypatch.setattr(endpoint, "LOCAL_CANDIDATES", (e.origin,))
    assert endpoint.engine_gone(e.origin) and e.paths() == []  # a local port the test session never asks
    assert not endpoint.engine_gone(a.origin)  # the address in use
    assert not endpoint.engine_gone(b.origin)  # answers
    assert not endpoint.engine_gone(c.origin)  # answers with HTTP 500
    assert not endpoint.engine_gone(None) and not endpoint.engine_gone("not an address")
    b.close()
    assert endpoint.engine_gone(b.origin)
    a.close()
    assert not endpoint.engine_gone(a.origin)  # gone too, but it is the address in use: its jobs wait as before
    assert c.paths() == ["/system_stats"] and b.paths() == ["/system_stats"]


def test_an_engine_that_hangs_or_answers_without_http_is_gone(engines):
    """No reply within the time asked (its /system_stats hangs) and a reply that is not HTTP are no answer."""
    endpoint = _module("comfy_endpoint")
    engines("a")
    hanging, hang = engines("hanging"), threading.Event()
    hanging.on_request = lambda _method, path: hang.wait(10) if path == "/system_stats" else None
    garbage = socket.socket()
    garbage.bind(("127.0.0.1", 0))
    garbage.listen(1)

    def reply() -> None:
        connection, _address = garbage.accept()
        with connection:
            connection.recv(1024)
            connection.sendall(b"garbage\r\n")
    threading.Thread(target=reply, daemon=True).start()
    answers: dict = {}
    asks = [threading.Thread(target=lambda name=name, origin=origin: answers.update({name: endpoint.engine_gone(origin, timeout=0.5)}))
            for name, origin in (("hanging", hanging.origin), ("garbage", f"http://127.0.0.1:{garbage.getsockname()[1]}"))]
    try:
        started = time.monotonic()
        for ask in asks:
            ask.start()
        for ask in asks:
            ask.join(5)
        assert answers == {"hanging": True, "garbage": True} and time.monotonic() - started < 3
    finally:
        hang.set()
        garbage.close()


def test_an_engine_that_answers_slowly_within_the_time_asked_is_not_gone(engines):
    """A busy engine answers /system_stats after a second: inside the time asked, so its job is not ended on cancel."""
    endpoint = _module("comfy_endpoint")
    engines("a")
    slow = engines("slow")
    slow.on_request = lambda _method, path: time.sleep(1.0) if path == "/system_stats" else None
    started = time.monotonic()
    assert not endpoint.engine_gone(slow.origin)
    assert time.monotonic() - started > 0.9 and slow.paths() == ["/system_stats"]  # it waited for that answer


def test_a_cancel_ends_an_image_job_whose_engine_is_gone_here(engines, tmp_path):
    a, b = engines("a"), engines("b")
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job_id = asyncio.run(coordinator.submit("k-9", _snapshot(), client_request_id="k-9"))["image_producer_job_id"]
    a.close()
    _move_to(b)
    assert asyncio.run(coordinator.status(job_id))["state"] == "queued"  # a poll alone does not end it
    assert asyncio.run(coordinator.cancel(job_id))["state"] == "cancelled"
    assert b.paths() == []
    assert coordinator.retry(job_id, "k-9-again")["state"] == "accepted"


@pytest.mark.parametrize("unchanged", [False, True])
def test_an_image_job_whose_engine_answers_or_is_in_use_is_not_ended_here(engines, tmp_path, unchanged):
    """An engine that answers the cancel with an error, or the engine of the address in use that does not answer:
    the cancel leaves the job as it was, as before."""
    a, b = engines("a"), engines("b")
    _store, coordinator, _collector, _ingestor = _image_side(tmp_path)
    job_id = asyncio.run(coordinator.submit("k-10", _snapshot(), client_request_id="k-10"))["image_producer_job_id"]
    if unchanged:
        a.close()
    else:
        a.broken = True
        _move_to(b)
    assert asyncio.run(coordinator.cancel(job_id))["state"] == "queued"
    assert b.paths() == []


def test_a_cancel_ends_a_contract3_take_whose_engine_is_gone_here(engines, tmp_path):
    a, b = engines("a"), engines("b")
    provider = _module("comfyui_provider")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    record = _take(provider, store, _Recording(), "take-6")
    asyncio.run(provider.comfy_poll(job_store=store, client=_client(), studio_job_id=record.studio_job_id))  # A lists it not
    assert record.studio_job_id in provider._ABSENCE_TRACKER
    a.close()
    _move_to(b)
    cancelled = asyncio.run(provider.comfy_cancel(job_store=store, client=_client(), studio_job_id=record.studio_job_id))
    assert (cancelled.state, cancelled.reason_code) == ("cancelled", "unreachable")
    assert record.studio_job_id not in provider._ABSENCE_TRACKER and b.paths() == []


@pytest.mark.parametrize("unchanged", [False, True])
def test_a_contract3_take_whose_engine_answers_or_is_in_use_is_not_ended_here(engines, tmp_path, unchanged):
    a, b = engines("a"), engines("b")
    provider = _module("comfyui_provider")
    store = _module("job_store").JobStore(tmp_path / "jobs.sqlite3")
    record = _take(provider, store, _Recording(), "take-7")
    if unchanged:
        a.close()
    else:
        a.broken = True
        _move_to(b)
    with pytest.raises(_module("comfyui_client").ComfyClientError):
        asyncio.run(provider.comfy_cancel(job_store=store, client=_client(), studio_job_id=record.studio_job_id))
    assert store.get_job(record.studio_job_id).state == "queued" and b.paths() == []


def _rife():
    name = "job_engine_test_timeline_export"
    if name not in sys.modules:
        folder = DASHBOARD / "timeline_export"
        spec = importlib.util.spec_from_file_location(name, folder / "__init__.py", submodule_search_locations=[str(folder)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[name] = package
        spec.loader.exec_module(package)
    return importlib.import_module(f"{name}.rife_comfy")


def test_the_rife_export_is_checked_polled_and_read_on_one_engine(engines, monkeypatch, tmp_path):
    """The address is saved while the export checks the engine: the check, the prompt, the polls and the frames
    all stay with the engine the export started on. The other engine answers /history with nothing."""
    rife = _rife()
    a, b = engines("a"), engines("b")
    a.state, a.outputs = "done", {"3": {"images": [{"filename": "f.png", "subfolder": "", "type": "temp"}]}}
    models = {"input": {"required": {"model_name": ["COMBO", {"options": [rife.MODEL]}]}}}
    a.object_info = {rife.NODE: {}, rife.LOADER: {}, rife.MODEL_LOADER: models}
    a.on_request = lambda _method, path: _move_to(b) if path == f"/object_info/{rife.NODE}" else None
    monkeypatch.setattr(rife, "subprocess", types.SimpleNamespace(run=lambda *args, **kwargs: None))  # no ffmpeg here
    monkeypatch.setattr(rife, "TIMEOUT_S", 5)  # an export that polls the other engine gives up in seconds, not an hour
    made = rife.interpolate(Path("ffmpeg"), tmp_path / "in.yuv", (64, 64), 1, 2, tmp_path / "out.yuv", tmp_path, sleep=lambda _s: None)
    assert made == 1 and (tmp_path / "rife-out" / "r000000.png").read_bytes() == PNG
    assert b.paths() == []
    assert a.paths() == [f"/object_info/{rife.NODE}", f"/object_info/{rife.LOADER}", f"/object_info/{rife.MODEL_LOADER}", "/queue",
                         "/prompt", "/history/a-1", "/view?filename=f.png&subfolder=&type=temp"]


def test_the_rife_check_asks_the_engine_it_is_given(engines):
    """The export checks the engine it will send its prompt to (``available(origin)``), not the address in use."""
    rife = _rife()
    a, b = engines("a"), engines("b")
    models = {"input": {"required": {"model_name": ["COMBO", {"options": [rife.MODEL]}]}}}
    a.object_info = {rife.NODE: {}, rife.LOADER: {}, rife.MODEL_LOADER: models}
    _move_to(b)
    assert rife.available(a.origin) == (True, "")
    assert b.paths() == []
    assert a.paths() == [f"/object_info/{rife.NODE}", f"/object_info/{rife.LOADER}", f"/object_info/{rife.MODEL_LOADER}"]


# ------------------------------------------------------------- freeing models when Continuo is idle (review #56)

def test_the_idle_free_goes_to_the_address_in_use_also_inside_a_jobs_scope(engines):
    """Freeing models belongs to the process, not to one job: its reads and its /free go to the address in use also
    when they run inside a job's scope (a watcher started by a job's submit, where a thread carries the context)."""
    idle, endpoint = _module("engine_idle"), _module("comfy_endpoint")
    a, b = engines("a"), engines("b")
    _move_to(b)
    with endpoint.job_engine(a.origin):
        idle._http_get("/queue")
        idle._http_post("/free", dict(idle.FREE_BODY))
    assert a.paths() == [] and b.paths() == ["/queue", "/free"]


# ----------------------------------------------------- a kept failed system read ends when the engine answers

def _graph(lora: str) -> dict:
    return {"1": {"class_type": "UNETLoader", "inputs": {"unet_name": "base.safetensors", "weight_dtype": "default"}},
            "2": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": lora, "strength_model": 1.0}}}


def _sent_lora(engine: _Engine) -> str:
    return engine.prompts[list(engine.prompts)[-1]]["prompt"]["2"]["inputs"]["lora_name"]


class _SystemFirstFails:
    """The engine's first /system_stats read fails (``first``: HTTP 500, or an answer without a known system); later
    reads say ``linux``. ``hang``/``hung`` hold the first read until released; ``delay`` slows it."""

    def __init__(self, engine: _Engine, first: str = HTTP_500, hang: threading.Event | None = None,
                 hung: threading.Event | None = None, delay: float = 0.0) -> None:
        self.engine, self.first, self.hang, self.hung, self.delay, self.reads = engine, first, hang, hung, delay, 0
        engine.system = None

    def __call__(self, method: str, path: str) -> None:
        if path != "/system_stats":
            return
        self.reads += 1
        if self.reads == 1:
            if self.hang is not None:
                self.hung.set()
                self.hang.wait(5)
            time.sleep(self.delay)
            self.engine.system = self.first
        else:
            self.engine.system = "linux"


@pytest.mark.parametrize("first", [HTTP_500, "starting"])  # an error, or an answer without a known system
def test_a_kept_failed_system_read_ends_when_the_engine_answers_a_read(engines, first):
    """Readiness reads /object_info from an engine that has come up: the next submit reads its system again and
    sends the pinned Krea 2 LoRA with ``/``, instead of ``krea2\\\\...`` for the rest of MISS_SECONDS."""
    a = engines("a")
    reads = _SystemFirstFails(a, first)
    a.on_request = reads
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert reads.reads == 1 and _sent_lora(a) == KREA2_LORA
    asyncio.run(_client().submit(_graph(KREA2_LORA)))  # the submit's own prompt does not end the kept miss
    assert reads.reads == 1
    asyncio.run(_client().object_info("LoraLoaderModelOnly"))  # what readiness reads
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert reads.reads == 2 and _sent_lora(a) == "krea2/krea2_general_edit_v2.safetensors"


def test_a_read_without_an_answer_does_not_end_a_kept_failed_system_read(engines):
    a = engines("a")
    reads = _SystemFirstFails(a)
    a.on_request = reads
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    with pytest.raises(_module("comfyui_client").ComfyClientError):
        asyncio.run(_client().models("loras"))  # HTTP 404: the engine did not give what was asked
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert reads.reads == 1 and _sent_lora(a) == KREA2_LORA


def test_an_answer_while_the_failed_system_read_hangs_ends_it(engines):
    """The failed read hangs while readiness gets an answer from the engine: its miss is not kept past that answer."""
    a = engines("a")
    endpoint = _module("comfy_endpoint")
    hang, hung = threading.Event(), threading.Event()
    reads = _SystemFirstFails(a, hang=hang, hung=hung)
    a.on_request = reads
    slow = threading.Thread(target=lambda: endpoint.engine_system(a.origin))
    slow.start()
    assert hung.wait(5)
    asyncio.run(_client().object_info("LoraLoaderModelOnly"))  # answered while the system read still hangs
    time.sleep(0.05)  # the read ends later than the answer also where time.monotonic() ticks at 15.6 ms (Windows)
    hang.set()
    slow.join(5)
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert reads.reads == 2 and _sent_lora(a) == "krea2/krea2_general_edit_v2.safetensors"


def test_an_engine_that_comes_up_after_a_refused_submit_gets_its_spelling(engines, monkeypatch):
    """The #48 review's case: a submit while ComfyUI is still starting (nothing listens yet), then a Linux engine
    comes up on that port; readiness reads it, and the next submit sends ``krea2/...``."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", f"http://127.0.0.1:{port}")
    with pytest.raises(_module("comfyui_client").ComfyClientError):
        asyncio.run(_client().submit(_graph(KREA2_LORA)))
    a = engines("a", "linux", port)
    asyncio.run(_client().object_info("LoraLoaderModelOnly"))
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert _sent_lora(a) == "krea2/krea2_general_edit_v2.safetensors"


def test_a_kept_system_is_not_read_again_after_an_answer(engines):
    """Only a failed read ends with an answer: a known system stays kept for SYSTEM_SECONDS."""
    a = engines("a")
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    asyncio.run(_client().object_info("LoraLoaderModelOnly"))
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert a.paths().count("/system_stats") == 1 and _sent_lora(a) == "krea2/krea2_general_edit_v2.safetensors"


def test_a_slow_failed_read_is_kept_for_the_full_time_after_it_ends(engines, monkeypatch):
    """MISS_SECONDS counts from the end of the failed read, as in #48: a read that took longer is not asked again at
    once (only an answer from the engine ends it sooner)."""
    monkeypatch.setattr(_module("comfy_endpoint"), "MISS_SECONDS", 0.5)
    a = engines("a")
    reads = _SystemFirstFails(a, delay=0.6)
    a.on_request = reads
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    asyncio.run(_client().submit(_graph(KREA2_LORA)))
    assert reads.reads == 1
