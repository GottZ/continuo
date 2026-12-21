"""Runtime policy of the pinned local H3 targets (lane fs-pin).

A ComfyUI update must not lock H3: the manifests' version lists are "tested
on", not "allowed on".  Health is decided by the recorded node-schema
fingerprint; an untested runtime with a matching schema is runnable with
``runtime_tested: false``; schema drift is ``incompatible`` naming node class +
input; the first published take that passes the output checks records the
runtime as tested on this install; a failing take on an untested runtime says so.
"""

from __future__ import annotations

import asyncio
import copy
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.helpers import ffmpeg_path, load_repository_plugin_api, repository_root

ROOT = repository_root()
GEN = ROOT / "backend" / "film-suite" / "dashboard" / "generation"
WORKFLOWS = ROOT / "workflows"
PINNED = ROOT / "tests" / "backend" / "fixtures" / "h3" / "object_info_pinned_0.41.0.json"
TARGETS = ("minimax-h3-t2v", "minimax-h3-t2v-sampling-v2", "minimax-h3-frames-v1", "minimax-h3-references-v1")
TESTED = {"comfyui_version": "0.41.0", "required_frontend_version": "1.55.17",
          "installed_templates_version": "0.11.86", "required_templates_version": "0.11.86"}
UPDATED = {"comfyui_version": "0.42.0", "required_frontend_version": "1.56.3",
           "installed_templates_version": "0.11.91", "required_templates_version": "0.11.91"}
MODELS = {
    "diffusion_models": ["minimax_h3_fl2va_pruned_int8_convrot.safetensors", "minimax_h3_ref2va_pruned_int8_convrot.safetensors"],
    "text_encoders": ["qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"],
    "vae": ["minimax_h3_video_vae_int8_convrot.safetensors", "minimax_h3_video_vae_fp16.safetensors",
            "minimax_h3_audio_vae_fp32.safetensors"],
    "loras": ["minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors"],
    "model_patches": ["minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors"],
}


def _info() -> dict:
    return json.loads(PINNED.read_text(encoding="utf-8"))


class Client:
    """Read-only ComfyUI fake: GET answers only; anything that would queue work fails the test."""

    def __init__(self, *, versions=TESTED, info=None) -> None:
        self.versions, self.info, self.calls = dict(versions), info if info is not None else _info(), []

    async def system_stats(self):
        return {"system": dict(self.versions)}

    async def features(self):
        return {}

    async def object_info(self, class_type):
        self.calls.append(class_type)
        return {class_type: self.info[class_type]} if class_type in self.info else {}

    async def models(self, folder):
        return list(MODELS.get(folder, []))

    async def submit(self, *args, **kwargs):  # pragma: no cover - a health check never submits
        raise AssertionError("health must never submit")


