from __future__ import annotations

import copy
import importlib
import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType
from unittest import mock

from tests.backend.helpers import repository_root


_PACKAGE_NAME = "u4b_slice2_coordinator_test_generation"


def _load_package() -> ModuleType:
    generation_dir = repository_root() / "backend" / "film-suite" / "dashboard" / "generation"
    spec = importlib.util.spec_from_file_location(
        _PACKAGE_NAME,
        generation_dir / "__init__.py",
        submodule_search_locations=[str(generation_dir)],
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("could not load generation package")
    package = importlib.util.module_from_spec(spec)
    sys.modules[_PACKAGE_NAME] = package
    spec.loader.exec_module(package)
    return package


class FakeCoordinatorClient:
    def __init__(self) -> None:
        self.submit_calls: list[dict] = []
        self.history_calls: list[str] = []
        self.queue_calls = 0
        self.recent_history_calls: list[int] = []
        self.cancel_calls: list[str] = []
        self.submit_result: object = {"prompt_id": "provider-0001"}
        self.queue_result: object = {"queue_running": [], "queue_pending": []}
        self.recent_history_result: object = {}
        self.history_results: dict[str, object] = {}
        self.cancel_result: object = {"cancelled": True}

    async def submit(self, graph, *, client_id=None, extra_data=None):
        self.submit_calls.append({"graph": copy.deepcopy(graph), "client_id": client_id, "extra_data": copy.deepcopy(extra_data)})
        if isinstance(self.submit_result, BaseException):
            raise self.submit_result
        return copy.deepcopy(self.submit_result)

    async def queue(self):
        self.queue_calls += 1
        if isinstance(self.queue_result, BaseException):
            raise self.queue_result
        return copy.deepcopy(self.queue_result)

    async def recent_history(self, max_items=100):
        self.recent_history_calls.append(max_items)
        if isinstance(self.recent_history_result, BaseException):
            raise self.recent_history_result
        return copy.deepcopy(self.recent_history_result)

    async def history(self, prompt_id):
        self.history_calls.append(prompt_id)
        result = self.history_results.get(prompt_id, {})
        if isinstance(result, BaseException):
            raise result
        return copy.deepcopy(result)

    async def cancel_prompt(self, prompt_id):
        self.cancel_calls.append(prompt_id)
        if isinstance(self.cancel_result, BaseException):
            raise self.cancel_result
        return copy.deepcopy(self.cancel_result)

    async def view(self, output_ref):
        raise AssertionError("coordinator must not fetch PNG bytes")


def _queue_item(prompt_id: str, metadata: dict) -> list:
    return [0, prompt_id, {}, {"studio": metadata}, []]


def _history_entry(
    prompt_id: str,
    metadata: dict,
    *,
    status: str,
    completed: bool,
    outputs: dict | None = None,
) -> dict:
    return {
        "prompt": [0, prompt_id, {}, {"studio": copy.deepcopy(metadata)}, []],
        "status": {"status_str": status, "completed": completed},
        "outputs": {} if outputs is None else outputs,
    }


class ImageProducerCoordinatorTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _load_package()
        cls.contract = importlib.import_module(f"{_PACKAGE_NAME}.image_contract")
        cls.store_module = importlib.import_module(f"{_PACKAGE_NAME}.image_job_store")
        cls.adapter_module = importlib.import_module(f"{_PACKAGE_NAME}.krea2_create_adapter")
        cls.coordinator_module = importlib.import_module(f"{_PACKAGE_NAME}.image_coordinator")

    @classmethod
    def tearDownClass(cls) -> None:
        for name in list(sys.modules):
            if name == _PACKAGE_NAME or name.startswith(f"{_PACKAGE_NAME}."):
                sys.modules.pop(name, None)

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.db = Path(self.tempdir.name) / "image-producer.sqlite3"
        self.store = self.store_module.ImageProducerJobStore(self.db)
        self.client = FakeCoordinatorClient()
        self.adapter = self.adapter_module.Krea2CreateAdapter(self.client)
        self.coordinator = self.coordinator_module.ImageProducerCoordinator(self.store, self.adapter)

    def tearDown(self) -> None:
        self.store.close()
        self.tempdir.cleanup()

    def basis(self) -> dict[str, object]:
        return {
            "context_id": "imgctx_" + "1" * 32,
            "work_id": "imgwork_" + "2" * 32,
            "basis_kind": "saved_revision",
            "revision_id": "imgrev_" + "3" * 32,
            "draft_generation": None,
            "basis_content_sha256": "9" * 64,
        }

    def snapshot(self, prompt: str = "coordinator prompt") -> dict:
        return self.contract.build_snapshot(
            prompt,
            7,
            1024,
            768,
            self.basis(),
            {"mode": "current", "owner_token": "owner-token", "expected_revision": 0},
        )

    def metadata(self, job: dict, *, client_request_id: str | None = None) -> dict:
        return {
            "provider_id": job["provider"]["provider_id"],
            "image_producer_job_id": job["image_producer_job_id"],
            "client_request_id": job["provider"]["client_request_id"] if client_request_id is None else client_request_id,
            "target_id": self.contract.TARGET_ID,
            "request_snapshot_sha256": job["request_snapshot_sha256"],
            "capability_manifest_sha256": job["capability_manifest_sha256"],
            "api_graph_sha256": job["api_graph_sha256"],
        }

    async def test_fresh_submit_persists_attempt_before_one_submit_and_idempotent_replay_does_not_resubmit(self) -> None:
        result = await self.coordinator.submit("coordinator-1", self.snapshot(), client_request_id="coordinator-1")
        self.assertEqual(result["state"], "queued")
        self.assertEqual(result["submission_count"], 1)
        self.assertEqual(result["provider"]["prompt_id"], "provider-0001")
        self.assertEqual(len(self.client.submit_calls), 1)
        self.assertEqual(self.store.get_job(result["image_producer_job_id"])["state"], "queued")

        replay = await self.coordinator.submit("coordinator-1", self.snapshot(), client_request_id="coordinator-1")
        self.assertEqual(replay, result)
        self.assertEqual(len(self.client.submit_calls), 1)
        self.assertNotIn("graph", replay)
        self.assertNotIn("output_identity", replay)
        self.assertNotIn("publication_path", replay)

    async def test_transport_and_malformed_submit_quarantine_with_unresolved_reconciliation(self) -> None:
        for key, receipt in (("transport", RuntimeError("lost")), ("malformed", {"node_errors": {"38": "bad"}})):
            with self.subTest(case=key):
                self.client.submit_result = receipt
                result = await self.coordinator.submit(key, self.snapshot(), client_request_id=key)
                self.assertEqual(result["state"], "quarantined")
                self.assertEqual(result["quarantine_reason"], "submit-reconciliation-required")
                self.assertEqual(result["submit_reconciliation"]["status"], "unresolved")
                self.assertEqual(result["submission_count"], 1)
                self.assertEqual(len(self.client.submit_calls), 1 if key == "transport" else 2)

    async def test_restart_recovery_binds_one_full_match_without_submit_and_rejects_zero_multiple_or_wrong_identity(self) -> None:
        self.client.submit_result = RuntimeError("ack lost")
        unresolved = await self.coordinator.submit("recover", self.snapshot(), client_request_id="recover")
        job_id = unresolved["image_producer_job_id"]
        self.assertEqual(len(self.client.submit_calls), 1)
        self.store.close()
        self.store = self.store_module.ImageProducerJobStore(self.db)
        self.coordinator = self.coordinator_module.ImageProducerCoordinator(self.store, self.adapter)

        self.client.queue_result = {"queue_running": [], "queue_pending": [_queue_item("provider-recovered", self.metadata(unresolved))]}
        recovered = await self.coordinator.recover_submit(job_id)
        self.assertEqual(recovered["state"], "queued")
        self.assertEqual(recovered["provider"]["prompt_id"], "provider-recovered")
        self.assertEqual(len(self.client.submit_calls), 1)

        self.client.submit_result = {"prompt_id": "must-not-be-used"}
        second = await self.coordinator.submit("recover", self.snapshot(), client_request_id="recover")
        self.assertEqual(second, recovered)
        self.assertEqual(len(self.client.submit_calls), 1)

        self.client.submit_result = RuntimeError("lost")
        unresolved2 = await self.coordinator.submit("recover-ambiguous", self.snapshot(), client_request_id="recover-ambiguous")
        job2 = unresolved2["image_producer_job_id"]
        self.client.queue_result = {"queue_running": [], "queue_pending": [
            _queue_item("provider-a", self.metadata(unresolved2)),
            _queue_item("provider-b", self.metadata(unresolved2)),
        ]}
        ambiguous = await self.coordinator.recover_submit(job2)
        self.assertEqual(ambiguous["state"], "quarantined")
        self.assertEqual(ambiguous["submit_reconciliation"]["status"], "unresolved")
        self.assertEqual(len(self.client.submit_calls), 2)

        self.client.submit_result = {"prompt_id": "must-not-be-used-2"}
        replay = await self.coordinator.submit("recover-ambiguous", self.snapshot(), client_request_id="recover-ambiguous")
        self.assertEqual(replay["state"], "quarantined")
        self.assertEqual(len(self.client.submit_calls), 2)

    async def test_prompt_finishing_between_history_and_queue_read_is_not_lost(self) -> None:
        # Demo finding: one picture of a batch ended job_lost although ComfyUI finished it. The poll reads
        # history, then the queue; a prompt that leaves the queue in between is in neither answer.
        job = await self.coordinator.submit('late-history', self.snapshot(), client_request_id='late-history')
        job_id, prompt = job['image_producer_job_id'], job['provider']['prompt_id']
        self.client.history_results[prompt] = {}
        finished = _history_entry(
            prompt, self.metadata(job), status='success', completed=True,
            outputs={'167': {'images': [{'filename': 'result.png', 'subfolder': '', 'type': 'temp'}]}})
        client = self.client

        async def queue_while_it_finishes():
            client.queue_calls += 1
            client.history_results[prompt] = finished  # it finished while the queue was being read
            return {'queue_running': [], 'queue_pending': []}

        client.queue = queue_while_it_finishes
        ready = await self.coordinator.status(job_id)
        self.assertEqual(ready['state'], 'ready')
        self.assertEqual(len(self.client.submit_calls), 1)

    async def test_status_maps_queued_running_ready_failed_cancelled_missing_and_malformed_without_view(self) -> None:
        job = await self.coordinator.submit("status-main", self.snapshot(), client_request_id="status-main")
        job_id = job["image_producer_job_id"]
        prompt_id = job["provider"]["prompt_id"]
        self.client.history_results[prompt_id] = _history_entry(
            prompt_id,
            self.metadata(job),
            status="running",
            completed=False,
        )
        self.client.queue_result = {"queue_running": [_queue_item(prompt_id, self.metadata(job))], "queue_pending": []}
        running = await self.coordinator.status(job_id)
        self.assertEqual(running["state"], "running")

        self.client.history_results[prompt_id] = _history_entry(
            prompt_id,
            self.metadata(job),
            status="success",
            completed=True,
            outputs={"167": {"images": [{"filename": "result.png", "subfolder": "", "type": "temp"}]}},
        )
        ready = await self.coordinator.status(job_id)
        self.assertEqual(ready["state"], "ready")
        self.assertEqual(self.client.history_calls[-1], prompt_id)
        self.assertEqual(self.client.cancel_calls, [])

        for key, provider_status, expected in (("status-failed", "error", "failed"), ("status-cancelled", "interrupted", "cancelled")):
            self.client.submit_result = {"prompt_id": key}
            current = await self.coordinator.submit(key, self.snapshot(), client_request_id=key)
            self.client.history_results[key] = _history_entry(
                key,
                self.metadata(current),
                status=provider_status,
                completed=True,
            )
            final = await self.coordinator.status(current["image_producer_job_id"])
            self.assertEqual(final["state"], expected)

        self.client.submit_result = {"prompt_id": "status-missing"}
        missing_job = await self.coordinator.submit("status-missing", self.snapshot(), client_request_id="status-missing")
        self.client.history_results["status-missing"] = {}
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        missing = await self.coordinator.status(missing_job["image_producer_job_id"])
        self.assertEqual(missing["state"], "quarantined")
        self.assertEqual(missing["quarantine_reason"], "job_lost")

        self.client.submit_result = {"prompt_id": "status-malformed"}
        malformed_job = await self.coordinator.submit("status-malformed", self.snapshot(), client_request_id="status-malformed")
        self.client.history_results["status-malformed"] = _history_entry(
            "status-malformed",
            self.metadata(malformed_job),
            status="success", completed=True,
            outputs={"167": {"images": [{"filename": "../escape.png", "subfolder": "", "type": "temp"}]}},
        )
        malformed = await self.coordinator.status(malformed_job["image_producer_job_id"])
        self.assertEqual(malformed["state"], "quarantined")
        self.assertEqual(malformed["quarantine_reason"], "output_invalid")

    async def test_ready_status_exposes_validated_output_descriptor_for_retrieval(self) -> None:
        """A ready job must carry the validated descriptor the fetch step needs.

        Without it every caller has to poll the adapter a second time, outside
        the ledger, to learn which file belongs to this job.  That second poll
        is not bound to the local job identity, so it is the wrong place for
        the authority.  The descriptor is provider output, not a publication
        path: exposing it does not leak local storage.
        """
        job = await self.coordinator.submit("descriptor-main", self.snapshot(), client_request_id="descriptor-main")
        job_id = job["image_producer_job_id"]
        prompt_id = job["provider"]["prompt_id"]
        self.client.history_results[prompt_id] = _history_entry(
            prompt_id,
            self.metadata(job),
            status="success",
            completed=True,
            outputs={"167": {"images": [{"filename": "result.png", "subfolder": "", "type": "temp"}]}},
        )
        ready = await self.coordinator.status(job_id)
        self.assertEqual(ready["state"], "ready")

        descriptor = ready.get("output_descriptor")
        self.assertIsInstance(descriptor, dict, "ready status must expose the validated output descriptor")
        self.assertEqual(descriptor["filename"], "result.png")
        self.assertEqual(descriptor["subfolder"], "")
        self.assertEqual(descriptor["type"], "temp")
        self.assertNotIn("publication_path", ready)

        history_calls_after_ready = len(self.client.history_calls)
        again = await self.coordinator.status(job_id)
        self.assertEqual(again["state"], "ready")
        self.assertEqual(
            again.get("output_descriptor"),
            descriptor,
            "a repeated status must return the same descriptor from the ledger",
        )
        self.assertEqual(
            len(self.client.history_calls),
            history_calls_after_ready,
            "a terminal job must not poll the provider again to answer status",
        )

        for pre_ready in ("queued", "running"):
            self.client.submit_result = {"prompt_id": f"descriptor-{pre_ready}"}
            pending = await self.coordinator.submit(
                f"descriptor-{pre_ready}", self.snapshot(), client_request_id=f"descriptor-{pre_ready}"
            )
            self.client.history_results[f"descriptor-{pre_ready}"] = _history_entry(
                f"descriptor-{pre_ready}", self.metadata(pending), status="running", completed=False,
            )
            self.client.queue_result = {
                "queue_running": [_queue_item(f"descriptor-{pre_ready}", self.metadata(pending))],
                "queue_pending": [],
            }
            live = await self.coordinator.status(pending["image_producer_job_id"])
            self.assertNotEqual(live["state"], "ready")
            self.assertIsNone(
                live.get("output_descriptor"),
                "a job that is not ready must not carry an output descriptor",
            )

    async def test_status_quarantines_same_prompt_with_wrong_studio_identity(self) -> None:
        job = await self.coordinator.submit(
            "status-wrong-authority",
            self.snapshot(),
            client_request_id="status-wrong-authority",
        )
        prompt_id = job["provider"]["prompt_id"]
        wrong_metadata = dict(self.metadata(job), image_producer_job_id="imgjob_" + "f" * 32)
        self.client.history_results[prompt_id] = _history_entry(
            prompt_id,
            wrong_metadata,
            status="success",
            completed=True,
            outputs={"167": {"images": [{"filename": "wrong.png", "subfolder": "", "type": "temp"}]}},
        )
        result = await self.coordinator.status(job["image_producer_job_id"])
        self.assertEqual(result["state"], "quarantined")
        self.assertEqual(result["quarantine_reason"], "output_invalid")
        self.assertNotEqual(result["state"], "ready")

    async def test_malformed_history_normalizes_to_output_invalid(self) -> None:
        for index, history in enumerate(([], None), start=1):
            key = f"status-malformed-history-{index}"
            self.client.submit_result = {"prompt_id": f"provider-malformed-history-{index}"}
            job = await self.coordinator.submit(
                key,
                self.snapshot(),
                client_request_id=key,
            )
            prompt_id = job["provider"]["prompt_id"]
            self.client.history_results[prompt_id] = (
                history if history is not None else {prompt_id: None}
            )
            result = await self.coordinator.status(job["image_producer_job_id"])
            with self.subTest(history=history):
                self.assertEqual(result["state"], "quarantined")
                self.assertEqual(result["quarantine_reason"], "output_invalid")

    def test_coordinator_has_no_krea_specific_import(self) -> None:
        source = Path(self.coordinator_module.__file__).read_text(encoding="utf-8")
        self.assertNotIn("krea2_create_adapter", source)
        self.assertTrue(hasattr(self.coordinator_module, "ImageProviderAdapter"))

    async def test_local_cancel_uses_no_provider_call_and_bound_cancel_uses_store_owned_prompt_only(self) -> None:
        await self.coordinator.submit("cancel-local-before-submit", self.snapshot(), client_request_id="cancel-local-before-submit")
        local = self.store.create_or_get_job("cancel-local", self.snapshot(), client_request_id="cancel-local")
        cancelled = await self.coordinator.cancel(local["image_producer_job_id"])
        self.assertEqual(cancelled["state"], "cancelled")
        self.assertEqual(self.client.cancel_calls, [])

        self.client.submit_result = {"prompt_id": "provider-0002"}
        bound = await self.coordinator.submit("cancel-bound", self.snapshot(), client_request_id="cancel-bound")
        cancelled_bound = await self.coordinator.cancel(bound["image_producer_job_id"])
        self.assertEqual(cancelled_bound["state"], "cancelled")
        self.assertEqual(self.client.cancel_calls, [bound["provider"]["prompt_id"]])

    async def _retry_without_recording_an_engine(self) -> dict:
        first = await self.coordinator.submit("downgrade-retry", self.snapshot(), client_request_id="downgrade-retry")
        job_id = first["image_producer_job_id"]
        self.store.transition(job_id, "failed", reason="provider-failed")
        # The older writer drives the same ledger transitions but never writes an engine binding.
        self.store.retry(job_id, "older-writer-retry")
        self.store.mark_submitting(job_id)
        self.store.record_submission_attempt(job_id)
        return self.store.bind_provider_prompt(job_id, "second-engine-prompt")

    async def test_poll_after_downgrade_retry_does_not_ask_the_first_attempts_engine(self) -> None:
        endpoint = self.coordinator_module.comfy_endpoint
        first_engine, second_engine = "http://127.0.0.1:18081", "http://127.0.0.1:18082"
        with mock.patch.dict(os.environ, {endpoint.URL_ENV: first_engine}):
            job = await self._retry_without_recording_an_engine()
        prompt = job["provider"]["prompt_id"]
        calls = []

        async def history(prompt_id):
            calls.append((endpoint.job_origin(), prompt_id))
            return {}

        async def queue():
            running = [_queue_item(prompt, self.metadata(job))] if endpoint.job_origin() == second_engine else []
            return {"queue_running": running, "queue_pending": []}

        self.client.history = history
        self.client.queue = queue
        with mock.patch.dict(os.environ, {endpoint.URL_ENV: second_engine}):
            result = await self.coordinator.status(job["image_producer_job_id"])
        self.assertEqual((result["attempt"], result["state"], result.get("quarantine_reason")), (2, "running", None), calls)
        self.assertEqual(calls, [(second_engine, prompt)])

    async def test_retry_has_new_attempt_specific_client_identity_and_old_prompt_is_not_reused(self) -> None:
        first = await self.coordinator.submit("retry-coordinator", self.snapshot(), client_request_id="retry-coordinator")
        first_id = first["image_producer_job_id"]
        self.store.transition(first_id, "failed", reason="provider-failed")
        retried = self.coordinator.retry(first_id, "retry-key")
        self.assertEqual(retried["state"], "accepted")
        self.assertEqual(retried["attempt"], 2)
        self.assertIsNone(retried["provider"]["prompt_id"])
        self.assertNotEqual(retried["provider"]["client_request_id"], first["provider"]["client_request_id"])
        self.client.submit_result = {"prompt_id": "provider-0002"}
        submitted = await self.coordinator.submit_job(first_id)
        self.assertEqual(submitted["provider"]["prompt_id"], "provider-0002")
        self.assertEqual(len(self.client.submit_calls), 2)
        self.assertEqual(self.client.submit_calls[1]["extra_data"]["studio"]["client_request_id"], retried["provider"]["client_request_id"])
        self.assertNotEqual(self.client.submit_calls[1]["extra_data"]["studio"]["client_request_id"], first["provider"]["client_request_id"])

    async def test_provider_transport_status_and_cancel_fail_closed_without_fabricating_terminal_success(self) -> None:
        job = await self.coordinator.submit("transport-status", self.snapshot(), client_request_id="transport-status")
        prompt_id = job["provider"]["prompt_id"]
        self.client.history_results[prompt_id] = RuntimeError("offline")
        unchanged = await self.coordinator.status(job["image_producer_job_id"])
        self.assertEqual(unchanged["state"], "queued")

        self.client.cancel_result = RuntimeError("offline")
        cancel_result = await self.coordinator.cancel(job["image_producer_job_id"])
        self.assertEqual(cancel_result["state"], "queued")
        self.assertEqual(self.client.cancel_calls, [prompt_id])


if __name__ == "__main__":
    unittest.main()
