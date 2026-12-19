"""A take sent to ComfyUI ends in its true state with nobody watching (no page, a hidden or closed window, a restart).

Only /poll moves a take's ledger row on. The Video page polls a take for 45 minutes after it starts and not while its
window is hidden; the line's starter follows only the takes it started while it has work. A lone take that renders
longer, or any take after a restart of Hermes, stayed queued or running for good although ComfyUI had finished it.
The backend now looks at every open local take itself, at a low rate, through the same /poll the page sends.

Real temp ledger and line store, the real /submit and /poll routes, a fake engine (nothing reaches ComfyUI). The
watcher's interval is scaled down; no test waits for the product's 30 seconds.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import subprocess
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from tests.backend.helpers import node_executable
from tests.backend.test_w46_queue_video_line import LineRouteFixture

FAST = .2  # the watcher's interval in these tests (30 s in the product)
CLIP = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + bytes(range(256)) * 300  # 76 KiB, above the 64 KiB minimum


class _Watch(LineRouteFixture):
    def setUp(self) -> None:
        super().setUp()
        self.events: list[tuple[list[str], str]] = []
        original = self.api.film_events.jobs_changed

        def recorded(ids, reason, scope=None):
            self.events.append((list(ids), reason))
            return original(ids, reason, scope)
        patcher = mock.patch.object(self.api.film_events, "jobs_changed", recorded)
        patcher.start()
        self.addCleanup(patcher.stop)
        fast = mock.patch.multiple(self.api, create=True, _VT_LOOK_SECONDS=FAST)
        fast.start()
        self.addCleanup(fast.stop)
        self.views: list[str] = []

        async def stream_view_to_sink(ref, *, sink, min_bytes=65536, max_bytes=1 << 30):
            self.views.append(ref["filename"])
            sink.write(CLIP)
            sink.flush_and_close()
            return SimpleNamespace(sha256=hashlib.sha256(CLIP).hexdigest(), bytes_written=len(CLIP))
        self.fake_client.stream_view_to_sink = stream_view_to_sink

    def watcher(self):
        return getattr(self.api, "_vt_watcher", lambda: None)()

    def wait_for(self, check, seconds: float = 10.0) -> bool:
        deadline = time.monotonic() + seconds
        while not check() and time.monotonic() < deadline:
            time.sleep(.05)
        return bool(check())

    def history_reads(self, prompt_id: str) -> int:
        return sum(1 for call in list(self.fake_client.calls) if call == ("history", prompt_id))

    def engine_says(self, prompt_id: str, status: str) -> None:
        entry = {"status": {"status_str": status, "completed": status == "success", "messages": []}, "outputs": {}}
        if status == "success":
            entry["outputs"] = {"93": {"text": [f"/comfy/output/studio-h3/{prompt_id}.mp4"]}}
        self.fake_client.history_result[prompt_id] = entry

    def lone_take(self, crid: str) -> tuple[str, str]:
        """One take sent while nothing else runs or waits: it goes straight to ComfyUI and leaves the line at once. It is
        published into an approved folder of this test (without one it would go to the working folder)."""
        out = Path(self.temp_dir.name) / "takes"
        out.mkdir(exist_ok=True)
        answer = self.submit(crid, save_to=str(out), requested_basename=f"{crid}.mp4", approved_roots=[self.temp_dir.name])
        job = answer["details"]["id"]
        record = self.ledger(job)
        self.assertEqual((record.state, answer["details"]["status"]), ("queued", "queued"), answer)
        self.assertEqual(self.api._vq_count(), 0)  # nothing of the line waits: its starter has no reason to run
        return job, record.provider_job_id

    def state(self, job: str) -> tuple[str, str | None]:
        record = self.ledger(job)
        return record.state, record.reason_code

    def announced(self, job: str) -> list[str]:
        return [reason for ids, reason in self.events if job in ids]

    def forget(self) -> None:
        """This process forgets everything in memory (the watcher, what it looked at); the ledger stays."""
        self.api._vq_stop()
        state = getattr(self.api, "_vt_state", None)
        if state is not None:
            state()["looks"].clear()
            state()["misses"].clear()
        self.events.clear()

    def restart(self) -> None:
        """A start of Hermes: memory is gone, then the host mounts the routes again."""
        self.forget()
        for handler in list(self.api.router.on_startup):
            handler()

    def project_take(self, job: str, project: str, prompt: str) -> None:
        """A project take as /submit stores it (another process sent it), bound to its ComfyUI prompt."""
        request_json = json.dumps({"schema": "studio.generation-request/1", "client_request_id": "lt-" + job[-8:],
                                   "provider_id": "comfyui-local", "target_id": "minimax-h3-t2v",
                                   "args": {"prompt": "the harbour at dawn"}, "approved_roots": []},
                                  sort_keys=True, separators=(",", ":"))
        store = self.api._comfy_store()
        store.create_or_get_v4(studio_job_id=job, client_request_id="lt-" + job[-8:], provider_id="comfyui-local",
                               target_id="minimax-h3-t2v", project_id=project, request_json=request_json,
                               request_hash=hashlib.sha256(request_json.encode()).hexdigest(),
                               destination_identity="b" * 64, requested_basename="take.mp4")
        store.bind_provider_job(studio_job_id=job, provider_job_id=prompt, expected_project_id=project)


class LoneTakeTests(_Watch):
    def test_a_lone_take_that_ends_on_the_engine_is_published_with_no_page_open(self) -> None:
        job, prompt = self.lone_take("lt-ready")
        self.engine_says(prompt, "success")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "no one looked at the take")
        # The row is ready while that poll still runs (sidecar, measure); the page is told when it answers.
        self.assertTrue(self.wait_for(lambda: "published" in self.announced(job)), "an open page is not told")
        record = self.ledger(job)
        print("LONE_READY:", record.state, record.published_identity, self.views, self.announced(job))
        self.assertEqual(record.state, "ready")
        self.assertEqual(record.published_identity, hashlib.sha256(CLIP).hexdigest())
        self.assertEqual(self.views, [f"{prompt}.mp4"])
        # A page that opens later reads the published file (and nothing is fetched from ComfyUI again).
        answer = asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id=None)))
        self.assertEqual(answer["details"]["status"], "ready")
        self.assertEqual(Path(answer["details"]["saved_path"]), Path(self.temp_dir.name) / "takes" / "lt-ready.mp4")
        self.assertEqual(Path(answer["details"]["saved_path"]).read_bytes(), CLIP)
        self.assertEqual(self.views, [f"{prompt}.mp4"])

    def test_a_lone_take_that_fails_or_is_stopped_on_the_engine_ends_so_with_no_page_open(self) -> None:
        for crid, status, expected in (("lt-fail", "error", ("failed", "execution_failed")),
                                       ("lt-stop", "interrupted", ("cancelled", "cancelled"))):
            with self.subTest(status=status):
                job, prompt = self.lone_take(crid)
                self.engine_says(prompt, status)
                self.assertTrue(self.wait_for(lambda: self.state(job)[0] not in ("queued", "running")), status)
                self.assertEqual(self.state(job), expected)
                self.assertTrue(self.wait_for(lambda: len(self.announced(job)) > 1), "an open page is not told")

    def test_a_running_take_stays_running_while_the_engine_renders_it_and_ends_when_it_does(self) -> None:
        job, prompt = self.lone_take("lt-run")
        self.queue_result["queue_running"] = [[1, prompt, {}, {}, []]]
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] == "running"))
        before = self.history_reads(prompt)
        time.sleep(FAST * 8)
        self.assertEqual(self.state(job), ("running", None))
        self.assertGreaterEqual(self.history_reads(prompt) - before, 2, "the watcher stopped looking at a running take")
        self.queue_result["queue_running"] = []
        self.engine_says(prompt, "success")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] == "ready"))

    def test_a_project_take_is_asked_in_its_own_project(self) -> None:
        project, job = "prj_" + "7" * 32, "studio:" + "7c" * 16
        self.project_take(job, project, "comfy-prj-1")
        ops = SimpleNamespace(load_for_job=lambda row: "operation", recover_delivery_before_provider=lambda op, row: None,
                              release_terminal_without_output=lambda op, state: None)
        row = lambda: self.api._comfy_store().get_scoped(studio_job_id=job, expected_project_id=project,  # noqa: E731
                                                          field_present=True)
        with mock.patch.object(self.api, "_private_ops", return_value=ops):
            self.restart()
            self.engine_says("comfy-prj-1", "error")
            self.assertTrue(self.wait_for(lambda: row().state != "queued"), "a project take is not asked in its project")
        self.assertEqual((row().state, row().reason_code, row().project_id), ("failed", "execution_failed", project))

    def test_a_contract3_take_left_open_by_an_earlier_release_ends_too(self) -> None:
        answer = asyncio.run(self.api._comfy_submit_route(self.api.SubmitRequest(
            schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
            args={"prompt": "exact artist prompt", "duration_seconds": 5, "seed": 1, "aspect_ratio": "16:9 (Widescreen)",
                  "megapixels": 1.0}, client_request_id="lt-c3")))
        job = answer["details"]["id"]
        record = self.api._comfy_store().get_job(job)
        self.assertEqual((record.row_contract, record.state), (3, "queued"))
        self.restart()  # nothing of this process sent it: as after an update from a release that still made such rows
        self.engine_says(record.provider_job_id, "error")
        self.assertTrue(self.wait_for(lambda: self.api._comfy_store().get_job(job).state != "queued"))
        self.assertEqual(self.api._comfy_store().get_job(job).state, "failed")


class RestartTests(_Watch):
    def test_after_a_restart_an_open_take_is_followed_with_no_request_at_all(self) -> None:
        job, prompt = self.lone_take("lt-restart")
        self.restart()
        self.engine_says(prompt, "success")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "the take waits for a page after a restart")
        self.assertEqual(self.state(job), ("ready", None))
        self.assertTrue(self.wait_for(lambda: "published" in self.announced(job)), "an open page is not told")

    def test_a_fresh_process_opens_the_ledger_it_finds_and_follows_its_open_take(self) -> None:
        home = Path(self.temp_dir.name) / "home-data"
        home.mkdir()
        self.api._comfy_job_store.close()
        self.api._comfy_job_store = self.api._comfy_job_store_module.JobStore(home / "generation-jobs.sqlite3")
        with mock.patch.object(self.api._comfy_job_store_module, "state_root", return_value=home):
            job, prompt = self.lone_take("lt-fresh")
            self.forget()
            self.api._comfy_job_store.close()
            self.api._comfy_job_store = None  # a new process: nothing of the ledger is in memory
            for handler in list(self.api.router.on_startup):
                handler()
            self.assertIsNotNone(self.api._comfy_job_store, "the start did not open the ledger it found")
            self.addCleanup(self.api._comfy_job_store.close)
            self.assertEqual(Path(self.api._comfy_job_store.path), home / "generation-jobs.sqlite3")
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "a fresh process follows nothing")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_a_take_another_process_sent_is_followed_after_one_poll_here(self) -> None:
        job, prompt = self.lone_take("lt-other")
        self.forget()  # as if another process sent it: this one has no watcher and knows nothing of the take
        asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id=None)))  # a page reads it once
        self.engine_says(prompt, "error")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "one poll of an open take starts nothing")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_a_take_another_process_sent_is_followed_after_a_jobs_list_here(self) -> None:
        job, prompt = self.lone_take("lt-list")
        self.forget()  # another process sent it and is gone; this one has no watcher
        listed = self.api._video_jobs_for_scope(None, 20)
        self.assertIn(job, [row["job_id"] for row in listed])
        self.engine_says(prompt, "error")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "a listed open take is followed by nobody")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_a_start_with_no_open_take_starts_nothing_and_creates_no_ledger(self) -> None:
        self.assertEqual(self.api._comfy_store().active_rows("comfyui-local"), [])
        self.restart()
        self.assertTrue(self.wait_for(lambda: self.watcher() is None, 5), "a watcher stays with no open take")
        # A start where the ledger was never written (a fresh home): the start reads nothing into being.
        fresh = Path(self.temp_dir.name) / "fresh-home"
        fresh.mkdir()
        default = fresh / "generation-jobs.sqlite3"  # where JobStore() keeps the ledger of this home
        self.api._comfy_job_store = None
        with mock.patch.object(self.api._comfy_job_store_module, "state_root", return_value=fresh):
            for handler in list(self.api.router.on_startup):
                handler()
            self.assertTrue(self.wait_for(lambda: self.watcher() is None, 5))
            self.assertFalse(default.exists())
            self.assertIsNone(self.api._comfy_job_store)


class PaceTests(_Watch):
    def test_a_take_whose_engine_does_not_answer_stays_open_and_is_asked_at_the_watchers_pace(self) -> None:
        job, prompt = self.lone_take("lt-gone")
        self.fake_client.history_error = ConnectionRefusedError("engine gone")
        store, reads = self.api._comfy_store(), []
        real = store.active_rows

        def counted(connection_id):  # the watcher's ledger reads
            reads.append(connection_id)
            return real(connection_id)
        window = FAST * 10
        with mock.patch.object(store, "active_rows", counted):
            self.assertTrue(self.wait_for(lambda: self.history_reads(prompt) >= 1, 5), "a take whose engine is gone is never asked")
            start, ledger_start = self.history_reads(prompt), len(reads)
            time.sleep(window)
            asked, ledger_reads = self.history_reads(prompt) - start, len(reads) - ledger_start
        print("ENGINE_GONE_READS:", asked, "LEDGER_READS:", ledger_reads, "in", window, "s at", FAST, "s")
        self.assertEqual(self.state(job), ("queued", None))  # not ended on a poll: the take waits for its engine
        self.assertGreaterEqual(asked, 3, "the watcher gave up on a take whose engine is away")
        self.assertLessEqual(asked, window / FAST + 2, "the watcher asks faster than its interval")
        self.assertLessEqual(ledger_reads, window / FAST + 2, "the watcher spins on the ledger")
        self.fake_client.history_error = None  # the engine is back and has the take's result
        self.engine_says(prompt, "success")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] == "ready"))

    def test_a_take_the_page_polls_is_not_asked_again_by_the_watcher(self) -> None:
        page_polls = 0
        with mock.patch.multiple(self.api, create=True, _VT_LOOK_SECONDS=1.0):  # room for a slow poll on a busy machine
            job, prompt = self.lone_take("lt-page")
            self.assertTrue(self.wait_for(lambda: self.watcher() is not None, 5), "no watcher for an open take")
            deadline = time.monotonic() + 4.0
            while time.monotonic() < deadline:  # the page asks well within the watcher's interval
                asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id=None)))
                page_polls += 1
                time.sleep(.1)
            reads = self.history_reads(prompt)  # counted while the page still asks within the interval
        print("PAGE_POLLS:", page_polls, "HISTORY_READS:", reads)
        self.assertEqual(reads, page_polls)

    def test_only_the_recent_takes_asked_about_are_remembered(self) -> None:
        state = getattr(self.api, "_vt_state", None)
        self.assertIsNotNone(state, "nothing notes when a take was last asked about")

        looked = self.api._vt_looked
        looked("studio:again")
        for n in range(300):
            looked(f"studio:{n:032x}")
        looked("studio:again")  # asked again: it is recent now
        for n in range(300, 612):
            looked(f"studio:{n:032x}")
        looks = state()["looks"]
        self.assertEqual(len(looks), 512)
        self.assertIn("studio:again", looks)
        self.assertIn(f"studio:{611:032x}", looks)
        self.assertNotIn(f"studio:{0:032x}", looks)

    def test_polls_that_are_refused_do_not_silence_the_watcher(self) -> None:
        project, job = "prj_" + "8" * 32, "studio:" + "8d" * 16
        self.project_take(job, project, "comfy-prj-2")
        ops = SimpleNamespace(load_for_job=lambda row: "operation", recover_delivery_before_provider=lambda op, row: None,
                              release_terminal_without_output=lambda op, state: None)
        row = lambda: self.api._comfy_store().get_scoped(studio_job_id=job, expected_project_id=project,  # noqa: E731
                                                          field_present=True)
        with mock.patch.object(self.api, "_private_ops", return_value=ops):
            self.restart()
            self.engine_says("comfy-prj-2", "error")
            deadline = time.monotonic() + 5
            while row().state == "queued" and time.monotonic() < deadline:  # a caller with the wrong project, often
                answer = asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id="prj_" + "9" * 32)))
                self.assertEqual(answer.get("reason_code"), "project_scope_mismatch", answer)
                time.sleep(FAST / 4)
        self.assertEqual((row().state, row().reason_code), ("failed", "execution_failed"))

    def test_a_take_whose_poll_keeps_answering_an_error_is_asked_less_and_less_often(self) -> None:
        look = .3
        tries: list[float] = []

        async def cannot_publish(*args, **kwargs):  # e.g. its folder was removed: every poll answers an error
            tries.append(time.monotonic())
            raise RuntimeError("the take's folder is gone")
        # The longest wait is 2**2 intervals here (2**6 in the product).
        with mock.patch.multiple(self.api, create=True, _VT_LOOK_SECONDS=look, _VT_MISSES_MAX=2), \
                mock.patch.object(self.api, "_v4_deliver_ready", cannot_publish):
            job, prompt = self.lone_take("lt-err")
            self.engine_says(prompt, "success")
            self.assertTrue(self.wait_for(lambda: len(tries) >= 1, 5), "never asked")
            time.sleep(look * 16)
        gaps = [round(b - a, 2) for a, b in zip(tries, tries[1:])]
        print("ERROR_TRIES:", len(tries), "GAPS:", gaps)
        self.assertEqual(self.state(job), ("queued", None))
        self.assertGreaterEqual(len(tries), 3, "a take whose poll fails is given up")
        self.assertLessEqual(len(tries), 6, "a failure that stays is fetched again at the full pace")
        self.assertGreater(gaps[1], gaps[0], gaps)
        self.assertLess(max(gaps), look * 7, "the wait grows past its bound")
        asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id=None)))  # works again: published
        self.assertEqual(self.state(job), ("ready", None))
        self.assertIsNone(self.api._vt_state()["misses"].get(job))

    def test_a_look_whose_answer_never_comes_is_cut_and_the_next_one_ends_the_take(self) -> None:
        job, prompt = self.lone_take("lt-slow")
        original = self.api.poll
        calls: list[str] = []

        async def first_answer_never_comes(request):
            calls.append(request.id)
            if len(calls) == 1:
                await asyncio.sleep(60)
            return await original(request)
        with mock.patch.object(self.api, "poll", first_answer_never_comes), \
                mock.patch.multiple(self.api, _VQ_STEP_SECONDS=FAST * 2):
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued", 8), "a look without an answer stops the watcher")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_a_ledger_that_cannot_be_read_keeps_the_watcher_looking(self) -> None:
        job, prompt = self.lone_take("lt-busy")
        self.forget()
        store, reads = self.api._comfy_store(), []
        real = store.active_rows

        def busy_twice(connection_id):
            reads.append(connection_id)
            if len(reads) <= 2:
                raise RuntimeError("database is locked")
            return real(connection_id)
        with mock.patch.object(store, "active_rows", busy_twice):
            self.api._vt_watch_start()
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "an unreadable ledger ended the watcher")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_no_watcher_starts_while_the_plugin_stops(self) -> None:
        job, prompt = self.lone_take("lt-stopping")
        self.fake_client.history_error = ConnectionRefusedError("engine gone")
        original = self.api._vq_stop_before_takes

        def starter_stops(timeout=10.0):  # a poll of the stopping starter names the open take meanwhile
            self.api._vt_watch_start()
            return original(timeout)
        with mock.patch.object(self.api, "_vq_stop_before_takes", starter_stops):
            self.api._vq_stop()
        self.assertIsNone(self.watcher())
        self.assertEqual(self.state(job), ("queued", None))

    def test_the_watcher_leaves_when_no_take_is_open_and_halts_with_the_plugin(self) -> None:
        job, prompt = self.lone_take("lt-leave")
        self.assertTrue(self.wait_for(lambda: self.watcher() is not None, 5), "no watcher for an open take")
        self.engine_says(prompt, "error")
        self.assertTrue(self.wait_for(lambda: self.state(job)[0] == "failed"))
        self.assertTrue(self.wait_for(lambda: self.watcher() is None, 5), "the watcher outlives the last open take")
        second, other = self.lone_take("lt-halt")
        self.fake_client.history_error = ConnectionRefusedError("engine gone")
        self.assertTrue(self.wait_for(lambda: self.watcher() is not None, 5))
        thread = self.watcher()
        self.api._vq_stop()  # plugin unload, a test's end
        self.assertFalse(thread.is_alive(), "the watcher outlives the plugin")
        self.assertEqual(self.state(second), ("queued", None))

    def test_a_take_opened_while_the_watcher_leaves_is_followed(self) -> None:
        job, prompt = self.lone_take("lt-race")
        self.forget()  # no watcher runs; the take is open
        store, reads = self.api._comfy_store(), []
        real = store.active_rows

        def first_read_misses_it(connection_id):  # the watcher read before the submit wrote the row
            reads.append(connection_id)
            return [] if len(reads) == 1 else real(connection_id)
        with mock.patch.object(store, "active_rows", first_read_misses_it):
            getattr(self.api, "_vt_watch_start", lambda: None)()
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "a take opened meanwhile waits for a page")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))

    def test_a_watcher_of_a_replaced_ledger_leaves_and_never_touches_the_new_one(self) -> None:
        job, prompt = self.lone_take("lt-swap")
        self.fake_client.history_error = ConnectionRefusedError("engine gone")
        self.assertTrue(self.wait_for(lambda: self.watcher() is not None, 5))
        thread = self.watcher()
        old = self.api._comfy_job_store
        self.api._comfy_job_store = self.api._comfy_job_store_module.JobStore(Path(self.temp_dir.name) / "other.sqlite3")
        self.addCleanup(self.api._comfy_job_store.close)
        self.assertTrue(self.wait_for(lambda: not thread.is_alive(), 5), "a watcher of a replaced ledger stays")
        self.api._comfy_job_store.close()
        self.api._comfy_job_store = old

    def test_a_watcher_that_looks_in_time_is_not_replaced(self) -> None:
        job, prompt = self.lone_take("lt-alive")
        self.fake_client.history_error = ConnectionRefusedError("engine gone")
        with mock.patch.multiple(self.api, create=True, _VT_HUNG_SECONDS=FAST * 10):
            self.assertTrue(self.wait_for(lambda: self.watcher() is not None, 5))
            thread = self.watcher()
            for _ in range(30):  # well past the bound: every start finds the same watcher looking
                time.sleep(FAST / 2)
                self.api._vt_watch_start()
                self.assertIs(self.watcher(), thread)

    def test_a_look_that_hangs_does_not_stop_the_looking(self) -> None:
        job, prompt = self.lone_take("lt-hang")
        entered, release = threading.Event(), threading.Event()
        original = self.api.poll
        hung: list[str] = []

        async def first_look_hangs(request):
            if not hung:
                hung.append(request.id)
                entered.set()
                release.wait(30)  # synchronous: the watcher's loop and thread are stuck in this look
            return await original(request)
        with mock.patch.object(self.api, "poll", first_look_hangs), \
                mock.patch.multiple(self.api, create=True, _VT_HUNG_SECONDS=FAST * 3):
            try:
                self.assertTrue(entered.wait(5), "the watcher never looked")
                old = self.watcher()
                time.sleep(FAST * 4)
                getattr(self.api, "_vt_watch_start", lambda: None)()  # what the next submit, poll or start does
                new = self.watcher()
                self.assertIsNotNone(new)
                self.assertIsNot(new, old, "a hung watcher is kept")
                self.assertTrue(self.wait_for(lambda: self.history_reads(prompt) >= 1, 5), "the new watcher never asks")
            finally:
                release.set()
            old.join(5)
            self.assertFalse(old.is_alive(), "the replaced watcher does not leave when its look returns")
            self.assertIs(self.watcher(), new, "the replaced watcher took the new one's place")
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] == "failed", 5), "a hung look stopped the watcher")


class BookkeepingTests(_Watch):
    """What the watcher notes (looks, misses) is written by other threads too: a poll's answer on a request's thread, the
    late look of a replaced watcher. Neither a change made meanwhile nor any other error in a round ends the watcher."""

    def test_a_take_is_followed_to_its_end_while_other_threads_change_the_misses_the_watcher_reads(self) -> None:
        job, prompt = self.lone_take("lt-misses")
        self.forget()  # no watcher runs; the take is open
        state, other = self.api._vt_state(), "studio:" + "0e" * 16
        self.addCleanup(lambda: (state["looks"].pop(other, None), state["misses"].pop(other, None)))
        writes: list[str] = []

        def another_thread_writes() -> None:
            misses = state["misses"]
            if other in misses:  # a page's poll gets an answer about the other take
                self.api._vt_answered(other, {"details": {"id": other, "status": "ready"}})
                writes.append("answer")
            else:  # the late look of a replaced watcher counts a miss for the other take
                misses[other] = misses.get(other, 0) + 1
                writes.append("miss")

        class Row:
            """A ledger row whose id, when the watcher reads it, halts the watcher until another thread has written."""

            def __init__(self, row) -> None:
                self._row = row

            def __getattr__(self, name):
                if name == "studio_job_id":
                    writer = threading.Thread(target=another_thread_writes)
                    writer.start()
                    writer.join()
                return getattr(self._row, name)
        store = self.api._comfy_store()
        real = store.active_rows

        def rows_the_watcher_reads(connection_id):
            rows = real(connection_id)
            return [Row(row) for row in rows] if threading.current_thread().name == "fs-video-takes" else rows
        with mock.patch.object(store, "active_rows", rows_the_watcher_reads):
            self.api._vt_watch_start()
            self.engine_says(prompt, "error")
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "a change meanwhile ended the watcher")
        print("OTHER_THREAD_WRITES:", len(writes), sorted(set(writes)))
        self.assertEqual(self.state(job), ("failed", "execution_failed"))
        self.assertEqual(sorted(set(writes)), ["answer", "miss"])

    def test_a_round_whose_bookkeeping_fails_is_done_again_at_the_watchers_pace(self) -> None:
        job, prompt = self.lone_take("lt-books")
        self.forget()  # no watcher runs; the take is open
        state, failing = self.api._vt_state(), [True]

        class Misses(dict):
            """The watcher's misses; while failing, reading one fails as a change by another thread can make it fail."""

            def get(self, key, default=None):
                if failing[0]:
                    raise RuntimeError("dictionary changed size during iteration")
                return super().get(key, default)
        original = state["misses"]
        state["misses"] = Misses()
        self.addCleanup(state.__setitem__, "misses", original)
        store, reads = self.api._comfy_store(), []
        real = store.active_rows

        def counted(connection_id):  # the watcher's ledger reads, one per round
            if threading.current_thread().name == "fs-video-takes":
                reads.append(connection_id)
            return real(connection_id)
        window = FAST * 10
        with mock.patch.object(store, "active_rows", counted):
            self.api._vt_watch_start()
            self.engine_says(prompt, "error")
            time.sleep(window)
            rounds, thread = len(reads), self.watcher()
            print("FAILED_ROUNDS:", rounds, "in", window, "s at", FAST, "s")
            self.assertIsNotNone(thread, "a round that failed ended the watcher")
            self.assertEqual(self.state(job), ("queued", None))  # no round got as far as asking
            self.assertGreaterEqual(rounds, 3, "a round that failed is not done again")
            self.assertLessEqual(rounds, window / FAST + 2, "a round that failed is done again at once")
            failing[0] = False
            self.assertTrue(self.wait_for(lambda: self.state(job)[0] != "queued"), "the take is not followed after it")
        self.assertEqual(self.state(job), ("failed", "execution_failed"))


def test_the_page_reads_a_take_past_its_cap_once_when_it_opens():
    """The page side: checks/long-take-once.cjs runs the real useShootJobs ticker (a reload, a hidden window, the cap)."""
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run([node_executable() or "node", str(root / "checks" / "long-take-once.cjs")], cwd=root,
                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