class RuntimePolicyRouteTests(unittest.TestCase):
    """End to end through POST /generation/health (the route the agent's continuo_target_health uses)."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.api._comfy_job_store = self.api._comfy_job_store_module.JobStore(Path(self.tmp.name) / "ledger" / "jobs.sqlite3")
        self.addCleanup(setattr, self.api, "_comfy_job_store", None)

    def health(self, target, client):
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=client):
            return asyncio.run(self.api.generation_health(self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id=target)))

    def test_tested_runtime_is_ready_and_says_tested(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target):
                answer = self.health(target, Client())
                self.assertEqual((answer["state"], answer["reason_code"]), ("ready_static", None), answer)
                self.assertIs(answer["runtime_tested"], True)
                self.assertEqual(answer["runtime"], TESTED)

    def test_update_with_unchanged_schema_is_runnable_and_untested(self) -> None:
        # The lock the artist hit: comfyui 0.42.0 / an unknown frontend, object_info unchanged.
        for target in TARGETS:
            with self.subTest(target=target):
                answer = self.health(target, Client(versions=UPDATED))
                self.assertEqual(answer["state"], "ready_static", answer)
                self.assertIsNone(answer["reason_code"])
                self.assertIs(answer["runtime_tested"], False)
                self.assertEqual(answer["runtime"], UPDATED)
                self.assertTrue(all(answer["checks"].values()))

    def test_renamed_input_is_incompatible_and_named(self) -> None:
        cases = (
            ("minimax-h3-references-v1", "MiniMaxH3ReferenceToVideo", "ref_videos", "optional"),
            ("minimax-h3-t2v", "MiniMaxH3ImageToVideo", "prompt", "required"),
            ("minimax-h3-frames-v1", "MiniMaxH3SigmaShift", "shift_audio", "required"),
        )
        for target, class_type, name, part in cases:
            with self.subTest(target=target):
                info = _info()
                section = info[class_type]["input"][part]
                section[name + "_v2"] = section.pop(name)
                answer = self.health(target, Client(info=info))
                self.assertEqual((answer["state"], answer["reason_code"]), ("incompatible", "incompatible_node_schema"), answer)
                self.assertEqual(answer["reason_detail"], f"{class_type}.{name}")

    def test_removed_combo_option_is_incompatible(self) -> None:
        for target, removed in (("minimax-h3-t2v", "res_multistep"), ("minimax-h3-t2v-sampling-v2", "euler"),
                                ("minimax-h3-frames-v1", "er_sde"), ("minimax-h3-references-v1", "euler")):
            with self.subTest(target=target):
                info = _info()
                options = info["KSamplerSelect"]["input"]["required"]["sampler_name"][1]["options"]
                options.remove(removed)
                answer = self.health(target, Client(versions=UPDATED, info=info))
                self.assertEqual((answer["state"], answer["reason_code"]), ("incompatible", "incompatible_node_schema"), answer)
                self.assertEqual(answer["reason_detail"], "KSamplerSelect.sampler_name")

    def test_type_change_narrowed_range_and_missing_class_are_named(self) -> None:
        info = _info()
        # fs-obvb: CreateVideo left the graph; the same type-change guard on the take-pair save's crf.
        info["H3TrimAndSaveVideoWithMCtx"]["input"]["required"]["crf"][0] = "FLOAT"
        answer = self.health("minimax-h3-frames-v1", Client(versions=UPDATED, info=info))
        self.assertEqual((answer["state"], answer["reason_detail"]), ("incompatible", "H3TrimAndSaveVideoWithMCtx.crf"))
        info = _info()
        info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"][1]["max"] = 300
        answer = self.health("minimax-h3-frames-v1", Client(versions=UPDATED, info=info))
        self.assertEqual((answer["state"], answer["reason_detail"]), ("incompatible", "MiniMaxH3ImageToVideo.length"))
        info = _info()
        del info["MiniMaxH3AddGuide"]
        answer = self.health("minimax-h3-references-v1", Client(versions=UPDATED, info=info))
        self.assertEqual((answer["state"], answer["reason_code"], answer["reason_detail"]),
                         ("incompatible", "missing_node", "MiniMaxH3AddGuide"))

    def test_an_added_input_or_option_does_not_block(self) -> None:
        info = _info()
        info["KSamplerSelect"]["input"]["required"]["sampler_name"][1]["options"].append("new_sampler")
        info["MiniMaxH3ImageToVideo"]["input"].setdefault("optional", {})["new_input"] = ["FLOAT", {"min": 0, "max": 1}]
        for target in TARGETS:
            with self.subTest(target=target):
                self.assertEqual(self.health(target, Client(versions=UPDATED, info=info))["state"], "ready_static")


class RuntimePolicyProviderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def test_old_exact_policy_is_still_accepted_and_still_blocks(self) -> None:
        profile, graph = self.api._comfy_assets("minimax-h3-t2v")
        manifest = profile.manifest
        manifest["runtime_compatibility"]["policy"] = "exact_tested_version_required"
        answer = asyncio.run(self.api._comfy_provider_module.static_health(graph=graph, manifest=manifest, client=Client(versions=UPDATED)))
        self.assertEqual((answer.state, answer.reason_code), ("unverified_runtime", "unverified_runtime"))
        self.assertIs(answer.runtime_tested, False)
        answer = asyncio.run(self.api._comfy_provider_module.static_health(graph=graph, manifest=manifest, client=Client()))
        self.assertEqual(answer.state, "ready_static")

    def test_schema_verified_without_fingerprint_fails_closed(self) -> None:
        profile, graph = self.api._comfy_assets("minimax-h3-t2v")
        manifest = profile.manifest
        del manifest["schema_fingerprint"]
        answer = asyncio.run(self.api._comfy_provider_module.static_health(graph=graph, manifest=manifest, client=Client()))
        self.assertEqual((answer.state, answer.reason_code), ("misconfigured", "workflow_drift"))
        profile, graph = self.api._comfy_assets("minimax-h3-frames-v1")
        manifest = profile.manifest
        del manifest["schema_fingerprint"]
        answer = asyncio.run(self.api._h3c_module.conditioning_static_health(
            graph=graph, manifest=manifest, client=Client(), health_type=self.api.generation.StaticHealth,
            client_error=ConnectionError, policy=self.api._comfy_provider_module.runtime_policy))
        self.assertEqual((answer.state, answer.reason_code), ("misconfigured", "workflow_drift"))

    def test_unknown_policy_and_unreadable_versions_block(self) -> None:
        profile, graph = self.api._comfy_assets("minimax-h3-t2v")
        manifest = profile.manifest
        manifest["runtime_compatibility"]["policy"] = "anything_goes"
        answer = asyncio.run(self.api._comfy_provider_module.static_health(graph=graph, manifest=manifest, client=Client()))
        self.assertEqual(answer.state, "unverified_runtime")
        bad = Client(versions={**TESTED, "comfyui_version": "../../x"})
        answer = asyncio.run(self.api._comfy_provider_module.static_health(graph=graph, manifest=self.api._comfy_assets("minimax-h3-t2v")[0].manifest, client=bad))
        self.assertEqual(answer.state, "unverified_runtime")
        self.assertNotIn("runtime", answer.to_dict())


class FingerprintPinTests(unittest.TestCase):
    """The recorded fingerprints are exactly what the script derives from the pinned capture."""

    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("t_runtime_policy", GEN / "runtime_policy.py")
        cls.rp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.rp)

    def test_every_manifest_fingerprint_matches_the_pinned_capture(self) -> None:
        info = _info()
        for target in ("minimax-h3-t2v", "minimax-h3-frames-v1", "minimax-h3-references-v1"):
            with self.subTest(target=target):
                manifest = json.loads((WORKFLOWS / target / "manifest.json").read_text(encoding="utf-8"))
                graph = json.loads((WORKFLOWS / target / "workflow-api.json").read_text(encoding="utf-8"))
                self.assertEqual(manifest["runtime_compatibility"]["policy"], "schema_verified")
                self.assertEqual(manifest["schema_fingerprint"], self.rp.derive_fingerprint(graph, manifest, info))
                self.assertEqual(sorted(manifest["schema_fingerprint"]["nodes"]), sorted(manifest["required_classes"]))
                self.assertIsNone(self.rp.schema_problem(manifest["schema_fingerprint"], info))

    def test_script_check_mode_is_green(self) -> None:
        run = subprocess.run([__import__("sys").executable, str(ROOT / "scripts" / "h3-schema-fingerprint.py"), "--check"],
                             capture_output=True, text=True, timeout=120)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    def test_fingerprint_records_what_the_graph_sets(self) -> None:
        manifest = json.loads((WORKFLOWS / "minimax-h3-references-v1" / "manifest.json").read_text(encoding="utf-8"))
        nodes = manifest["schema_fingerprint"]["nodes"]
        self.assertEqual(nodes["KSamplerSelect"]["sampler_name"]["options"], ["er_sde", "euler", "res_multistep"])
        self.assertEqual(nodes["BasicScheduler"]["steps"]["covers"], [1, 100])
        self.assertEqual(nodes["MiniMaxH3ReferenceToVideo"]["ref_videos"]["members"], ["ref_video_0", "ref_video_1", "ref_video_2"])
        # fs-obvb: SaveVideo became the take-pair save; its literals are recorded the same way.
        self.assertEqual(nodes["H3TrimAndSaveVideoWithMCtx"]["crf"], {"type": "INT", "covers": [19, 19]})
        self.assertEqual(nodes["H3TrimAndSaveVideoWithMCtx"]["base_folder"], {"type": "STRING"})
        self.assertEqual(nodes["H3TrimAndSaveVideoWithMCtx"]["samples"], {"type": "LATENT"})
        self.assertNotIn("options", nodes["UNETLoader"]["unet_name"])  # model files: /models decides


class TestedRecordTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("t_runtime_policy_record", GEN / "runtime_policy.py")
        cls.rp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.rp)

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "state" / "h3-runtime-tested.json"

    def test_record_is_written_read_back_and_idempotent(self) -> None:
        self.assertEqual(self.rp.read_tested(self.path), [])
        first = self.rp.record_tested(self.path, target_id="minimax-h3-frames-v1", versions=UPDATED, studio_job_id="studio:a", now=10.0)
        again = self.rp.record_tested(self.path, target_id="minimax-h3-frames-v1", versions=UPDATED, studio_job_id="studio:b", now=20.0)
        self.assertEqual(first, again)
        entries = self.rp.read_tested(self.path)
        self.assertEqual(entries, [{"target_id": "minimax-h3-frames-v1", "versions": UPDATED, "studio_job_id": "studio:a", "recorded_at": 10.0}])
        manifest = json.loads((WORKFLOWS / "minimax-h3-frames-v1" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(self.rp.runtime_verdict(manifest, UPDATED, entries), "tested")
        other = json.loads((WORKFLOWS / "minimax-h3-references-v1" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(self.rp.runtime_verdict(other, UPDATED, entries), "untested")  # per target

    def test_unreadable_record_is_kept_aside_never_overwritten(self) -> None:
        self.path.parent.mkdir(parents=True)
        self.path.write_text("{not json", encoding="utf-8")
        self.assertEqual(self.rp.read_tested(self.path), [])
        self.rp.record_tested(self.path, target_id="minimax-h3-t2v", versions=UPDATED, studio_job_id="studio:a")
        kept = [p for p in self.path.parent.iterdir() if p.name.startswith("h3-runtime-tested.json.unreadable-")]
        self.assertEqual([p.read_text(encoding="utf-8") for p in kept], ["{not json"])
        self.assertEqual(len(self.rp.read_tested(self.path)), 1)

    def test_invalid_entries_are_refused(self) -> None:
        for versions in ({**UPDATED, "comfyui_version": "a/b"}, {"comfyui_version": "0.42.0"}):
            with self.assertRaises(ValueError):
                self.rp.record_tested(self.path, target_id="minimax-h3-t2v", versions=versions, studio_job_id="studio:a")
        self.assertFalse(self.path.exists())


class FirstTakeTests(unittest.TestCase):
    """A published take on an untested runtime is checked once and records the runtime as tested."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()
        cls.ffmpeg = str(ffmpeg_path())

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.api._comfy_job_store = self.api._comfy_job_store_module.JobStore(self.dir / "ledger" / "jobs.sqlite3")
        self.addCleanup(setattr, self.api, "_comfy_job_store", None)
        self.record = self.dir / "ledger" / "h3-runtime-tested.json"

    def _clip(self, frames: int, *, audio: bool = True) -> Path:
        path = self.dir / f"take-{frames}-{audio}.mp4"
        cmd = [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x192:r=24"]
        if audio:
            cmd += ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]
        cmd += ["-frames:v", str(frames), "-c:v", "libx264", "-pix_fmt", "yuv420p"]
        if audio:
            cmd += ["-c:a", "aac", "-shortest"]
        subprocess.run(cmd + [str(path)], check=True, timeout=120)
        return path

    def _row(self, job_id: str, target: str = "minimax-h3-frames-v1", state: str = "ready"):
        row = type("Row", (), {})()
        row.provider_id, row.target_id, row.state, row.studio_job_id = "comfyui-local", target, state, job_id
        row.request = {"args": {"duration_seconds": 5}}
        return row

    def _publish(self, row, clip: Path) -> None:
        class Ops:
            def saved_path_for_receipt(self, operation):
                return str(clip)

        with mock.patch.object(self.api, "_private_ops", return_value=Ops()):
            asyncio.run(self.api._h3_measure_take(row, object()))

    def _note(self, row, versions=UPDATED, tested=False) -> None:
        health = self.api.generation.StaticHealth(
            provider_id="comfyui-local", target_id=row.target_id, state="ready_static",
            checks={n: True for n in self.api.generation.contract.STATIC_HEALTH_CHECKS},
            runtime=versions, runtime_tested=tested)
        self.api._h3_note_runtime(row, health)
        self.api._h3m_module.merge_take_facts(self.api._h3_facts_root(), row.studio_job_id, {"effective_frames": 124})

    async def _overlap_sidecar_polls(self, *, missing):
        api = self.api
        row = self._row("studio:overlap", "minimax-h3-extend-mctx-v1")
        row.published_identity = "e" * 64
        row.provider_output_identity_json = api._comfy_job_store_module.canonical_request_json({
            "sha256": "a" * 64, "published_identity": row.published_identity, "bytes": 1234})
        running = copy.copy(row)
        running.state, running.is_terminal, running.provider_job_id = "running", False, "provider"
        root = api._h3_facts_root()
        api._h3m_module.merge_take_facts(root, row.studio_job_id, dict(
            runtime_tested=False, runtime=UPDATED, effective_frames=90, canvas=dict(width=864, height=480),
            continuation=dict(relation="extends", sources=["b" * 64], new_frames=51, source_frame=106),
            expected_raw_starts=[68], motion_state="measured", freeze_check={}))
        started, release = asyncio.Event(), asyncio.Event()

        async def view(_identity):
            started.set()
            await release.wait()
            if missing:
                raise FileNotFoundError
            pin = dict(source_id="b" * 64, source_kind="clip", place="before", source_start=68, source_frames=39)
            meta = dict(format="mctx_v1", self_id="a" * 64, relation="extends", pins=json.dumps([pin]),
                        width="864", height="480", raw_frames="90", pinned_head_frames="35", pinned_tail_frames="0",
                        delivered_frames="55", parent_join_frame="103")
            header = json.dumps({"__metadata__": meta}).encode()
            return len(header).to_bytes(8, "little") + header

        request = mock.Mock(id=row.studio_job_id)
        outcome = mock.Mock(kind="ready", output_identity={"filename": "take.mp4"})
        policy = api._comfy_provider_module.runtime_policy
        with (
            mock.patch.object(api, "_v4_expected_scope", return_value=(None, True)),
            mock.patch.object(api, "_comfy_assets", return_value=({"capabilities": {"duration": {"fps": 24}}}, {})),
            mock.patch.object(api._comfy_store(), "get_scoped", side_effect=[running, row, row]),
            mock.patch.object(api, "_private_ops") as ops,
            mock.patch.object(api, "_receipt_from_job", return_value={}),
            mock.patch.object(api, "_v4_deliver_ready", new=mock.AsyncMock(return_value=row)),
            mock.patch.object(api._comfy_provider_module, "comfy_poll_v4", new=mock.AsyncMock(return_value=outcome)),
            mock.patch.object(api._comfy_client_module, "ComfyUIClient") as client,
            mock.patch.object(api._h3_mctx_module, "sha256_file", return_value="a" * 64),
            mock.patch.object(policy, "verify_take_output", return_value=None) as verify,
            mock.patch.object(policy, "record_tested", wraps=policy.record_tested) as record,
        ):
            ops.return_value.recover_delivery_before_provider.return_value = None
            ops.return_value.saved_path_for_receipt.return_value = str(self.dir / "take.mp4")
            client.return_value.view = mock.AsyncMock(side_effect=view)
            first = asyncio.create_task(api._v4_poll_route(request, None))
            try:
                await asyncio.wait_for(started.wait(), timeout=5)
                self.assertEqual(await api._v4_poll_route(request, None), {})
                pending = api._h3m_module.read_take_facts(root, row.studio_job_id)
                verify.assert_not_called()
                record.assert_not_called()
            finally:
                release.set()
                result = await first
            self.assertEqual(result, {})
            self.assertNotIn("runtime_check", pending)
            self.assertNotIn("mctx_state", pending)
            facts = api._h3m_module.read_take_facts(root, row.studio_job_id)
            self.assertEqual(facts["mctx_state"], "missing" if missing else "paired")
            self.assertEqual(facts["runtime_check"], "unverified" if missing else "passed")
            self.assertEqual(await api._v4_poll_route(request, None), {})
            client.return_value.view.assert_awaited_once()
            if missing:
                verify.assert_not_called()
                record.assert_not_called()
                self.assertFalse(self.record.exists())
            else:
                verify.assert_called_once()
                self.assertEqual(verify.call_args.kwargs["frames"], 55)
                record.assert_called_once()
                entries = json.loads(self.record.read_text(encoding="utf-8"))["entries"]
                self.assertEqual([entry["studio_job_id"] for entry in entries], [row.studio_job_id])

    def test_ready_poll_waits_for_continuation_pair_before_runtime_check(self):
        asyncio.run(self._overlap_sidecar_polls(missing=False))

    def test_completed_missing_sidecar_is_unverified(self):
        asyncio.run(self._overlap_sidecar_polls(missing=True))

    def _check_delivery(self, role, facts, expected):
        row = self._row("studio:delivery", f"minimax-h3-{role}-mctx-v1")
        row.published_identity = "e" * 64
        row.provider_output_identity_json = self.api._comfy_job_store_module.canonical_request_json({
            "sha256": "a" * 64, "published_identity": row.published_identity, "bytes": 1234})
        policy = self.api._comfy_provider_module.runtime_policy
        store = self.api._h3m_module
        with mock.patch.object(store, "read_take_facts", return_value=facts), \
                mock.patch.object(store, "merge_take_facts") as merge, \
                mock.patch.object(self.api, "_private_ops") as ops, \
                mock.patch.object(policy, "verify_take_output", return_value=None) as verify, \
                mock.patch.object(policy, "record_tested") as record:
            ops.return_value.saved_path_for_receipt.return_value = "take.mp4"
            asyncio.run(self.api._h3_verify_runtime(row, object(), self.dir))
            if expected is None:
                verify.assert_not_called()
                record.assert_not_called()
                self.assertEqual(merge.call_args.args[2], {"runtime_check": "unverified"})
            else:
                verify.assert_called_once()
                self.assertEqual(verify.call_args.kwargs["frames"], expected)
                self.assertEqual(verify.call_args.kwargs["manifest"]["capabilities"]["duration"]["fps"], 24)
                record.assert_called_once()
                self.assertEqual(merge.call_args.args[2], {"runtime_check": "passed"})

    def test_continuation_checks_paired_delivery_not_raw_or_new_frames(self):
        for role, raw, head, tail, delivered in (("extend", 90, 35, 0, 55), ("prepend", 90, 0, 34, 56),
                                                  ("bridge", 141, 35, 34, 72)):
            with self.subTest(role=role):
                sources = ["b" * 64] + (["c" * 64] if role == "bridge" else [])
                places = ("before", "after") if role == "bridge" else ("before" if role == "extend" else "after",)
                pins = [dict(place=place, source_id=source, source_kind="clip", source_frames=39,
                             source_start=68 if place == "before" else 0, mode="masked")
                        for place, source in zip(places, sources)]
                join = {"extend": 103, "prepend": 5, "bridge": 0}[role]
                meta = dict(self_id="a" * 64, relation=role + "s", parent_id=sources[0], parents=sources,
                            pins=pins, width=864, height=480,
                            parent_join_frame=join,
                            raw_frames=raw, pinned_head_frames=head, pinned_tail_frames=tail, delivered_frames=delivered)
                continuation = dict(relation=role + "s", sources=sources, new_frames=63 if role == "bridge" else 51)
                planned = 106 if role == "extend" else 0
                if role != "bridge":
                    continuation["source_frame"] = planned
                facts = dict(runtime_tested=False, runtime={}, effective_frames=raw, mctx_state="paired", mctx=meta,
                             canvas=dict(width=864, height=480), continuation=continuation)
                self._check_delivery(role, facts, delivered)
                starts = [pin["source_start"] for pin in pins]
                self._check_delivery(role, dict(facts, expected_raw_starts=starts), delivered)
                for invalid_starts in (None, [], starts + [0], [*starts[:-1], False], [*starts[:-1], 0.0]):
                    with self.subTest(expected_raw_starts=invalid_starts):
                        self._check_delivery(role, dict(facts, expected_raw_starts=invalid_starts), None)
                off_grid = dict(meta, pins=[dict(pins[0], source_start=1), *pins[1:]],
                                parent_join_frame={"extend": 36, "prepend": 6, "bridge": 0}[role])
                with self.subTest(case="legacy off grid"):
                    self._check_delivery(role, dict(facts, mctx=off_grid), None)
                # The seam is not the selected frame or the raw window boundary.
                for invalid_join in (join + 1, 1234, False, float(join), None):
                    with self.subTest(parent_join_frame=invalid_join):
                        self._check_delivery(role, dict(facts, mctx=dict(meta, parent_join_frame=invalid_join)), None)
                with self.subTest(case="foreign parent"):
                    self._check_delivery(role, dict(facts, mctx=dict(meta, parent_id="f" * 64)), None)
                for i, pin in enumerate(pins):
                    for start in (-1, False, 68.0 if pin["place"] == "before" else 0.0, "0", None):
                        with self.subTest(pin=i, start=start):
                            invalid = [*pins[:i], dict(pin, source_start=start), *pins[i + 1:]]
                            self._check_delivery(role, dict(facts, mctx=dict(meta, pins=invalid)), None)
                if role != "bridge":
                    for frame in (planned + 1, False, float(planned), None):
                        with self.subTest(frame=frame):
                            plan = dict(continuation, source_frame=frame)
                            self._check_delivery(role, dict(facts, continuation=plan), None)
                    # The pin is raw; the plan's snapped frame is relative to the published parent.
                    for start, frame in ((0, 38), (51, 54)) if role == "extend" else ((51, 16),):
                        shifted = dict(meta, pins=[dict(pins[0], source_start=start)],
                                       parent_join_frame=start + (35 if role == "extend" else 5))
                        plan = dict(continuation, source_frame=frame)
                        legacy = dict(facts, mctx=shifted, continuation=plan)
                        with self.subTest(start=start, frame=frame):
                            self._check_delivery(role, legacy, delivered)
                            self._check_delivery(role, dict(legacy, expected_raw_starts=[start]), delivered)
                            self._check_delivery(role, dict(legacy, expected_raw_starts=[start + 17]), None)
                if role == "bridge":
                    reverse = dict(meta, pins=[dict(pins[1], source_start=51), pins[0]],
                                   parents=sources[::-1], parent_id=sources[1])
                    legacy = dict(facts, mctx=reverse)
                    self._check_delivery(role, legacy, delivered)
                    planned_bridge = dict(legacy, expected_raw_starts=[68, 51])
                    self._check_delivery(role, planned_bridge, delivered)
                    wrong_target = dict(reverse, pins=[dict(pins[1], source_start=68), pins[0]])
                    with self.subTest(case="wrong raw target"):
                        self._check_delivery(role, dict(planned_bridge, mctx=wrong_target), None)
                    same = dict(meta, pins=[pins[0], dict(pins[1], source_id=sources[0])], parents=sources[:1])
                    plan = dict(continuation, sources=sources[:1] * 2)
                    self._check_delivery(role, dict(facts, mctx=same, continuation=plan, expected_raw_starts=starts),
                                         delivered)
                    swapped = [dict(pin, source_id=source) for pin, source in zip(pins, sources[::-1])]
                    with self.subTest(case="swapped sources"):
                        self._check_delivery(role, dict(facts, mctx=dict(meta, pins=swapped)), None)
                wrong = "after" if places[0] == "before" else "before"
                for invalid in ([], pins + pins[:1], [dict(pins[0], place=wrong), *pins[1:]],
                                [dict(pins[0], source_kind="image"), *pins[1:]],
                                [dict(pins[0], source_frames=38), *pins[1:]],
                                [dict(pins[0], source_frames=39.0), *pins[1:]]):
                    with self.subTest(invalid=invalid):
                        self._check_delivery(role, dict(facts, mctx=dict(meta, pins=invalid)), None)
                trims = [(0, 0), (1, 1)] if role != "bridge" else [(0, tail), (head, 0), (40, 1), (1, 40)]
                for h, t in trims:
                    with self.subTest(head=h, tail=t):
                        bad = dict(meta, pinned_head_frames=h, pinned_tail_frames=t, delivered_frames=raw - h - t)
                        self._check_delivery(role, dict(facts, mctx=bad), None)
                with self.subTest(case="inconsistent growth"):
                    plan = dict(continuation, new_frames=50)
                    self._check_delivery(role, dict(facts, continuation=plan), None)
                for change in (dict(mctx_state="missing"), dict(mctx=None), dict(continuation=None),
                               dict(effective_frames=True), dict(effective_frames=raw + 1)):
                    with self.subTest(change=change):
                        self._check_delivery(role, {**facts, **change}, None)
                for change in (dict(self_id="d" * 64), dict(relation="root"), dict(raw_frames=float(raw)),
                               dict(delivered_frames=delivered + 1), dict(delivered_frames=True), dict(width=865),
                               dict(pinned_head_frames=False, delivered_frames=raw - tail),
                               dict(pinned_tail_frames=-1, delivered_frames=raw - head + 1)):
                    with self.subTest(change=change):
                        self._check_delivery(role, dict(facts, mctx={**meta, **change}), None)

    def test_passing_first_take_records_the_runtime_then_health_says_tested(self) -> None:
        row = self._row("studio:first")
        self._note(row)
        self._publish(row, self._clip(124))
        facts = self.api._h3_public_facts("studio:first")
        self.assertEqual((facts["runtime_tested"], facts["runtime_check"], facts["runtime"]), (False, "passed", UPDATED))
        entries = json.loads(self.record.read_text(encoding="utf-8"))["entries"]
        self.assertEqual([(e["target_id"], e["versions"], e["studio_job_id"]) for e in entries],
                         [("minimax-h3-frames-v1", UPDATED, "studio:first")])
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=Client(versions=UPDATED)):
            answer = asyncio.run(self.api.generation_health(self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id="minimax-h3-frames-v1")))
        self.assertEqual((answer["state"], answer["runtime_tested"]), ("ready_static", True))
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=Client(versions=UPDATED)):
            other = asyncio.run(self.api.generation_health(self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id="minimax-h3-references-v1")))
        self.assertIs(other["runtime_tested"], False)

    def test_wrong_frame_count_or_missing_audio_records_nothing(self) -> None:
        for job, clip, problem in (("studio:short", self._clip(100), "frame_count"), ("studio:mute", self._clip(124, audio=False), "no_audio")):
            with self.subTest(problem=problem):
                row = self._row(job)
                self._note(row)
                self._publish(row, clip)
                self.assertEqual(self.api._h3_public_facts(job)["runtime_check"], problem)
        self.assertFalse(self.record.exists())

    def test_a_take_on_a_tested_runtime_is_not_checked(self) -> None:
        row = self._row("studio:tested")
        self._note(row, versions=TESTED, tested=True)
        self._publish(row, self._clip(124))
        self.assertNotIn("runtime_check", self.api._h3_public_facts("studio:tested"))
        self.assertFalse(self.record.exists())

    def test_failing_take_on_an_untested_runtime_says_so(self) -> None:
        store = self.api._comfy_store()
        request_json = json.dumps({"args": {"duration_seconds": 5}}, separators=(",", ":"))
        row = store.create_or_get_v4(
            studio_job_id="studio_" + "a" * 32, client_request_id="cr-fail", provider_id="comfyui-local",
            target_id="minimax-h3-frames-v1", project_id=None, request_json=request_json,
            request_hash=__import__("hashlib").sha256(request_json.encode("utf-8")).hexdigest(),
            destination_identity="c" * 64, requested_basename="take.mp4")
        self._note(row)
        failed = store.transition_scoped(studio_job_id=row.studio_job_id, expected_project_id=None, allowed_from=(row.state,),
                                         new_status="failed", reason_code="execution_failed")
        receipt = self.api._receipt_from_job(failed)
        self.assertEqual(receipt["reason_code"], "execution_failed")
        self.assertEqual(receipt["reason_text"], "Generation failed. Engine version 0.42.0 is not tested with this model yet.")
        self.assertIs(receipt["details"]["runtime_tested"], False)
        self._note(row, tested=True)  # write-once: the submit-time note stays
        self.assertIn("reason_text", self.api._receipt_from_job(failed))


class StaticHealthContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def test_new_fields_are_validated_and_absent_unless_set(self) -> None:
        H = self.api.generation.StaticHealth
        plain = H(provider_id="flux3-managed", target_id="text-to-video", state="unreachable", reason_code="unreachable")
        self.assertEqual(set(plain.to_dict()), {"provider_id", "target_id", "state", "checks", "inference_tested", "reason_code"})
        for bad in ({"runtime": {"comfyui_version": "0.42.0"}}, {"runtime": {**UPDATED, "comfyui_version": "C:\\x"}},
                    {"runtime_tested": "yes"}, {"reason_detail": "Class.input with spaces"}, {"reason_detail": "https://x"}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                H(provider_id="comfyui-local", target_id="minimax-h3-t2v", state="incompatible", reason_code="incompatible_node_schema", **bad)


if __name__ == "__main__":
    unittest.main()
