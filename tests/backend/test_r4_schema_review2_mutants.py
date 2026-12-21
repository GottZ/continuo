"""Each reader and guard of the schema review on its own, so that removing one fails a test, through the health route
where the route shows it, else on its layer (X01, X04, X07, X10, X13, X15, X19, X27, X37, X38; X33, X34 and X44 are
killed by the compile-derived controls test and the loopback capture test; X43 lost its check when the circular fixture
test went and is killed here)."""
from __future__ import annotations

import asyncio
import sys
from unittest import mock

from tests.backend.test_r4_schema_rule import FIX48, V048, Client, _Route, load

I2V = "MiniMaxH3ImageToVideo"


def _deep_dynamic(levels):
    spec = ["INT", {}]
    for level in range(levels):
        spec = ["COMFY_DYNAMICCOMBO_V3", {"options": [{"key": f"k{level}", "inputs": {"required": {"c": spec}}}]}]
    return spec


def _section_of(info, cls, name):
    for part in ("required", "optional"):
        if name in (info[cls]["input"].get(part) or {}):
            return part
    raise KeyError(name)


class ReviewTwoMutantTests(_Route):
    def counted(self, target, info):
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=Client(info, V048)) as made:
            answer = asyncio.run(self.api.generation_health(
                self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id=target)))
        return answer, made.call_count

    def refused(self, answer, detail, change="unknown_change"):
        self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                         ("incompatible", "incompatible_node_schema", detail), answer)
        self.assertEqual([n["change"] for n in answer["schema_differences"] if n["verdict"] == "refused"], [change], answer)

    def new_input(self, spec):
        info = load(FIX48)
        info[I2V]["input"].setdefault("optional", {})["zz_new"] = spec
        return info

    def test_x01_a_new_input_nested_deeper_than_the_reader_goes_is_refused(self):
        self.refused(self.health("minimax-h3-t2v", self.new_input(_deep_dynamic(12)), V048), f"{I2V}.zz_new")

    def test_x04_an_empty_type_name_is_refused(self):
        self.refused(self.health("minimax-h3-t2v", self.new_input(["", {}]), V048), f"{I2V}.zz_new")

    def test_x07_an_autogrow_min_that_is_no_number_is_refused_at_its_input(self):
        spec = ["COMFY_AUTOGROW_V3", {"template": {"input": {"required": {"v": ["INT", {}]}}, "prefix": "v", "min": "1", "max": 3}}]
        self.refused(self.health("minimax-h3-t2v", self.new_input(spec), V048), f"{I2V}.zz_new")

    def test_x10_a_dynamic_option_without_its_key_is_refused(self):
        spec = ["COMFY_DYNAMICCOMBO_V3", {"options": [{"inputs": {}}]}]
        self.refused(self.health("minimax-h3-t2v", self.new_input(spec), V048), f"{I2V}.zz_new")

    def test_x13_unreadable_output_containers_are_unknown_not_an_output_change(self):
        for cls, key, value in (("KSamplerSelect", "output", "SAMPLER"), ("VAEDecode", "output_name", 5),
                                ("VAEDecode", "output_is_list", {"a": 1})):
            with self.subTest(cls=cls, key=key):
                info = load(FIX48)
                info[cls][key] = value
                self.refused(self.health("minimax-h3-t2v", info, V048), cls)

    def test_x15_a_bound_python_cannot_compare_refuses_its_target_and_asks_no_other_engine(self):
        """INT max 10**400 on an input the graph sets: the fingerprint layer's per-class guard turns the error into this
        target's unknown_change (without it the route read the engine as unreachable and asked 127.0.0.1:8188/8000)."""
        clean, clean_calls = self.counted("minimax-h3-t2v", load(FIX48))
        info = load(FIX48)
        part = _section_of(info, I2V, "length")
        info[I2V]["input"][part]["length"] = ["INT", {"default": 121, "min": 1, "max": 10 ** 400}]
        answer, calls = self.counted("minimax-h3-t2v", info)
        self.refused(answer, I2V)
        self.assertEqual(calls, clean_calls, "no other engine is asked")
        self.assertEqual(clean["state"], "ready_static", clean)

    def test_x19_the_review_layer_refuses_an_unreadable_class_on_its_own(self):
        policy = self.api._comfy_provider_module.runtime_policy
        profile, graph = self.api._comfy_assets("minimax-h3-t2v")
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        fingerprint = policy.effective_fingerprint(manifest, graph)
        info = load(FIX48)
        infos = {name: info[name] for name in manifest["required_classes"]}
        self.assertIsNone(policy._review(fingerprint, infos, graph, [], []))
        infos[I2V] = {**infos[I2V], "output": "LATENT"}  # readable inputs, an output block it cannot read
        self.assertEqual(policy._review(fingerprint, infos, graph, [], []), (I2V, None, "unknown_change"))

    def test_x27_a_legacy_numeric_spec_keeps_its_default(self):
        """An unset FLOAT served in the legacy bare form with the same default reads ready (its default is compared)."""
        info = load(FIX48)
        part = _section_of(info, "H3V2VInit", "audio_strength")
        was = info["H3V2VInit"]["input"][part]["audio_strength"][1]
        info["H3V2VInit"]["input"][part]["audio_strength"] = {key: was[key] for key in ("min", "max", "default") if key in was}
        answer = self.health("lbh-video-upscale-v1", info, V048)
        self.assertEqual(answer["state"], "ready_static", answer)
        changed = dict(info["H3V2VInit"]["input"][part]["audio_strength"], default=0.25)
        info["H3V2VInit"]["input"][part]["audio_strength"] = changed
        self.refused(self.health("lbh-video-upscale-v1", info, V048), "H3V2VInit.audio_strength", "default_changed")


