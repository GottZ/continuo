"""A changed /object_info default of an input the graph leaves unset is refused.

ComfyUI passes no value for an input the prompt does not set, so the node computes with its own default: another
default is another result. The pinned class schemas (schema_baseline.json, derived from each pin capture by
scripts/schema-baseline.py) record the default of every input the graph leaves unset; health refuses a difference as
``default_changed``, naming class.input, the pinned and the engine default. A default of an input the graph sets
changes nothing (the graph's value is sent). The 0.48.0 recording changes no such default of any pinned target.
"""
from __future__ import annotations

from tests.backend.test_r4_schema_rule import FIX48, PIN_FIXTURE, TARGETS, UNTESTED, V048, _Route, load


def _spec(info, cls, path):
    """The spec of ``path`` (``input`` or ``dynamic.child``) in a class answer, as a mutable list."""
    head, _, child = path.partition(".")
    sections = info[cls]["input"]
    spec = {**(sections.get("required") or {}), **(sections.get("optional") or {})}[head]
    if not child:
        return spec
    for option in spec[1]["options"]:
        inner = option.get("inputs") or {}
        merged = {**(inner.get("required") or {}), **(inner.get("optional") or {})}
        if child in merged:
            return merged[child]
    raise KeyError(path)


def _other(value):
    if isinstance(value, bool):
        return not value
    if isinstance(value, (int, float)):
        return value + 1
    return f"{value}_other" if isinstance(value, str) else "other"


