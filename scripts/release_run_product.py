"""Product side of the release run (BCK-240): targets, readiness and the job flows, written ONCE for both transports.

Every job is a list of steps named by the agent tool (``agent_tools.ROUTE_TOOLS``). The page transport sends each
step to the tool's own HTTP route (the route the desktop page calls); the agent transport calls the registered tool
handler with the same JSON arguments, exactly as Hermes does. So phase B and phase C send the same job by construction.

Readiness (phase A) has ONE entry point, ``readiness``: today it asks the product's public health surfaces. When lane
s1's single readiness function exists, ``READINESS_SOURCE`` names it and ``readiness`` calls it (one line).
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import secrets
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Awaitable, Callable, Mapping

import release_run_lib as lib

PROMPT = "a red apple on a wooden table, soft window light"
SEED = 4242
# The swap point (lesson 3, one fact one check): the product's single image readiness function (lane s1, w45 item 2:
# generation/image_readiness.image_target_readiness). Used when the tree has it (``api`` set by the run); a tree
# without it (1.1.1 and older) is asked through the public health route, as the page did then.
READINESS_MODULE = "image_readiness"
READINESS_FUNCTION = "image_target_readiness"
API: Any = None
# --submit-unready: send the job of a target that is not ready, to record the refusal the user gets at submit.
SUBMIT_UNREADY = False
CRASHES: list[str] = []  # tracebacks of routes that crashed in this run (release_run.py fills it)
# The product's own default render spec for the Krea 2 producer (image_contract.default_render_spec), set by the run.
DEFAULT_RENDER_SPEC: dict | None = None

# Targets that go through another target's job (the same workflow) and paid/subscription families are left out.
_PRODUCER_TARGETS = {"krea2-turbo-t2i-create"}
# Jobs that need a result of an earlier job of the same phase (the take or the voice clip this run made itself).
T2V, T2V_SAMPLING, VOICE_DESIGN = "minimax-h3-t2v", "minimax-h3-t2v-sampling-v2", "omnivoice-design-v1"
EXTEND = "minimax-h3-extend-mctx-v1"
# Bridge fills between two takes of ONE picture size (h3_continuation.check_pairs): the t2v take and its extension
# (the size follows the source take), so no second t2v job is needed; the sampling-v2 take is smaller (0.5 MP).
_CONTINUATION = {EXTEND: (T2V,), "minimax-h3-prepend-mctx-v1": (T2V,), "minimax-h3-bridge-mctx-v1": (T2V, EXTEND)}
# The area edit each edit target gets: the first operation of this list its family offers for it (capabilities file).
_EDIT_OPERATIONS = ("fill", "replace", "restyle", "relight", "box")
EDIT_PROMPTS = {"fill": "a green apple", "replace": "a green apple", "restyle": "as a pencil drawing",
                "relight": "warm evening light from the left"}
EDIT_BOX = {"id": "apple", "intent": "change", "desc": "a green apple", "bbox": [192, 192, 128, 128]}
VOICE_LINE = "Hello from the release run."
CLONE_LINE = "The release run speaks with a cloned voice."
_MODEL_SUFFIXES = (".safetensors", ".gguf", ".pt", ".pth", ".ckpt", ".bin", ".sft")


# ------------------------------------------------------------------------------------------------ transports
class Transport:
    """``step(tool, args)`` -> (ok, http_status, data). ``name`` is page or agent."""
    name = "?"

    async def step(self, tool: str, args: dict[str, Any]) -> tuple[bool, int, Any]:
        raise NotImplementedError


class PageTransport(Transport):
    """The tool's own route over in-process ASGI, as the desktop page calls it (no agent marker, caller = artist)."""
    name = "page"

    def __init__(self, client, routes: Mapping[str, tuple[str, str]]):
        self.client, self.routes = client, routes

    async def step(self, tool, args):
        method, path = self.routes[tool]
        if method == "GET":
            response = await self.client.request(method, path, params=args)
        else:
            response = await self.client.request(method, path, json=args)
        try:
            data = response.json()
        except ValueError:  # a crashed route: Starlette answers 500 with a plain-text body that names nothing
            data = {"error": {"code": "non_json", "http_status": response.status_code}, "body": response.text[:200],
                    "crash": (CRASHES[-1] if CRASHES else None)}  # the run's own record, never shown as the product's
        failed = isinstance(data, dict) and (bool(data.get("error")) or data.get("ok") is False)
        return response.is_success and not failed, response.status_code, data


