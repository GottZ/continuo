"""Runtime policy for the pinned local H3 targets: schema fingerprint, not a version list.

A ComfyUI / frontend / templates update must not lock a target whose nodes did
not change.  The manifest's version lists say what WE tested ("tested on"), not
what is allowed.  Health is decided by what the pinned graph really needs:

* ``derive_fingerprint`` records, at pin time, exactly the live ``/object_info``
  facts the graph depends on: per node class, every input the graph sets (and
  every declared mutable pointer) with its type, the combo values the graph or
  the manifest uses, the numeric range the manifest allows, autogrow members and
  dynamic-combo nesting.  The result is stored in the manifest as
  ``schema_fingerprint`` (``scripts/h3-schema-fingerprint.py``) and a test
  re-derives it from the captured fixture so it cannot drift silently.
* ``schema_problem`` compares a live answer with the fingerprint and names the
  first node class + input that drifted.
* ``runtime_verdict`` says ``tested`` (listed in the manifest or recorded on
  this install), ``untested`` (schema_verified policy: runnable, the first take
  checks it) or ``blocked`` (exact policy of a manifest not migrated, unknown
  policy).
* ``read_tested`` / ``record_tested`` keep the per-install record of runtimes on
  which a published take passed the output checks (``verify_take_output``).

Pure apart from the state file and ffprobe/ffmpeg in ``verify_take_output``; no
package-relative imports, loaded by path (the generation package's module tree
is pinned by tests/backend/test_route_loader.py).
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path
# Lane w47-q3: the one Windows file-sharing retry rule for replaced state files (studio_core/win_io.py, stdlib, by path).
import importlib.util as _win_io_import
_win_io_spec = _win_io_import.spec_from_file_location("film_suite_runtime_policy_win_io", Path(__file__).resolve().parents[1] / "studio_core" / "win_io.py")
_win_io = _win_io_import.module_from_spec(_win_io_spec)
_win_io_spec.loader.exec_module(_win_io)
from typing import Any, Iterable, Mapping

# One minimal environment for every child process (lane w39-env): dashboard/engine_process, loaded by path.
import importlib.util as _child_env_import
_child_env_spec = _child_env_import.spec_from_file_location(
    "film_suite_engine_process", Path(__file__).resolve().parents[1] / "engine_process" / "__init__.py")
_child_env_module = _child_env_import.module_from_spec(_child_env_spec)
_child_env_spec.loader.exec_module(_child_env_module)
child_env = _child_env_module.child_env

SCHEMA_VERIFIED = "schema_verified"
EXACT_TESTED = "exact_tested_version_required"
POLICIES = frozenset({SCHEMA_VERIFIED, EXACT_TESTED})
RUNTIME_KEYS = ("comfyui_version", "required_frontend_version", "installed_templates_version", "required_templates_version")
_LIST_FOR_KEY = {
    "comfyui_version": "comfyui_versions",
    "required_frontend_version": "frontend_versions",
    "installed_templates_version": "workflow_templates_versions",
    "required_templates_version": "workflow_templates_versions",
}
_VERSION_RE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$")
_NAME_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,79}$")
AUTOGROW = "COMFY_AUTOGROW_V3"
# ComfyUI's own bound on an autogrow input (comfy_api/latest/_io.py:1103 ``Autogrow._MaxNames = 100``; a prefix template
# asserts min >= 0, 1 <= max <= _MaxNames at :1139-1141, a names template keeps names[:_MaxNames] at :1157). A live
# answer beyond it is not read (min = max = 3e6 cost 7 s and 400 MB per health call, 1e9 over 37 GB).
AUTOGROW_MAX_NAMES = 100
DYNAMIC = "COMFY_DYNAMICCOMBO_V3"
TESTED_SCHEMA = "studio.h3-runtime-tested/1"
TESTED_MAX = 256
_TESTED_LOCK = threading.Lock()


# --------------------------------------------------------------------------- wire shapes


def _inputs(info: Any, class_type: str) -> dict[str, Any] | None:
    """Merged required+optional inputs of one class, or None when the class is absent."""
    node = info.get(class_type) if isinstance(info, Mapping) else None
    if not isinstance(node, Mapping):
        return None
    sections = node.get("input")
    merged: dict[str, Any] = {}
    if isinstance(sections, Mapping):
        for part in ("required", "optional"):
            section = sections.get(part)
            if isinstance(section, Mapping):
                merged.update(section)
    return merged


def _kind(spec: Any) -> str | None:
    """Normalized input type; None for an untagged legacy shape (bare bounds dict)."""
    if not isinstance(spec, list) or not spec:
        return None
    head = spec[0]
    if isinstance(head, list):
        return "COMBO"  # legacy combo: [[options], {...}]
    if not isinstance(head, str):
        return None
    if len(spec) > 1 and isinstance(spec[1], list):
        return "COMBO"  # legacy combo: [default, [options]]
    return head


def _options(spec: Any) -> list[Any] | None:
    if not isinstance(spec, list) or not spec:
        return None
    if isinstance(spec[0], list):
        return list(spec[0])
    if len(spec) > 1 and isinstance(spec[1], list):
        return list(spec[1])
    if len(spec) > 1 and isinstance(spec[1], Mapping) and isinstance(spec[1].get("options"), list):
        values = spec[1]["options"]
        if spec[0] == DYNAMIC:
            return [item.get("key") for item in values if isinstance(item, Mapping)]
        return list(values)
    return None


def _legacy_numeric(spec: Any) -> bool:
    """The legacy wire form of a numeric input: a bare ``{min, max, ...}`` mapping with numeric bounds."""
    return (isinstance(spec, Mapping) and ("min" in spec or "max" in spec)
            and all(_number(spec[key]) for key in ("min", "max") if key in spec))


def _bounds(spec: Any) -> Mapping[str, Any]:
    if isinstance(spec, Mapping):
        return spec
    if isinstance(spec, list) and len(spec) > 1 and isinstance(spec[1], Mapping):
        return spec[1]
    return {}


def _dynamic_inputs(spec: Any, key: Any) -> dict[str, Any] | None:
    """Inputs nested under one option of a dynamic combo."""
    if _kind(spec) != DYNAMIC or len(spec) < 2 or not isinstance(spec[1], Mapping):
        return None
    for option in spec[1].get("options") or []:
        if isinstance(option, Mapping) and option.get("key") == key:
            sections = option.get("inputs")
            merged: dict[str, Any] = {}
            if isinstance(sections, Mapping):
                for part in ("required", "optional"):
                    if isinstance(sections.get(part), Mapping):
                        merged.update(sections[part])
            return merged
    return None


def _template(spec: Any) -> Mapping[str, Any] | None:
    if _kind(spec) != AUTOGROW or len(spec) < 2 or not isinstance(spec[1], Mapping):
        return None
    template = spec[1].get("template")
    return template if isinstance(template, Mapping) else None


def _template_slots(template: Any) -> dict[str, Any] | None:
    """Slots of an autogrow template, required and optional together; None for a shape this rule cannot read."""
    if not isinstance(template, Mapping) or not isinstance(template.get("input"), Mapping):
        return None
    slots: dict[str, Any] = {}
    for part in ("required", "optional"):
        section = template["input"].get(part)
        if section is None:
            continue
        if not isinstance(section, Mapping):
            return None
        slots.update(section)
    return slots


def _member_problem(template: Mapping[str, Any], member: str) -> bool:
    names = template.get("names")
    if isinstance(names, list):
        return member not in names
    prefix, maximum = template.get("prefix"), template.get("max")
    if not isinstance(prefix, str) or not member.startswith(prefix) or type(maximum) is not int:
        return True
    rest = member[len(prefix):]
    return not rest.isdigit() or int(rest) >= maximum


def _readable(spec: Any, depth: int = 0) -> bool:
    """Whether this rule can read an input spec: a typed spec ``[type]`` / ``[type, {options}]``, a legacy
    combo or the legacy bare numeric bounds; an autogrow needs its template (slots, names or prefix and max, min), a
    dynamic combo its options (each a key with readable nested inputs), a combo its option list, a number numeric
    bounds. Anything else ends as the refusal ``unknown_change`` of the target that needs the class, never an error."""
    if depth > 8:
        return False
    if _legacy_numeric(spec):
        return True
    if not isinstance(spec, list) or not 1 <= len(spec) <= 2:
        return False
    head = spec[0]
    if isinstance(head, list):  # legacy combo: [[options]] / [[options], {...}]
        return len(spec) == 1 or isinstance(spec[1], Mapping)
    if not isinstance(head, str) or not head:
        return False
    if len(spec) == 2 and isinstance(spec[1], list):  # legacy combo: [default, [options]]
        return True
    extra = spec[1] if len(spec) == 2 else {}
    if not isinstance(extra, Mapping):
        return False
    if head in ("INT", "FLOAT"):
        return all(extra.get(bound) is None or _number(extra[bound]) for bound in ("min", "max"))
    if head == "COMBO":
        return isinstance(extra.get("options"), list)
    if head == AUTOGROW:
        template = extra.get("template")
        slots = _template_slots(template)
        if not slots or type(template.get("min", 0)) is not int or template.get("min", 0) < 0:
            return False
        names, prefix, maximum = template.get("names"), template.get("prefix"), template.get("max")
        if not (isinstance(names, list) and len(names) <= AUTOGROW_MAX_NAMES and all(isinstance(n, str) for n in names)) and not (
                isinstance(prefix, str) and type(maximum) is int and 1 <= maximum <= AUTOGROW_MAX_NAMES):
            return False  # beyond ComfyUI's own bound is no shape it serves; never expanded
        return all(_readable(slot, depth + 1) for slot in slots.values())
    if head == DYNAMIC:
        options = extra.get("options")
        if not isinstance(options, list):
            return False
        for option in options:
            if not isinstance(option, Mapping) or "key" not in option:
                return False
            nested = _sections(option.get("inputs") or {})
            if nested is None or not all(_readable(child, depth + 1) for _name, _part, child in nested):
                return False
    return True


def _class_unreadable(node: Any) -> bool:
    """A class answer whose input block, sections or outputs this rule cannot read (absent parts are allowed)."""
    if not isinstance(node, Mapping) or not isinstance(node.get("input"), Mapping):
        return True
    if any(not isinstance(node["input"].get(part), Mapping) for part in ("required", "optional") if part in node["input"]):
        return True
    for key in ("output", "output_name", "output_is_list"):
        if key in node and not isinstance(node[key], list):
            return True
    outputs = node.get("output") or []
    return not all(isinstance(kind, str) or (isinstance(kind, list) and all(isinstance(v, (str, int, float)) for v in kind))
                   for kind in outputs)


# --------------------------------------------------------------------------- derivation (pin time)


def _is_link(value: Any) -> bool:
    return isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and type(value[1]) is int


def _pointer(pointer: str) -> tuple[str, str] | None:
    parts = pointer.strip("/").split("/")
    return (parts[0], parts[2]) if len(parts) == 3 and parts[1] == "inputs" else None


def _number(value: Any) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def _class_needs(graph: Mapping[str, Any], manifest: Mapping[str, Any]) -> dict[str, dict[str, dict[str, Any]]]:
    """What the graph and the manifest need from each class input (no live facts)."""
    model_pointers = {_pointer(m["assertion_pointer"]) for m in manifest.get("models", {}).values()}
    mutable: dict[tuple[str, str], dict[str, Any]] = {}
    for pointer in manifest.get("mutable_json_pointers", []):
        mutable[_pointer(pointer)] = {}
    for declaration in list(manifest.get("parameters", {}).values()) + list(manifest.get("sampling", {}).values()):
        key = _pointer(declaration["pointer"])
        entry = mutable.setdefault(key, {})
        if "enum" in declaration:
            entry.setdefault("enum", []).extend(declaration["enum"])
        for bound in ("minimum", "maximum"):
            if bound in declaration:
                entry.setdefault("range", []).append(declaration[bound])
    needs: dict[str, dict[str, dict[str, Any]]] = {}
    for node_id, node in graph.items():
        class_type = node["class_type"]
        per_class = needs.setdefault(class_type, {})
        for name, value in node["inputs"].items():
            key = (node_id, name)
            entry = per_class.setdefault(name, {"values": [], "numbers": [], "members": set(), "set_by": set()})
            entry["set_by"].add((node_id, value if not _is_link(value) and not isinstance(value, (list, dict)) else None))
            declared = mutable.get(key)
            if key in model_pointers:
                entry["model_or_media"] = True  # model files are checked against /models
            elif declared is None and not _is_link(value) and not isinstance(value, (list, dict)):
                entry["values"].append(value)  # a fixed literal ComfyUI must still accept
            if declared:
                entry["values"].extend(declared.get("enum", []))
                entry["numbers"].extend(declared.get("range", []))
    for rule in manifest.get("live_schema", []):
        entry = needs.setdefault(rule["class_type"], {}).setdefault(
            rule["input"], {"values": [], "numbers": [], "members": set(), "set_by": set()})
        if rule["kind"] == "combo":
            entry["rule_options"] = list(rule["includes"])
        elif rule["kind"] == "range":
            entry["numbers"].extend(rule["covers"])
        elif rule["kind"] == "autogrow":
            entry["members"].update(f"{rule['prefix']}{i}" for i in range(rule["max_at_least"]))
    return needs


def derive_fingerprint(graph: Mapping[str, Any], manifest: Mapping[str, Any], object_info: Mapping[str, Any]) -> dict[str, Any]:
    """The compact schema fingerprint of exactly the inputs this graph needs."""
    needs = _class_needs(graph, manifest)
    nodes: dict[str, dict[str, Any]] = {}
    for class_type in sorted(needs):
        inputs = _inputs(object_info, class_type)
        if inputs is None:
            raise ValueError(f"object_info lacks pinned class {class_type}")
        record: dict[str, Any] = {}
        grouped: dict[str, set[str]] = {}
        for name, need in needs[class_type].items():
            parent = name.split(".", 1)[0] if "." in name else None
            if parent in inputs and _kind(inputs[parent]) == DYNAMIC:
                # A DynamicCombo child (``mode.megapixels``): the nested input of the chosen option.
                child, spec = name.split(".", 1)[1], None
                for _node_id, chosen in needs[class_type].get(parent, {}).get("set_by", ()):
                    nested = _dynamic_inputs(inputs[parent], chosen)
                    if nested and child in nested:
                        spec = nested[child]
                        break
                if spec is None:
                    record[name] = {"ignored": True}
                    continue
                entry = {"type": _kind(spec), "within": [parent, chosen], "nested": child}
                numbers = [v for v in need["values"] + need["numbers"] if _number(v)]
                if entry["type"] in ("INT", "FLOAT") and numbers:
                    entry["covers"] = [min(numbers), max(numbers)]
                record[name] = entry
                continue
            if "." in name and name.split(".", 1)[0] in inputs:
                grouped.setdefault(name.split(".", 1)[0], set()).add(name.split(".", 1)[1])
                continue
            if name in inputs and _kind(inputs[name]) == AUTOGROW:
                grouped.setdefault(name, set()).update(need["members"])
                continue
            spec, within = inputs.get(name), None
            if spec is None:
                for parent, parent_spec in inputs.items():
                    for node_id, chosen in needs[class_type].get(parent, {}).get("set_by", ()):
                        nested = _dynamic_inputs(parent_spec, chosen)
                        if nested and name in nested:
                            spec, within = nested[name], [parent, chosen]
                            break
                    if spec is not None:
                        break
            if spec is None:
                record[name] = {"ignored": True}  # ComfyUI drops an input its schema does not know
                continue
            entry: dict[str, Any] = {"type": _kind(spec)}
            if within:
                entry["within"] = within
            if entry["type"] in ("COMBO", DYNAMIC) and not need.get("model_or_media"):
                wanted = need["values"] + need.get("rule_options", [])
                if wanted:
                    entry["options"] = sorted(set(wanted), key=lambda v: (str(type(v)), str(v)))
            elif entry["type"] in ("INT", "FLOAT"):
                numbers = [v for v in need["values"] + need["numbers"] if _number(v)]
                if numbers:
                    entry["covers"] = [min(numbers), max(numbers)]
            record[name] = entry
        for group, members in grouped.items():
            template = _template(inputs[group]) or {}
            slots = template.get("input", {}).get("required", {}) if isinstance(template.get("input"), Mapping) else {}
            record[group] = {"type": AUTOGROW, "members": sorted(members), "slots": sorted(slots)}
        nodes[class_type] = dict(sorted(record.items()))
    return {"nodes": nodes}


def extend_fingerprint(fingerprint: Mapping[str, Any], graph: Mapping[str, Any], manifest: Mapping[str, Any]) -> dict[str, Any]:
    """Add a versioned projection's extra needs (sampling v2) to the pinned fingerprint."""
    result = json.loads(json.dumps(fingerprint))
    for declaration in manifest.get("sampling", {}).values():
        key = _pointer(declaration["pointer"])
        class_type = graph[key[0]]["class_type"]
        entry = result["nodes"][class_type][key[1]]
        if "enum" in declaration and entry.get("type") in ("COMBO", DYNAMIC):
            entry["options"] = sorted(set(entry.get("options", [])) | set(declaration["enum"]), key=lambda v: (str(type(v)), str(v)))
        elif "enum" in declaration and entry.get("type") in ("INT", "FLOAT"):
            numbers = list(entry.get("covers", [])) + list(declaration["enum"])
            entry["covers"] = [min(numbers), max(numbers)]
        if "minimum" in declaration:
            numbers = list(entry.get("covers", [])) + [declaration["minimum"], declaration["maximum"]]
            entry["covers"] = [min(numbers), max(numbers)]
    return result


