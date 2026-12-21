"""The schema review, each rule behind the fingerprint and each reader on its own, so that removing one fails a test
(R05, R09, R12, R13, R14, R15, R16, R17, P04, P05)."""
from __future__ import annotations

import copy

from tests.backend.test_r4_schema_rule import FIX48, V048, _Route, _move, load


class LayerTests(_Route):
    def policy(self):
        return self.api._comfy_provider_module.runtime_policy

    def effective(self, target):
        profile, graph = self.api._comfy_assets(target)
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        return self.policy().effective_fingerprint(manifest, graph), graph, manifest

    def test_r05_a_live_input_is_matched_by_its_exact_name(self):
        policy = self.policy()
        shape = {"section": "required", "type": "INT", "range": [1, 10]}
        use = {"keys": {"length"}, "chosen": {}, "links": set(), "nodes": [{"length": 5}]}
        notes = []
        self.assertEqual(policy._compare("Cls", {"length": shape}, {"Length": dict(shape)}, use, "", notes),
                         ("Cls", "length", "missing_input"))

    def test_r09_a_change_under_options_the_graph_does_not_choose_is_named(self):
        answer = self.health("minimax-h3-finish-v1", load(FIX48), V048)
        self.assertIn("SaveVideo.format changed under options the graph does not choose.",
                      [n["fact"] for n in answer["schema_differences"]])

    def test_r12_a_new_input_name_that_is_no_plain_name_is_refused_with_a_safe_node_text(self):
        info = load(FIX48)
        info["MiniMaxH3ImageToVideo"]["input"].setdefault("optional", {})["new <b>x</b>"] = ["FLOAT", {}]
        answer = self.health("minimax-h3-t2v", info, V048)
        self.assertEqual((answer["state"], answer["reason_code"]), ("incompatible", "incompatible_node_schema"), answer)
        refused = [n for n in answer["schema_differences"] if n["verdict"] == "refused"]
        self.assertEqual([(n["node"], n["change"]) for n in refused], [("schema", "unknown_change")], answer)

    def test_r13_at_most_note_limit_accepted_facts(self):
        info = load(FIX48)
        extra = info["MiniMaxH3ImageToVideo"]["input"].setdefault("optional", {})
        for n in range(84):
            extra[f"new_input_{n}"] = ["FLOAT", {"min": 0, "max": 1}]
        answer = self.health("minimax-h3-t2v", info, V048)
        self.assertEqual(answer["state"], "ready_static", answer)
        self.assertEqual(len(answer["schema_differences"]), self.policy().NOTE_LIMIT)

    def test_r14_nested_combos_under_a_chosen_dynamic_option_are_kept(self):
        inputs = {"format": {"type": "COMFY_DYNAMICCOMBO_V3", "chosen": {"auto": {"codec": {"type": "COMBO", "options": ["a"]}}}}}
        self.assertEqual(self.policy()._kept(inputs), {"format.codec"})

    def test_r15_r16_a_baseline_for_another_class_set_is_no_baseline(self):
        policy = self.policy()
        fingerprint, graph, manifest = self.effective("minimax-h3-t2v")
        pinned = manifest["schema_fingerprint"]
        widened = copy.deepcopy(pinned)
        widened["nodes"]["ZZExtraClass"] = {}
        self.assertIsNone(policy.baseline_for(widened), "the baseline is for exactly the fingerprint's classes")
        partial = copy.deepcopy(fingerprint)
        partial["baseline"].pop(sorted(partial["baseline"])[0])
        review = policy.schema_review(partial, {}, graph=graph)
        if review["problem"] and review["problem"][2] == "missing_node":  # the fingerprint layer answers first
            info = load(FIX48)
            review = {"problem": policy._review(partial, info, graph, [], [])}
        self.assertEqual(review["problem"], ("", None, "no_baseline"))

    def test_r17_legacy_bounds_stand_only_for_a_pinned_number(self):
        info = load(FIX48)
        for part in ("required", "optional"):
            if "codec" in (info["CreateVideo"]["input"].get(part) or {}):
                info["CreateVideo"]["input"][part]["codec"] = {"min": 0, "max": 1}
        answer = self.health("minimax-h3-finish-v1", info, V048)
        self.assertEqual((answer["reason_code"], answer.get("reason_detail")), ("incompatible_node_schema", "CreateVideo.codec"))
        self.assertEqual([n["change"] for n in answer["schema_differences"] if n["verdict"] == "refused"], ["unknown_change"])

    def test_p04_the_t2v_path_reads_selector_and_sampler_inputs_from_both_sections(self):
        info = load(FIX48)
        _move(info, "ResolutionSelector", "aspect_ratio", "optional")
        _move(info, "KSamplerSelect", "sampler_name", "optional")
        answer = self.health("minimax-h3-t2v", info, V048)
        self.assertEqual(answer["state"], "ready_static", answer)

    def test_p05_a_live_schema_autogrow_slot_may_sit_under_optional(self):
        conditioning = self.api._h3c_module
        _fingerprint, _graph, manifest = self.effective("minimax-h3-references-v1")
        rules = [rule for rule in manifest["live_schema"] if rule["kind"] == "autogrow"]
        self.assertTrue(rules)
        for rule in rules:
            with self.subTest(rule=rule["class_type"]):
                info = load(FIX48)
                node = info[rule["class_type"]]
                spec = {**(node["input"].get("required") or {}), **(node["input"].get("optional") or {})}[rule["input"]]
                slots = spec[1]["template"]["input"]
                moved = {**(slots.get("required") or {}), **(slots.get("optional") or {})}
                slots["required"], slots["optional"] = {}, moved
                self.assertIsNone(conditioning.live_schema_problem(rule, {rule["class_type"]: node}))


    def test_an_error_inside_one_class_review_refuses_that_target_only(self):
        """A dynamic option whose key cannot be compared passes the shape check and fails inside the review: the class is
        refused as unknown_change (never an error, which the route would read as an unreachable engine)."""
        info = load(FIX48)
        sections = info["SaveVideo"]["input"]
        spec = {**(sections.get("required") or {}), **(sections.get("optional") or {})}["format"]
        spec[1]["options"].append({"key": {"not": "hashable"}, "inputs": {}})
        answer = self.health("minimax-h3-finish-v1", info, V048)
        self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                         ("incompatible", "incompatible_node_schema", "SaveVideo"), answer)
        self.assertEqual(self.health("minimax-h3-t2v", info, V048)["state"], "ready_static")


    def test_r16_a_baseline_entry_for_other_classes_is_not_used(self):
        """A defective baseline file (an entry under the fingerprint's key naming other classes) gives no baseline."""
        from unittest import mock
        policy = self.policy()
        _fingerprint, _graph, manifest = self.effective("minimax-h3-t2v")
        pinned = manifest["schema_fingerprint"]
        key = policy.fingerprint_sha256(pinned)
        classes = dict(policy._read_baselines()[key]["classes"])
        classes.pop(sorted(classes)[0])
        with mock.patch.object(policy, "_read_baselines", lambda: {key: {"classes": classes}}):
            self.assertIsNone(policy.baseline_for(pinned))
