"""Exact node-schema compatibility rule.

A difference between the pinned node schema and the live ComfyUI is harmless only
when the graph Continuo sends still means the same and ComfyUI accepts it.  The
cases run through POST /generation/health (the route behind continuo_target_health)
against BOTH recorded answers: ComfyUI 0.41.0 (the pin capture) and ComfyUI 0.48.0
(object_info_pinned_0.48.0.json), each unchanged and mutated.

Facts the rule rests on (ComfyUI source, execution.validate_inputs): a required
input the prompt does not carry is ``required_input_missing`` (the prompt is
rejected, no default is applied); a linked input takes the type at the linked
output index of the source node (``return_type_mismatch``).  Autogrow members are
required for the first ``min`` names only while the template slot is required
(comfy_api/latest/_io.py, Autogrow._expand_schema_for_dynamic).
"""

from __future__ import annotations

import asyncio
import copy
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.helpers import load_repository_plugin_api, repository_root

ROOT = repository_root()
GEN = ROOT / "backend" / "film-suite" / "dashboard" / "generation"
WORKFLOWS = ROOT / "workflows"
H3 = ROOT / "tests" / "backend" / "fixtures" / "h3"
VSR = ROOT / "tests" / "backend" / "fixtures" / "vsr"
FIX41 = H3 / "object_info_pinned_0.41.0.json"
FIX48 = H3 / "object_info_pinned_0.48.0.json"
# The capture each target's fingerprint was pinned against (the re-derivation tests read it).
PIN_FIXTURE = {
    "minimax-h3-t2v": FIX41, "minimax-h3-t2v-sampling-v2": FIX41, "minimax-h3-frames-v1": FIX41,
    "minimax-h3-references-v1": FIX41, "minimax-h3-finish-v1": FIX41, "minimax-h3-extend-mctx-v1": FIX41,
    "minimax-h3-prepend-mctx-v1": FIX41, "minimax-h3-bridge-mctx-v1": FIX41,
    "lbh-video-upscale-v1": H3 / "object_info_upscale_0.45.0.json",
    "relayvsr-video-upscale-v1": VSR / "object_info_relayvsr_0.44.0.json",
    "seedvr2-video-upscale-v1": VSR / "object_info_seedvr2_0.45.0.json",
}
TARGETS = tuple(PIN_FIXTURE)
UNTESTED = {"comfyui_version": "0.42.0", "required_frontend_version": "1.56.3",
            "installed_templates_version": "0.11.91", "required_templates_version": "0.11.91"}
V048 = {"comfyui_version": "0.48.0", "required_frontend_version": "1.61.17",
        "installed_templates_version": "0.11.134", "required_templates_version": "0.11.134"}


def _models() -> dict[str, list[str]]:
    folders: dict[str, set[str]] = {}
    for path in WORKFLOWS.glob("*/manifest.json"):
        models = json.loads(path.read_text(encoding="utf-8")).get("models") or {}
        for model in (models.values() if isinstance(models, dict) else models):
            if isinstance(model, dict) and model.get("folder") and model.get("filename"):
                folders.setdefault(model["folder"], set()).add(model["filename"])
    return {folder: sorted(names) for folder, names in folders.items()}


MODELS = _models()


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class Client:
    """Read-only ComfyUI fake: GET answers only; anything that would queue work fails the test."""

    def __init__(self, info: dict, versions: dict) -> None:
        self.info, self.versions = info, dict(versions)

    async def system_stats(self):
        return {"system": dict(self.versions)}

    async def features(self):
        return {}

    async def object_info(self, class_type):
        return {class_type: copy.deepcopy(self.info[class_type])} if class_type in self.info else {}

    async def models(self, folder):
        return list(MODELS.get(folder, []))

    async def submit(self, *args, **kwargs):  # pragma: no cover - a health check never submits
        raise AssertionError("health must never submit")


# --------------------------------------------------------------------------- mutations (one per case)


def _section(info, cls, name):
    for part in ("required", "optional"):
        if name in (info[cls]["input"].get(part) or {}):
            return part
    raise KeyError(f"{cls}.{name}")


