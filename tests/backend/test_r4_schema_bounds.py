"""Health never expands an engine-supplied count without ComfyUI's own bound.

ComfyUI caps an autogrow input at 100 names (comfy_api/latest/_io.py:1103 ``Autogrow._MaxNames = 100``; a prefix
template asserts ``max <= _MaxNames`` at :1141, a names template keeps ``names[:_MaxNames]`` at :1157). An answer
beyond that is no shape ComfyUI serves: the review refuses it as ``unknown_change`` for the targets that need the class
only, in constant time and memory, never building the names (min=max=3e6 used to cost 7 s and 400 MB per health call,
1e9 more than 37 GB). The accepted facts of a review are kept up to the note limit while it runs, not collected for
every live input first.
"""
from __future__ import annotations

import tracemalloc

from tests.backend.test_r4_schema_rule import FIX48, TARGETS, V048, _Route, load

I2V = "MiniMaxH3ImageToVideo"


def _grow(**template):
    return ["COMFY_AUTOGROW_V3", {"template": {"input": {"required": {"v": ["INT", {}]}}, **template}}]


def _with(spec, name="zz"):
    info = load(FIX48)
    info[I2V]["input"].setdefault("optional", {})[name] = spec
    return info


class AutogrowBoundTests(_Route):
    def policy(self):
        return self.api._comfy_provider_module.runtime_policy

    def prepared(self, target, info):
        profile, graph = self.api._comfy_assets(target)
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        fingerprint = self.policy().effective_fingerprint(manifest, graph)
        return fingerprint, {name: info[name] for name in manifest["required_classes"] if name in info}, graph

    def refused_unknown(self, answer, detail):
        self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                         ("incompatible", "incompatible_node_schema", detail), answer)
        self.assertEqual([(n["node"], n["change"]) for n in answer["schema_differences"] if n["verdict"] == "refused"],
                         [(detail, "unknown_change")], answer)

    def test_the_bound_is_comfyuis_own(self):
        self.assertEqual(self.policy().AUTOGROW_MAX_NAMES, 100)

    def test_an_autogrow_outside_comfyuis_bounds_is_unknown_change_for_its_targets_only(self):
        others = [t for t in TARGETS if I2V not in (self.api._comfy_assets(t)[0].manifest
                                                     if hasattr(self.api._comfy_assets(t)[0], "manifest")
                                                     else self.api._comfy_assets(t)[0])["required_classes"]]
        self.assertTrue(others)
        before = {t: self.health(t, load(FIX48), V048) for t in others}
        for label, spec in (("prefix max 101", _grow(prefix="v", min=0, max=101)),
                            ("names 101", _grow(names=[f"v{i}" for i in range(101)], min=0)),
                            ("prefix min -1 (ComfyUI asserts min >= 0)", _grow(prefix="v", min=-1, max=3)),
                            ("prefix max 0 (ComfyUI asserts max >= 1)", _grow(prefix="v", min=0, max=0))):
            with self.subTest(case=label):
                info = _with(spec)
                self.refused_unknown(self.health("minimax-h3-t2v", info, V048), f"{I2V}.zz")
                for target in others:
                    self.assertEqual(self.health(target, info, V048), before[target], target)

    def test_an_autogrow_at_comfyuis_bound_is_read(self):
        for label, spec in (("prefix max 100", _grow(prefix="v", min=0, max=100)),
                            ("names 100", _grow(names=[f"v{i}" for i in range(100)], min=0))):
            with self.subTest(case=label):
                answer = self.health("minimax-h3-t2v", _with(spec), V048)
                self.assertEqual(answer["state"], "ready_static", answer)
                self.assertIn(f"{I2V}.zz is a new optional input; the graph does not set it and ComfyUI requires no value from it.",
                              [n["fact"] for n in answer["schema_differences"]])

    def test_a_huge_autogrow_count_costs_constant_memory(self):
        """min = max = N on a new input. No subTest: the first size that builds
        names stops the test (the unfixed rule needs about 400 MB at 3e6 and more than 37 GB at 1e9)."""
        for n in (3 * 10 ** 6, 10 ** 9, 10 ** 18):
            fingerprint, infos, graph = self.prepared("minimax-h3-t2v", _with(_grow(prefix="v", min=n, max=n)))
            tracemalloc.start()
            try:
                review = self.policy().schema_review(fingerprint, infos, graph=graph)
                peak = tracemalloc.get_traced_memory()[1]
            finally:
                tracemalloc.stop()
            self.assertLess(peak, 2 * 2 ** 20, f"min = max = {n}: {peak} bytes traced")
            self.assertEqual(review["problem"], (I2V, "zz", "unknown_change"), n)

    def test_the_required_member_reader_stops_at_the_bound_too(self):
        """_required_keys runs on the live class after the shape check; it builds no names beyond the bound itself."""
        policy = self.policy()
        holder = lambda spec: {"required": {"g": spec}}  # noqa: E731
        self.assertEqual(len(policy._required_keys(holder(_grow(prefix="v", min=100, max=100)), {})), 100)
        self.assertEqual(len(policy._required_keys(holder(_grow(names=[f"v{i}" for i in range(100)], min=100)), {})), 100)
        self.assertIsNone(policy._required_keys(holder(_grow(prefix="v", min=101, max=101)), {}))
        self.assertIsNone(policy._required_keys(holder(_grow(names=[f"v{i}" for i in range(101)], min=101)), {}))

    def test_an_existing_autogrow_input_beyond_the_bound_refuses_its_target(self):
        for target, cls, name in (("minimax-h3-t2v", "ComfyMathExpression", "values"),
                                  ("minimax-h3-references-v1", "MiniMaxH3ReferenceToVideo", "ref_images")):
            with self.subTest(target=target):
                info = load(FIX48)
                sections = info[cls]["input"]
                spec = {**(sections.get("required") or {}), **(sections.get("optional") or {})}[name]
                template = spec[1]["template"]
                if "names" in template:  # ComfyMathExpression.values: a names template
                    template["names"] = template["names"] + [f"extra_{i}" for i in range(101 - len(template["names"]))]
                else:
                    template["max"] = 101
                answer = self.health(target, info, V048)
                self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                 ("incompatible", "incompatible_node_schema", f"{cls}.{name}"), answer)