class AgentTransport(Transport):
    """The registered tool handler with JSON arguments, exactly as Hermes calls it."""
    name = "agent"

    def __init__(self, handlers: Mapping[str, Callable[..., Awaitable[str]]]):
        self.handlers = handlers

    async def step(self, tool, args):
        raw = await self.handlers[tool](json.loads(json.dumps(args)))
        answer = json.loads(raw)
        return bool(answer.get("ok")), int(answer.get("http_status") or 0), answer.get("data", answer)


# ------------------------------------------------------------------------------------------------ targets
def discover(api, tree: Path, catalogs: Mapping[str, Any]) -> list[lib.Target]:
    """Every local target of the product's catalogs (image, video, audio); paid and subscription ones are left out."""
    out: list[lib.Target] = []
    seen: set[str] = set()
    entries = api._image_workflow_module().entries()
    for target_id, (family, entry) in entries.items():
        desc = entry["descriptor"]
        if lib.is_paid(desc) or lib.is_paid(entry) or family["id"] == "gpt_image":
            continue
        manifest = _manifest(tree, target_id)
        edit = bool(desc["capabilities"].get("edit"))
        out.append(lib.Target(target_id, "image", "image_workflow", desc.get("label") or target_id,
                              extra={"edit": edit, "json_prompt": (manifest.get("prompt") or {}).get("format") == "json_object",
                                     "controls": desc["controls"], "family": family["id"]}))
        seen.add(target_id)
    for family in catalogs["models"].get("families", []):
        for variant in family.get("variants", []):
            for target_id in variant.get("suite_targets") or []:
                if target_id in seen or target_id.startswith("gpt-image") or target_id.startswith("minimax-h3"):
                    continue
                seen.add(target_id)
                if target_id in _PRODUCER_TARGETS:
                    out.append(lib.Target(target_id, "image", "image_producer", f"{family['id']} {variant['id']}"))
    for capability, edit in _edit_capability_targets(catalogs.get("edit_caps")).items():
        if capability in seen:
            continue
        seen.add(capability)
        out.append(lib.Target(capability, "image", "image_edit", f"{edit['label']} {edit['operation']}", extra=edit))
    for provider in catalogs["generation"].get("providers", []):
        if lib.is_paid(provider) or provider.get("location") not in (None, "local"):
            continue
        for target in provider.get("targets", []):
            tid = target["id"]
            if tid in seen:
                continue
            seen.add(tid)
            if tid in _CONTINUATION:
                out.append(lib.Target(tid, "video", "video", target.get("label", tid),
                                      extra={"provider_id": provider["id"], "controls": target.get("controls", []),
                                             "needs": list(_CONTINUATION[tid]), "continuation": True}))
            else:
                out.append(lib.Target(tid, "video", "video", target.get("label", tid),
                                      extra={"provider_id": provider["id"], "controls": target.get("controls", []),
                                             "keyframes": tid in ("minimax-h3-frames-v1", "minimax-h3-references-v1")}))
    for target in catalogs["voice"].get("targets", []):
        clip = target.get("voice_from") == "clip"
        out.append(lib.Target(target["id"], "audio", "voice", target.get("label", target["id"]),
                              extra={"controls": target.get("controls", []), "clip": clip, **({"needs": [VOICE_DESIGN]} if clip else {})}))
    for target in catalogs["music"].get("targets", []):
        out.append(lib.Target(target["id"], "audio", "music", target.get("label", target["id"]),
                              extra={"controls": target.get("controls", [])}))
    return [_with_models(tree, target) for target in out]


def _with_models(tree: Path, target: lib.Target) -> lib.Target:
    """The model files the target's pinned graph loads (printed by --dry-run, used to order jobs by model family)."""
    models = models_of(tree, target.extra.get("workflow") or target.id)
    group = models[0] if models else (target.extra.get("family") or target.id)  # the first loaded model: one swap per group
    return lib.Target(target.id, target.kind, target.surface, target.label, target.job, target.no_job,
                      {**target.extra, "models": models, "group": group})


# Targets whose pinned graph is another target's workflow folder (the adapter or registry reads it from there).
_WORKFLOW_OF = {"p-h3-image-lora-crop-edit-v1": "p-h3-image-lora-edit-v1", "minimax-h3-t2v-sampling-v2": "minimax-h3-t2v"}