class DefaultTests(_Route):
    def recorded(self, target):
        api = self.api
        profile, graph = api._comfy_assets(target)
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        policy = api._comfy_provider_module.runtime_policy
        baseline = policy.baseline_for(manifest["schema_fingerprint"])
        found = []
        for cls, record in sorted(baseline.items()):
            for path in sorted(policy._pinned_unset(record["inputs"])):
                head, _, child = path.partition(".")
                shape = record["inputs"][head] if not child else next(
                    children[child] for children in record["inputs"][head]["chosen"].values() if child in children)
                found.append((cls, path, shape["default"]))
        return found

    def test_every_recorded_unset_default_refuses_when_it_changes(self):
        counts = {}
        for target in TARGETS:
            recorded = self.recorded(target)
            counts[target] = len(recorded)
            for cls, path, default in recorded:
                with self.subTest(target=target, input=f"{cls}.{path}"):
                    info = load(PIN_FIXTURE[target])
                    spec = _spec(info, cls, path)
                    if default[0] == "default":
                        spec[1]["default"] = _other(default[1])
                    else:
                        spec.append({}) if len(spec) == 1 else None
                        spec[1]["default"] = 3
                    answer = self.health(target, info)
                    self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                     ("incompatible", "incompatible_node_schema", f"{cls}.{path}"), answer)
                    refused = [n for n in answer["schema_differences"] if n["verdict"] == "refused"]
                    self.assertEqual([n["change"] for n in refused], ["default_changed"], answer)
                    self.assertTrue(refused[0]["fact"].startswith(f"{cls}.{path} defaults to "), refused)
        self.assertTrue(all(counts.values()), counts)  # every pinned graph leaves some input to its default

    def test_a_type_change_of_an_unset_input_is_refused_as_such_first(self):
        """An input the graph leaves unset that changes its type is judged before its default: the node then
        computes with a value of another type, whether or not the default reads the same. An input with no default on
        either side (an unlinked socket) receives nothing either way: type_changed_unset, accepted, as before."""
        for target in TARGETS:
            for cls, path, default in self.recorded(target):
                for label in ("same default", "other default"):
                    with self.subTest(target=target, input=f"{cls}.{path}", case=label):
                        info = load(PIN_FIXTURE[target])
                        spec = _spec(info, cls, path)
                        self.assertIsInstance(spec, list)
                        was = spec[0] if isinstance(spec[0], str) and not (len(spec) > 1 and isinstance(spec[1], list)) else "COMBO"
                        now = "STRING" if was == "INT" else "INT"
                        value = default[1] if default[0] == "default" else None
                        extra = {"default": value if label == "same default" else _other(value)} if value is not None or label != "same default" else {}
                        spec[:] = [now, extra]
                        answer = self.health(target, info)
                        refused = [n for n in answer.get("schema_differences", []) if n["verdict"] == "refused"]
                        if self.supplied(target, cls, path):  # another node of the class sets it: the graph's type check
                            self.assertEqual([n["change"] for n in refused], ["type_changed"], answer)
                            continue
                        if default == ["none"] and label == "same default":  # no default either side: nothing computed
                            self.assertEqual(answer["state"], "ready_static", answer)
                            self.assertIn("type_changed_unset", [n["change"] for n in answer["schema_differences"]])
                            continue
                        self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                         ("incompatible", "incompatible_node_schema", f"{cls}.{path}"), answer)
                        self.assertEqual([n["change"] for n in refused], ["type_changed_default"], answer)
                        self.assertTrue(refused[0]["fact"].startswith(f"{cls}.{path} has type {now} in this ComfyUI (was "), refused)

    def supplied(self, target, cls, path):
        _profile, graph = self.api._comfy_assets(target)
        return any(path in node["inputs"] or any(key.startswith(path + ".") for key in node["inputs"])
                   for node in graph.values() if node["class_type"] == cls)

    def test_the_reviews_type_and_default_change_is_refused(self):
        """H3V2VInit.audio_strength FLOAT 1.0 -> INT 7 on 0.48.0 read ready."""
        info = load(FIX48)
        spec = _spec(info, "H3V2VInit", "audio_strength")
        spec[:] = ["INT", {"default": 7, "min": 0, "max": 10}]
        answer = self.health("lbh-video-upscale-v1", info, V048)
        self.assertEqual((answer["state"], answer.get("reason_detail")), ("incompatible", "H3V2VInit.audio_strength"), answer)
        self.assertIn({"node": "H3V2VInit.audio_strength", "change": "type_changed_default", "verdict": "refused",
                       "fact": "H3V2VInit.audio_strength has type INT in this ComfyUI (was FLOAT); the graph does not set it, so the "
                               "node computes with its default of another type."},
                      answer["schema_differences"])

    def test_the_fact_names_the_pinned_and_the_engine_default(self):
        info = load(PIN_FIXTURE["lbh-video-upscale-v1"])
        _spec(info, "H3V2VInit", "audio_strength")[1]["default"] = 0.5
        answer = self.health("lbh-video-upscale-v1", info)
        self.assertIn({"node": "H3V2VInit.audio_strength", "change": "default_changed", "verdict": "refused",
                       "fact": "H3V2VInit.audio_strength defaults to 0.5 in this ComfyUI (pinned: 1.0); the graph does not "
                               "set it, so the node computes with another value."}, answer["schema_differences"])

    def test_a_default_of_an_input_the_graph_sets_changes_nothing(self):
        info = load(FIX48)
        _spec(info, "KSamplerSelect", "sampler_name")[1]["default"] = "dpmpp_2m"
        answer = self.health("minimax-h3-t2v", info, V048)
        self.assertEqual(answer["state"], "ready_static", answer)
        self.assertNotIn("default_changed", [n["change"] for n in answer.get("schema_differences", [])])

    def test_the_048_recording_changes_no_unset_default_of_a_pinned_target(self):
        for target in TARGETS:
            with self.subTest(target=target):
                answer = self.health(target, load(FIX48), V048)
                self.assertEqual(answer["state"], "ready_static", answer)
                self.assertNotIn("default_changed", [n["change"] for n in answer.get("schema_differences", [])])

    def test_the_unchanged_pin_capture_reads_as_before(self):
        for target in TARGETS:
            with self.subTest(target=target):
                self.assertNotIn("schema_differences", self.health(target, load(PIN_FIXTURE[target]), UNTESTED))
