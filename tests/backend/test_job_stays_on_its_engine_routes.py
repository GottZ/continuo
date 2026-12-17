"""The routes keep a job with the engine that took it (Hermes tier: the real routes on the plugin's own modules).

A video take posted to engine A and followed by a saved address change is polled, cancelled, looked up after a lost
answer, searched for a late copy, read for its sidecar and has its staged copies released at A. The image edit's
history facts come from the engine that made the variant. A mask, geometry, find, Move or control job runs on one
engine from its upload to its result. The ComfyUI clients here are fakes that note the address a real client would
ask at each call (``comfy_endpoint.job_origin``); test_job_stays_on_its_engine.py runs the real client against
stand-in engines.
"""
from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import tests.backend.test_routes as _routes_tests
from tests.backend import test_image_edit as support
from tests.backend.helpers import load_repository_plugin_api

run_async = _routes_tests.run_async
A, B = "http://127.0.0.1:18101", "http://127.0.0.1:18102"


def _move_to(api, origin: str) -> None:
    """What saving another address in the settings does: the setting changes and kept answers go."""
    os.environ["FILM_SUITE_COMFY_URL"] = origin
    api._comfy_endpoint_module.forget()


def _fixture():
    return _routes_tests.ComfyLifecycleRouteTests


class _Stop(Exception):
    """Ends a call once the address it asks is noted."""