def _move(info, cls, name, to):
    part = _section(info, cls, name)
    spec = info[cls]["input"][part].pop(name)
    info[cls]["input"].setdefault(to, {})[name] = spec
    order = info[cls].get("input_order") or {}
    if name in order.get(part, []):
        order[part].remove(name)
        order.setdefault(to, []).append(name)


def _slot(info):
    template = info["ComfyMathExpression"]["input"]["required"]["values"][1]["template"]
    return template


def m_required_to_optional(info):
    _move(info, "ComfyMathExpression", "expression", "optional")


def m_optional_to_required_supplied(info):
    # The mirror of case 1: an optional input the graph sets (the take's audio) becomes required.
    _move(info, "H3TrimAndSaveVideoWithMCtx", "audio", "required")


def m_new_optional(info):
    info["MiniMaxH3ImageToVideo"]["input"].setdefault("optional", {})["new_input"] = ["FLOAT", {"min": 0, "max": 1}]


def m_reordered(info):
    order = info["MiniMaxH3ImageToVideo"]["input_order"]["required"]
    order.reverse()
    section = info["MiniMaxH3ImageToVideo"]["input"]["required"]
    info["MiniMaxH3ImageToVideo"]["input"]["required"] = dict(reversed(list(section.items())))


def m_new_required_unsupplied(info):
    info["MiniMaxH3ImageToVideo"]["input"]["required"]["guidance"] = ["FLOAT", {"default": 1.0, "min": 0, "max": 10}]
    info["MiniMaxH3ImageToVideo"]["input_order"]["required"].append("guidance")


def m_type_changed(info):
    info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"][0] = "FLOAT"


def m_input_removed(info):
    del info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"]


def m_output_type_changed(info):
    info["ComfyMathExpression"]["output"][1] = "FLOAT"  # the graph links output 1 (INT)


def m_output_order_changed(info):
    info["ResolutionSelector"]["output_name"] = ["height", "width"]  # both INT: same types, other meaning


def m_output_count_shrunk(info):
    for key in ("output", "output_name", "output_is_list", "output_tooltips"):
        if isinstance(info["ComfyMathExpression"].get(key), list):
            info["ComfyMathExpression"][key] = info["ComfyMathExpression"][key][:1]


def m_output_unlinked_changed(info):
    info["ComfyMathExpression"]["output"][2] = "STRING"  # the graph links no output 2


def m_slot_optional(info):
    template = _slot(info)
    slots = template["input"]
    value = (slots.get("required") or {}).pop("value", None) or (slots.get("optional") or {})["value"]
    slots["required"] = {}
    slots["optional"] = {"value": value}


def m_slot_other_type(info):
    template = _slot(info)
    for part in ("required", "optional"):
        if "value" in (template["input"].get(part) or {}):
            template["input"][part]["value"][0] = "STRING"


def m_slot_removed(info):
    template = _slot(info)
    for part in ("required", "optional"):
        (template["input"].get(part) or {}).pop("value", None)
    template["input"]["required"] = {"number": ["FLOAT,INT,BOOLEAN", {}]}


def m_member_name_missing(info):
    template = _slot(info)
    template["names"] = [name for name in template["names"] if name != "a"]


def m_autogrow_min_raised(info):
    template = _slot(info)
    m_slot_required(info)
    template["min"] = 2  # 'a' and 'b' are now required members; the graph supplies 'a' only


def m_slot_required(info):
    template = _slot(info)
    slots = template["input"]
    value = (slots.get("optional") or {}).pop("value", None) or slots["required"]["value"]
    slots["optional"] = {}
    slots["required"] = {"value": value}


def m_combo_loses_used(info):
    info["KSamplerSelect"]["input"]["required"]["sampler_name"][1]["options"].remove("res_multistep")


def m_combo_gains(info):
    info["KSamplerSelect"]["input"]["required"]["sampler_name"][1]["options"].append("new_sampler")


def m_class_gone(info):
    del info["ComfyMathExpression"]


def m_unknown_shape(info):
    # Neither a typed spec nor the legacy bare-bounds form of a number (that one is read as the pinned INT).
    info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"] = [{"kind": "INT", "min": 1}]


