"""Health names what the controls add at compile time and it does not check.

Static health judges the pinned graph. The controls of minimax-h3-frames-v1 and -references-v1 add classes and options
at compile time (h3_controls.NEEDS: a recipe's sampler, ManualSigmas for a drawn curve, LoRA nodes, attention patches;
SPLIT_NEEDS; a custom pass's sampler). The ready answer of those targets lists each of them in ``controls_unchecked``
with the controls that add it, so a ready health never reads as "every recipe runs here"; continuo_controls and the
submit check them live. Other targets carry no such field. The case that matters: KSamplerSelect without
dpmpp_3m_sde_gpu and no ManualSigmas class -> frames is ready (the pinned graph needs neither) and the answer names both.
"""
from __future__ import annotations

from tests.backend.test_r4_schema_rule import FIX48, PIN_FIXTURE, TARGETS, UNTESTED, V048, _Route, load

CONTROL_TARGETS = ("minimax-h3-frames-v1", "minimax-h3-references-v1")


class ControlsUncheckedTests(_Route):
    def nodes(self, answer):
        return {item["node"]: item["fact"] for item in answer.get("controls_unchecked", [])}

    def test_the_control_targets_name_every_node_their_controls_add(self):
        controls = self.api._h3c_module._h3_controls()
        expected = {cls if name is None else f"{cls}.{name}"
                    for values in [*controls.NEEDS.values(), controls.SPLIT_NEEDS] for cls, name, _option in values}
        for target in CONTROL_TARGETS:
            for fixture, versions in ((PIN_FIXTURE[target], UNTESTED), (FIX48, V048)):
                with self.subTest(target=target, fixture=fixture.name):
                    answer = self.health(target, load(fixture), versions)
                    self.assertEqual(answer["state"], "ready_static", answer)
                    named = self.nodes(answer)
                    self.assertLessEqual(expected, set(named), sorted(expected - set(named)))
                    self.assertIn("ManualSigmas is added by the controls recipe fast_0903, sigmas; this health checks the "
                                  "pinned graph only, continuo_controls and the submit check it.", named.values())
                    self.assertIn("KSamplerSelect.sampler_name option dpmpp_3m_sde_gpu is added by the controls recipe sandwich, "
                                  "recipe fast_0903; this health checks the pinned graph only, continuo_controls and the submit "
                                  "check it.", answer_facts(answer))

    def test_other_targets_carry_no_such_field(self):
        for target in TARGETS:
            if target in CONTROL_TARGETS:
                continue
            with self.subTest(target=target):
                self.assertNotIn("controls_unchecked", self.health(target, load(FIX48), V048))

    def test_the_reviews_miss_is_named_not_silent(self):
        info = load(FIX48)
        options = info["KSamplerSelect"]["input"]["required"]["sampler_name"][1]["options"]
        options.remove("dpmpp_3m_sde_gpu")
        del info["ManualSigmas"]
        answer = self.health("minimax-h3-frames-v1", info, V048)
        self.assertEqual(answer["state"], "ready_static", answer)  # the pinned graph needs neither
        self.assertIn("KSamplerSelect.sampler_name no longer offers 1 option(s); the pinned graph uses none of them.",
                      [n["fact"] for n in answer["schema_differences"]])
        self.assertIn("ManualSigmas", self.nodes(answer))
        self.assertIn("KSamplerSelect.sampler_name", self.nodes(answer))


def answer_facts(answer):
    return [item["fact"] for item in answer.get("controls_unchecked", [])]


STEPS = 8


def _control_sets(controls):
    """One control request per value each control offers (and the combinations that change what is sent)."""
    curve = [round(1 - i / STEPS, 4) for i in range(STEPS + 1)]
    lora = [{"file": "style/a.safetensors", "strength": 0.5}]
    sets = [{}, {"turbo": False}, {"turbo_strength": 1.5}, {"sigma_shift_video": 20.0, "sigma_shift_audio": 5.0},
            {"sigmas": curve}, {"turbo_split": 0.33}, {"turbo_split": 0.33, "loras": lora}, {"loras": lora},
            {"engine": "shark"}, {"engine": "shark", "sigmas": curve}, {"sparse": "native"}, {"sparse": "sla"}]
    sets += [{"recipe": recipe} for recipe in controls.RECIPES if recipe not in ("native", "custom")]
    sets += [{"recipe": "fast_0903", "sigmas": curve}]
    sets += [{"attention": attention} for attention in controls.ATTENTIONS]
    sets += [{"sparse": "sla", "attention": attention} for attention in controls.ATTENTIONS]
    sets += [{"cache": cache} for cache in controls.CACHES]
    for sampler in sorted(controls.NOISE_NODES):
        first = {"steps": 4, "sampler": sampler, "noise": True, "s_noise": 1.5}
        if sampler in controls.NOISE_END_SAMPLERS:
            first["s_noise_end"] = 0.5
        sets.append({"recipe": "custom", "passes": [first, {"steps": 4, "sampler": "euler", "noise": False}]})
    sets.append({"recipe": "custom", "passes": [{"steps": 8, "sampler": "euler", "noise": True}]})
    return sets