def effective_fingerprint(manifest: Mapping[str, Any], graph: Mapping[str, Any]) -> dict[str, Any] | None:
    """The manifest's pinned fingerprint, widened by a versioned projection's ``sampling``, with its schema baseline.

    The baseline (``schema_baseline.json``, keyed by the fingerprint's sha256) carries what the manifest's
    fingerprint does not pin: autogrow slot types (added here as ``slot_types``), each class's full input and output
    schema at pin time.  A fingerprint without a recorded baseline is None (fail closed: ``workflow_drift``).
    """
    fingerprint = manifest.get("schema_fingerprint")
    if not isinstance(fingerprint, Mapping) or not isinstance(fingerprint.get("nodes"), Mapping):
        return None
    baseline = baseline_for(fingerprint)
    if baseline is None:
        return None
    if isinstance(manifest.get("sampling"), Mapping):
        result = extend_fingerprint(fingerprint, graph, manifest)
    else:
        result = json.loads(json.dumps(fingerprint))
    for class_type, record in result["nodes"].items():
        pinned = baseline.get(class_type, {}).get("inputs", {})
        for name, entry in record.items():
            template = (pinned.get(name) or {}).get("template") if entry.get("type") == AUTOGROW else None
            if isinstance(template, Mapping):
                entry["slot_types"] = {slot: shape["type"] for slot, shape in template["slots"].items()}
    result["baseline"] = baseline
    return result