def models_of(tree: Path, workflow_id: str) -> list[str]:
    """Every model-file name of a workflow graph (loader inputs, first the diffusion model or checkpoint), then the
    files its manifest lists that the graph does not name (a model folder such as OmniVoice's)."""
    workflow_id = _WORKFLOW_OF.get(workflow_id, workflow_id)
    for folder in (tree / "workflows", tree / "dashboard" / "workflows"):
        if not (folder / workflow_id).is_dir():
            continue
        path = folder / workflow_id / "workflow-api.json"
        graph = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
        found: list[str] = []
        for node in graph.values() if isinstance(graph, dict) else ():
            for key, value in ((node or {}).get("inputs") or {}).items():
                if isinstance(value, str) and value.lower().endswith(_MODEL_SUFFIXES) and value not in found:
                    found.insert(0, value) if key in ("unet_name", "ckpt_name") else found.append(value)
        models = _manifest(tree, workflow_id).get("models")
        rows = models if isinstance(models, list) else list(models.values()) if isinstance(models, dict) else []
        for row in rows:
            name = (row.get("name") or row.get("filename")) if isinstance(row, Mapping) else None
            if isinstance(name, str) and name not in found and name.replace("\\", "/").split("/")[-1] not in \
                    {f.replace("\\", "/").split("/")[-1] for f in found}:
                found.append(name)
        return found
    return []

def _manifest(tree: Path, target_id: str) -> dict:
    for folder in (tree / "workflows", tree / "dashboard" / "workflows"):
        path = folder / target_id / "manifest.json"
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
    return {}


def _edit_capability_targets(caps: Any) -> dict[str, dict[str, Any]]:
    """Area-edit targets of /image/edit/capabilities (families[].operations{op: {target_id}}), each with the edit the
    run sends: its family, variant and the first operation of ``_EDIT_OPERATIONS`` the family offers for that target."""
    found: dict[str, dict[str, Any]] = {}
    if not isinstance(caps, Mapping):
        return found
    for family in caps.get("families") or []:
        operations = family.get("operations") if isinstance(family, Mapping) else None
        if not isinstance(operations, Mapping):
            continue
        for op in _EDIT_OPERATIONS + tuple(o for o in operations if o not in _EDIT_OPERATIONS):
            cap = operations.get(op)
            # w45-s18 item 1: a wired target is listed whatever its live availability; an operation the engine
            # cannot take keeps its reason and fails phase A (and is not sent in B/C), it never drops out of the run.
            tid = cap.get("target_id") if isinstance(cap, Mapping) else None
            if isinstance(tid, str) and not tid.startswith("gpt-image") and tid not in found:
                found[tid] = {"family": family.get("family"), "variant": family.get("variant"), "operation": op,
                              "method": cap.get("method"), "label": family.get("label") or family.get("family"),
                              "workflow": tid}
            if isinstance(tid, str) and tid in found and cap.get("available") is False and "unavailable" not in found[tid]:
                found[tid]["unavailable"] = str(cap.get("reason") or f"the product offers {op} of {tid} as unavailable")
    return found


# ------------------------------------------------------------------------------------------------ readiness (phase A)
async def readiness(page: Transport, target: lib.Target, catalogs: Mapping[str, Any]) -> dict[str, Any]:
    """Can this target take a job on the live engine now? ``{ok, kind, reason, answer}``; only GETs reach the engine."""
    if target.surface == "image_edit" and target.extra.get("unavailable"):
        # w45-s18 item 1: the product's own live layer said unavailable; a failing row, never dropped, never ready.
        return {"ok": False, "kind": lib.NOT_READY, "reason": str(target.extra["unavailable"])}
    single = _single_readiness()
    if target.surface in ("image_workflow", "image_edit", "image_producer") and single is not None:
        # The product's one answer. Area edits and the Krea 2 producer take it as soon as the tree's function knows
        # them (lane s4); a tree whose function answers unknown_target for them keeps the answer below.
        answer = await single(target.id)
        if target.surface == "image_workflow" or answer.get("state") != "unknown_target":
            cell = _health_cell(answer.get("ready") is True, answer)
            return {**cell, "source": f"{READINESS_MODULE}.{READINESS_FUNCTION}"}
    if target.surface == "image_workflow":
        prompt = '{"caption": "Static check"}' if target.extra.get("json_prompt") else PROMPT
        ok, status, data = await page.step("continuo_image_workflow_health", {
            "schema": "studio.image-workflow-request/1", "target_id": target.id, "prompt": prompt, "controls": {},
            "references": [{"image_producer_job_id": "imgjob_" + "0" * 32, "role": "target"}] if target.extra.get("edit") else []})
        return _health_cell(ok and data.get("state") == "ready_static", data)
    if target.surface == "video":
        ok, status, data = await page.step("continuo_target_health", {"provider_id": target.extra["provider_id"], "target_id": target.id})
        return _health_cell(ok and data.get("state") == "ready_static", data)
    if target.surface in ("voice", "music"):
        rows = catalogs["voice" if target.surface == "voice" else "music"].get("targets", [])
        row = next((r for r in rows if r.get("id") == target.id), {})
        health = row.get("health") or {}
        return _health_cell(health.get("ready") is True, health)
    if target.surface == "image_producer":
        for family in catalogs["models"].get("families", []):
            for variant in family.get("variants", []):
                if target.id in (variant.get("suite_targets") or []):
                    health = variant.get("health") or {}
                    return _health_cell(health.get("state") == "ready" and health.get("selectable") is not False, health)
        return {"ok": False, "kind": lib.NOT_READY, "reason": "not in the model catalog"}
    if target.surface == "image_edit":
        # The product has no live readiness for area-edit targets: /image/edit/capabilities reads a static file
        # (image_edit_capabilities.v1.json). Reported as its own kind, never as ready (a gap in the product, see report).
        return {"ok": False, "kind": lib.NO_LIVE_CHECK,
                "reason": "the product answers area-edit readiness from a static file, not from the engine"}
    return {"ok": False, "kind": lib.NOT_READY, "reason": f"no readiness for surface {target.surface}"}