class VideoTakeTests(unittest.TestCase):
    """The ComfyLifecycleRouteTests fixture (temp ledger, approved temp folder) with a client that notes addresses."""

    setUpClass = classmethod(_fixture().setUpClass.__func__)
    _clear_generation_modules = staticmethod(_fixture()._clear_generation_modules)
    _reset_comfy_store = _fixture()._reset_comfy_store
    _v4_comfy_submit = _fixture()._v4_comfy_submit

    def setUp(self) -> None:
        # The fixture drops the loaded generation package; the classes and files after this one find it as it was.
        self.kept_modules = {name: module for name, module in sys.modules.items()
                             if name == "film_suite_generation" or name.startswith("film_suite_generation.")}
        self.env = mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": A})
        self.env.start()
        self.addCleanup(self.env.stop)
        _fixture().setUp(self)
        self.api._comfy_endpoint_module.forget()
        self.addCleanup(self.api._comfy_endpoint_module.forget)

    def tearDown(self) -> None:
        _fixture().tearDown(self)
        sys.modules.update(self.kept_modules)

    def _patch_client(self) -> None:
        import tests.backend.test_comfyui_provider as provider_tests

        api = self.api

        class Noting(provider_tests.LifecycleFakeClient):
            def __init__(self) -> None:
                super().__init__()
                self.asked: list[tuple[str, str]] = []

            def _note(self, name: str) -> None:
                self.asked.append((name, api._comfy_endpoint_module.job_origin()))

            async def submit(self, prompt, *, client_id=None, extra_data=None):
                self._note("submit")
                return await super().submit(prompt, client_id=client_id, extra_data=extra_data)

            async def history(self, prompt_id):
                self._note("history")
                return await super().history(prompt_id)

            async def queue(self):
                self._note("queue")
                return await super().queue()

            async def recent_history(self, max_items=None):
                self._note("recent_history")
                return await super().recent_history(max_items)

            async def cancel_prompt(self, prompt_id):
                self._note("cancel_prompt")
                return await super().cancel_prompt(prompt_id)

            async def view(self, ref):
                self._note("view")
                return b"not a sidecar"

            async def stream_view_to_sink(self, ref, **kwargs):
                self._note("stream_view_to_sink")
                raise _Stop

        fake = Noting()
        fake.submit_result = self.submit_result
        fake.history_result = self.history_result
        fake.queue_result = self.queue_result
        fake.recent_history_result = self.recent_history_result
        fake.submit_error = self.comfy_error
        self.fake_client = fake
        patcher = mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=fake)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _submitted(self, crid: str) -> str:
        submitted = self._v4_comfy_submit(client_request_id=crid)
        studio_id = submitted["details"]["id"]
        self.assertEqual(self.fake_client.asked, [("submit", A)])
        self.assertEqual(self.api._comfy_store().engine_of(studio_id), A)
        self.fake_client.asked.clear()
        return studio_id

    def test_a_take_is_polled_and_cancelled_on_the_engine_that_took_it(self) -> None:
        studio_id = self._submitted("engine-keep-1")
        _move_to(self.api, B)
        self.fake_client.queue_result["queue_running"] = [[1, "comfy-p-1", {}, {}, []]]
        polled = run_async(self.api.poll(self.api.PollRequest(id=studio_id)))
        self.assertEqual(polled["details"]["status"], "running", polled)
        cancelled = run_async(self.api.cancel(self.api.CancelRequest(id=studio_id)))
        self.assertEqual(cancelled["details"]["status"], "cancelled", cancelled)
        self.assertEqual(self.fake_client.asked, [("history", A), ("queue", A), ("cancel_prompt", A)])

    def test_a_finished_take_is_downloaded_from_the_engine_that_made_it(self) -> None:
        studio_id = self._submitted("engine-keep-6")
        row = self.api._read_ledger_row(studio_id)
        _move_to(self.api, B)
        ops = SimpleNamespace(open_delivery=lambda _operation: "delivery", open_sink=lambda _delivery: SimpleNamespace(),
                              abort_delivery=lambda _delivery: None)
        with mock.patch.object(self.api, "_private_ops", return_value=ops), self.assertRaises(_Stop):
            run_async(self.api._v4_deliver_ready(row, object(), {"filename": "take.mp4", "subfolder": "studio-h3", "type": "output"},
                                                 "comfyui-local"))
        self.assertEqual(self.fake_client.asked, [("stream_view_to_sink", A)])

    def test_an_exact_retry_of_a_lost_answer_looks_it_up_where_it_was_posted(self) -> None:
        self.fake_client.submit_error = ConnectionResetError("connection reset by peer")
        self._v4_comfy_submit(client_request_id="engine-keep-7")
        self.fake_client.submit_error = None
        _move_to(self.api, B)
        self.fake_client.asked.clear()
        self._v4_comfy_submit(client_request_id="engine-keep-7")  # never sent twice: looked up by its marker
        self.assertEqual(self.fake_client.asked, [("queue", A), ("recent_history", A)])

    def test_a_take_goes_to_the_address_noted_for_it_when_another_is_saved_meanwhile(self) -> None:
        cas = self.api._v4_cas_unsent

        def save_another_then_cas(*args, **kwargs):
            _move_to(self.api, B)
            return cas(*args, **kwargs)
        with mock.patch.object(self.api, "_v4_cas_unsent", save_another_then_cas):
            submitted = self._v4_comfy_submit(client_request_id="engine-keep-8")
        self.assertEqual(self.fake_client.asked, [("submit", A)])
        self.assertEqual(self.api._comfy_store().engine_of(submitted["details"]["id"]), A)

    def test_a_late_copy_of_a_take_given_up_while_it_was_sent_is_stopped_on_its_engine(self) -> None:
        fake, api = self.fake_client, self.api
        sent = fake.submit

        async def given_up_while_sending(prompt, *, client_id=None, extra_data=None):
            answer = await sent(prompt, client_id=client_id, extra_data=extra_data)
            studio_id = extra_data["studio"]["studio_job_id"]
            api._v4_give_up_sending(api._read_ledger_row(studio_id), "submission_unknown", None)
            _move_to(api, B)
            return answer
        fake.submit = given_up_while_sending
        self._v4_comfy_submit(client_request_id="engine-keep-9")
        self.assertEqual(fake.asked, [("submit", A), ("cancel_prompt", A)])

    def test_a_take_from_before_its_address_was_kept_is_polled_at_the_address_in_use(self) -> None:
        studio_id = self._submitted("engine-keep-2")
        self.api._comfy_store().keep_engine(studio_id, None)
        _move_to(self.api, B)
        run_async(self.api.poll(self.api.PollRequest(id=studio_id)))
        self.assertEqual(self.fake_client.asked, [("history", B), ("queue", B)])

    def test_a_lost_answer_is_looked_up_on_the_engine_it_was_posted_to(self) -> None:
        self.fake_client.submit_error = ConnectionResetError("connection reset by peer")
        submitted = self._v4_comfy_submit(client_request_id="engine-keep-3")
        self.fake_client.submit_error = None
        studio_id = submitted["details"]["id"]
        self.assertIsNone(submitted["details"]["provider_job_id"], submitted)
        connection = self.api._comfy_store()._connect()
        try:
            connection.execute("UPDATE studio_jobs SET updated_at = ? WHERE studio_job_id = ?", (time.time() - 30, studio_id))
        finally:
            connection.close()
        _move_to(self.api, B)
        self.fake_client.asked.clear()
        self.fake_client.queue_result["queue_running"] = [
            [1, "comfy-p-lost", {}, {"studio": {"client_request_id": "engine-keep-3"}}, []]]
        answer = run_async(self.api.poll(self.api.PollRequest(id=studio_id)))
        self.assertEqual(answer["details"]["provider_job_id"], "comfy-p-lost", answer)
        self.assertEqual(self.fake_client.asked, [("queue", A), ("recent_history", A)])

    def test_a_late_copy_is_looked_for_on_the_engine_its_take_was_sent_to(self) -> None:
        studio_id = self._submitted("engine-keep-4")
        _move_to(self.api, B)
        tomb = {"client_request_id": "engine-keep-4", "studio_job_id": studio_id}
        with mock.patch.object(self.api, "_vq_tombs_live", return_value=[tomb]), \
                mock.patch.object(self.api, "_vq_tomb_watch_start", return_value=None):
            run_async(self.api._vq_tomb_pass(force=True))
        self.assertEqual(self.fake_client.asked, [("queue", A), ("recent_history", A)])

    def test_a_ledger_that_cannot_be_read_looks_at_the_address_in_use_and_never_fails_the_poll(self) -> None:
        studio_id = self._submitted("engine-keep-10")
        _move_to(self.api, B)
        store = self.api._comfy_store()
        tomb = {"client_request_id": "engine-keep-10", "studio_job_id": studio_id}
        root = Path(self.temp_dir.name) / "facts-locked"
        root.mkdir()
        self.api._h3m_module.merge_take_facts(root, studio_id, {"staged": ["studio-h3/staged/a.mp4"]})
        target = next(iter(self.api._h3x_module.TARGET_IDS))
        locked = sqlite3.OperationalError("database is locked")
        with mock.patch.object(type(store), "engine_of", side_effect=locked), \
                mock.patch.object(self.api, "_vq_tombs_live", return_value=[tomb]), \
                mock.patch.object(self.api, "_vq_tomb_watch_start", return_value=None), \
                mock.patch.object(self.api, "_h3_facts_root", return_value=root), \
                mock.patch.object(self.api, "_h3x_release", lambda paths: paths):
            run_async(self.api._vq_tomb_pass(force=True))  # the late-copy pass looks where it looked before
            run_async(self.api._h3x_release_after({"details": {"target_id": target, "status": "ready", "id": studio_id}}))
        self.assertEqual(self.fake_client.asked, [("queue", B), ("recent_history", B)])
        self.assertNotIn("staged_released", self.api._h3m_module.read_take_facts(root, studio_id))  # a later poll tries again

    def test_the_sidecar_and_the_staged_copies_are_on_the_engine_that_made_the_take(self) -> None:
        studio_id = self._submitted("engine-keep-5")
        row = self.api._read_ledger_row(studio_id)
        _move_to(self.api, B)
        root = Path(self.temp_dir.name) / "facts"
        root.mkdir()
        released = []
        ops = SimpleNamespace(saved_path_for_receipt=lambda _operation: Path(self.temp_dir.name) / "take.mp4")
        target = next(iter(self.api._h3x_module.TARGET_IDS))

        def release(paths):
            released.append((paths, self.api._comfy_endpoint_module.job_origin()))
            return paths
        with mock.patch.object(self.api, "_h3_facts_root", return_value=root), \
                mock.patch.object(self.api, "_private_ops", return_value=ops), \
                mock.patch.object(self.api, "_h3x_release", release):
            run_async(self.api._h3_collect_sidecar(row, object(), {"filename": "take.mp4", "subfolder": "studio-h3", "type": "output"}))
            self.api._h3m_module.merge_take_facts(root, studio_id, {"staged": ["studio-h3/staged/a.mp4"]})
            run_async(self.api._h3x_release_after({"details": {"target_id": target, "status": "ready", "id": studio_id}}))
        self.assertEqual(self.fake_client.asked, [("view", A)])
        self.assertEqual(released, [(["studio-h3/staged/a.mp4"], A)])