# --------------------------------------------------------------------------- live comparison


def schema_problem(fingerprint: Mapping[str, Any], infos: Mapping[str, Any]) -> tuple[str, str | None, str] | None:
    """First drift between the pinned fingerprint and live object_info: (class, input, problem)."""
    nodes = fingerprint.get("nodes") if isinstance(fingerprint, Mapping) else None
    if not isinstance(nodes, Mapping) or not nodes:
        return ("", None, "no_fingerprint")
    for class_type, record in nodes.items():
        try:
            problem = _class_problem(class_type, record, infos)
        except Exception:  # noqa: BLE001 - a shape this rule cannot read refuses this target, never raises
            problem = (class_type, None, "unknown_change")
        if problem is not None:
            return problem
    return None


def _class_problem(class_type: str, record: Mapping[str, Any], infos: Mapping[str, Any]) -> tuple[str, str | None, str] | None:
    """The first drift of one pinned class (schema_problem)."""
    if class_type not in infos:
        return (class_type, None, "missing_node")
    if _class_unreadable(infos[class_type]):
        return (class_type, None, "unknown_change")
    inputs = _inputs(infos, class_type)
    for name, entry in record.items():
        if entry.get("ignored"):
            continue
        if entry.get("within"):
            parent, chosen = entry["within"]
            nested = _dynamic_inputs(inputs.get(parent), chosen)
            holder, key = nested or {}, entry.get("nested", name)
        else:
            holder, key = inputs, name
        if key not in holder:
            return (class_type, name, "missing_input")
        spec = holder[key]
        if not _readable(spec):
            return (class_type, name, "unknown_change")  # a shape this rule cannot read is never harmless
        live_kind = _kind(spec)
        if live_kind is None and entry.get("type") is not None and not (
                entry["type"] in ("INT", "FLOAT") and _legacy_numeric(spec)):
            return (class_type, name, "unknown_change")  # a shape this rule cannot read is never harmless
        if live_kind is not None and entry.get("type") is not None and live_kind != entry["type"]:
            return (class_type, name, "type_changed")
        if entry.get("type") == AUTOGROW:
            template = _template(spec)
            # A slot may sit under required or optional (ComfyUI 0.48.0 moved ComfyMathExpression's 'value').
            slots = _template_slots(template)
            if template is None or slots is None or not set(entry.get("slots", [])) <= set(slots):
                return (class_type, name, "group_changed")
            for slot, pinned_type in (entry.get("slot_types") or {}).items():
                if _kind(slots.get(slot)) != pinned_type:
                    return (class_type, name, "slot_type_changed")
            if any(_member_problem(template, member) for member in entry.get("members", [])):
                return (class_type, name, "group_changed")
        if "options" in entry:
            live = _options(spec) or []
            if any(value not in live for value in entry["options"]):
                return (class_type, name, "options_removed")
        if "covers" in entry:
            bounds = _bounds(spec)
            low, high = bounds.get("min"), bounds.get("max")
            for bound in (low, high):
                if bound is not None and not _number(bound):
                    return (class_type, name, "range_narrowed")
            if (low is not None and low > entry["covers"][0]) or (high is not None and high < entry["covers"][1]):
                return (class_type, name, "range_narrowed")
    return None


def detail(class_type: str, name: str | None) -> str | None:
    """``Class.input`` for the public health answer, or None when it is not a plain identifier."""
    text = class_type if name is None else f"{class_type}.{name}"
    return text if _NAME_RE.match(text) else None


# --------------------------------------------------------------------------- exact schema review --------------
# A difference between the pinned class schema (the baseline, recorded from the pin capture) and the live one is
# harmless only when the graph Continuo sends still means the same and ComfyUI accepts it.  ComfyUI's own rule
# (execution.validate_inputs): a required input the prompt lacks is ``required_input_missing`` and no default is
# applied; a linked input takes the type at the linked output index of its source.  Autogrow members are required
# for the first ``min`` names only while the template slot is required; an absent dynamic combo adds nothing
# (comfy_api/latest/_io.py).  Every difference is classified below; one the rule does not know is refused.

