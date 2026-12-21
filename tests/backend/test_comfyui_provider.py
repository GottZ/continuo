from __future__ import annotations

import asyncio
import importlib
import importlib.util
import json
import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from types import ModuleType
from unittest import mock

from tests.backend.helpers import repository_root


def run_async(awaitable):
    return asyncio.run(awaitable)


_PACKAGE_NAME = "task8_comfyui_provider_test_generation"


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


def _load_json(path: Path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def recursive_diff(left, right, path: str = "") -> list[str]:
    """Return a list of 'path' strings where left and right differ."""
    differences: list[str] = []
    if type(left) is not type(right):
        return [path or "<root>"]

    if isinstance(left, dict):
        for key in sorted(set(left) | set(right)):
            if key not in left:
                differences.append(f"{path}/{key}" if path else f"/{key}")
            elif key not in right:
                differences.append(f"{path}/{key}" if path else f"/{key}")
            else:
                differences.extend(recursive_diff(left[key], right[key], f"{path}/{key}" if path else f"/{key}"))
        return differences

    if isinstance(left, list):
        if len(left) != len(right):
            return [path or "<root>"]
        for index, (left_item, right_item) in enumerate(zip(left, right)):
            differences.extend(recursive_diff(left_item, right_item, f"{path}/{index}" if path else f"/{index}"))
        return differences

    if left != right:
        return [path or "<root>"]
    return differences


class ComfyWorkflowCompileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.package = _load_package()
        cls.provider_module = importlib.import_module(f"{_PACKAGE_NAME}.comfyui_provider")
        workflows_dir = repository_root() / "workflows" / "minimax-h3-t2v"
        cls.manifest = _load_json(workflows_dir / "manifest.json")
        cls.graph = _load_json(workflows_dir / "workflow-api.json")

    @classmethod
    def tearDownClass(cls) -> None:
        for name in list(sys.modules):
            if name == _PACKAGE_NAME or name.startswith(f"{_PACKAGE_NAME}."):
                sys.modules.pop(name, None)

    def setUp(self) -> None:
        self.source_graph = deepcopy(self.graph)

    def _compile(self, **overrides):
        values = {
            "prompt": "  exact artist prompt\r\nwith whitespace  ",
            "duration_seconds": 5,
            "seed": 1,
            "aspect_ratio": "16:9 (Widescreen)",
            "megapixels": 1.0,
        }
        values.update(overrides)
        return self.provider_module.compile_h3_request(
            graph=deepcopy(self.graph),
            manifest=self.manifest,
            **values,
        )

    def test_default_compile_preserves_topology_and_only_five_pointers_differ(self) -> None:
        allowlist = {
            "/105:104/inputs/prompt",
            "/105:111/inputs/value",
            "/115/inputs/aspect_ratio",
            "/115/inputs/megapixels",
            "/124/inputs/value",
        }
        result = self._compile(
            prompt="custom prompt",
            duration_seconds=7,
            seed=42,
            aspect_ratio="1:1 (Square)",
            megapixels=1.0,
        )
        compiled = result["graph"]
        differences = recursive_diff(self.graph, compiled)
        self.assertTrue(
            set(differences) <= allowlist,
            f"unexpected differences outside allowlist: {differences}",
        )
        self.assertEqual(
            set(differences),
            {
                "/105:104/inputs/prompt",
                "/105:111/inputs/value",
                "/115/inputs/aspect_ratio",
                "/124/inputs/value",
            },
        )
        self.assertEqual(result["effective_frames"], 175)
        self.assertEqual(
            result["requested"],
            {
                "duration_seconds": 7,
                "seed": 42,
                "aspect_ratio": "1:1 (Square)",
                "megapixels": 1.0,
            },
        )

    def test_prompt_is_written_verbatim_preserving_whitespace_and_codepoints(self) -> None:
        prompt = "  leading\n\rUnicode: \u00e9\u4e2d\u6587 {braces} trailing  "
        result = self._compile(prompt=prompt)
        self.assertEqual(result["graph"]["105:104"]["inputs"]["prompt"], prompt)

    def test_crlf_and_multiline_prompt_preserved_exactly(self) -> None:
        prompt = "line1\r\nline2\nline3\r\u2028"
        result = self._compile(prompt=prompt)
        self.assertEqual(result["graph"]["105:104"]["inputs"]["prompt"], prompt)

    def test_duration_frames_for_4_5_15(self) -> None:
        for duration, expected in ((4, 107), (5, 124), (15, 362)):
            with self.subTest(duration=duration):
                result = self._compile(duration_seconds=duration)
                self.assertEqual(result["effective_frames"], expected)
                self.assertEqual(
                    result["graph"]["105:111"]["inputs"]["value"],
                    float(duration),
                )

    def test_decimal_duration_rejected(self) -> None:
        with self.assertRaises(ValueError) as caught:
            self._compile(duration_seconds=4.5)
        self.assertIn("duration", str(caught.exception).lower())

    def test_duration_out_of_range_rejected(self) -> None:
        for duration in (3, 16):
            with self.subTest(duration=duration):
                with self.assertRaises(ValueError):
                    self._compile(duration_seconds=duration)

    def test_seed_boundaries_accepted_and_written(self) -> None:
        for seed in (0, 4294967295):
            with self.subTest(seed=seed):
                result = self._compile(seed=seed)
                self.assertEqual(result["graph"]["124"]["inputs"]["value"], seed)

    def test_seed_out_of_range_rejected(self) -> None:
        for seed in (-1, 4294967296):
            with self.subTest(seed=seed):
                with self.assertRaises(ValueError):
                    self._compile(seed=seed)

    def test_unapproved_aspect_ratio_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self._compile(aspect_ratio="8:5 (Weird)")

    def test_unapproved_megapixel_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self._compile(megapixels=2.0)

    def test_sentinel_only_prompt_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self._compile(prompt="__STUDIO_PROMPT__")

    def test_sentinel_inside_longer_prompt_allowed(self) -> None:
        prompt = "The __STUDIO_PROMPT__ is a placeholder mention"
        result = self._compile(prompt=prompt)
        self.assertEqual(result["graph"]["105:104"]["inputs"]["prompt"], prompt)

    def test_empty_or_whitespace_prompt_rejected(self) -> None:
        for prompt in ("", "   ", "\t\n"):
            with self.subTest(prompt=repr(prompt)):
                with self.assertRaises(ValueError):
                    self._compile(prompt=prompt)

    def test_source_graph_unchanged_after_compile(self) -> None:
        self._compile()
        self.assertEqual(self.graph, self.source_graph)

    def test_fixed_assertions_and_model_filenames_preserved(self) -> None:
        result = self._compile()
        compiled = result["graph"]
        self.assertEqual(compiled["105:107"]["inputs"]["expression"], self.graph["105:107"]["inputs"]["expression"])
        # fs-obvb: the take is saved as a pair (mp4 + mctx sidecar); CreateVideo 105:91 is gone, the save takes the raw latent.
        self.assertEqual(compiled["92"]["inputs"], self.graph["92"]["inputs"])
        self.assertEqual(compiled["92"]["inputs"]["samples"], ["105:14", 0])
        self.assertNotIn("pins", compiled["92"]["inputs"])  # a root take
        self.assertEqual(compiled["105:9"]["inputs"]["steps"], self.graph["105:9"]["inputs"]["steps"])
        self.assertEqual(compiled["105:17"]["inputs"]["sampler_name"], self.graph["105:17"]["inputs"]["sampler_name"])
        self.assertEqual(compiled["92"]["class_type"], "H3TrimAndSaveVideoWithMCtx")
        self.assertEqual(compiled["93"], {"_meta": {"title": "Preview as Text"}, "class_type": "PreviewAny", "inputs": {"source": ["92", 0]}})
        self.assertEqual(compiled["105:104"]["class_type"], "MiniMaxH3ImageToVideo")
        self.assertEqual(compiled["105:6"]["inputs"]["unet_name"], self.graph["105:6"]["inputs"]["unet_name"])
        self.assertEqual(compiled["105:13"]["inputs"]["clip_name"], self.graph["105:13"]["inputs"]["clip_name"])
        self.assertEqual(compiled["105:11"]["inputs"]["vae_name"], self.graph["105:11"]["inputs"]["vae_name"])
        self.assertEqual(compiled["105:24"]["inputs"]["vae_name"], self.graph["105:24"]["inputs"]["vae_name"])
        self.assertEqual(compiled["115"]["inputs"]["multiple"], 32)

    def test_expression_string_is_byte_for_byte_approved_formula(self) -> None:
        result = self._compile()
        self.assertEqual(
            result["graph"]["105:107"]["inputs"]["expression"],
            "max(5, round(a * 24)) + (5 - (max(5, round(a * 24)) % 17)) % 17",
        )

    def test_hidden_model_mutation_rejected(self) -> None:
        tampered = deepcopy(self.graph)
        tampered["105:6"]["inputs"]["unet_name"] = "evil_model.safetensors"
        with self.assertRaises(ValueError):
            self.provider_module.compile_h3_request(
                graph=tampered,
                manifest=self.manifest,
                prompt="probe",
                duration_seconds=5,
                seed=1,
                aspect_ratio="16:9 (Widescreen)",
                megapixels=1.0,
            )

    def test_missing_write_pointer_node_raises_stable_error(self) -> None:
        missing = deepcopy(self.graph)
        del missing["105:111"]
        with self.assertRaises(ValueError) as caught:
            self.provider_module.compile_h3_request(
                graph=missing,
                manifest=self.manifest,
                prompt="probe",
                duration_seconds=5,
                seed=1,
                aspect_ratio="16:9 (Widescreen)",
                megapixels=1.0,
            )
        self.assertNotIn("KeyError", type(caught.exception).__name__)

    def test_unknown_manifest_parameter_rejected(self) -> None:
        with self.assertRaises(TypeError):
            self._compile(not_a_parameter="x")

    def test_missing_required_parameter_rejected(self) -> None:
        with self.assertRaises(TypeError):
            self.provider_module.compile_h3_request(
                graph=deepcopy(self.graph),
                manifest=self.manifest,
                prompt="probe",
                duration_seconds=5,
                seed=1,
                aspect_ratio="16:9 (Widescreen)",
            )

    def test_compiled_json_is_serializable_with_js_safe_numbers(self) -> None:
        result = self._compile(seed=4294967295, duration_seconds=15)
        serialized = json.dumps(result["graph"])
        self.assertIn("4294967295", serialized)
        self.assertIn("15.0", serialized)
        self.assertEqual(result["effective_frames"], 362)
        self.assertEqual(result["requested"]["seed"], 4294967295)


class FakeComfyClient:
    """Records calls to the loopback client surface for static health tests."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, ...]] = []
        self.system_stats_result: dict | None = None
        self.features_result: dict | None = None
        self.object_info_result: dict | None = None
        self.models_results: dict[str, list[str]] = {}
        self.error: Exception | None = None

    async def system_stats(self):
        self.calls.append(("system_stats",))
        if self.error is not None:
            raise self.error
        return self.system_stats_result

    async def features(self):
        self.calls.append(("features",))
        if self.error is not None:
            raise self.error
        return self.features_result

    async def object_info(self, class_type: str):
        self.calls.append(("object_info", class_type))
        if self.error is not None:
            raise self.error
        if self.object_info_result is not None:
            if class_type in self.object_info_result:
                return {class_type: self.object_info_result[class_type]}
            return {}
        return {}

    async def models(self, folder: str):
        self.calls.append(("models", folder))
        if self.error is not None:
            raise self.error
        return self.models_results.get(folder, [])

    async def queue(self):
        self.calls.append(("queue",))
        return {}

    async def submit(self, prompt: dict):
        self.calls.append(("submit",))
        return {}

    async def history(self, prompt_id: str):
        self.calls.append(("history", prompt_id))
        return {}

    async def view(self, output_ref: dict):
        self.calls.append(("view",))
        return b""


class ComfyStaticHealthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.package = _load_package()
        cls.provider_module = importlib.import_module(f"{_PACKAGE_NAME}.comfyui_provider")
        workflows_dir = repository_root() / "workflows" / "minimax-h3-t2v"
        cls.manifest = _load_json(workflows_dir / "manifest.json")
        cls.graph = _load_json(workflows_dir / "workflow-api.json")

    @classmethod
    def tearDownClass(cls) -> None:
        for name in list(sys.modules):
            if name == _PACKAGE_NAME or name.startswith(f"{_PACKAGE_NAME}."):
                sys.modules.pop(name, None)

    def setUp(self) -> None:
        self.client = FakeComfyClient()
        self.client.system_stats_result = {
            "system": {
                "comfyui_version": "0.30.0",
                "required_frontend_version": "1.47.12",
                "installed_templates_version": "0.11.27",
                "required_templates_version": "0.11.27",
            },
            "devices": [],
        }
        self.client.features_result = {"prompt_control": True}
        self.client.object_info_result = self._object_info_by_class()
        self.client.models_results = self._manifest_models_by_folder()

    def _object_info_by_class(self) -> dict:
        # The pinned read-only capture (lane fs-pin): health compares every node
        # the graph uses against the manifest's schema_fingerprint, so an empty
        # per-class schema is a drifted runtime, not a ready one.
        pinned = _load_json(repository_root() / "tests" / "backend" / "fixtures" / "h3" / "object_info_pinned_0.41.0.json")
        info = {class_type: deepcopy(pinned[class_type]) for class_type in self.manifest["required_classes"]}
        # The hand-written inputs below vary the wire format; the outputs are the pinned ones (the graph links the
        # selector's width and height, the schema review checks linked outputs).
        info["ResolutionSelector"] = {**deepcopy(pinned["ResolutionSelector"]),
                                      **self._resolution_selector_info()["ResolutionSelector"]}
        return info

    def _exact_policy(self) -> dict:
        manifest = deepcopy(self.manifest)
        manifest["runtime_compatibility"]["policy"] = "exact_tested_version_required"
        return manifest

    def _manifest_models_by_folder(self) -> dict[str, list[str]]:
        grouped: dict[str, list[str]] = {}
        for model in self.manifest["models"].values():
            grouped.setdefault(model["folder"], []).append(model["filename"])
        return grouped

    def _resolution_selector_info(self) -> dict:
        return {
            "ResolutionSelector": {
                "input": {
                    "required": {
                        "aspect_ratio": [
                            "COMBO",
                            {
                                "default": "1:1 (Square)",
                                "options": [
                                    "21:9 (Ultrawide)",
                                    "16:9 (Widescreen)",
                                    "4:3 (Standard)",
                                    "1:1 (Square)",
                                    "3:4 (Portrait Standard)",
                                    "9:16 (Portrait Widescreen)",
                                ],
                            },
                        ],
                        "megapixels": [
                            "FLOAT",
                            {"default": 1.0, "min": 0.1, "max": 16.0, "step": 0.1},
                        ],
                        "multiple": [
                            "INT",
                            {"default": 8, "min": 8, "max": 128, "step": 4},
                        ],
                    }
                }
            }
        }

    def _run_health(self, **kwargs):
        return run_async(
            self.provider_module.static_health(
                graph=deepcopy(self.graph),
                manifest=self.manifest,
                client=self.client,
                **kwargs,
            )
        )

    def test_ready_static_when_all_checks_pass(self) -> None:
        result = self._run_health()
        self.assertEqual(result.state, "ready_static")
        self.assertFalse(result.inference_tested)
        self.assertIsNone(result.reason_code)
        self.assertTrue(all(result.checks.values()))
        self.assertFalse(any(call[0] == "submit" for call in self.client.calls))

    def test_ready_static_on_each_additively_qualified_live_runtime(self) -> None:
        tuples = (
            ("0.37.0", "1.53.6", "0.11.70"),
            ("0.41.0", "1.55.17", "0.11.86"),
        )
        for comfyui_version, frontend_version, templates_version in tuples:
            with self.subTest(comfyui_version=comfyui_version):
                system = self.client.system_stats_result["system"]
                system["comfyui_version"] = comfyui_version
                system["required_frontend_version"] = frontend_version
                system["installed_templates_version"] = templates_version
                system["required_templates_version"] = templates_version
                result = self._run_health()
                self.assertEqual(result.state, "ready_static")
                self.assertTrue(result.checks["runtime_version"])
                self.assertTrue(all(result.checks.values()))
        self.assertFalse(any(call[0] == "submit" for call in self.client.calls))

    def test_sampling_v2_static_health_qualifies_live_node_domains_without_inference(self) -> None:
        manifest = deepcopy(self.manifest)
        manifest["id"] = "minimax-h3-t2v-sampling-v2"
        manifest["parameters"]["megapixels"]["enum"] = [0.5, 1.0, 1.5, 2.0]
        manifest["sampling"] = {
            "steps": {"pointer": "/105:9/inputs/steps", "minimum": 1, "maximum": 100},
            "sampler_name": {"pointer": "/105:17/inputs/sampler_name", "enum": ["res_multistep", "euler"]},
            "scheduler": {"pointer": "/105:9/inputs/scheduler", "enum": ["simple", "beta"]},
            "megapixels": {"pointer": "/115/inputs/megapixels", "enum": [0.5, 1.0, 1.5, 2.0]},
        }
        self.client.object_info_result["BasicScheduler"]["input"]["required"].update({
            "steps": ["INT", {"min": 1, "max": 10000}], "scheduler": ["COMBO", {"options": ["simple", "beta"]}],
        })
        self.client.object_info_result["KSamplerSelect"]["input"]["required"].update({
            "sampler_name": ["COMBO", {"options": ["res_multistep", "euler"]}],
        })
        result = run_async(self.provider_module.static_health(graph=deepcopy(self.graph), manifest=manifest, client=self.client))
        self.assertEqual(result.state, "ready_static")
        self.assertFalse(result.inference_tested)
        self.assertIn(("object_info", "BasicScheduler"), self.client.calls)
        self.assertIn(("object_info", "KSamplerSelect"), self.client.calls)

    def test_sampling_v2_static_health_fails_closed_on_missing_live_sampler(self) -> None:
        manifest = deepcopy(self.manifest)
        manifest["id"] = "minimax-h3-t2v-sampling-v2"
        manifest["parameters"]["megapixels"]["enum"] = [0.5, 1.0, 1.5, 2.0]
        manifest["sampling"] = {
            "steps": {"pointer": "/105:9/inputs/steps", "minimum": 1, "maximum": 100},
            "sampler_name": {"pointer": "/105:17/inputs/sampler_name", "enum": ["res_multistep", "euler"]},
            "scheduler": {"pointer": "/105:9/inputs/scheduler", "enum": ["simple", "beta"]},
            "megapixels": {"pointer": "/115/inputs/megapixels", "enum": [0.5, 1.0, 1.5, 2.0]},
        }
        self.client.object_info_result["BasicScheduler"]["input"]["required"].update({
            "steps": ["INT", {"min": 1, "max": 10000}], "scheduler": ["COMBO", {"options": ["simple", "beta"]}],
        })
        self.client.object_info_result["KSamplerSelect"]["input"]["required"].update({
            "sampler_name": ["COMBO", {"options": ["res_multistep"]}],
        })
        result = run_async(self.provider_module.static_health(graph=deepcopy(self.graph), manifest=manifest, client=self.client))
        self.assertEqual(result.state, "incompatible")
        self.assertEqual(result.reason_code, "incompatible_node_schema")
        self.assertFalse(result.checks["input_schema"])
        self.assertFalse(any(call[0] == "submit" for call in self.client.calls))

    def test_unreachable_when_client_raises(self) -> None:
        self.client.error = self.provider_module.ComfyClientError("down", reason_code="unreachable")
        result = self._run_health()
        self.assertEqual(result.state, "unreachable")
        self.assertEqual(result.reason_code, "unreachable")
        self.assertFalse(result.checks["reachable"])
        self.assertFalse(any(call[0] == "submit" for call in self.client.calls))

    # Lane fs-pin: an unlisted version is "untested", not "locked". Under the
    # old exact policy (manifests not migrated) it still blocks exactly as
    # before; under schema_verified it is runnable with runtime_tested false
    # when the node schema matches (schema drift: test_h3_runtime_policy.py).
    def _assert_unlisted(self, key: str) -> None:
        self.client.system_stats_result["system"][key] = "9.9.9"
        result = run_async(self.provider_module.static_health(graph=deepcopy(self.graph), manifest=self._exact_policy(), client=self.client))
        self.assertEqual(result.state, "unverified_runtime")
        self.assertEqual(result.reason_code, "unverified_runtime")
        self.assertFalse(result.checks["runtime_version"])
        result = self._run_health()
        self.assertEqual(result.state, "ready_static")
        self.assertIs(result.runtime_tested, False)
        self.assertEqual(result.runtime[key], "9.9.9")
        self.assertFalse(any(call[0] == "submit" for call in self.client.calls))

    def test_unverified_runtime_when_comfyui_version_unlisted(self) -> None:
        self._assert_unlisted("comfyui_version")

    def test_unverified_runtime_when_workflow_templates_version_unlisted(self) -> None:
        self._assert_unlisted("installed_templates_version")

    def test_unverified_runtime_when_required_workflow_templates_version_unlisted(self) -> None:
        self._assert_unlisted("required_templates_version")

    def test_unverified_runtime_when_frontend_version_unlisted(self) -> None:
        self._assert_unlisted("required_frontend_version")

    def test_workflow_drift_when_graph_mismatches_manifest(self) -> None:
        tampered = deepcopy(self.graph)
        tampered["105:6"]["inputs"]["unet_name"] = "evil_model.safetensors"
        result = run_async(
            self.provider_module.static_health(
                graph=tampered,
                manifest=self.manifest,
                client=self.client,
            )
        )
        self.assertEqual(result.state, "misconfigured")
        self.assertEqual(result.reason_code, "workflow_drift")
        self.assertFalse(result.checks["workflow_integrity"])

    def test_missing_node_when_required_class_absent(self) -> None:
        self.client.object_info_result = {}
        result = self._run_health()
        self.assertEqual(result.state, "incompatible")
        self.assertEqual(result.reason_code, "missing_node")
        self.assertFalse(result.checks["required_classes"])

    def test_incompatible_when_aspect_ratio_options_drift(self) -> None:
        self.client.object_info_result["ResolutionSelector"]["input"]["required"]["aspect_ratio"] = [
            "COMBO",
            {"default": "16:9 (Widescreen)", "options": ["16:9 (Widescreen)"]},
        ]
        result = self._run_health()
        self.assertEqual(result.state, "incompatible")
        self.assertEqual(result.reason_code, "incompatible_node_schema")
        self.assertFalse(result.checks["input_schema"])

    def test_legacy_aspect_ratio_wire_format_accepted(self) -> None:
        self.client.object_info_result["ResolutionSelector"]["input"]["required"]["aspect_ratio"] = [
            "16:9 (Widescreen)",
            [
                "21:9 (Ultrawide)",
                "16:9 (Widescreen)",
                "4:3 (Standard)",
                "1:1 (Square)",
                "3:4 (Portrait Standard)",
                "9:16 (Portrait Widescreen)",
            ],
        ]
        self.client.object_info_result["ResolutionSelector"]["input"]["required"]["megapixels"] = {
            "default": 1.0,
            "min": 0.1,
            "max": 16.0,
            "step": 0.1,
        }
        result = self._run_health()
        self.assertEqual(result.state, "ready_static")
        self.assertTrue(result.checks["input_schema"])

    def test_superset_live_aspect_options_are_ready(self) -> None:
        self.client.object_info_result["ResolutionSelector"]["input"]["required"]["aspect_ratio"] = [
            "COMBO",
            {
                "default": "1:1 (Square)",
                "options": [
                    "21:9 (Ultrawide)",
                    "16:9 (Widescreen)",
                    "4:3 (Standard)",
                    "1:1 (Square)",
                    "3:4 (Portrait Standard)",
                    "9:16 (Portrait Widescreen)",
                    "21:9 Cinemascope",
                    "9:21 (Tall)",
                ],
            },
        ]
        result = self._run_health()
        self.assertEqual(result.state, "ready_static")
        self.assertTrue(result.checks["input_schema"])

    def test_non_dict_system_stats_degrades_safely(self) -> None:
        self.client.system_stats_result = {"system": []}
        result = self._run_health()
        self.assertIn(result.state, ("unverified_runtime", "unreachable"))

    def test_missing_model_when_model_file_absent(self) -> None:
        self.client.models_results = {"diffusion_models": []}
        result = self._run_health()
        self.assertEqual(result.state, "misconfigured")
        self.assertEqual(result.reason_code, "missing_model")
        self.assertFalse(result.checks["required_models"])

    def test_queries_every_unique_required_class(self) -> None:
        result = self._run_health()
        self.assertEqual(result.state, "ready_static")
        queried = {call[1] for call in self.client.calls if call[0] == "object_info"}
        self.assertEqual(queried, set(self.manifest["required_classes"]))

    def test_never_calls_prompt_or_submit(self) -> None:
        self._run_health()
        prompt_calls = [call for call in self.client.calls if "prompt" in call[0].lower()]
        submit_calls = [call for call in self.client.calls if call[0] == "submit"]
        self.assertEqual(prompt_calls, [])
        self.assertEqual(submit_calls, [])

    def test_mid_check_client_error_degrades_to_unreachable(self) -> None:
        class FlakyClient(FakeComfyClient):
            async def object_info(self, class_type: str):
                self.calls.append(("object_info", class_type))
                raise self.provider.ComfyClientError("dropped", reason_code="unreachable")

        flaky = FlakyClient()
        flaky.provider = self.provider_module
        flaky.system_stats_result = self.client.system_stats_result
        flaky.features_result = self.client.features_result
        flaky.models_results = self._manifest_models_by_folder()
        result = run_async(
            self.provider_module.static_health(
                graph=deepcopy(self.graph),
                manifest=self.manifest,
                client=flaky,
            )
        )
        self.assertEqual(result.state, "unreachable")
        self.assertEqual(result.reason_code, "unreachable")
        self.assertTrue(result.checks["reachable"])
        self.assertFalse(result.checks["required_classes"])

    def test_mid_check_error_on_models_degrades_to_unreachable(self) -> None:
        class FlakyModels(FakeComfyClient):
            async def models(self, folder: str):
                self.calls.append(("models", folder))
                raise self.provider.ComfyClientError("gone", reason_code="unreachable")

        flaky = FlakyModels()
        flaky.provider = self.provider_module
        flaky.system_stats_result = self.client.system_stats_result
        flaky.features_result = self.client.features_result
        flaky.object_info_result = self.client.object_info_result
        result = run_async(
            self.provider_module.static_health(
                graph=deepcopy(self.graph),
                manifest=self.manifest,
                client=flaky,
            )
        )
        self.assertEqual(result.state, "unreachable")
        self.assertEqual(result.reason_code, "unreachable")
        self.assertTrue(result.checks["required_classes"])
        self.assertFalse(result.checks["required_models"])

    def test_malformed_resolution_selector_shapes_are_incompatible(self) -> None:
        malformed_inputs = [
            {"input": []},
            {"input": "garbage"},
            {"input": {"required": "garbage"}},
            {"input": {"required": [1, 2]}},
            {"input": {"required": {"aspect_ratio": ["COMBO", {"options": [["nested"]]}]}}},
            {"input": {"required": {"aspect_ratio": ["COMBO", {"options": [{"x": 1}]}]}}},
        ]
        for bad_schema in malformed_inputs:
            with self.subTest(schema=bad_schema):
                client = FakeComfyClient()
                client.system_stats_result = self.client.system_stats_result
                client.features_result = self.client.features_result
                client.object_info_result = self.client.object_info_result.copy()
                client.object_info_result["ResolutionSelector"] = bad_schema
                client.models_results = self._manifest_models_by_folder()
                result = run_async(
                    self.provider_module.static_health(
                        graph=deepcopy(self.graph),
                        manifest=self.manifest,
                        client=client,
                    )
                )
                self.assertEqual(result.state, "incompatible")
                self.assertEqual(result.reason_code, "incompatible_node_schema")
                self.assertFalse(result.checks["input_schema"])

    def test_megapixels_bounds_drift_is_incompatible(self) -> None:
        client = FakeComfyClient()
        client.system_stats_result = self.client.system_stats_result
        client.features_result = self.client.features_result
        client.object_info_result = self.client.object_info_result.copy()
        selector = client.object_info_result["ResolutionSelector"]
        selector["input"]["required"]["megapixels"] = {"default": 1.0, "min": 0.1}
        client.models_results = self._manifest_models_by_folder()
        result = run_async(
            self.provider_module.static_health(
                graph=deepcopy(self.graph),
                manifest=self.manifest,
                client=client,
            )
        )
        self.assertEqual(result.state, "incompatible")
        self.assertEqual(result.reason_code, "incompatible_node_schema")
        self.assertFalse(result.checks["input_schema"])


class LifecycleFakeClient:
    """ComfyUI client fake for lifecycle tests: records calls, returns fixtures."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, ...]] = []
        self.submit_bodies: list[dict] = []
        self.submit_result: dict = {"prompt_id": "comfy-p-1", "number": 1, "node_errors": []}
        self.submit_error: Exception | None = None
        self.history_result: dict = {}
        self.history_error: Exception | None = None
        self.queue_result: dict = {"queue_running": [], "queue_pending": []}
        self.recent_history_result: dict = {}
        self.cancel_error: Exception | None = None
        self.cancel_result: dict = {"cancelled": True}

    async def submit(self, prompt: dict, *, client_id=None, extra_data=None):
        self.calls.append(("submit",))
        self.submit_bodies.append(
            {"prompt": prompt, "client_id": client_id, "extra_data": extra_data}
        )
        if self.submit_error is not None:
            raise self.submit_error
        return self.submit_result

    async def history(self, prompt_id: str):
        self.calls.append(("history", prompt_id))
        if self.history_error is not None:
            raise self.history_error
        return self.history_result

    async def queue(self):
        self.calls.append(("queue",))
        return self.queue_result

    async def recent_history(self, max_items=None):
        self.calls.append(("recent_history", max_items))
        return self.recent_history_result

    async def cancel_prompt(self, prompt_id: str):
        self.calls.append(("cancel_prompt", prompt_id))
        if self.cancel_error is not None:
            raise self.cancel_error
        return self.cancel_result


class ComfyLifecycleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.package = _load_package()
        cls.provider_module = importlib.import_module(f"{_PACKAGE_NAME}.comfyui_provider")
        cls.job_store_module = importlib.import_module(f"{_PACKAGE_NAME}.job_store")
        workflows_dir = repository_root() / "workflows" / "minimax-h3-t2v"
        cls.manifest = _load_json(workflows_dir / "manifest.json")
        cls.graph = _load_json(workflows_dir / "workflow-api.json")
        cls.workflow_hash = cls.manifest["workflow"]["api_sha256"]

    @classmethod
    def tearDownClass(cls) -> None:
        for name in list(sys.modules):
            if name == _PACKAGE_NAME or name.startswith(f"{_PACKAGE_NAME}."):
                sys.modules.pop(name, None)

    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.job_store = self.job_store_module.JobStore(
            Path(self.temp_dir.name) / "jobs.sqlite3",
            clock=lambda: 1000.0,
        )
        self.addCleanup(self.job_store.close)
        self.client = LifecycleFakeClient()

    def _args(self, **overrides):
        args = {
            "prompt": "exact artist prompt",
            "duration_seconds": 5,
            "seed": 1,
            "aspect_ratio": "16:9 (Widescreen)",
            "megapixels": 1.0,
        }
        args.update(overrides)
        return args

    def _submit(self, args=None, client_request_id="cr-1", now=None):
        return run_async(
            self.provider_module.comfy_submit(
                job_store=self.job_store,
                client=self.client,
                manifest=self.manifest,
                graph=deepcopy(self.graph),
                args=args if args is not None else self._args(),
                client_request_id=client_request_id,
                workflow_hash=self.workflow_hash,
                now=now,
            )
        )

    def _poll(self, studio_job_id, now=None):
        return run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=studio_job_id,
                now=now,
            )
        )

    def _cancel(self, studio_job_id, now=None):
        return run_async(
            self.provider_module.comfy_cancel(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=studio_job_id,
                now=now,
            )
        )

    def test_h3_sampling_v2_compiles_controls_and_persists_requested_values(self) -> None:
        manifest = deepcopy(self.manifest)
        manifest["id"] = "minimax-h3-t2v-sampling-v2"
        manifest["sampling"] = {
            "steps": {"pointer": "/105:9/inputs/steps", "minimum": 1, "maximum": 100},
            "sampler_name": {"pointer": "/105:17/inputs/sampler_name", "enum": ["res_multistep", "euler"]},
            "scheduler": {"pointer": "/105:9/inputs/scheduler", "enum": ["simple", "beta"]},
            "megapixels": {"pointer": "/115/inputs/megapixels", "enum": [0.5, 1.0, 1.5, 2.0]},
        }
        # p13-vid VID-005: 1.5 is not an H3 size (one list, h3_megapixels): refused even when a manifest lists it.
        with self.assertRaisesRegex(ValueError, "megapixels_not_offered"):
            self.provider_module.compile_h3_sampling_request(graph=self.graph, manifest=manifest, args=self._args(steps=37, sampler_name="euler", scheduler="beta", megapixels=1.5))
        args = self._args(steps=37, sampler_name="euler", scheduler="beta", megapixels=0.5)
        result = self.provider_module.compile_h3_sampling_request(graph=self.graph, manifest=manifest, args=args)
        self.assertEqual(result["graph"]["105:9"]["inputs"]["steps"], 37)
        self.assertEqual(result["graph"]["105:17"]["inputs"]["sampler_name"], "euler")
        self.assertEqual(result["graph"]["105:9"]["inputs"]["scheduler"], "beta")
        self.assertEqual(result["graph"]["115"]["inputs"]["megapixels"], 0.5)
        self.assertEqual(result["requested"], {"steps": 37, "sampler_name": "euler", "scheduler": "beta", "megapixels": 0.5})
        permitted = {
            "/105:104/inputs/prompt", "/105:111/inputs/value", "/124/inputs/value",
            "/115/inputs/aspect_ratio", "/115/inputs/megapixels",
            "/105:9/inputs/steps", "/105:17/inputs/sampler_name", "/105:9/inputs/scheduler",
        }
        self.assertLessEqual(set(recursive_diff(self.graph, result["graph"])), permitted)
        record = run_async(self.provider_module.comfy_submit(
            job_store=self.job_store, client=self.client, manifest=manifest,
            graph=deepcopy(self.graph), args=args, client_request_id="cr-h3-v2",
            workflow_hash=self.workflow_hash, now=1000.0,
        ))
        self.assertEqual(self.client.submit_bodies[0]["prompt"]["105:9"]["inputs"]["steps"], 37)
        self.assertEqual(record.request["args"]["steps"], 37)

    def test_cancel_queued_deletes_only_exact_owned_prompt(self) -> None:
        record = self._submit(client_request_id="cr-cancel-queued")
        self.client.calls.clear()

        cancelled = self._cancel(record.studio_job_id, now=1010.0)

        self.assertEqual(cancelled.state, "cancelled")
        self.assertEqual(cancelled.reason_code, "cancelled")
        self.assertEqual(self.client.calls, [("cancel_prompt", "comfy-p-1")])

    def test_cancel_running_interrupts_only_exact_owned_prompt(self) -> None:
        record = self._submit(client_request_id="cr-cancel-running")
        self.job_store.transition(record.studio_job_id, "running", now=1005.0)
        self.client.calls.clear()

        cancelled = self._cancel(record.studio_job_id, now=1010.0)

        self.assertEqual(cancelled.state, "cancelled")
        self.assertEqual(self.client.calls, [("cancel_prompt", "comfy-p-1")])

    def test_concurrent_cancel_calls_provider_exactly_once(self) -> None:
        record = self._submit(client_request_id="cr-cancel-concurrent")

        class BlockingCancelClient:
            def __init__(self) -> None:
                self.calls: list[str] = []
                self.first_started = asyncio.Event()
                self.duplicate_started = asyncio.Event()
                self.release = asyncio.Event()

            async def cancel_prompt(self, prompt_id: str):
                self.calls.append(prompt_id)
                if len(self.calls) == 1:
                    self.first_started.set()
                    await self.release.wait()
                else:
                    self.duplicate_started.set()
                return {"cancelled": True}

        async def scenario():
            client = BlockingCancelClient()
            first = asyncio.create_task(
                self.provider_module.comfy_cancel(
                    job_store=self.job_store,
                    client=client,
                    studio_job_id=record.studio_job_id,
                    now=1010.0,
                )
            )
            await client.first_started.wait()
            second = asyncio.create_task(
                self.provider_module.comfy_cancel(
                    job_store=self.job_store,
                    client=client,
                    studio_job_id=record.studio_job_id,
                    now=1011.0,
                )
            )
            duplicate_reached_provider = False
            try:
                await asyncio.sleep(0)
                await asyncio.sleep(0)
                duplicate_reached_provider = client.duplicate_started.is_set()
            finally:
                client.release.set()
            results = await asyncio.gather(first, second, return_exceptions=True)
            return client.calls, duplicate_reached_provider, results

        calls, duplicate_reached_provider, results = run_async(scenario())
        self.assertFalse(duplicate_reached_provider)
        self.assertEqual(calls, ["comfy-p-1"])
        self.assertEqual(sum(getattr(result, "state", None) == "cancelled" for result in results), 1)
        self.assertEqual(
            sum(isinstance(result, self.job_store_module.InvalidRequestError) for result in results),
            1,
        )
        self.assertEqual(self.job_store.get_job(record.studio_job_id).state, "cancelled")
        self.assertEqual(self.provider_module._CANCEL_LOCKS, {})

    def test_cancel_client_failure_leaves_ledger_nonterminal(self) -> None:
        record = self._submit(client_request_id="cr-cancel-error")
        self.client.calls.clear()
        self.client.cancel_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )

        with self.assertRaises(self.provider_module.ComfyClientError):
            self._cancel(record.studio_job_id, now=1010.0)

        persisted = self.job_store.get_job(record.studio_job_id)
        self.assertEqual(persisted.state, "queued")
        self.assertEqual(self.client.calls, [("cancel_prompt", "comfy-p-1")])
        self.assertEqual(self.provider_module._CANCEL_LOCKS, {})

    def test_cancel_provider_noop_leaves_ledger_nonterminal(self) -> None:
        record = self._submit(client_request_id="cr-cancel-noop")
        self.client.calls.clear()

        for response in ({"cancelled": False}, {}, {"cancelled": 1}):
            with self.subTest(response=response):
                self.client.cancel_result = response
                with self.assertRaises(self.job_store_module.InvalidRequestError):
                    self._cancel(record.studio_job_id, now=1010.0)
                self.assertEqual(self.job_store.get_job(record.studio_job_id).state, "queued")

        self.assertEqual(
            self.client.calls,
            [("cancel_prompt", "comfy-p-1")] * 3,
        )

    def test_cancel_rejects_terminal_submitting_foreign_and_missing_identity_without_client_call(self) -> None:
        from types import SimpleNamespace

        cases = (
            SimpleNamespace(provider_id="comfyui-local", state="ready", provider_job_id="comfy-p-ready"),
            SimpleNamespace(provider_id="comfyui-local", state="submitting", provider_job_id=None),
            SimpleNamespace(provider_id="foreign-provider", state="queued", provider_job_id="foreign-prompt"),
            SimpleNamespace(provider_id="comfyui-local", state="queued", provider_job_id=None),
        )

        class GuardStore:
            def __init__(self, record):
                self.record = record
                self.transitions = []

            def get_job(self, studio_job_id):
                return self.record

            def transition(self, *args, **kwargs):
                self.transitions.append((args, kwargs))
                raise AssertionError("guarded cancellation must not mutate the ledger")

        for record in cases:
            with self.subTest(provider_id=record.provider_id, state=record.state):
                store = GuardStore(record)
                self.client.calls.clear()
                with self.assertRaises(self.job_store_module.InvalidRequestError):
                    run_async(
                        self.provider_module.comfy_cancel(
                            job_store=store,
                            client=self.client,
                            studio_job_id="studio:guarded",
                        )
                    )
                self.assertEqual(self.client.calls, [])
                self.assertEqual(store.transitions, [])

    def test_ready_without_identity_backfills_from_history(self) -> None:
        # A ready job that lacks its output identity (e.g. it became ready
        # before publication wiring) must recover: with a manifest available,
        # the poll backfills the identity from Comfy history.
        store = self.job_store
        record = self._submit(client_request_id="cr-backfill")
        store.transition(record.studio_job_id, "ready", now=1000.0)
        # Fake client history returns a completed entry with an output at
        # the manifest's declared node (node 92 -> video key).
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "out.mp4", "subfolder": "video", "type": "output"}
                        ]
                    }
                }
            }
        }
        result = run_async(
            self.provider_module.comfy_poll(
                job_store=store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(result.state, "ready")
        self.assertIsNotNone(result.provider_output_identity_json)
        identity = json.loads(result.provider_output_identity_json)
        self.assertEqual(identity["filename"], "out.mp4")

    def test_ready_without_identity_fails_closed_when_backfill_output_is_missing(self) -> None:
        record = self._submit(client_request_id="cr-backfill-missing")
        self.job_store.transition(record.studio_job_id, "ready", now=1000.0)
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {},
                "status": {"status_str": "success", "completed": True},
            }
        }
        result = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(result.state, "failed")
        self.assertEqual(result.reason_code, "output_missing")
        self.assertIsNone(result.provider_output_identity_json)

    def test_ready_without_identity_fails_closed_when_backfill_output_is_ambiguous(self) -> None:
        record = self._submit(client_request_id="cr-backfill-ambiguous")
        self.job_store.transition(record.studio_job_id, "ready", now=1000.0)
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "one.mp4", "subfolder": "video", "type": "output"},
                            {"filename": "two.mp4", "subfolder": "video", "type": "output"},
                        ]
                    }
                },
                "status": {"status_str": "success", "completed": True},
            }
        }
        result = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(result.state, "failed")
        self.assertEqual(result.reason_code, "output_invalid")
        self.assertIsNone(result.provider_output_identity_json)

    def test_ready_without_identity_fails_closed_when_backfill_output_traverses(self) -> None:
        record = self._submit(client_request_id="cr-backfill-traversal")
        self.job_store.transition(record.studio_job_id, "ready", now=1000.0)
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "../escape.mp4", "subfolder": "video", "type": "output"}
                        ]
                    }
                },
                "status": {"status_str": "success", "completed": True},
            }
        }
        result = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(result.state, "failed")
        self.assertEqual(result.reason_code, "output_invalid")
        self.assertIsNone(result.provider_output_identity_json)

    def test_ready_without_identity_keeps_retryable_state_on_history_network_error(self) -> None:
        record = self._submit(client_request_id="cr-backfill-network")
        ready = self.job_store.transition(record.studio_job_id, "ready", now=1000.0)
        self.client.history_error = self.provider_module.ComfyClientError(
            "private network detail",
            reason_code="unreachable",
        )
        result = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(result, ready)
        self.assertEqual(result.state, "ready")
        self.assertIsNone(result.reason_code)
        self.assertIsNone(result.provider_output_identity_json)

    def test_accepted_submit_returns_studio_id_and_submits_once(self) -> None:
        record = self._submit()
        self.assertTrue(record.studio_job_id.startswith("studio:"))
        self.assertEqual(record.provider_id, "comfyui-local")
        self.assertEqual(record.target_id, self.manifest["id"])
        self.assertEqual(record.provider_job_id, "comfy-p-1")
        self.assertEqual(record.state, "queued")
        self.assertEqual(len(self.client.submit_bodies), 1)
        body = self.client.submit_bodies[0]
        self.assertIn("prompt", body)
        self.assertEqual(body["extra_data"]["studio"]["studio_job_id"], record.studio_job_id)
        self.assertEqual(body["extra_data"]["studio"]["client_request_id"], "cr-1")
        self.assertEqual(body["extra_data"]["studio"]["target_id"], self.manifest["id"])
        self.assertEqual(body["extra_data"]["studio"]["workflow_hash"], self.workflow_hash)

    def test_exact_idempotent_retry_returns_existing_row_without_resubmit(self) -> None:
        first = self._submit()
        second = self._submit()
        self.assertEqual(second.studio_job_id, first.studio_job_id)
        self.assertEqual(second.provider_job_id, "comfy-p-1")
        self.assertEqual(len(self.client.submit_bodies), 1)

    def test_same_client_id_different_body_rejected(self) -> None:
        self._submit()
        with self.assertRaises(ValueError):
            self._submit(args=self._args(prompt="different prompt"))

    def test_lost_response_correlation_by_queue_extra_data(self) -> None:
        self.client.submit_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )
        first = self._submit()
        self.assertIsNone(first.provider_job_id)
        self.assertEqual(first.state, "submitting")
        self.assertEqual(len(self.client.submit_bodies), 1)
        # The /prompt actually landed; correlation recovers the ID from the queue.
        self.client.submit_error = None
        self.client.queue_result = {
            "queue_running": [
                (
                    1,
                    "comfy-p-recovered",
                    {"1": {"class_type": "SaveVideo"}},
                    {"studio": {"client_request_id": "cr-1"}},
                    ["4"],
                )
            ],
            "queue_pending": [],
        }
        second = self._submit()
        self.assertEqual(second.studio_job_id, first.studio_job_id)
        self.assertEqual(second.provider_job_id, "comfy-p-recovered")
        self.assertEqual(len(self.client.submit_bodies), 1)

    def test_lost_response_correlation_by_recent_history(self) -> None:
        self.client.submit_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )
        first = self._submit()
        self.assertIsNone(first.provider_job_id)
        self.client.submit_error = None
        self.client.recent_history_result = {
            "comfy-p-history": {
                "prompt": (
                    2,
                    "comfy-p-history",
                    {"1": {"class_type": "SaveVideo"}},
                    {"studio": {"client_request_id": "cr-1"}},
                    ["4"],
                ),
                "outputs": {},
                "status": {"status_str": "success", "completed": True},
            }
        }
        second = self._submit()
        self.assertEqual(second.provider_job_id, "comfy-p-history")
        self.assertEqual(len(self.client.submit_bodies), 1)

    def test_uncorrelated_lost_response_never_resubmits(self) -> None:
        self.client.submit_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )
        first = self._submit()
        self.client.submit_error = None
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.recent_history_result = {}
        second = self._submit()
        self.assertEqual(second.studio_job_id, first.studio_job_id)
        self.assertEqual(second.state, "failed")
        self.assertEqual(second.reason_code, "submission_unknown")
        self.assertEqual(len(self.client.submit_bodies), 1)

    def test_concurrent_same_client_duplicate_waits_for_in_flight_submit(self) -> None:
        # Caller A's /prompt is still in flight when caller B retries the same
        # client_request_id.  B must NOT mark the shared row submission_unknown
        # (that would leave a live Comfy job durably failed); it returns the
        # existing row so A can complete normally.
        import asyncio

        gate = asyncio.Event()
        original_submit = self.client.submit

        async def gated_submit(prompt, *, client_id=None, extra_data=None):
            await gate.wait()
            return await original_submit(prompt, client_id=client_id, extra_data=extra_data)

        self.client.submit = gated_submit

        async def scenario():
            a_task = asyncio.create_task(
                self.provider_module.comfy_submit(
                    job_store=self.job_store,
                    client=self.client,
                    manifest=self.manifest,
                    graph=deepcopy(self.graph),
                    args=self._args(),
                    client_request_id="cr-1",
                    workflow_hash=self.workflow_hash,
                )
            )
            await asyncio.sleep(0)  # let A reach the /prompt gate
            self.client.queue_result = {"queue_running": [], "queue_pending": []}
            self.client.recent_history_result = {}
            # B retries within the just-accepted grace window: returns the
            # existing row and never sends a second /prompt.
            second = await self.provider_module.comfy_submit(
                job_store=self.job_store,
                client=self.client,
                manifest=self.manifest,
                graph=deepcopy(self.graph),
                args=self._args(),
                client_request_id="cr-1",
                workflow_hash=self.workflow_hash,
                now=1005.0,
            )
            self.assertEqual(second.state, "submitting")
            self.assertIsNone(second.provider_job_id)
            self.assertEqual(len(self.client.submit_bodies), 0)
            # A's in-flight /prompt finally lands: the row completes normally.
            gate.set()
            first = await a_task
            self.assertEqual(first.studio_job_id, second.studio_job_id)
            self.assertEqual(first.state, "queued")
            self.assertEqual(first.provider_job_id, "comfy-p-1")
            self.assertEqual(len(self.client.submit_bodies), 1)
            return first, second

        first, second = asyncio.run(scenario())
        self.assertEqual(first.studio_job_id, second.studio_job_id)

    def test_uncorrelated_retry_after_grace_marks_submission_unknown(self) -> None:
        self.client.submit_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )
        first = self._submit()
        self.assertIsNone(first.provider_job_id)
        self.client.submit_error = None
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.recent_history_result = {}
        # Retry long after acceptance: no in-flight submit can be pending, so
        # the uncorrelatable response is terminal submission_unknown.
        second = self._submit(now=1100.0)
        self.assertEqual(second.studio_job_id, first.studio_job_id)
        self.assertEqual(second.state, "failed")
        self.assertEqual(second.reason_code, "submission_unknown")
        self.assertEqual(len(self.client.submit_bodies), 1)

    def test_concurrent_admission_second_active_job_rejected(self) -> None:
        self._submit(client_request_id="cr-1")
        with self.assertRaises(self.job_store_module.ProviderBusyError):
            self._submit(client_request_id="cr-2")

    def test_node_errors_rejected_even_with_prompt_id(self) -> None:
        self.client.submit_result = {
            "prompt_id": "comfy-p-1",
            "number": 1,
            "node_errors": {"1": ["Required input missing"]},
        }
        record = self._submit()
        self.assertEqual(record.state, "failed")
        self.assertEqual(record.reason_code, "invalid_request")
        self.assertIsNone(record.provider_job_id)

    def test_poll_missing_id_returns_row_without_comfy_call(self) -> None:
        record = self._submit()
        self.assertIsNotNone(record.provider_job_id)
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.studio_job_id, record.studio_job_id)

    def test_poll_pending_maps_queued(self) -> None:
        record = self._submit()
        self.client.queue_result = {
            "queue_running": [],
            "queue_pending": [(1, "comfy-p-1", {}, {"studio": {"client_request_id": "cr-1"}}, [])],
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "queued")

    def test_poll_running_maps_running(self) -> None:
        record = self._submit()
        self.client.queue_result = {
            "queue_running": [(1, "comfy-p-1", {}, {"studio": {"client_request_id": "cr-1"}}, [])],
            "queue_pending": [],
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "running")

    def test_poll_history_success_maps_ready(self) -> None:
        record = self._submit()
        self.client.history_result = {
            "comfy-p-1": {
                "prompt": (1, "comfy-p-1", {}, {"studio": {}}, []),
                "outputs": {},
                "status": {"status_str": "success", "completed": True},
            }
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "ready")

    def test_poll_history_success_with_manifest_fails_closed_on_missing_output(self) -> None:
        record = self._submit(client_request_id="cr-output-missing")
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {},
                "status": {"status_str": "success", "completed": True},
            }
        }
        polled = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(polled.state, "failed")
        self.assertEqual(polled.reason_code, "output_missing")
        self.assertIsNone(polled.provider_output_identity_json)

    def test_poll_history_success_with_manifest_fails_closed_on_ambiguous_output(self) -> None:
        record = self._submit(client_request_id="cr-output-ambiguous")
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "one.mp4", "subfolder": "video", "type": "output"},
                            {"filename": "two.mp4", "subfolder": "video", "type": "output"},
                        ]
                    }
                },
                "status": {"status_str": "success", "completed": True},
            }
        }
        polled = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(polled.state, "failed")
        self.assertEqual(polled.reason_code, "output_invalid")
        self.assertIsNone(polled.provider_output_identity_json)

    def test_poll_history_success_with_manifest_fails_closed_on_traversal_output(self) -> None:
        record = self._submit(client_request_id="cr-output-traversal")
        self.client.history_result = {
            record.provider_job_id: {
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "../escape.mp4", "subfolder": "video", "type": "output"}
                        ]
                    }
                },
                "status": {"status_str": "success", "completed": True},
            }
        }
        polled = run_async(
            self.provider_module.comfy_poll(
                job_store=self.job_store,
                client=self.client,
                studio_job_id=record.studio_job_id,
                manifest=self.manifest,
            )
        )
        self.assertEqual(polled.state, "failed")
        self.assertEqual(polled.reason_code, "output_invalid")
        self.assertIsNone(polled.provider_output_identity_json)

    def test_poll_completed_plus_error_checks_error_first(self) -> None:
        record = self._submit()
        self.client.history_result = {
            "comfy-p-1": {
                "prompt": (1, "comfy-p-1", {}, {"studio": {}}, []),
                "outputs": {},
                "status": {"status_str": "error", "completed": True},
            }
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "failed")
        self.assertEqual(polled.reason_code, "execution_failed")

    def test_poll_interrupted_maps_cancelled(self) -> None:
        record = self._submit()
        self.client.history_result = {
            "comfy-p-1": {
                "prompt": (1, "comfy-p-1", {}, {"studio": {}}, []),
                "outputs": {},
                "status": {"status_str": "interrupted", "completed": True},
            }
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "cancelled")

    def test_poll_unrelated_history_and_queue_ignored(self) -> None:
        record = self._submit()
        self.client.history_result = {
            "someone-else": {
                "prompt": (9, "someone-else", {}, {"studio": {}}, []),
                "outputs": {},
                "status": {"status_str": "success", "completed": True},
            }
        }
        self.client.queue_result = {
            "queue_running": [(8, "someone-else", {}, {"studio": {}}, [])],
            "queue_pending": [(7, "other-pending", {}, {"studio": {}}, [])],
        }
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "queued")

    def test_poll_absent_grace_then_job_lost(self) -> None:
        record = self._submit()
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.history_result = {}
        self.provider_module._ABSENCE_TRACKER.clear()
        t0 = 1000.0
        first = self._poll(record.studio_job_id, now=t0)
        self.assertEqual(first.state, "queued")
        second = self._poll(record.studio_job_id, now=t0 + 25)
        self.assertEqual(second.state, "queued")
        third = self._poll(record.studio_job_id, now=t0 + 65)
        self.assertEqual(third.state, "failed")
        self.assertEqual(third.reason_code, "job_lost")

    def test_poll_abandoned_lost_response_row_never_wedges_provider(self) -> None:
        # The /prompt response was lost and the client never retries; the row
        # has no provider_job_id.  Polling must apply the absence grace and
        # terminalize submission_unknown instead of staying 'submitting'
        # forever (which would block all future Comfy submissions via the
        # one-active partial index).
        self.client.submit_error = self.provider_module.ComfyClientError(
            "connection dropped", reason_code="unreachable"
        )
        record = self._submit()
        self.assertIsNone(record.provider_job_id)
        self.assertEqual(record.state, "submitting")
        self.client.submit_error = None
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.history_result = {}
        self.provider_module._ABSENCE_TRACKER.clear()
        t0 = 1000.0
        first = self._poll(record.studio_job_id, now=t0)
        self.assertEqual(first.state, "submitting")
        second = self._poll(record.studio_job_id, now=t0 + 25)
        self.assertEqual(second.state, "submitting")
        third = self._poll(record.studio_job_id, now=t0 + 65)
        self.assertEqual(third.state, "failed")
        self.assertEqual(third.reason_code, "submission_unknown")

    def test_poll_absence_under_span_stays_nonterminal(self) -> None:
        record = self._submit()
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.history_result = {}
        self.provider_module._ABSENCE_TRACKER.clear()
        t0 = 1000.0
        # Job was created at 1000; the first absence poll starts after the
        # 60s just-accepted window, so the 60s grace applies and a 30s span
        # must not kill the job.
        self._poll(record.studio_job_id, now=t0 + 60)
        self._poll(record.studio_job_id, now=t0 + 70)
        self._poll(record.studio_job_id, now=t0 + 80)
        polled = self._poll(record.studio_job_id, now=t0 + 90)
        self.assertEqual(polled.state, "queued")

    def test_poll_nonterminal_history_falls_through_to_queue(self) -> None:
        record = self._submit()
        # A history entry with a nonterminal status (e.g. still executing)
        # must not bypass queue membership and count as absence.
        self.client.history_result = {
            "comfy-p-1": {
                "prompt": (1, "comfy-p-1", {}, {"studio": {}}, []),
                "outputs": {},
                "status": {"status_str": "executing", "completed": False},
            }
        }
        self.client.queue_result = {
            "queue_running": [(1, "comfy-p-1", {}, {"studio": {}}, [])],
            "queue_pending": [],
        }
        self.provider_module._ABSENCE_TRACKER.clear()
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "running")
        self.assertEqual(self.provider_module._ABSENCE_TRACKER.get(record.studio_job_id), None)

    def test_terminal_row_short_circuits_without_comfy(self) -> None:
        record = self._submit()
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.history_result = {}
        self.client.submit_error = self.provider_module.ComfyClientError(
            "down", reason_code="unreachable"
        )
        self.job_store.transition(record.studio_job_id, "ready")
        calls_before = len(self.client.calls)
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "ready")
        self.assertEqual(len(self.client.calls), calls_before)

    def test_published_terminal_returns_stored_result(self) -> None:
        record = self._submit()
        self.job_store.transition(record.studio_job_id, "ready")
        self.client.queue_result = {"queue_running": [], "queue_pending": []}
        self.client.history_result = {}
        calls_before = len(self.client.calls)
        polled = self._poll(record.studio_job_id)
        self.assertEqual(polled.state, "ready")
        self.assertEqual(len(self.client.calls), calls_before)