class EditFactsTests(support.RouteTests):
    """The image edit's variant facts (sent prompt, engine time) come from the history of the engine that made it."""

    async def test_the_variant_facts_come_from_the_engine_that_made_it(self) -> None:
        endpoint = self.api._comfy_endpoint_module
        asked = []
        history = self.engine.history

        async def noting(prompt_id):
            asked.append(endpoint.job_origin())
            return await history(prompt_id)
        self.engine.history = noting
        made_at = endpoint.comfy_origin()  # the address in use when the edit is sent
        ans = (await self.http.post("/image/edit", json=self.body(variants=1))).json()
        status = (await self.http.get("/image/edit/status", params={"edit": ans["edit_id"], "scope": support.SCOPE})).json()
        self.assertEqual(status["state"], "done", status)
        asked.clear()
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": B}):
            endpoint.forget()
            body = (await self.http.get("/image/edit/result", params={"edit": ans["edit_id"], "variant": "0", "scope": support.SCOPE})).json()
        endpoint.forget()
        self.assertEqual(body["effective_prompt"]["sent_prompt"], "Add a small blue butterfly. Keep the rest.", body)
        self.assertEqual(asked, [made_at])


for _name in [n for n in vars(support.RouteTests) if n.startswith("test_")]:
    setattr(EditFactsTests, _name, None)