# (case, mutation, target, verdict, refused change or accepted change, reason_detail)
CASES = (
    ("required->optional, same type, supplied", m_required_to_optional, "minimax-h3-t2v", "ready", "now_optional", None),
    ("optional->required, same type, supplied", m_optional_to_required_supplied, "minimax-h3-t2v", "ready", "now_required", None),
    ("new optional input", m_new_optional, "minimax-h3-t2v", "ready", "input_added", None),
    ("inputs reordered", m_reordered, "minimax-h3-t2v", "ready", "inputs_reordered", None),
    ("combo gains options", m_combo_gains, "minimax-h3-t2v", "ready", "options_added", None),
    ("output the graph does not link changed", m_output_unlinked_changed, "minimax-h3-t2v", "ready", "outputs_changed", None),
    ("autogrow slot required->optional, same type", m_slot_optional, "minimax-h3-t2v", "ready", "slot_now_optional", None),
    ("new required input the graph does not supply", m_new_required_unsupplied, "minimax-h3-t2v", "refused",
     "required_input_added", "MiniMaxH3ImageToVideo.guidance"),
    ("type of a supplied input changed", m_type_changed, "minimax-h3-t2v", "refused", "type_changed", "MiniMaxH3ImageToVideo.length"),
    ("supplied input removed", m_input_removed, "minimax-h3-t2v", "refused", "missing_input", "MiniMaxH3ImageToVideo.length"),
    ("linked output changed type", m_output_type_changed, "minimax-h3-t2v", "refused", "output_changed", "ComfyMathExpression"),
    ("linked outputs changed order", m_output_order_changed, "minimax-h3-t2v", "refused", "output_changed", "ResolutionSelector"),
    ("linked output gone (count)", m_output_count_shrunk, "minimax-h3-t2v", "refused", "output_changed", "ComfyMathExpression"),
    ("autogrow slot with another type", m_slot_other_type, "minimax-h3-t2v", "refused", "slot_type_changed", "ComfyMathExpression.values"),
    ("autogrow slot removed or renamed", m_slot_removed, "minimax-h3-t2v", "refused", "group_changed", "ComfyMathExpression.values"),
    ("autogrow member name the graph sets is gone", m_member_name_missing, "minimax-h3-t2v", "refused", "group_changed",
     "ComfyMathExpression.values"),
    ("autogrow needs more members than the graph sets", m_autogrow_min_raised, "minimax-h3-t2v", "refused",
     "required_input_added", "ComfyMathExpression.values.b"),
    ("combo loses an option the graph uses", m_combo_loses_used, "minimax-h3-t2v", "refused", "options_removed", "KSamplerSelect.sampler_name"),
    ("class gone", m_class_gone, "minimax-h3-t2v", "missing_node", None, "ComfyMathExpression"),
    ("input shape the rule does not know", m_unknown_shape, "minimax-h3-t2v", "refused", "unknown_change", "MiniMaxH3ImageToVideo.length"),
)


class _Route(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.api._comfy_job_store = self.api._comfy_job_store_module.JobStore(Path(self.tmp.name) / "ledger" / "jobs.sqlite3")
        self.addCleanup(setattr, self.api, "_comfy_job_store", None)

    def health(self, target, info, versions=UNTESTED):
        client = Client(info, versions)
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=client):
            return asyncio.run(self.api.generation_health(
                self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id=target)))


class CaseTableTests(_Route):
    """Each case against both recorded answers (0.41.0 and 0.48.0), mutated the same way."""

    def check(self, fixture: Path, versions: dict) -> None:
        for name, mutate, target, verdict, change, detail in CASES:
            with self.subTest(fixture=fixture.name, case=name):
                info = load(fixture)
                mutate(info)
                answer = self.health(target, info, versions)
                notes = answer.get("schema_differences", [])
                if verdict == "ready":
                    self.assertEqual((answer["state"], answer["reason_code"]), ("ready_static", None), answer)
                    self.assertIn(change, [n["change"] for n in notes if n["verdict"] == "accepted"], answer)
                    self.assertFalse([n for n in notes if n["verdict"] != "accepted"], answer)
                elif verdict == "missing_node":
                    self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                     ("incompatible", "missing_node", detail), answer)
                else:
                    self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                     ("incompatible", "incompatible_node_schema", detail), answer)
                    refused = [n for n in notes if n["verdict"] == "refused"]
                    self.assertEqual([n["change"] for n in refused], [change], answer)

    def test_cases_on_the_041_capture(self) -> None:
        self.check(FIX41, UNTESTED)

    def test_cases_on_the_048_capture(self) -> None:
        self.check(FIX48, V048)