def _single_readiness():
    """The product's one readiness function when this tree has it, else None (the run then asks the health route)."""
    if API is None:
        return None
    import importlib
    try:
        module = importlib.import_module(API._image_contract_module().__package__ + "." + READINESS_MODULE)
    except ModuleNotFoundError:
        return None
    return getattr(module, READINESS_FUNCTION, None)


def _health_cell(ready: bool, data: Any) -> dict[str, Any]:
    if ready:
        return {"ok": True, "kind": "ready", "answer": data}
    reason = _reason_of(data)
    return {"ok": False, "kind": lib.NOT_READY if lib.names_cause(data) else lib.REFUSED_NO_CAUSE,
            "reason": reason or "not ready; the answer names no cause", "answer": data}


def _reason_of(data: Any) -> str:
    if not isinstance(data, Mapping):
        return ""
    parts = []
    for key in ("schema_mismatches", "missing_files", "missing_classes", "reasons", "missing_nodes"):
        value = data.get(key)
        if isinstance(value, list) and value:
            parts.append(f"{key}: {', '.join(map(str, value))[:200]}")
    for key in ("reason_code", "reason", "reason_detail", "reason_text"):
        if isinstance(data.get(key), str) and data[key]:
            parts.append(f"{key}: {data[key]}")
    error = data.get("error")
    if isinstance(error, Mapping):
        parts.append(f"{error.get('code')}: {error.get('message')}")
    elif isinstance(error, str):
        parts.append(error)
    return "; ".join(parts)


# ------------------------------------------------------------------------------------------------ jobs (phases B and C)
class Refused(Exception):
    def __init__(self, step: str, data: Any, status: int):
        super().__init__(step)
        self.step, self.data, self.status = step, data, status


class Context:
    """One throwaway project per phase and what a job needs from the run (ids from the ledger, the queue gate)."""

    def __init__(self, transport: Transport, project: dict, directory: Path, ids: dict, gate, timeout: float, ffprobe: str,
                 *, earlier: Mapping[str, Any] | None = None, engine_get: Callable[[str], Awaitable[Any]] | None = None,
                 note: Callable[..., None] | None = None, phase: str = "?"):
        self.t, self.project, self.directory, self.ids, self.gate = transport, project, directory, ids, gate
        self.timeout, self.ffprobe = timeout, ffprobe
        self.trail: list[dict[str, Any]] = []
        self.earlier = dict(earlier or {})  # this phase's results so far, by target id (ledger rows of every invocation)
        self.engine_get, self.note, self.phase = engine_get, note or (lambda **_: None), phase
        self.before_ids: set[str] | None = None  # engine prompt ids seen right before this job's submit (music, voice)
        self.resumed = False  # the same ids as a run that was stopped (the ledger had an intent and no result)

    @property
    def scope(self) -> str:
        return f"film_owner:{self.project['project_id']}"

    @property
    def ref(self) -> dict:
        return {"project_id": self.project["project_id"]}

    async def call(self, tool: str, args: dict, *, refuse: bool = True) -> Any:
        ok, status, data = await self.t.step(tool, args)
        self.trail.append({"tool": tool, "ok": ok, "http_status": status, "answer": _clip(data)})
        if not ok and refuse:
            raise Refused(tool, data, status)
        return data

    async def wait(self, read: Callable[[], Awaitable[tuple[bool, Any]]], what: str) -> Any:
        end = time.monotonic() + self.timeout
        delay = 0.5
        while time.monotonic() < end:
            done, value = await read()
            if done:
                return value
            await asyncio.sleep(delay)
            delay = min(delay * 1.5, 5.0)
        raise TimeoutError(f"{what} did not finish within {self.timeout:g} s")


