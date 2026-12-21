"""Lane w39-agent, fix 2: the basic edit verbs name their arguments.

Found by playing a newcomer agent (request F: "swap two shots, make every shot 3 seconds"): the description of
continuo_timeline_apply listed 57 verb names and no arguments for the basic ones. The agent guessed
{"op": "move", "clip": ...}, then "id", was refused twice with "unknown argument" and stopped. The required
arguments are read from the edit algebra itself (timeline/ops.py), so the text cannot drift from the code.
"""
from __future__ import annotations

import inspect
import re

import pytest

from tests.backend.test_agent_route_tools import load_tools
from tests.backend.test_timeline_ops import ops

# Verbs whose op_ function checks its arguments directly; the description must name every required one.
DIRECT = ("overwrite", "split", "trim", "roll", "slip", "move", "delete", "swap_take", "set_label", "add_marker",
          "move_marker", "remove_marker", "place_music", "fit_to_beats")
# Verbs that check through a helper (read in ops.py: _insert, _set_clip_field).
VIA_HELPER = {"append": ("clip",), "insert": ("clip", "at_frame"), "set_audio": ("clip", "audio"),
              "set_enabled": ("clip", "enabled")}


def required_arguments(verb: str) -> tuple[str, ...]:
    source = inspect.getsource(ops.OPS[verb])
    match = re.search(rf"def op_{verb}\(state, args, ctx\):\s*\n\s*_args\(args, \(([^)]*)\)", source)
    assert match, f"ops.py: op_{verb} no longer checks its arguments on its first line; update this test"
    return tuple(re.findall(r'"([a-z_0-9]+)"', match.group(1)))


def documented_arguments(description: str, verb: str) -> str | None:
    """The text inside the braces that follow the verb name, e.g. 'move {clips: [ids], to_index}'."""
    match = re.search(rf"(?<![a-z_]){verb} \{{([^{{}}]*(?:\{{[^{{}}]*\}}[^{{}}]*)*)\}}", description)
    return match.group(1) if match else None


def _apply() -> str:
    return {name: d for name, _m, _p, d in load_tools().ROUTE_TOOLS}["continuo_timeline_apply"]


@pytest.mark.parametrize("verb", DIRECT + tuple(VIA_HELPER))
def test_the_verb_names_every_required_argument(verb):
    required = VIA_HELPER.get(verb) or required_arguments(verb)
    written = documented_arguments(_apply(), verb)
    assert written is not None, f"{verb}: the description gives no arguments ({verb} {{...}})"
    missing = [name for name in required if not re.search(rf"(?<![a-z_]){name}(?![a-z_])", written)]
    assert missing == [], f"{verb} {{{written}}} does not name {missing}"


def test_the_description_says_how_an_op_names_its_verb():
    assert re.search(r"\{op: ?<verb>", _apply()), "no text says that an op is {op: <verb>, ...}"


def test_the_helpers_read_real_shapes():
    assert required_arguments("move") == ("clips",)
    assert required_arguments("trim") == ("clip", "edge", "delta")
    assert documented_arguments("x move {clips: [ids], to_index} y", "move") == "clips: [ids], to_index"
    assert documented_arguments("x remove_marker {id} y", "move") is None
    assert documented_arguments("append, insert, overwrite, split", "insert") is None