class Recorded048Tests(_Route):
    def test_every_pinned_target_is_ready_on_048_and_names_each_difference(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target):
                answer = self.health(target, load(FIX48), V048)
                self.assertEqual((answer["state"], answer["reason_code"]), ("ready_static", None), answer)
                self.assertIs(answer["runtime_tested"], False)
                for note in answer.get("schema_differences", []):
                    self.assertEqual(note["verdict"], "accepted", note)
                    self.assertTrue(note["fact"].startswith(note["node"]), note)

    def test_the_048_false_refusal_is_gone_and_named(self) -> None:
        for target in ("minimax-h3-t2v", "minimax-h3-t2v-sampling-v2"):
            with self.subTest(target=target):
                answer = self.health(target, load(FIX48), V048)
                self.assertEqual(answer["state"], "ready_static", answer)
                self.assertIn({"node": "ComfyMathExpression.values.value", "change": "slot_now_optional", "verdict": "accepted",
                               "fact": "ComfyMathExpression.values.value is optional in this ComfyUI; the graph supplies values.a."},
                              answer["schema_differences"])

    def test_unchanged_schema_reads_as_before(self) -> None:
        # The pin capture of each target, unchanged: ready, and no schema_differences key at all.
        for target in TARGETS:
            with self.subTest(target=target):
                answer = self.health(target, load(PIN_FIXTURE[target]))
                self.assertEqual((answer["state"], answer["reason_code"]), ("ready_static", None), answer)
                self.assertNotIn("schema_differences", answer)

    def test_the_agent_tool_carries_the_named_differences(self) -> None:
        from tests.backend.test_agent_route_tools import load_tools

        handlers = load_tools().handlers_for(self.api)
        client = Client(load(FIX48), V048)
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=client):
            raw = asyncio.run(handlers["continuo_target_health"]({"provider_id": "comfyui-local", "target_id": "minimax-h3-t2v"}))
        answer = json.loads(raw)
        answer = answer.get("data", answer)
        self.assertEqual(answer["state"], "ready_static", answer)
        self.assertIn("ComfyMathExpression.values.value", [n["node"] for n in answer["schema_differences"]])


class _Rule(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("r4_schema_rp", GEN / "runtime_policy.py")
        cls.rp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.rp)

    def target(self, target="minimax-h3-t2v"):
        manifest = load(WORKFLOWS / target.replace("-sampling-v2", "") / "manifest.json")
        graph = load(WORKFLOWS / target.replace("-sampling-v2", "") / "workflow-api.json")
        return manifest, graph, self.rp.effective_fingerprint(manifest, graph)

    def review(self, info, target="minimax-h3-t2v"):
        manifest, graph, fingerprint = self.target(target)
        return self.rp.schema_review(fingerprint, {c: info[c] for c in manifest["required_classes"] if c in info}, graph=graph)