BASELINE_FILE = Path(__file__).with_name("schema_baseline.json")
BASELINE_SCHEMA = "continuo.schema-baseline/1"
NOTE_LIMIT = 64
_BASELINES: dict[str, Any] = {}
_BASELINE_LOCK = threading.Lock()
_NODE_TEXT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,119}$")
_TOKEN_TEXT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.,+*-]{0,59}$")
ACCEPTED_CHANGES = frozenset({
    "now_optional", "now_required", "input_added", "input_removed_unset", "type_changed_unset", "options_added",
    "options_removed_unused", "options_reordered", "range_changed", "inputs_reordered", "slot_now_optional",
    "slot_now_required", "slots_changed_unset", "members_changed", "dynamic_other_changed", "outputs_changed",
    "python_module_changed",
})
REFUSED_CHANGES = frozenset({
    "missing_node", "missing_input", "type_changed", "slot_type_changed", "group_changed", "options_removed",
    "range_narrowed", "required_input_added", "output_changed", "unset_input_now_known", "unknown_change",
    "no_baseline", "no_fingerprint", "default_changed", "type_changed_default",
})


def fingerprint_sha256(fingerprint: Any) -> str:
    """The key of a pinned fingerprint in the baseline file (canonical JSON, sha256)."""
    return hashlib.sha256(_canon(fingerprint).encode("utf-8")).hexdigest()