def _clip(value: Any, limit: int = 4000) -> Any:
    text = json.dumps(value, ensure_ascii=False, default=str)
    return value if len(text) <= limit else {"clipped": text[:limit]}


def plan(target: lib.Target) -> dict[str, Any]:
    """The job the run would send for a target (printed by --dry-run)."""
    body = _plan(target)
    return {**body, "models": list(target.extra.get("models") or []), "uploads": uploads_of(target),
            **({"needs": list(target.extra["needs"])} if target.extra.get("needs") else {})}


def uploads_of(target: lib.Target) -> int:
    """Files the product uploads to the engine for this job (ComfyUI /upload/image), as the page's job does."""
    if target.surface == "image_edit" or (target.surface == "image_workflow" and target.extra.get("edit")):
        return 1  # the picture (or its crop) to ComfyUI's temp folder
    if target.surface == "video" and target.extra.get("continuation"):
        return 2 * len(target.extra.get("needs") or ())  # each source take staged as a pair: mp4 + .mctx sidecar
    if target.surface == "video" and target.extra.get("keyframes"):
        return 1
    if target.surface == "voice" and target.extra.get("clip"):
        return 1  # the voice clip cut to its IN/OUT
    return 0


def _plan(target: lib.Target) -> dict[str, Any]:
    if target.surface == "image_edit":
        return {"route": "/image/edit", "target_id": target.id, "operation": target.extra.get("operation"),
                "model": {"family": target.extra.get("family"), "variant": target.extra.get("variant")},
                "area": ("one box " + json.dumps(EDIT_BOX["bbox"])) if target.extra.get("operation") == "box"
                else "a 128x128 mask in the middle of one imported 512x512 PNG", "variants": 1, "seed": SEED}
    if target.surface == "video" and target.extra.get("continuation"):
        return {"route": "/submit", "target_id": target.id, "args": _video_args(target),
                "takes": [f"the take of {need} from this phase" for need in target.extra.get("needs") or ()]}
    if target.surface == "voice" and target.extra.get("clip"):
        return {"route": "/voice/import + /voice/generate", "target_id": target.id, "line": CLONE_LINE, "count": 1, "seeds": [SEED],
                "clip": f"the voice take of {VOICE_DESIGN} from this phase, imported as a clip"}
    if target.surface == "image_workflow":
        controls = lib.smallest_controls(target.extra.get("controls", []), SEED)
        return {"route": "/projects/image-producer/workflow-submit", "target_id": target.id, "controls": controls,
                "prompt": _image_prompt(target), "references": ["one imported 512x512 PNG as target"] if target.extra.get("edit") else []}
    if target.surface == "image_producer":
        return {"route": "/projects/image-producer/submit", "prompt": PROMPT, "seed": SEED, "width": 512, "height": 512}
    if target.surface == "video":
        return {"route": "/submit", "target_id": target.id, "args": _video_args(target),
                **({"keyframes": "one 512x288 still at frame 0"} if target.extra.get("keyframes") else {})}
    if target.surface == "music":
        return {"route": "/music/gen/generate", "target_id": target.id, "values": _music_values(target), "count": 1, "seeds": [SEED]}
    if target.surface == "voice":
        return {"route": "/voice/generate", "target_id": target.id, "line": VOICE_LINE, "count": 1, "seeds": [SEED]}
    return {"route": None}


def _image_prompt(target: lib.Target) -> str:
    return json.dumps({"caption": PROMPT}) if target.extra.get("json_prompt") else PROMPT


def _video_args(target: lib.Target) -> dict:
    """Every scalar control at the catalog's default (what a caller copies from the catalog), then the smallest job:
    the shortest duration, the smallest megapixels option, a fixed seed. Media roles are added by the job."""
    args: dict[str, Any] = {}
    for control in target.extra.get("controls", []):
        cid, default = control.get("id"), control.get("default")
        if cid and default is not None and not isinstance(default, (list, dict)):
            args[cid] = default
    args.update(lib.smallest_controls(target.extra.get("controls", []), SEED))
    args["prompt"] = "A slow push in on a red apple on a wooden table."
    if target.extra.get("continuation"):
        args["prompt"] = "The camera keeps pushing in on the red apple."
    return args


def _music_values(target: lib.Target) -> dict:
    by_id = {c.get("id"): c for c in target.extra.get("controls", [])}
    values: dict[str, Any] = {}
    if "prompt" in by_id:
        values["prompt"] = "a calm piano phrase"
    if "instrument" in by_id:
        values["instrument"] = "piano"
    if "caption" in by_id:  # ACE Music Flash: a short take under a 10 s ceiling
        values["caption"] = "a calm piano phrase"
        if "max_length" in by_id:
            values["max_length"] = 10.0
    if "length" in by_id:
        values["length"] = max(1, by_id["length"].get("min") or 1)
    if "bars" in by_id:
        options = by_id["bars"].get("options") or [4]
        values["bars"] = min(o for o in options if isinstance(o, int)) if any(isinstance(o, int) for o in options) else 4
    if "stages" in by_id:
        values["stages"] = "notes"
    return values