class CaptureFixtureTests(_Route):
    def test_x43_the_fixture_step_cuts_the_artists_file_lists(self):
        import importlib.util
        import json
        import tempfile
        from pathlib import Path
        from tests.backend.test_r4_schema_rule import ROOT
        spec = importlib.util.spec_from_file_location("r4_capture_x43", ROOT / "scripts" / "object-info-capture.py")
        script = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(script)
        recorded = load(FIX48)["LoadImage"]
        served = json.loads(json.dumps(recorded))
        image = served["input"]["required"]["image"]
        listed = image[0] if isinstance(image[0], list) else image[1]["options"]
        listed.append("private_photo_of_the_artist.png")
        with tempfile.TemporaryDirectory() as folder:
            raw, out = Path(folder) / "raw", Path(folder) / "out"
            (raw / "object_info").mkdir(parents=True)
            out.mkdir()
            (raw / "object_info" / "LoadImage.json").write_text(json.dumps({"LoadImage": served}), encoding="utf-8")
            (raw / "system_stats.json").write_text(json.dumps({"system": {"comfyui_version": "0.48.0"}}), encoding="utf-8")
            script.fixture(raw, "0.48.0", out)
            built = json.loads((out / "object_info_pinned_0.48.0.json").read_text(encoding="utf-8"))
            manifest = json.loads((out / "object_info_pinned_0.48.0.manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(built, {"LoadImage": recorded})
        self.assertEqual(manifest["trimmed_inputs"], ["LoadImage.image"])


class ContractTests(_Route):
    def contract(self):
        return sys.modules[self.api._comfy_provider_module.StaticHealth.__module__]

    def test_x37_controls_unchecked_is_bounded(self):
        item = {"node": "ManualSigmas", "fact": "ManualSigmas is added by the controls sigmas."}
        self.assertEqual(len(self.contract()._controls_unchecked([item] * 64)), 64)
        with self.assertRaises(ValueError):
            self.contract()._controls_unchecked([item] * 65)

    def test_x38_an_unchecked_fact_is_about_its_node(self):
        with self.assertRaises(ValueError):
            self.contract()._controls_unchecked([{"node": "ManualSigmas", "fact": "SplitSigmas is added by the controls sigmas."}])