class NoteCollectionTests(_Route):
    def test_a_review_keeps_at_most_note_limit_facts_while_it_runs(self):
        """10 000 new inputs: the facts held during the review never exceed the note limit (the answer was already cut to
        it, but every fact was collected first), and the kept ones are the first unique ones, as before."""
        from unittest import mock
        policy = self.api._comfy_provider_module.runtime_policy
        info = load(FIX48)
        extra = info[I2V]["input"].setdefault("optional", {})
        for n in range(10000):
            extra[f"new_input_{n}"] = ["FLOAT", {"min": 0, "max": 1}]
        profile, graph = self.api._comfy_assets("minimax-h3-t2v")
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        fingerprint = policy.effective_fingerprint(manifest, graph)
        infos = {name: info[name] for name in manifest["required_classes"]}
        held = []
        original = policy._compare

        def observed(class_type, pinned, live, use, prefix, notes, refusals=None):
            problem = original(class_type, pinned, live, use, prefix, notes, refusals)
            held.append(len(notes))
            return problem
        with mock.patch.object(policy, "_compare", observed):
            review = policy.schema_review(fingerprint, infos, graph=graph)
        self.assertIsNone(review["problem"])
        self.assertTrue(held)
        self.assertLessEqual(max(held), policy.NOTE_LIMIT)
        every = []
        self.assertIsNone(policy._review(fingerprint, infos, graph, every, []))
        self.assertGreater(len(every), 10000)
        self.assertEqual(review["notes"], list({policy._canon(n): n for n in every}.values())[:policy.NOTE_LIMIT])