async def run_job(ctx: Context, target: lib.Target) -> dict[str, Any]:
    """One job end to end: submit, wait, read the result, check the file. ``{ok, kind, seconds, ...}``."""
    started = time.monotonic()
    blocked = _blocked(ctx, target)
    if blocked:
        return {"ok": False, "kind": lib.BLOCKED, "seconds": 0.0, "reason": blocked}
    try:
        import release_run_jobs as jobs  # area edits, voice and music (a module of its own; it imports this one)
        runner = {"image_workflow": _image_workflow, "image_producer": _image_producer, "video": _video,
                  "music": jobs.music, "voice": jobs.voice, "image_edit": jobs.image_edit}[target.surface]
        facts = await runner(ctx, target)
        return {"ok": True, "kind": "ok", "seconds": time.monotonic() - started, **facts}
    except Refused as exc:
        return {"ok": False, "kind": lib.refusal_kind(exc.data), "seconds": time.monotonic() - started,
                "reason": f"{exc.step} refused: {_reason_of(exc.data if isinstance(exc.data, Mapping) else {}) or json.dumps(exc.data)[:300]}",
                "refusal": exc.data, "http_status": exc.status}
    except TimeoutError as exc:
        return {"ok": False, "kind": lib.TIMEOUT, "seconds": time.monotonic() - started, "reason": str(exc)}
    except _BadOutput as exc:
        return {"ok": False, "kind": lib.BAD_OUTPUT, "seconds": time.monotonic() - started, "reason": str(exc)}
    except jobs.Interrupted as exc:
        ids = list(ctx.ids.get("engine_prompt_ids") or [])
        engine = await jobs.engine_state(ctx.engine_get, ids) if ctx.engine_get is not None else {"state": "unknown", "prompt_ids": ids}
        return {"ok": False, "kind": lib.INTERRUPTED, "seconds": time.monotonic() - started, "engine": engine, "take": _clip(exc.take, 800),
                "reason": "the take queue lived in the stopped run; " + lib.engine_state_sentence(engine)}


class _BadOutput(Exception):
    pass


def _blocked(ctx: Context, target: lib.Target) -> str:
    """A job that continues a result of this phase names the job it waits for when that job did not come back."""
    for need in target.extra.get("needs") or ():
        cell = ctx.earlier.get(need)
        if not isinstance(cell, Mapping):
            return f"needs the result of {need} in phase {ctx.phase}, which has not run"
        if not cell.get("ok") or not cell.get("saved_path") or not Path(cell["saved_path"]).is_file():
            why = cell.get("kind") if not cell.get("ok") else "its file is gone"
            return f"needs the result of {need} in phase {ctx.phase}, which did not come back ({why})"
    return ""


def _png(width: int = 512, height: int = 512) -> bytes:
    from PIL import Image
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (180, 60, 50)).save(buffer, format="PNG")
    return buffer.getvalue()


async def _image_poll(ctx: Context, job_id: str) -> dict:
    async def read():
        data = await ctx.call("continuo_image_poll", {"schema": "studio.image-producer-operation/1", "kind": "image_producer_status",
                                                      "owner_scope": ctx.scope, "image_producer_job_id": job_id}, refuse=False)
        state = data.get("state") if isinstance(data, Mapping) else None
        if state in ("failed", "quarantined", "cancelled", "provider_failed"):
            raise Refused("continuo_image_poll", data, 200)
        return state == "published", data
    return await ctx.wait(read, f"picture {job_id}")


async def _image_picture(ctx: Context, job_id: str, expected: tuple[int, int] | None) -> dict:
    data = await ctx.call("continuo_image_picture", {"schema": "studio.image-producer-operation/1", "kind": "image_producer_picture",
                                                     "owner_scope": ctx.scope, "image_producer_job_id": job_id})
    raw = next((data[k] for k in ("data_b64", "png_b64", "bytes_b64", "image_b64") if isinstance(data.get(k), str)), None)
    if raw is None:
        raw = next((v for v in data.values() if isinstance(v, str) and len(v) > 200), None)
    if raw is None:
        raise _BadOutput("the picture answer carries no picture bytes")
    from PIL import Image
    try:
        picture = Image.open(io.BytesIO(base64.b64decode(raw.split(",", 1)[-1])))
        picture.load()
    except Exception as exc:  # noqa: BLE001 - any decode error is a bad output
        raise _BadOutput(f"the picture does not decode: {type(exc).__name__}") from exc
    if expected and picture.size != tuple(expected):
        raise _BadOutput(f"picture is {picture.size[0]}x{picture.size[1]}, expected {expected[0]}x{expected[1]}")
    return {"output": {"width": picture.size[0], "height": picture.size[1]}}


