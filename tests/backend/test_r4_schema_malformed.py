"""An /object_info shape the schema rule cannot read never raises.

Through POST /generation/health (the route behind continuo_target_health), on both recorded answers (ComfyUI 0.41.0 and
0.48.0): every malformed input shape (wrong types, missing keys, nested garbage) put on a new unset optional input, on
an input the graph supplies, on an existing unset optional input and on a whole class answer, ends as the named refusal
``unknown_change`` (incompatible_node_schema, the class or class.input in reason_detail) for the target that needs the
class; a target that does not need it stays ready; the route asks the one fake engine exactly as often as for the
unchanged answer (no fall-back to other endpoints, no 'unreachable').
"""
from __future__ import annotations

import asyncio
import copy
from unittest import mock

from tests.backend.test_r4_schema_rule import FIX41, FIX48, UNTESTED, V048, Client, _Route, load

I2V, CMX, CREATE = "MiniMaxH3ImageToVideo", "ComfyMathExpression", "CreateVideo"
AUTOGROW, DYNAMIC = "COMFY_AUTOGROW_V3", "COMFY_DYNAMICCOMBO_V3"
SHAPES = (
    None, 5, "INT", {}, [], [5], [None], ["INT", 5], ["INT", {"min": "x"}], ["FLOAT", {"max": [1]}], ["INT", {}, "extra"],
    [{"kind": "INT"}], ["COMBO", {"options": "x"}], ["COMBO", {}], [["a"], "x"],
    [AUTOGROW], [AUTOGROW, {}], [AUTOGROW, {"template": "x"}], [AUTOGROW, {"template": {"input": "x"}}],
    [AUTOGROW, {"template": {"input": {"required": {"v": ["INT", {}]}}}}],
    [AUTOGROW, {"template": {"input": {"required": {"v": [DYNAMIC]}}, "prefix": "v", "max": 2, "min": 0}}],
    [DYNAMIC], [DYNAMIC, {}], [DYNAMIC, {"options": "x"}], [DYNAMIC, {"options": [5]}],
    [DYNAMIC, {"options": [{"key": "a", "inputs": "x"}]}],
    [DYNAMIC, {"options": [{"key": "a", "inputs": {"required": {"b": [AUTOGROW]}}}]}],
)
CLASS_ANSWERS = ("bad", [], None, {}, {"input": "x"}, {"input": {"required": ["clip"]}}, {"input": {"required": {}, "optional": 5}})


# Each place: (mutate -> (target, reason_detail), a target that does not use the class)
def _add_unset(info, spec):
    info[I2V]["input"].setdefault("optional", {})["zz_new"] = copy.deepcopy(spec)
    return "minimax-h3-t2v", f"{I2V}.zz_new"


def _replace_supplied(info, spec):
    info[I2V]["input"]["required"]["length"] = copy.deepcopy(spec)
    return "minimax-h3-t2v", f"{I2V}.length"


def _replace_unset(info, spec):
    for part in ("required", "optional"):
        if "codec" in (info[CREATE]["input"].get(part) or {}):
            info[CREATE]["input"][part]["codec"] = copy.deepcopy(spec)
            return "minimax-h3-finish-v1", f"{CREATE}.codec"
    raise AssertionError("the recording has no CreateVideo.codec")


UNRELATED = {_add_unset: "seedvr2-video-upscale-v1", _replace_supplied: "seedvr2-video-upscale-v1",
             _replace_unset: "minimax-h3-t2v"}