class RuleUnitTests(_Rule):
    """The rule itself (runtime_policy.schema_review) on cases the pinned graphs cannot reach through the route."""

    def test_a_graph_without_baseline_is_refused(self) -> None:
        manifest, graph, fingerprint = self.target()
        fingerprint.pop("baseline")
        review = self.rp.schema_review(fingerprint, load(FIX41), graph=graph)
        self.assertEqual(review["problem"][2], "no_baseline")

    def test_a_changed_fingerprint_finds_no_baseline(self) -> None:
        manifest, graph, _ = self.target()
        manifest["schema_fingerprint"]["nodes"]["KSamplerSelect"]["sampler_name"]["options"].append("x")
        self.assertIsNone(self.rp.effective_fingerprint(manifest, graph))

    def test_an_input_the_pinned_schema_ignored_is_refused_when_it_becomes_known(self) -> None:
        manifest, graph, fingerprint = self.target()
        graph = copy.deepcopy(graph)
        graph["105:104"]["inputs"]["stray"] = 3
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["optional"]["stray"] = ["INT", {}]
        review = self.rp.schema_review(fingerprint, info, graph=graph)
        self.assertEqual(review["problem"], ("MiniMaxH3ImageToVideo", "stray", "unset_input_now_known"))

    def test_an_unsupplied_optional_input_may_change_type_or_go(self) -> None:
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["optional"]["first_frame"][0] = "LATENT"
        del info["MiniMaxH3ImageToVideo"]["input"]["optional"]["last_frame"]
        review = self.review(info)
        self.assertIsNone(review["problem"], review)
        self.assertEqual({n["change"] for n in review["notes"]} >= {"type_changed_unset", "input_removed_unset"}, True, review)

    def test_a_conditional_input_that_becomes_required_is_refused(self) -> None:
        # frames: the compile drops MiniMaxH3ImageToVideo.last_frame when no last keyframe is given (live_schema 'present').
        info = load(FIX41)
        _move(info, "MiniMaxH3ImageToVideo", "last_frame", "required")
        review = self.review(info, "minimax-h3-frames-v1")
        self.assertEqual(review["problem"], ("MiniMaxH3ImageToVideo", "last_frame", "required_input_added"))

    def test_a_dynamic_option_gains_a_required_child(self) -> None:
        info = load(FIX41)
        spec = info["MinimaxH3LatentUpscaler3D"]["input"]["required"]["mode"]
        manifest, graph, fingerprint = self.target("minimax-h3-finish-v1")
        chosen = next(n["inputs"]["mode"] for n in graph.values() if n["class_type"] == "MinimaxH3LatentUpscaler3D")
        option = next(o for o in spec[1]["options"] if o["key"] == chosen)
        option["inputs"].setdefault("required", {})["sharpness"] = ["FLOAT", {"min": 0, "max": 1}]
        review = self.rp.schema_review(fingerprint, info, graph=graph)
        self.assertEqual(review["problem"], ("MinimaxH3LatentUpscaler3D", "mode.sharpness", "required_input_added"))

    def test_a_range_that_still_covers_is_named(self) -> None:
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"][1]["max"] += 1000
        review = self.review(info)
        self.assertIsNone(review["problem"])
        self.assertIn("range_changed", [n["change"] for n in review["notes"]])

    def test_unknown_live_text_never_reaches_a_fact(self) -> None:
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["optional"]["new <b>x</b>"] = ["FLOAT", {}]
        review = self.review(info)
        self.assertEqual(review["problem"][2], "unknown_change")
        info = load(FIX41)
        info["ComfyMathExpression"]["output"][2] = "<script>"
        review = self.review(info)
        self.assertIsNone(review["problem"])
        self.assertTrue(all("<" not in n["fact"] for n in review["notes"]), review)

    def test_the_fingerprint_only_path_closes_the_slot_type_hole(self) -> None:
        manifest, graph, fingerprint = self.target()
        info = load(FIX41)
        m_slot_other_type(info)
        self.assertEqual(self.rp.schema_problem(fingerprint, info), ("ComfyMathExpression", "values", "slot_type_changed"))
        info = load(FIX41)
        m_slot_optional(info)
        self.assertIsNone(self.rp.schema_problem(fingerprint, info))