async def _imported_picture(ctx: Context) -> str:
    data = await ctx.call("continuo_image_import", {"schema": "studio.image-import-request/1", "owner_scope": ctx.scope,
                                                    "operation_id": ctx.ids["import_operation_id"],
                                                    "data_b64": base64.b64encode(_png()).decode(), "file_name": "release-run-source.png"})
    job_id = data.get("image_producer_job_id")
    if not isinstance(job_id, str):
        raise Refused("continuo_image_import", data, 200)
    if data.get("state") != "published":
        await _image_poll(ctx, job_id)
    return job_id


async def _image_workflow(ctx: Context, target: lib.Target) -> dict:
    controls = lib.smallest_controls(target.extra.get("controls", []), SEED)
    references = []
    if target.extra.get("edit"):
        references = [{"image_producer_job_id": await _imported_picture(ctx), "role": "target"}]
    health = await ctx.call("continuo_image_workflow_health", {"schema": "studio.image-workflow-request/1", "target_id": target.id,
                                                                "prompt": _image_prompt(target), "controls": controls, "references": references})
    if health.get("state") != "ready_static" and not SUBMIT_UNREADY:
        raise Refused("continuo_image_workflow_health", health, 200)
    await ctx.gate()
    data = await ctx.call("continuo_image_workflow_submit", {"schema": "studio.image-workflow-request/1", "owner_scope": ctx.scope,
                                                             "operation_id": ctx.ids["operation_id"], "target_id": target.id,
                                                             "prompt": _image_prompt(target), "controls": controls, "references": references})
    job_id = data["image_producer_job_id"]
    ctx.ids["product_job_id"] = job_id
    status = await _image_poll(ctx, job_id)
    spec = data.get("render_spec") or {}
    expected = (spec.get("width"), spec.get("height")) if isinstance(spec.get("width"), int) else None
    return {"product_job_id": job_id, **await _image_picture(ctx, job_id, expected), "status": _clip(status, 600)}


async def _image_producer(ctx: Context, target: lib.Target) -> dict:
    await ctx.gate()
    data = await ctx.call("continuo_image_submit", {"schema": "studio.image-producer-operation/1", "kind": "image_producer_submit",
                                                    "owner_scope": ctx.scope, "operation_id": ctx.ids["operation_id"],
                                                    "prompt": PROMPT, "seed": SEED, "width": 512, "height": 512,
                                                    "render_spec": DEFAULT_RENDER_SPEC})
    job_id = data["image_producer_job_id"]
    ctx.ids["product_job_id"] = job_id
    await _image_poll(ctx, job_id)
    return {"product_job_id": job_id, **await _image_picture(ctx, job_id, (512, 512))}


def _still(ctx: Context) -> Path:
    media = ctx.directory / "media"
    media.mkdir(parents=True, exist_ok=True)
    path = media / "release-run-still.png"
    if not path.exists():
        path.write_bytes(_png(512, 288))
    return path