class ProjectScopeTests(unittest.TestCase):
    """Contract-4 provider tests: the adapter is pure and scope-free."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.package = _load_package()
        cls.provider_module = importlib.import_module(f"{_PACKAGE_NAME}.comfyui_provider")
        workflows_dir = repository_root() / "workflows" / "minimax-h3-t2v"
        cls.manifest = _load_json(workflows_dir / "manifest.json")
        cls.graph = _load_json(workflows_dir / "workflow-api.json")

    @classmethod
    def tearDownClass(cls) -> None:
        for name in list(sys.modules):
            if name == _PACKAGE_NAME or name.startswith(f"{_PACKAGE_NAME}."):
                sys.modules.pop(name, None)

    def test_v4_submit_is_provider_pure_and_binds_only_opaque_provider_id(self) -> None:
        client = LifecycleFakeClient()
        result = run_async(
            self.provider_module.comfy_submit_v4(
                client=client,
                manifest=self.manifest,
                graph=deepcopy(self.graph),
                args={
                    "prompt": "exact prompt",
                    "duration_seconds": 5,
                    "seed": 1,
                    "aspect_ratio": "16:9 (Widescreen)",
                    "megapixels": 1.0,
                },
                studio_job_id="studio_scope",
                client_request_id="client_scope",
                workflow_hash=self.manifest["workflow"]["api_sha256"],
            )
        )
        self.assertEqual(result.kind, "accepted")
        self.assertEqual(result.provider_job_id, "comfy-p-1")
        self.assertIsNone(result.reason_code)
        self.assertEqual(len(client.submit_bodies), 1)
        self.assertEqual(
            client.submit_bodies[0]["extra_data"]["studio"],
            {
                "studio_job_id": "studio_scope",
                "client_request_id": "client_scope",
                "target_id": self.manifest["id"],
                "workflow_hash": self.manifest["workflow"]["api_sha256"],
            },
        )

    def test_v4_ready_poll_returns_manifest_descriptor_without_ledger_or_path(self) -> None:
        client = LifecycleFakeClient()
        client.history_result = {
            "comfy-p-1": {
                "status": {"status_str": "success", "completed": True},
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "out.mp4", "subfolder": "video", "type": "output"}
                        ]
                    }
                },
            }
        }
        result = run_async(
            self.provider_module.comfy_poll_v4(
                client=client,
                provider_job_id="comfy-p-1",
                manifest=self.manifest,
            )
        )
        self.assertEqual(result.kind, "ready")
        self.assertEqual(result.status, "ready")
        self.assertEqual(
            result.output_identity,
            {"filename": "out.mp4", "subfolder": "video", "type": "output"},
        )
        self.assertFalse(hasattr(result, "studio_job_id"))


    def test_v4_ready_poll_does_not_reach_contract3_output_parser(self) -> None:
        client = LifecycleFakeClient()
        client.history_result = {
            "comfy-p-1": {
                "status": {"status_str": "success", "completed": True},
                "outputs": {
                    "92": {
                        "videos": [
                            {"filename": "out.mp4", "subfolder": "video", "type": "output"}
                        ]
                    }
                },
            }
        }
        with mock.patch(
            f"{_PACKAGE_NAME}.publishing.require_unique_output",
            side_effect=AssertionError("Contract-3 output parser reached"),
        ):
            result = run_async(
                self.provider_module.comfy_poll_v4(
                    client=client,
                    provider_job_id="comfy-p-1",
                    manifest=self.manifest,
                )
            )
        self.assertEqual(result.kind, "ready")
        self.assertEqual(
            result.output_identity,
            {"filename": "out.mp4", "subfolder": "video", "type": "output"},
        )

    def test_v4_stream_converts_view_result_to_download_digest(self) -> None:
        comfy_client_module = importlib.import_module(f"{_PACKAGE_NAME}.comfyui_client")
        bounded_module = importlib.import_module(f"{_PACKAGE_NAME}.bounded_download")
        calls = []

        class StreamClient:
            async def stream_view_to_sink(self, output_ref, *, sink, min_bytes, max_bytes):
                calls.append((output_ref, sink, min_bytes, max_bytes))
                return comfy_client_module.ViewStreamResult("a" * 64, 65536)

        sentinel_sink = object()
        result = run_async(
            self.provider_module.comfy_stream_output_v4(
                client=StreamClient(),
                output_identity={"filename": "out.mp4", "subfolder": "video", "type": "output"},
                sink=sentinel_sink,
            )
        )
        self.assertIsInstance(result, bounded_module.DownloadDigest)
        self.assertEqual(result.sha256, "a" * 64)
        self.assertEqual(result.bytes_written, 65536)
        self.assertEqual(
            calls,
            [
                ({"filename": "out.mp4", "subfolder": "video", "type": "output"}, sentinel_sink, 65536, 1 << 30),
            ],
        )

    def test_v4_stream_rejects_extra_descriptor_keys_before_client(self) -> None:
        class StreamClient:
            async def stream_view_to_sink(self, *args, **kwargs):
                raise AssertionError("invalid descriptors must not reach the client")

        with self.assertRaises(ValueError):
            run_async(
                self.provider_module.comfy_stream_output_v4(
                    client=StreamClient(),
                    output_identity={
                        "filename": "out.mp4",
                        "subfolder": "video",
                        "type": "output",
                        "path": "C:\private\out.mp4",
                    },
                    sink=object(),
                )
            )

if __name__ == "__main__":
    unittest.main(verbosity=2)
