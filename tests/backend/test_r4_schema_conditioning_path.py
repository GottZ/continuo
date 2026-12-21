"""The second health path (h3_conditioning.conditioning_static_health) runs the exact
schema review for every target that goes through it.

Each target routed through that path (found by spying on the dispatch, not listed by hand) is checked through POST
/generation/health against its own pin capture and the 0.48.0 recording, with mutations derived from ITS graph: a new
required input on a class the graph uses -> refused required_input_added; the type at an output index the graph links
-> refused output_changed; an autogrow slot type (where the graph has one) -> refused slot_type_changed; the unchanged
0.48.0 recording -> ready with the named differences. With the wiring removed (the review without the graph, or the
differences not handed to the answer) these fail.
"""
from __future__ import annotations

import asyncio
from unittest import mock

from tests.backend.test_r4_schema_rule import FIX48, PIN_FIXTURE, TARGETS, UNTESTED, V048, Client, _Route, load


class ConditioningPathTests(_Route):
    def conditioning_targets(self):
        api = self.api
        seen = []
        inner = api._h3c_module.conditioning_static_health

        async def spy(**kwargs):
            seen.append(kwargs["manifest"]["id"])
            return await inner(**kwargs)
        with mock.patch.object(api._h3c_module, "conditioning_static_health", spy):
            for target in TARGETS:
                self.health(target, load(FIX48), V048)
        return seen

    def graph(self, target):
        profile, graph = self.api._comfy_assets(target)
        manifest = profile.manifest if hasattr(profile, "manifest") else profile
        return manifest, graph

    def refused(self, target, info, versions, detail, change):
        answer = self.health(target, info, versions)
        self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                         ("incompatible", "incompatible_node_schema", detail), answer)
        self.assertEqual([n["change"] for n in answer["schema_differences"] if n["verdict"] == "refused"], [change], answer)

    def test_the_path_serves_the_conditioning_targets(self):
        self.assertEqual(sorted(self.conditioning_targets()), sorted(
            ["minimax-h3-frames-v1", "minimax-h3-references-v1", "minimax-h3-finish-v1", "minimax-h3-extend-mctx-v1",
             "minimax-h3-prepend-mctx-v1", "minimax-h3-bridge-mctx-v1", "lbh-video-upscale-v1",
             "relayvsr-video-upscale-v1", "seedvr2-video-upscale-v1"]))

    def test_each_conditioning_target_refuses_a_new_required_input_and_a_changed_linked_output(self):
        for target in self.conditioning_targets():
            manifest, graph = self.graph(target)
            classes = sorted({node["class_type"] for node in graph.values()} & set(manifest["schema_fingerprint"]["nodes"]))
            links = sorted({(graph[value[0]]["class_type"], value[1]) for node in graph.values() for value in node["inputs"].values()
                            if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and value[0] in graph})
            for fixture, versions in ((PIN_FIXTURE[target], UNTESTED), (FIX48, V048)):
                with self.subTest(target=target, fixture=fixture.name, change="required_input_added"):
                    info = load(fixture)
                    cls = next(c for c in classes if isinstance(info[c]["input"].get("required"), dict))
                    info[cls]["input"]["required"]["zz_required"] = ["FLOAT", {"default": 1.0, "min": 0, "max": 2}]
                    self.refused(target, info, versions, f"{cls}.zz_required", "required_input_added")
                with self.subTest(target=target, fixture=fixture.name, change="output_changed"):
                    info = load(fixture)
                    source, index = next((c, i) for c, i in links if c in classes and i < len(info[c].get("output") or []))
                    info[source]["output"][index] = "ZZ_OTHER_TYPE"
                    self.refused(target, info, versions, source, "output_changed")

    def test_an_autogrow_slot_of_another_type_is_refused_where_the_graph_has_one(self):
        with_slot = []
        for target in self.conditioning_targets():
            manifest, _graph = self.graph(target)
            groups = [(cls, name) for cls, record in manifest["schema_fingerprint"]["nodes"].items()
                      for name, entry in record.items() if entry.get("type") == "COMFY_AUTOGROW_V3"]
            for cls, name in groups:
                with_slot.append(target)
                for fixture, versions in ((PIN_FIXTURE[target], UNTESTED), (FIX48, V048)):
                    with self.subTest(target=target, fixture=fixture.name, group=f"{cls}.{name}"):
                        info = load(fixture)
                        spec = {**info[cls]["input"].get("required", {}), **info[cls]["input"].get("optional", {})}[name]
                        for part in ("required", "optional"):
                            for slot in (spec[1]["template"]["input"].get(part) or {}).values():
                                slot[0] = "ZZ_OTHER_TYPE"
                        self.refused(target, info, versions, f"{cls}.{name}", "slot_type_changed")
        # A fact of the pinned graphs, stated so a new autogrow in a conditioning graph is seen here.
        self.assertEqual(sorted(set(with_slot)), ["minimax-h3-references-v1"], "the conditioning graphs with an autogrow group")

    def test_the_048_recording_is_ready_with_the_named_differences_on_every_conditioning_target(self):
        for target in self.conditioning_targets():
            with self.subTest(target=target):
                answer = self.health(target, load(FIX48), V048)
                self.assertEqual((answer["state"], answer["reason_code"]), ("ready_static", None), answer)
                notes = answer.get("schema_differences") or []
                self.assertTrue(notes, "0.48.0 differs from every pin capture: the answer names how")
                self.assertTrue(all(n["verdict"] == "accepted" and n["fact"].startswith(n["node"]) for n in notes), notes)