async def _video(ctx: Context, target: lib.Target) -> dict:
    args = _video_args(target)
    if target.extra.get("continuation"):
        needs = target.extra.get("needs") or ()
        args["source"] = ctx.earlier[needs[0]]["saved_path"]
        if len(needs) > 1:
            args["target"] = ctx.earlier[needs[1]]["saved_path"]
    if target.extra.get("keyframes"):
        still = str(_still(ctx))
        if target.id == "minimax-h3-frames-v1":
            args["keyframes"] = [{"source": still, "frame": 0}]
        else:
            args["reference_images"] = [still]
    health = await ctx.call("continuo_target_health", {"provider_id": target.extra["provider_id"], "target_id": target.id})
    if health.get("state") != "ready_static" and not SUBMIT_UNREADY:
        raise Refused("continuo_target_health", health, 200)
    await ctx.gate()
    body = {"schema": "studio.generation-request/1", "provider_id": target.extra["provider_id"], "target_id": target.id,
            "client_request_id": ctx.ids["client_request_id"], "args": args,
            # a typed name: the project's default name carries the time, so an exact retry would name another file
            "requested_basename": ctx.ids.get("basename") or f"release-run-{target.id}.mp4",
            "project_id": ctx.project["project_id"], "project_ref": ctx.ref}
    data = await ctx.call("continuo_video_submit", body)
    job_id = (data.get("details") or {}).get("id")
    if not isinstance(job_id, str):
        raise Refused("continuo_video_submit", data, 200)
    ctx.ids["product_job_id"] = job_id

    async def read():
        polled = await ctx.call("continuo_video_poll", {"id": job_id, "expected_project_id": ctx.project["project_id"]}, refuse=False)
        details = polled.get("details") or {}
        if details.get("status") in ("failed", "moderated", "cancelled"):
            raise Refused("continuo_video_poll", polled, 200)
        return details.get("status") == "ready" and bool(details.get("saved_path")), polled
    polled = await ctx.wait(read, f"take {job_id}")
    saved = Path(polled["details"]["saved_path"])
    probe = _probe(ctx.ffprobe, saved)
    want = float(args.get("duration_seconds", 4))
    continuation = _find(polled, "continuation")
    if isinstance(continuation, Mapping) and isinstance(continuation.get("new_frames"), int):
        want = continuation["new_frames"] / 24.0  # the new part of a continuation take (snapped to the H3 frame grid)
    if probe["video_seconds"] is None or abs(probe["video_seconds"] - want) > 1.0:
        raise _BadOutput(f"take lasts {probe['video_seconds']} s, expected about {want:g} s")
    facts = {"product_job_id": job_id, "provider_job_id": polled["details"].get("provider_job_id"), "output": probe,
             "saved_path": str(saved)}
    mctx = _find(polled, "mctx")
    if target.id in (T2V, T2V_SAMPLING) or target.extra.get("continuation"):
        # A take the continuation targets continue: its .mctx sidecar must lie beside it (h3_mctx.sidecar_path).
        sidecar = saved.with_name(saved.stem + ".mctx.safetensors")
        facts["sidecar"] = sidecar.is_file()
        if not sidecar.is_file():
            raise _BadOutput(f"the take {saved.name} came back without its .mctx sidecar; it cannot be continued")
    if isinstance(mctx, Mapping):
        facts["mctx"] = {k: mctx.get(k) for k in ("relation", "delivered_frames", "pinned_head_frames", "pinned_tail_frames") if k in mctx}
    if isinstance(continuation, Mapping):
        facts["continuation"] = _clip(continuation, 600)
    return facts


def _find(data: Any, key: str, depth: int = 0) -> Any:
    """The first value under ``key`` in a nested answer (the poll carries take facts under details)."""
    if depth > 4:
        return None
    if isinstance(data, Mapping):
        if key in data:
            return data[key]
        for value in data.values():
            found = _find(value, key, depth + 1)
            if found is not None:
                return found
    return None


def _project_file(directory: Path, file: Any) -> Path:
    if isinstance(file, str) and file:
        path = Path(file)
        return path if path.is_absolute() else directory / path
    files = sorted(directory.rglob("*.flac"), key=lambda p: p.stat().st_mtime)
    if not files:
        raise _BadOutput("no sound file in the project")
    return files[-1]


def _probe(ffprobe: str, path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise _BadOutput(f"the output file {path.name} does not exist")
    exe = ffprobe or shutil.which("ffprobe") or "ffprobe"
    answer = subprocess.run([exe, "-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration",
                             "-of", "json", str(path)], capture_output=True, text=True, timeout=60)
    if answer.returncode != 0:
        raise _BadOutput(f"{path.name} does not decode: {answer.stderr.strip()[:200]}")
    doc = json.loads(answer.stdout or "{}")
    streams = doc.get("streams") or []
    video = next((s for s in streams if s.get("codec_type") == "video"), {})
    audio = next((s for s in streams if s.get("codec_type") == "audio"), {})
    total = float((doc.get("format") or {}).get("duration") or 0) or None

    def seconds(stream):
        try:
            return float(stream.get("duration")) if stream else None
        except (TypeError, ValueError):
            return total if stream else None
    return {"file": path.name, "bytes": path.stat().st_size, "width": video.get("width"), "height": video.get("height"),
            "video_seconds": seconds(video), "audio_seconds": seconds(audio)}


def new_ids(target: lib.Target) -> dict[str, str]:
    """Stable ids for one job, kept in the ledger before the submit: a rerun replays them (no duplicate job)."""
    return {"operation_id": "imgop_" + secrets.token_hex(16), "import_operation_id": "imgop_" + secrets.token_hex(16),
            "target_id": target.id,
            "client_request_id": "release-run-" + secrets.token_hex(12), "request_id": "rr" + secrets.token_hex(12),
            "voice_id": "voice_" + secrets.token_hex(6), "line_id": "line_" + secrets.token_hex(6),
            "basename": f"release-run-{target.id}-{secrets.token_hex(4)}.mp4"}