class LayerTests(_Rule):
    """Each refusal holds in both layers on its own: the fingerprint check (no graph) and the review (the
    fingerprint entry removed, so only the baseline comparison can see the difference)."""

    def only_review(self, info, drop, target="minimax-h3-t2v"):
        manifest, graph, fingerprint = self.target(target)
        for class_type, names in drop.items():
            for name in names:
                fingerprint["nodes"][class_type].pop(name, None)
        return self.rp.schema_review(fingerprint, info, graph=graph)["problem"]

    def only_fingerprint(self, info, target="minimax-h3-t2v"):
        return self.rp.schema_problem(self.target(target)[2], info)

    def test_type_change_of_a_supplied_input(self) -> None:
        info = load(FIX41)
        m_type_changed(info)
        self.assertEqual(self.only_fingerprint(info), ("MiniMaxH3ImageToVideo", "length", "type_changed"))
        self.assertEqual(self.only_review(info, {"MiniMaxH3ImageToVideo": ["length"]}),
                         ("MiniMaxH3ImageToVideo", "length", "type_changed"))

    def test_unknown_shape_of_a_supplied_input(self) -> None:
        info = load(FIX41)
        m_unknown_shape(info)
        self.assertEqual(self.only_fingerprint(info), ("MiniMaxH3ImageToVideo", "length", "unknown_change"))
        self.assertEqual(self.only_review(info, {"MiniMaxH3ImageToVideo": ["length"]}),
                         ("MiniMaxH3ImageToVideo", "length", "unknown_change"))

    def test_legacy_bare_bounds_are_read_only_for_numbers_with_numeric_bounds(self) -> None:
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"] = {"min": 1, "max": 9999}
        self.assertIsNone(self.only_fingerprint(info))
        self.assertIsNone(self.only_review(info, {"MiniMaxH3ImageToVideo": ["length"]}))
        info["MiniMaxH3ImageToVideo"]["input"]["required"]["length"] = {"min": "1", "max": 9999}
        self.assertEqual(self.only_fingerprint(info), ("MiniMaxH3ImageToVideo", "length", "unknown_change"))
        info = load(FIX41)
        info["KSamplerSelect"]["input"]["required"]["sampler_name"] = {"min": 0, "max": 1}
        self.assertEqual(self.only_fingerprint(info), ("KSamplerSelect", "sampler_name", "unknown_change"))

    def test_slot_type_rename_and_member_name(self) -> None:
        # On 0.48.0 the slot is optional, so no member is required and only the member-name check can refuse.
        for fixture, mutate, change in ((FIX41, m_slot_other_type, "slot_type_changed"), (FIX41, m_slot_removed, "group_changed"),
                                        (FIX48, m_member_name_missing, "group_changed")):
            with self.subTest(change=change, mutate=mutate.__name__):
                info = load(fixture)
                mutate(info)
                self.assertEqual(self.only_review(info, {"ComfyMathExpression": ["values"]}),
                                 ("ComfyMathExpression", "values", change))

    def test_removed_input_and_lost_option(self) -> None:
        info = load(FIX41)
        m_input_removed(info)
        self.assertEqual(self.only_review(info, {"MiniMaxH3ImageToVideo": ["length"]}),
                         ("MiniMaxH3ImageToVideo", "length", "missing_input"))
        info = load(FIX41)
        m_combo_loses_used(info)
        self.assertEqual(self.only_review(info, {"KSamplerSelect": ["sampler_name"]}),
                         ("KSamplerSelect", "sampler_name", "options_removed"))

    def test_the_chosen_dynamic_option_gone(self) -> None:
        info = load(FIX41)
        spec = info["MinimaxH3LatentUpscaler3D"]["input"]["required"]["mode"]
        spec[1]["options"] = [option for option in spec[1]["options"] if option["key"] != "megapixels"]
        self.assertEqual(self.only_review(info, {"MinimaxH3LatentUpscaler3D": ["mode", "mode.megapixels"]}, "minimax-h3-finish-v1"),
                         ("MinimaxH3LatentUpscaler3D", "mode", "options_removed"))

    def test_another_dynamic_type_that_changes_is_unknown(self) -> None:
        manifest = load(WORKFLOWS / "seedvr2-video-upscale-v1" / "manifest.json")
        graph = load(WORKFLOWS / "seedvr2-video-upscale-v1" / "workflow-api.json")
        fingerprint = self.rp.effective_fingerprint(manifest, graph)
        info = load(PIN_FIXTURE["seedvr2-video-upscale-v1"])
        info["ResizeImageMaskNode"]["input"]["required"]["input"][1]["template"]["allowed_types"] = "IMAGE"
        self.assertEqual(self.rp.schema_review(fingerprint, info, graph=graph)["problem"],
                         ("ResizeImageMaskNode", "input", "unknown_change"))

    def test_an_unreadable_class_answer_is_unknown(self) -> None:
        info = load(FIX41)
        info["VAEDecode"]["input"] = {"required": "samples"}
        self.assertEqual(self.only_review(info, {"VAEDecode": ["samples", "vae"]}), ("VAEDecode", None, "unknown_change"))

    def test_an_optional_slot_requires_no_member_whatever_its_minimum(self) -> None:
        info = load(FIX48)
        _slot(info)["min"] = 3
        review = self.review(info)
        self.assertIsNone(review["problem"], review)
        self.assertIn("members_changed", [n["change"] for n in review["notes"]])

    def test_live_text_in_a_fact_is_replaced(self) -> None:
        info = load(FIX41)
        info["MiniMaxH3ImageToVideo"]["input"]["optional"]["first_frame"][0] = "<b>IMAGE"
        review = self.review(info)
        self.assertIsNone(review["problem"], review)
        facts = [n["fact"] for n in review["notes"] if n["change"] == "type_changed_unset"]
        self.assertEqual(facts, ["MiniMaxH3ImageToVideo.first_frame has type another value in this ComfyUI (was IMAGE); "
                                 "the graph does not set it."])