class MalformedShapeTests(_Route):
    def counted(self, target, info, versions):
        client = Client(info, versions)
        with mock.patch.object(self.api._comfy_client_module, "ComfyUIClient", return_value=client) as made:
            answer = asyncio.run(self.api.generation_health(
                self.api.GenerationHealthRequest(provider_id="comfyui-local", target_id=target)))
        return answer, made.call_count

    def check(self, fixture, versions):
        clean = load(fixture)
        before = {target: self.counted(target, clean, versions)
                  for target in ("minimax-h3-t2v", "minimax-h3-finish-v1", "seedvr2-video-upscale-v1")}
        baseline_calls = {target: answer[1] for target, answer in before.items()}
        for place in (_add_unset, _replace_supplied, _replace_unset):
            for spec in SHAPES:
                with self.subTest(fixture=fixture.name, place=place.__name__, spec=repr(spec)):
                    info = load(fixture)
                    target, detail = place(info, spec)
                    answer, calls = self.counted(target, info, versions)
                    self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                     ("incompatible", "incompatible_node_schema", detail), answer)
                    self.assertEqual([n["change"] for n in answer["schema_differences"] if n["verdict"] == "refused"],
                                     ["unknown_change"], answer)
                    self.assertEqual(calls, baseline_calls[target], "the route asked no other endpoint")
                    unrelated = UNRELATED[place]
                    other, _ = self.counted(unrelated, info, versions)
                    self.assertEqual(other, before[unrelated][0], "a target that does not use the class answers as before")
        for value in CLASS_ANSWERS:
            with self.subTest(fixture=fixture.name, class_answer=repr(value)):
                info = load(fixture)
                info[CMX] = copy.deepcopy(value)
                answer, calls = self.counted("minimax-h3-t2v", info, versions)
                self.assertEqual((answer["state"], answer["reason_code"], answer.get("reason_detail")),
                                 ("incompatible", "incompatible_node_schema", CMX), answer)
                self.assertEqual(calls, baseline_calls["minimax-h3-t2v"])
                self.assertEqual(self.counted("minimax-h3-finish-v1", info, versions)[0], before["minimax-h3-finish-v1"][0])

    def test_malformed_shapes_on_the_041_capture(self):
        self.check(FIX41, UNTESTED)

    def test_malformed_shapes_on_the_048_capture(self):
        self.check(FIX48, V048)

    def test_an_output_list_the_rule_cannot_read_refuses_only_its_target(self):
        info = load(FIX48)
        info[CMX]["output"].append({"x": 1})
        answer, _ = self.counted("minimax-h3-t2v", info, V048)
        self.assertEqual((answer["reason_code"], answer.get("reason_detail")), ("incompatible_node_schema", CMX), answer)
        self.assertEqual(self.counted("seedvr2-video-upscale-v1", info, V048)[0]["state"], "ready_static")

    def test_a_huge_autogrow_maximum_on_an_unset_input_costs_no_member_list(self):
        info = load(FIX48)
        info[I2V]["input"].setdefault("optional", {})["zz_grow"] = [AUTOGROW, {"template": {
            "input": {"required": {"v": ["INT", {}]}}, "prefix": "v", "min": 0, "max": 10 ** 6}}]
        answer, _ = self.counted("minimax-h3-t2v", info, V048)
        # A maximum beyond ComfyUI's 100 names (comfy_api/latest/_io.py:1103) is no shape it serves.
        self.assertEqual((answer["state"], answer.get("reason_detail")), ("incompatible", f"{I2V}.zz_grow"), answer)
        self.assertEqual([n["change"] for n in answer["schema_differences"] if n["verdict"] == "refused"], ["unknown_change"])

    def test_only_the_first_min_member_names_are_made(self):
        """Counted, not timed: the required members of an autogrow are its first ``min`` names; no list up to ``max``."""
        made = []

        class Prefix(str):
            def __format__(self, spec):
                made.append(1)
                return str.__format__(self, spec)
        policy = self.api._comfy_provider_module.runtime_policy
        holder = {"required": {"values": [AUTOGROW, {"template": {"input": {"required": {"v": ["INT", {}]}},
                                                                  "prefix": Prefix("v"), "min": 2, "max": 100}}]}}
        self.assertEqual(policy._required_keys(holder, {}), ["values.v0", "values.v1"])
        self.assertEqual(len(made), 2)