class OneJobClientTests(unittest.TestCase):
    """The clients the routes make for one job keep the address in use when they were made."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.env = mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": A})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.api._comfy_endpoint_module.forget()
        self.addCleanup(self.api._comfy_endpoint_module.forget)

    def test_a_mask_geometry_find_or_control_job_keeps_its_engine(self) -> None:
        factories = {"mask": self.api._IMAGE_MASK_JOBS._client_factory, "geometry": self.api._IMAGE_GEOMETRY_JOBS._client_factory,
                     "find": self.api._IMAGE_BOX_FIND._client_factory, "control": self.api._control_service().comfy_factory}
        clients = {name: make() for name, make in factories.items()}
        _move_to(self.api, B)
        self.assertEqual({name: client.origin for name, client in clients.items()}, dict.fromkeys(factories, A))
        self.assertEqual(self.api._comfy_client_module.ComfyUIClient().origin, B)

    def test_a_move_keeps_its_engine_for_its_small_jobs(self) -> None:
        seen = []

        class Stop(Exception):
            pass

        async def segment_in_box(client, *_args, **_kwargs):
            _move_to(self.api, B)
            seen.append(client.origin)
            raise Stop

        intent = {"boxes": [{"id": "b1", "intent": "move", "bbox": [0, 0, 16, 16], "desc": "a cup"}]}
        with mock.patch.object(self.api._box_find_module, "segment_in_box", segment_in_box):
            with self.assertRaises(Stop):
                run_async(self.api._image_box_move(SimpleNamespace(base=None), intent, object(), b"", "0" * 64, (64, 64)))
        self.assertEqual(seen, [A])


if __name__ == "__main__":
    unittest.main()