class BaselinePinTests(unittest.TestCase):
    """The shipped baseline is exactly what the derivation gives from each target's pin capture."""

    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("r4_schema_rp_pin", GEN / "runtime_policy.py")
        cls.rp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.rp)

    def test_baseline_rederives_from_the_pin_captures(self) -> None:
        shipped = json.loads((GEN / "schema_baseline.json").read_text(encoding="utf-8"))
        seen = set()
        for target, fixture in PIN_FIXTURE.items():
            if target.endswith("-sampling-v2"):
                continue
            with self.subTest(target=target):
                manifest = load(WORKFLOWS / target / "manifest.json")
                graph = load(WORKFLOWS / target / "workflow-api.json")
                key = self.rp.fingerprint_sha256(manifest["schema_fingerprint"])
                derived = self.rp.derive_baseline(graph, manifest, load(fixture))
                self.assertEqual(shipped["fingerprints"][key]["classes"], derived, target)
                self.assertIn(target, shipped["fingerprints"][key]["targets"])
                seen.add(key)
        self.assertEqual(set(shipped["fingerprints"]), seen)

    def test_slot_types_ride_in_the_effective_fingerprint(self) -> None:
        manifest = load(WORKFLOWS / "minimax-h3-t2v" / "manifest.json")
        graph = load(WORKFLOWS / "minimax-h3-t2v" / "workflow-api.json")
        fingerprint = self.rp.effective_fingerprint(manifest, graph)
        self.assertEqual(fingerprint["nodes"]["ComfyMathExpression"]["values"]["slot_types"], {"value": "FLOAT,INT,BOOLEAN"})
        # The manifest's pinned fingerprint itself is unchanged.
        self.assertNotIn("slot_types", manifest["schema_fingerprint"]["nodes"]["ComfyMathExpression"]["values"])


class HealthFieldTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def make(self, **extra):
        return self.api.generation.StaticHealth(provider_id="comfyui-local", target_id="minimax-h3-t2v", state="incompatible",
                                                checks={}, reason_code="incompatible_node_schema", **extra)

    def test_schema_differences_are_validated_and_absent_unless_set(self) -> None:
        self.assertNotIn("schema_differences", self.make().to_dict())
        good = [{"node": "ComfyMathExpression.values.value", "change": "slot_now_optional", "verdict": "accepted",
                 "fact": "ComfyMathExpression.values.value is optional in this ComfyUI; the graph supplies values.a."}]
        self.assertEqual(self.make(schema_differences=good).to_dict()["schema_differences"], good)
        for bad in ([{"node": "x", "change": "made_up", "verdict": "accepted", "fact": "x"}],
                    [{"node": "a b", "change": "now_optional", "verdict": "accepted", "fact": "a b"}],
                    [{"node": "X.y", "change": "now_optional", "verdict": "maybe", "fact": "X.y"}],
                    [{"node": "X.y", "change": "now_optional", "verdict": "accepted", "fact": "X.y", "extra": 1}],
                    [{"node": "X.y", "change": "now_optional", "verdict": "accepted", "fact": "X.y <b>"}],
                    "not a list"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.make(schema_differences=bad)


if __name__ == "__main__":
    unittest.main()