def _canon(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _digest(value: Any) -> str:
    return hashlib.sha256(_canon(value).encode("utf-8")).hexdigest()


def _read_baselines() -> Mapping[str, Any]:
    key = str(BASELINE_FILE)
    with _BASELINE_LOCK:
        if key not in _BASELINES:
            try:
                payload = json.loads(_win_io.read_text(BASELINE_FILE, encoding="utf-8"))
            except (OSError, ValueError):
                payload = None
            readable = isinstance(payload, dict) and payload.get("schema") == BASELINE_SCHEMA and isinstance(payload.get("fingerprints"), dict)
            _BASELINES[key] = payload["fingerprints"] if readable else {}
        return _BASELINES[key]


def baseline_for(fingerprint: Any) -> dict[str, Any] | None:
    """The recorded class schemas for exactly this pinned fingerprint, or None."""
    if not isinstance(fingerprint, Mapping) or not isinstance(fingerprint.get("nodes"), Mapping):
        return None
    entry = _read_baselines().get(fingerprint_sha256(fingerprint))
    classes = entry.get("classes") if isinstance(entry, Mapping) else None
    if not isinstance(classes, Mapping) or set(classes) != set(fingerprint["nodes"]):
        return None
    return json.loads(json.dumps(classes))


def _sections(holder: Any) -> list[tuple[str, str, Any]] | None:
    """(name, required|optional, spec) of an input holder; hidden inputs are ComfyUI's own; None when unreadable."""
    if not isinstance(holder, Mapping):
        return None
    found: list[tuple[str, str, Any]] = []
    for part in ("required", "optional"):
        section = holder.get(part)
        if section is None:
            continue
        if not isinstance(section, Mapping):
            return None
        found.extend((name, part, spec) for name, spec in section.items())
    return found


def _dynamic_holder(spec: Any, key: Any) -> Any:
    if _kind(spec) != DYNAMIC or len(spec) < 2 or not isinstance(spec[1], Mapping):
        return None
    for option in spec[1].get("options") or []:
        if isinstance(option, Mapping) and option.get("key") == key:
            return option.get("inputs") or {}
    return None


def _default_of(spec: Any) -> list[Any]:
    """The /object_info default of one input: ["default", value], or ["none"] when the spec names none."""
    extra = spec if isinstance(spec, Mapping) else (spec[1] if isinstance(spec, list) and len(spec) > 1 and isinstance(spec[1], Mapping) else None)
    return ["default", extra["default"]] if isinstance(extra, Mapping) and "default" in extra else ["none"]


def _shape(spec: Any, part: str, path: str, keep: set[str], chosen: Mapping[str, set], unset: set[str] = frozenset()) -> dict[str, Any]:
    """The facts of one input this rule compares: section, type, used combo options, range, autogrow, dynamic; for an
    input the graph leaves unset (``unset``) also its default (the node then computes with it)."""
    kind = _kind(spec)
    if not _readable(spec):  # judged unknown_change when it is new or differs from the pinned shape
        return {"section": part, "type": kind if isinstance(kind, str) else None, "unreadable": True, "raw": _digest(spec)}
    shape: dict[str, Any] = {"section": part, "type": kind}
    if path in unset:
        shape["default"] = _default_of(spec)
    if kind is None and _legacy_numeric(spec):
        shape["legacy_numeric"] = True  # judged as the pinned INT / FLOAT with these bounds
        shape["range"] = [spec.get("min"), spec.get("max")]
    elif kind is None:
        shape["raw"] = _digest(spec)
    elif kind == "COMBO":
        if path in keep:
            shape["options"] = list(_options(spec) or [])
    elif kind in ("INT", "FLOAT"):
        bounds = _bounds(spec)
        shape["range"] = [bounds.get("min"), bounds.get("max")]
    elif kind == AUTOGROW:
        template = _template(spec)
        slots = _sections(template.get("input")) if isinstance(template, Mapping) else None
        if not slots:
            shape["raw"] = _digest(spec)
            return shape
        grown: dict[str, Any] = {"slots": {name: {"section": where, "type": _kind(slot)} for name, where, slot in slots},
                                 "min": template.get("min")}
        if isinstance(template.get("names"), list):
            grown["names"] = list(template["names"])
        else:
            grown["prefix"], grown["max"] = template.get("prefix"), template.get("max")
        shape["template"] = grown
    elif kind == DYNAMIC:
        options = spec[1].get("options") if len(spec) > 1 and isinstance(spec[1], Mapping) else None
        if not isinstance(options, list):
            shape["raw"] = _digest(spec)
            return shape
        shape["options"] = [option.get("key") if isinstance(option, Mapping) else None for option in options]
        picked: dict[str, Any] = {}
        others = []
        for option in options:
            key = option.get("key") if isinstance(option, Mapping) else None
            if key in chosen.get(path, ()):
                inner = _sections(option.get("inputs") or {})
                picked[str(key)] = ({name: _shape(child, where, f"{path}.{name}", keep, chosen, unset) for name, where, child in inner}
                                    if inner is not None else {"": {"section": "required", "type": None, "raw": _digest(option)}})
            else:
                others.append(option)
        shape["chosen"], shape["others"] = picked, _digest(others)
    elif kind.startswith("COMFY_") and len(spec) > 1 and isinstance(spec[1], Mapping):
        shape["raw"] = _digest(spec[1].get("template"))  # another dynamic type: any change is judged unknown
    return shape


def _class_record(node: Any, keep: set[str], chosen: Mapping[str, set], unset: set[str] = frozenset()) -> dict[str, Any]:
    if not isinstance(node, Mapping):
        raise ValueError("class answer is unreadable")
    sections = _sections(node.get("input"))
    if sections is None:
        raise ValueError("class inputs are unreadable")
    order = node.get("input_order")
    order = ({part: list(order[part]) for part in ("required", "optional") if isinstance(order.get(part), list)}
             if isinstance(order, Mapping) else None)
    types, names, lists = (node.get(key) if isinstance(node.get(key), list) else [] for key in ("output", "output_name", "output_is_list"))
    outputs = [[kind if isinstance(kind, str) else _canon(kind), names[i] if i < len(names) else None,
                lists[i] if i < len(lists) else None] for i, kind in enumerate(types)]
    module = node.get("python_module")
    return {"inputs": {name: _shape(spec, part, name, keep, chosen, unset) for name, part, spec in sections},
            "order": order, "outputs": outputs, "python_module": module if isinstance(module, str) else None}


def _graph_use(graph: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Per class: the input keys the graph sets, the literal values it sets, the output indices it links."""
    use: dict[str, dict[str, Any]] = {}

    def entry(class_type: str) -> dict[str, Any]:
        return use.setdefault(class_type, {"keys": set(), "chosen": {}, "links": set(), "nodes": []})

    for node in graph.values():
        own = entry(node["class_type"])
        own["nodes"].append(node["inputs"])
        for key, value in node["inputs"].items():
            own["keys"].add(key)
            if _is_link(value):
                source = graph.get(value[0])
                if isinstance(source, Mapping):
                    entry(source["class_type"])["links"].add(value[1])
            elif not isinstance(value, (list, dict)):
                own["chosen"].setdefault(key, set()).add(value)
    return use


def _unset_paths(node: Any, own: Mapping[str, Any]) -> set[str]:
    """The inputs (and chosen dynamic children) some node of this class in the graph leaves unset; ComfyUI
    then passes no value and the node computes with its own default, so a changed default is a changed result."""
    found: set[str] = set()

    def walk(holder: Any, prefix: str) -> None:
        for name, _part, spec in _sections(holder) or []:
            path = prefix + name
            if any(path not in inputs and not any(key.startswith(path + ".") for key in inputs) for inputs in own["nodes"]):
                found.add(path)
            if _kind(spec) == DYNAMIC:
                for key in own["chosen"].get(path, ()):
                    inner = _dynamic_holder(spec, key)
                    if inner is not None:
                        walk(inner, path + ".")
    walk(node.get("input") if isinstance(node, Mapping) else None, "")
    return found


def _pinned_unset(inputs: Mapping[str, Any], prefix: str = "") -> set[str]:
    """The paths of a pinned record whose default was recorded (the graph leaves them unset)."""
    found: set[str] = set()
    for name, shape in inputs.items():
        if "default" in shape:
            found.add(prefix + name)
        for children in (shape.get("chosen") or {}).values():
            found |= _pinned_unset(children, f"{prefix}{name}.")
    return found


def _required_keys(holder: Any, inputs: Mapping[str, Any], prefix: str = "") -> list[str] | None:
    """The prompt keys ComfyUI requires of one node with these inputs; None for a shape this rule cannot read."""
    sections = _sections(holder)
    if sections is None:
        return None
    keys: list[str] = []
    for name, part, spec in sections:
        key, kind = prefix + name, _kind(spec)
        if kind == AUTOGROW:
            template = _template(spec)
            slots = _sections(template.get("input")) if isinstance(template, Mapping) else None
            minimum = template.get("min") if isinstance(template, Mapping) else None
            if isinstance(template, Mapping) and isinstance(template.get("names"), list) and len(template["names"]) <= AUTOGROW_MAX_NAMES:
                names = [str(member) for member in template["names"]]
            elif (isinstance(template, Mapping) and isinstance(template.get("prefix"), str) and type(template.get("max")) is int
                  and template["max"] <= AUTOGROW_MAX_NAMES):
                count = min(template["max"], minimum) if type(minimum) is int else 0  # only the first min names count
                names = [f"{template['prefix']}{i}" for i in range(max(count, 0))]
            else:
                return None  # never more names than ComfyUI's bound
            if not slots or type(minimum) is not int:
                return None
            if any(where == "required" for _name, where, _slot in slots):
                keys.extend(f"{key}.{member}" for member in names[:minimum])
        elif kind == DYNAMIC:
            if part == "required":
                keys.append(key)
            if key in inputs:
                inner_holder = _dynamic_holder(spec, inputs[key])
                if inner_holder is not None:
                    inner = _required_keys(inner_holder, inputs, key + ".")
                    if inner is None:
                        return None
                    keys.extend(inner)
        elif part == "required":
            keys.append(key)
    return keys


def _conditional_keys(manifest: Mapping[str, Any]) -> dict[str, set[str]]:
    """Inputs the compile step sets only for some requests (``live_schema`` present / autogrow rules)."""
    found: dict[str, set[str]] = {}
    for rule in manifest.get("live_schema", []) or []:
        if rule.get("kind") == "autogrow":
            found.setdefault(rule["class_type"], set()).update(
                f"{rule['input']}.{rule['prefix']}{i}" for i in range(rule["max_at_least"]))
        elif rule.get("kind") == "present":
            found.setdefault(rule["class_type"], set()).add(rule["input"])
    return found


def _kept(inputs: Mapping[str, Any], prefix: str = "") -> set[str]:
    kept: set[str] = set()
    for name, shape in inputs.items():
        if shape.get("type") == "COMBO" and "options" in shape:
            kept.add(prefix + name)
        for children in (shape.get("chosen") or {}).values():
            kept |= _kept(children, f"{prefix}{name}.")
    return kept


def derive_baseline(graph: Mapping[str, Any], manifest: Mapping[str, Any], object_info: Mapping[str, Any]) -> dict[str, Any]:
    """The class schemas the review compares against, from the pin capture (recorded by the development schema baseline
    tool, which is not shipped)."""
    fingerprint = derive_fingerprint(graph, manifest, object_info)
    use, conditional = _graph_use(graph), _conditional_keys(manifest)
    classes: dict[str, Any] = {}
    for class_type in sorted(fingerprint["nodes"]):
        own = use.get(class_type) or {"keys": set(), "chosen": {}, "links": set(), "nodes": []}
        keep = {name for name, entry in fingerprint["nodes"][class_type].items() if "options" in entry and entry.get("type") == "COMBO"}
        record = _class_record(object_info[class_type], keep, own["chosen"], _unset_paths(object_info[class_type], own))
        required: set[str] = set()
        unset: set[str] = set()
        for inputs in own["nodes"]:
            keys = _required_keys(object_info[class_type].get("input"), inputs)
            if keys is None:
                raise ValueError(f"pinned schema of {class_type} is unreadable")
            required.update(keys)
            unset.update(key for key in keys if key not in inputs)
        record.update(required=sorted(required), unset_required=sorted(unset), conditional=sorted(conditional.get(class_type, ())))
        classes[class_type] = record
    return classes


def _token(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value) if type(value) in (int, float, bool) or value is None else None
    return text if isinstance(text, str) and _TOKEN_TEXT.match(text) else "another value"


def _number_text(value: Any) -> str:
    return "any" if value is None else _token(value)


_FACTS = {
    "now_optional": "{node} is optional in this ComfyUI; the graph {use}.",
    "now_required": "{node} is required in this ComfyUI; the graph {use}.",
    "input_added": "{node} is a new {section} input; the graph does not set it and ComfyUI requires no value from it.",
    "input_removed_unset": "{node} is gone in this ComfyUI; the graph does not set it.",
    "type_changed_unset": "{node} has type {now} in this ComfyUI (was {was}); the graph does not set it.",
    "options_added": "{node} offers {count} more option(s); every option the graph uses is present.",
    "options_removed_unused": "{node} no longer offers {count} option(s); the pinned graph uses none of them.",
    "options_reordered": "{node} lists its options in another order.",
    "range_changed": "{node} accepts {low} to {high} in this ComfyUI (was {was_low} to {was_high}); every value the graph sets lies inside.",
    "inputs_reordered": "{node} lists its inputs in another order.",
    "slot_now_optional": "{node} is optional in this ComfyUI; the graph {use}.",
    "slot_now_required": "{node} is required in this ComfyUI; the graph {use}.",
    "slots_changed_unset": "{node} has other slots in this ComfyUI; the graph sets no member of it.",
    "members_changed": "{node} accepts other member names or counts in this ComfyUI; every member the graph sets is accepted.",
    "dynamic_other_changed": "{node} changed under options the graph does not choose.",
    "outputs_changed": "{node} outputs changed where the graph links nothing (now {now}, was {was}); the graph links {links}.",
    "python_module_changed": "{node} comes from another Python module in this ComfyUI (now {now}, was {was}); its schema is judged as above.",
    "missing_node": "{node} is not in this ComfyUI.",
    "missing_input": "{node} is gone in this ComfyUI; the graph sets it.",
    "type_changed": "{node} has another type in this ComfyUI; the graph sets it.",
    "type_changed_default": "{node} has type {now} in this ComfyUI (was {was}); the graph does not set it, so the node computes with its default of another type.",
    "slot_type_changed": "{node} slots take another type in this ComfyUI; the graph sets members of it.",
    "group_changed": "{node} no longer accepts the slot or the members the graph sets.",
    "options_removed": "{node} no longer offers an option the graph uses.",
    "range_narrowed": "{node} no longer accepts every value the graph sets.",
    "required_input_added": "{node} is required in this ComfyUI; the graph does not always set it.",
    "output_changed": "{node} output {index} differs in this ComfyUI; the graph links it.",
    "unset_input_now_known": "{node} is an input in this ComfyUI; the graph sets it and the pinned ComfyUI ignored it.",
    "unknown_change": "{node} changed in a way this check does not judge.",
    "default_changed": "{node} defaults to {now} in this ComfyUI (pinned: {was}); the graph does not set it, so the node computes with another value.",
    "no_baseline": "{node} records no pinned node schema for this fingerprint.",
    "no_fingerprint": "{node} records no pinned node schema for this fingerprint.",
}


def _note(node: str, change: str, **facts: Any) -> dict[str, str]:
    node = node if _NODE_TEXT.match(node) else "schema"
    verdict = "accepted" if change in ACCEPTED_CHANGES else "refused"
    return {"node": node, "change": change, "verdict": verdict, "fact": _FACTS[change].format(node=node, **facts)}


def _default_text(value: Any) -> str:
    return _token(value[1]) if isinstance(value, list) and len(value) == 2 and value[0] == "default" else "no default"


def _compare(class_type: str, pinned: Mapping[str, Any], live: Mapping[str, Any], use: Mapping[str, Any], prefix: str,
             notes: list[dict[str, str]], refusals: list[dict[str, str]] | None = None) -> tuple[str, str | None, str] | None:
    keys = use["keys"]
    for name in sorted(set(pinned) | set(live), key=str):
        path = f"{prefix}{name}"
        node = f"{class_type}.{path}"
        before, now = pinned.get(name), live.get(name)
        supplied = path in keys or any(key.startswith(path + ".") for key in keys)
        if before is None:
            if not _NODE_TEXT.match(node):
                return (class_type, path, "unknown_change")
            if supplied:
                return (class_type, path, "unset_input_now_known")
            notes.append(_note(node, "input_added", section=now["section"]))
            continue
        if now is None:
            if supplied:
                return (class_type, path, "missing_input")
            notes.append(_note(node, "input_removed_unset"))
            continue
        if now.get("legacy_numeric") and before.get("type") in ("INT", "FLOAT"):
            now = {"section": now["section"], "type": before["type"], "range": now["range"],
                   **({"default": now["default"]} if "default" in now else {})}
        if before.get("type") is None or now.get("type") is None:
            if before != now:
                return (class_type, path, "unknown_change")
            continue
        if before["type"] != now["type"]:
            if supplied:
                return (class_type, path, "type_changed")
            if "default" in before and "default" in (before["default"][0], (now.get("default") or ["none"])[0]):
                # Judged before the default. The node computes with its default, now of another type (an
                # unset input with no default on either side, like an unlinked socket, receives nothing either way).
                if refusals is not None:
                    refusals.append(_note(node, "type_changed_default", now=_token(now["type"]), was=_token(before["type"])))
                return (class_type, path, "type_changed_default")
            notes.append(_note(node, "type_changed_unset", now=_token(now["type"]), was=_token(before["type"])))
            continue
        if before.get("raw") != now.get("raw"):
            return (class_type, path, "unknown_change")
        if "default" in before and now.get("default") != before["default"]:  # recorded only where a node leaves it unset
            # The graph leaves it unset, so the node computes with this default: another default, another result.
            if refusals is not None:
                refusals.append(_note(node, "default_changed", now=_default_text(now.get("default")), was=_default_text(before["default"])))
            return (class_type, path, "default_changed")
        if before["section"] != now["section"]:
            use_text = "supplies it" if supplied else "sets no member of it and ComfyUI requires none"
            notes.append(_note(node, "now_optional" if now["section"] == "optional" else "now_required", use=use_text))
        if "options" in before:
            options = now.get("options") or []
            lost = [value for value in before["options"] if value not in options]
            gained = [value for value in options if value not in before["options"]]
            if any(value in use["chosen"].get(path, ()) for value in lost):
                return (class_type, path, "options_removed")
            if lost:
                notes.append(_note(node, "options_removed_unused", count=len(lost)))
            if gained:
                notes.append(_note(node, "options_added", count=len(gained)))
            if not lost and not gained and before["options"] != options:
                notes.append(_note(node, "options_reordered"))
        if before.get("range") != now.get("range"):
            low, high = (now.get("range") or [None, None])
            was_low, was_high = (before.get("range") or [None, None])
            notes.append(_note(node, "range_changed", low=_number_text(low), high=_number_text(high),
                               was_low=_number_text(was_low), was_high=_number_text(was_high)))
        if before["type"] == AUTOGROW:
            problem = _compare_group(class_type, path, before["template"], now.get("template"), keys, supplied, notes)
            if problem:
                return problem
        if before["type"] == DYNAMIC:
            for key, children in (before.get("chosen") or {}).items():
                live_children = (now.get("chosen") or {}).get(key)
                if live_children is None:
                    return (class_type, path, "options_removed")
                problem = _compare(class_type, children, live_children, use, f"{path}.", notes, refusals)
                if problem:
                    return problem
            if before.get("others") != now.get("others"):
                notes.append(_note(node, "dynamic_other_changed"))
    return None


def _compare_group(class_type: str, path: str, before: Mapping[str, Any], now: Any, keys: set[str], supplied: bool,
                   notes: list[dict[str, str]]) -> tuple[str, str | None, str] | None:
    node = f"{class_type}.{path}"
    if not isinstance(now, Mapping):
        return (class_type, path, "unknown_change")
    members = sorted(key for key in keys if key.startswith(path + "."))
    use_text = f"supplies {', '.join(members)}" if members else "sets no member of it"
    if set(before["slots"]) != set(now["slots"]):
        if supplied:
            return (class_type, path, "group_changed")
        notes.append(_note(node, "slots_changed_unset"))
    else:
        for slot in sorted(before["slots"]):
            was, live = before["slots"][slot], now["slots"][slot]
            if was["type"] != live["type"]:
                if supplied:
                    return (class_type, path, "slot_type_changed")
                notes.append(_note(node, "slots_changed_unset"))
            elif was["section"] != live["section"]:
                change = "slot_now_optional" if live["section"] == "optional" else "slot_now_required"
                notes.append(_note(f"{node}.{slot}", change, use=use_text))
    names = now.get("names") if isinstance(now.get("names"), list) else None
    for member in members:
        name = member[len(path) + 1:]
        if names is not None:
            valid = name in names
        else:
            rest = name[len(now["prefix"]):] if isinstance(now.get("prefix"), str) and name.startswith(now["prefix"]) else ""
            valid = rest.isdigit() and type(now.get("max")) is int and int(rest) < now["max"]
        if not valid:
            return (class_type, path, "group_changed")
    if {k: v for k, v in before.items() if k != "slots"} != {k: v for k, v in now.items() if k != "slots"}:
        notes.append(_note(node, "members_changed"))
    return None


def _order_changed(before: Any, now: Any) -> bool:
    if not isinstance(before, Mapping) or not isinstance(now, Mapping):
        return before != now
    for part in ("required", "optional"):
        was, live = list(before.get(part) or []), list(now.get(part) or [])
        if [n for n in was if n in live] != [n for n in live if n in was]:
            return True
    return False


def _review(fingerprint: Mapping[str, Any], infos: Mapping[str, Any], graph: Mapping[str, Any],
            notes: list[dict[str, str]], refusals: list[dict[str, str]]) -> tuple[str, str | None, str] | None:
    baseline = fingerprint.get("baseline")
    if not isinstance(baseline, Mapping) or set(baseline) != set(fingerprint.get("nodes") or {}):
        return ("", None, "no_baseline")
    use = _graph_use(graph)
    for class_type in sorted(baseline):
        try:
            problem = _review_class(class_type, baseline[class_type], infos, use, notes, refusals)
        except Exception:  # noqa: BLE001 - one unreadable class refuses this target, never raises
            problem = (class_type, None, "unknown_change")
        if problem is not None:
            return problem
    return None


def _review_class(class_type: str, pinned: Mapping[str, Any], infos: Mapping[str, Any], use: Mapping[str, Any],
                  notes: list[dict[str, str]], refusals: list[dict[str, str]]) -> tuple[str, str | None, str] | None:
    own = use.get(class_type) or {"keys": set(), "chosen": {}, "links": set(), "nodes": []}
    if class_type not in infos:
        return (class_type, None, "missing_node")
    live_node = infos.get(class_type)
    if _class_unreadable(live_node):
        return (class_type, None, "unknown_change")
    try:
        live = _class_record(live_node, _kept(pinned["inputs"]), own["chosen"], _pinned_unset(pinned["inputs"]))
    except ValueError:
        return (class_type, None, "unknown_change")
    for name in sorted(live["inputs"], key=str):  # name the input whose shape this rule cannot read
        if live["inputs"][name].get("unreadable") and pinned["inputs"].get(name) != live["inputs"][name]:
            return (class_type, name, "unknown_change")
    for inputs in own["nodes"]:
        required = _required_keys(live_node.get("input"), inputs)
        if required is None:
            return (class_type, None, "unknown_change")
        for key in required:
            if key in inputs and (key not in pinned["conditional"] or key in pinned["required"]):
                continue
            if key not in inputs and key in pinned["unset_required"]:
                continue  # required and unset at pin time as well: ComfyUI adds nothing for an absent dynamic input
            return (class_type, key, "required_input_added")
    problem = _compare(class_type, pinned["inputs"], live["inputs"], own, "", notes, refusals)
    if problem:
        return problem
    if _order_changed(pinned["order"], live["order"]):
        notes.append(_note(class_type, "inputs_reordered"))
    was_module, now_module = pinned.get("python_module"), live.get("python_module")
    if isinstance(was_module, str) and isinstance(now_module, str) and was_module != now_module:
        # The same schema from another implementation (a custom node overriding a core class) is named.
        notes.append(_note(class_type, "python_module_changed", now=_token(now_module), was=_token(was_module)))
    for index in sorted(own["links"]):
        if index >= len(live["outputs"]) or index >= len(pinned["outputs"]) or live["outputs"][index] != pinned["outputs"][index]:
            refusals.append(_note(class_type, "output_changed", index=index))
            return (class_type, None, "output_changed")
    if live["outputs"] != pinned["outputs"]:
        linked = ", ".join(f"output {index}" for index in sorted(own["links"])) or "no output"
        notes.append(_note(class_type, "outputs_changed", now=len(live["outputs"]), was=len(pinned["outputs"]), links=linked))
    return None


class _Notes(list):
    """The accepted facts of one review: unique, in order, at most NOTE_LIMIT, kept while the review runs (so
    a live class with a million new inputs never collects a million facts first)."""

    def append(self, note: dict[str, str]) -> None:
        if len(self) < NOTE_LIMIT and note not in self:
            super().append(note)


def schema_review(fingerprint: Mapping[str, Any], infos: Mapping[str, Any], *, graph: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """``{problem, notes, refusal}``: the first harmful difference (class, input, change) or None, every accepted
    difference as a stated fact, and the refused one as a fact.  Without ``graph`` only the fingerprint is checked."""
    notes: list[dict[str, str]] = _Notes()
    refusals: list[dict[str, str]] = []
    problem = schema_problem(fingerprint, infos)
    if problem is None and graph is not None:
        problem = _review(fingerprint, infos, graph, notes, refusals)
    refusal = None
    if problem is not None:
        class_type, name, change = problem
        refusal = refusals[0] if refusals else _note(
            (class_type if name is None else f"{class_type}.{name}") or "schema", change if change in REFUSED_CHANGES else "unknown_change")
    return {"problem": problem, "notes": list(notes), "refusal": refusal}


def differences(review: Mapping[str, Any]) -> list[dict[str, str]]:
    """The health answer's ``schema_differences``: accepted facts, then the refused one."""
    return list(review.get("notes") or []) + ([review["refusal"]] if review.get("refusal") else [])


# --------------------------------------------------------------------------- runtime verdict


def runtime_identity(stats: Any) -> dict[str, str] | None:
    """The four runtime version strings from /system_stats, or None when unreadable."""
    system = stats.get("system") if isinstance(stats, Mapping) else None
    if not isinstance(system, Mapping):
        return None
    identity = {key: system.get(key) for key in RUNTIME_KEYS}
    if not all(type(value) is str and _VERSION_RE.match(value) for value in identity.values()):
        return None
    return identity


def _listed(manifest: Mapping[str, Any], identity: Mapping[str, str]) -> bool:
    compatibility = manifest.get("runtime_compatibility", {})
    return all(identity[key] in compatibility.get(_LIST_FOR_KEY[key], []) for key in RUNTIME_KEYS)


def runtime_verdict(manifest: Mapping[str, Any], identity: Mapping[str, str] | None, tested: Iterable[Mapping[str, Any]] = ()) -> str:
    """``tested`` | ``untested`` (runnable, schema decides) | ``blocked``."""
    policy = manifest.get("runtime_compatibility", {}).get("policy")
    if identity is None or policy not in POLICIES:
        return "blocked"
    if _listed(manifest, identity):
        return "tested"
    if policy == EXACT_TESTED:
        return "blocked"
    target_id = manifest.get("id")
    for entry in (*RELEASE_TESTED, *tested):
        if entry.get("target_id") == target_id and entry.get("versions") == dict(identity):
            return "tested"
    return "untested"


# --------------------------------------------------------------------------- runtimes the release renders proved
# MOD-061 (lane l130-relcmd): the release renders ran on ComfyUI 0.45.0, and their Frames and References takes passed
# verify_take_output there. That runtime counts as tested on every install, like a record of its own; the manifests'
# lists (bytes pinned) stay as they are. Extend and Bridge took 0.45.0 takes that failed the frame check and t2v has
# none on 0.45.0: those read untested there until a take on the install passes.
_RELEASE_RUNTIME_0_45_0 = {"comfyui_version": "0.45.0", "required_frontend_version": "1.59.1",
                           "installed_templates_version": "0.11.107", "required_templates_version": "0.11.107"}
RELEASE_TESTED: tuple[dict[str, Any], ...] = tuple(
    {"target_id": target_id, "versions": dict(_RELEASE_RUNTIME_0_45_0)}
    for target_id in ("minimax-h3-frames-v1", "minimax-h3-references-v1"))


# --------------------------------------------------------------------------- per-install tested record


def read_tested(path: str | os.PathLike[str]) -> list[dict[str, Any]]:
    """Entries of the install record; a missing or unreadable file reads as none (fail to 'untested')."""
    try:
        payload = json.loads(_win_io.read_text(path, encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(payload, dict) or payload.get("schema") != TESTED_SCHEMA or not isinstance(payload.get("entries"), list):
        return []
    return [entry for entry in payload["entries"] if _valid_entry(entry)]


def _valid_entry(entry: Any) -> bool:
    if not isinstance(entry, dict) or set(entry) != {"target_id", "versions", "studio_job_id", "recorded_at"}:
        return False
    versions = entry["versions"]
    return (type(entry["target_id"]) is str and type(entry["studio_job_id"]) is str and _number(entry["recorded_at"])
            and isinstance(versions, dict) and runtime_identity({"system": versions}) == versions and set(versions) == set(RUNTIME_KEYS))


def record_tested(path: str | os.PathLike[str], *, target_id: str, versions: Mapping[str, str], studio_job_id: str,
                  now: float | None = None) -> dict[str, Any]:
    """Append one tested runtime (idempotent per target + versions); atomic replace, nothing else lost.

    An unreadable existing file is kept beside the new one (``.unreadable-<time>``), never overwritten.
    """
    if runtime_identity({"system": dict(versions)}) != dict(versions) or type(target_id) is not str or type(studio_job_id) is not str:
        raise ValueError("tested runtime entry is invalid")
    target = Path(path)
    with _TESTED_LOCK:
        target.parent.mkdir(parents=True, exist_ok=True)
        raw: Any = None
        if target.exists():
            try:
                raw = json.loads(_win_io.read_text(target, encoding="utf-8"))
            except (OSError, ValueError):
                raw = None
            if not (isinstance(raw, dict) and raw.get("schema") == TESTED_SCHEMA and isinstance(raw.get("entries"), list)):
                _win_io.replace(target, target.with_name(f"{target.name}.unreadable-{int(time.time() * 1000)}"))
                raw = None
        entries = [entry for entry in (raw or {}).get("entries", []) if _valid_entry(entry)]
        for entry in entries:
            if entry["target_id"] == target_id and entry["versions"] == dict(versions):
                return entry
        entry = {"target_id": target_id, "versions": dict(versions), "studio_job_id": studio_job_id,
                 "recorded_at": float(time.time() if now is None else now)}
        entries = (entries + [entry])[-TESTED_MAX:]
        handle, temporary = tempfile.mkstemp(prefix=".h3runtime-", suffix=".json", dir=target.parent)
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as stream:
                json.dump({"schema": TESTED_SCHEMA, "entries": entries}, stream, ensure_ascii=False, sort_keys=True)
                stream.flush()
                os.fsync(stream.fileno())
            _win_io.replace(temporary, target)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
        return entry


# --------------------------------------------------------------------------- first-take output check


def expected_frames(manifest: Mapping[str, Any], duration_seconds: int) -> int:
    duration = manifest["capabilities"]["duration"]
    rule = duration["effective_frames"]
    base = max(rule["minimum_frames"], round(duration_seconds * duration["fps"]))
    return base + ((rule["remainder"] - base) % rule["modulus"])


def verify_take_output(path: str | os.PathLike[str], *, manifest: Mapping[str, Any], frames: int,
                       ffmpeg: str | os.PathLike[str]) -> str | None:
    """None when the published take is what the manifest says; otherwise the failed check.

    Video stream with exactly ``frames`` frames at the manifest fps, an audio
    stream when the manifest requires generated audio, and a decodable first
    frame (the poster).  The DownloadDigest was verified by the delivery.
    """
    ffmpeg = Path(ffmpeg)
    ffprobe = ffmpeg.with_name("ffprobe.exe" if ffmpeg.suffix.lower() == ".exe" else "ffprobe")
    try:
        probe = subprocess.run([str(ffprobe), "-v", "error", "-count_frames", "-show_entries",
                                "stream=codec_type,nb_read_frames,avg_frame_rate", "-of", "json", str(path)],
                               capture_output=True, timeout=300, check=False, env=child_env())
        streams = json.loads(probe.stdout.decode("utf-8", "replace")).get("streams", []) if probe.returncode == 0 else []
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        return "unreadable"
    video = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"), None)
    if video is None:
        return "no_video"
    try:
        counted = int(video.get("nb_read_frames"))
        numerator, denominator = str(video.get("avg_frame_rate", "0/1")).split("/", 1)
        fps = float(numerator) / float(denominator)
    except (TypeError, ValueError, ZeroDivisionError):
        return "unreadable"
    if counted != frames:
        return "frame_count"
    if abs(fps - float(manifest["capabilities"]["duration"]["fps"])) > 0.01:
        return "fps"
    if manifest["capabilities"].get("audio") == "required_generated" and not any(
            isinstance(s, dict) and s.get("codec_type") == "audio" for s in streams):
        return "no_audio"
    try:
        poster = subprocess.run([str(ffmpeg), "-hide_banner", "-loglevel", "error", "-i", str(path), "-frames:v", "1",
                                 "-f", "image2pipe", "-vcodec", "png", "pipe:1"], capture_output=True, timeout=120, check=False, env=child_env())
    except (OSError, subprocess.SubprocessError):
        return "poster"
    if poster.returncode != 0 or not poster.stdout.startswith(b"\x89PNG"):
        return "poster"
    return None


__all__ = [
    "SCHEMA_VERIFIED", "EXACT_TESTED", "RUNTIME_KEYS", "derive_fingerprint", "extend_fingerprint", "effective_fingerprint",
    "schema_problem",
    "detail", "runtime_identity", "runtime_verdict", "read_tested", "record_tested", "expected_frames",
    "verify_take_output",
]

# --------------------------------------------------------------------------- unverified runtime facts
# w45-s4 item 5 (release run finding 4): /generation/health answered ``unverified_runtime`` with no detail. These are
# the facts behind the "blocked" verdict of runtime_verdict: which version /system_stats did not report, which reported
# version the manifest does not list, and what it lists.
_KEY_WORDS = {
    "comfyui_version": "ComfyUI version",
    "required_frontend_version": "frontend version",
    "installed_templates_version": "installed templates version",
    "required_templates_version": "required templates version",
}
_LIST_WORDS = {"comfyui_versions": "ComfyUI", "frontend_versions": "frontend", "workflow_templates_versions": "templates"}


def unverified_facts(manifest: Mapping[str, Any], stats: Any) -> tuple[dict[str, Any], str]:
    """``({reported, not_reported, unlisted, listed, policy}, one stating sentence)`` for a blocked runtime."""
    system = stats.get("system") if isinstance(stats, Mapping) else None
    system = system if isinstance(system, Mapping) else {}
    reported = {k: system[k] for k in RUNTIME_KEYS if type(system.get(k)) is str and _VERSION_RE.match(system[k])}
    missing = [k for k in RUNTIME_KEYS if k not in reported]
    compatibility = manifest.get("runtime_compatibility", {}) if isinstance(manifest, Mapping) else {}
    listed = {name: [v for v in compatibility.get(name, []) if type(v) is str][:12] for name in _LIST_WORDS}
    unlisted = [k for k, v in reported.items() if v not in compatibility.get(_LIST_FOR_KEY[k], [])]
    policy = compatibility.get("policy")
    facts = {"reported": reported, "not_reported": missing, "unlisted": unlisted, "listed": listed, "policy": policy}
    target = manifest.get("id") if isinstance(manifest, Mapping) else None
    engine = f"ComfyUI {reported['comfyui_version']}" if "comfyui_version" in reported else "The engine"
    def shown_for(keys: list[str]) -> str:
        names = list(dict.fromkeys(_LIST_FOR_KEY[k] for k in keys))
        return "; ".join(f"{_LIST_WORDS[n]} {', '.join(listed[n])}" for n in names if listed.get(n))

    shown = shown_for(missing or unlisted)
    if missing:
        sentence = f"{engine} reports no " + ", no ".join(_KEY_WORDS[k] for k in missing)
        if shown:
            sentence += f" (listed for {target}: {shown})"
    elif unlisted:
        sentence = ", ".join(f"{'ComfyUI' if k == 'comfyui_version' else _KEY_WORDS[k].capitalize()} {reported[k]}"
                             for k in unlisted) + f" is not listed for {target}"
        sentence += f" (listed: {shown})" if shown else ""
    else:
        sentence = f"The runtime policy {policy!r} of {target} is not one Continuo knows"
    return facts, sentence


__all__ += ["unverified_facts", "RELEASE_TESTED"]
__all__ += ["schema_review", "differences", "derive_baseline", "baseline_for", "fingerprint_sha256",
            "ACCEPTED_CHANGES", "REFUSED_CHANGES"]