def _literal(value):
    return not (isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and type(value[1]) is int)


class CompileDerivedTests(_Route):
    """What each target's compile really adds, sets or removes, derived by compiling every control value
    (h3_controls.apply_controls) and comparing with the pinned graph; health names each of them."""

    def test_every_node_and_value_the_compile_adds_sets_or_removes_is_named(self):
        controls = self.api._h3c_module._h3_controls()
        for target in CONTROL_TARGETS:
            _profile, graph = self.api._comfy_assets(target)
            answer = self.health(target, load(FIX48), V048)
            items = answer.get("controls_unchecked", [])
            nodes = {item["node"] for item in items}
            facts = [item["fact"] for item in items]
            for args in _control_sets(controls):
                with self.subTest(target=target, controls=args):
                    compiled = controls.apply_controls(graph, controls.validate_controls(target, args, STEPS), steps=STEPS)
                    for node_id, node in compiled.items():
                        cls = node["class_type"]
                        if node_id not in graph:  # added: the class is named, and each option health names is sent
                            self.assertTrue(any(n == cls or n.startswith(cls + ".") for n in nodes), cls)
                            for key, value in node["inputs"].items():
                                options = [f for f in facts if f.startswith(f"{cls}.{key} option ")]
                                if _literal(value) and options and f"{cls}.{key}" not in {
                                        i["node"] for i in items if " option " not in i["fact"]}:
                                    self.assertTrue(any(f.startswith(f"{cls}.{key} option {value} is added by the controls ")
                                                        for f in options), (cls, key, value, options))
                            continue
                        for key, value in node["inputs"].items():  # a pinned node: each value the controls write
                            if _literal(value) and graph[node_id]["inputs"].get(key) != value:
                                self.assertTrue(any(i["node"] == f"{cls}.{key}" and f"in pinned node {node_id} is set by "
                                                    in i["fact"] for i in items), (node_id, cls, key))
                    for node_id in sorted(set(graph) - set(compiled)):  # a pinned node the controls remove
                        cls = graph[node_id]["class_type"]
                        self.assertTrue(any(i["node"] == cls and i["fact"].startswith(f"{cls} pinned node {node_id} is removed by the controls ")
                                            for i in items), (node_id, cls))

    def test_the_sla_dense_backend_names_every_backend_the_compile_sends(self):
        answer = self.health("minimax-h3-frames-v1", load(FIX48), V048)
        facts = answer_facts(answer)
        for backend, label in (("comfy_kitchen", "sparse sla with attention comfy_kitchen, sparse sla"),
                               ("pytorch", "sparse sla with attention pytorch"), ("sage:auto", "sparse sla with attention sage")):
            self.assertIn(f"H3SLAAttention.dense_backend option {backend} is added by the controls {label}; this health "
                          f"checks the pinned graph only, continuo_controls and the submit check it.", facts)

    def test_the_values_written_into_pinned_nodes_are_named_with_their_range(self):
        _profile, graph = self.api._comfy_assets("minimax-h3-frames-v1")
        shift, turbo = graph["5"]["class_type"], graph["6"]["class_type"]
        facts = answer_facts(self.health("minimax-h3-frames-v1", load(FIX48), V048))
        tail = "; this health checks the pinned graph only, continuo_controls and the submit check it."
        self.assertIn(f"{shift}.shift_video in pinned node 5 is set by the control sigma_shift_video (0.01 to 100){tail}", facts)
        self.assertIn(f"{shift}.shift_audio in pinned node 5 is set by the control sigma_shift_audio (0.01 to 100){tail}", facts)
        self.assertIn(f"{turbo}.strength_model in pinned node 6 is set by the control turbo_strength (0 to 2){tail}", facts)
        self.assertIn(f"{turbo} pinned node 6 is removed by the controls turbo off{tail}", facts)

    def test_the_list_is_never_cut(self):
        """However many nodes the controls add, each is named (the list had been cut to 64 without a word)."""
        from unittest import mock
        conditioning = self.api._h3c_module
        controls = conditioning._h3_controls()
        _profile, graph = self.api._comfy_assets("minimax-h3-frames-v1")
        full = conditioning.controls_unchecked("minimax-h3-frames-v1", graph)
        extra = {("recipe", f"zz{i}"): ((f"ZZAdded{i}", None, None),) for i in range(80)}
        with mock.patch.object(controls, "NEEDS", {**controls.NEEDS, **extra}):
            more = conditioning.controls_unchecked("minimax-h3-frames-v1", graph)
        self.assertEqual(len(more), len(full) + 80)
        self.assertLessEqual(len(full), 64, "the real list fits the answer's bound")
