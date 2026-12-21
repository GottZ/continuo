"""Record a ComfyUI's /object_info for the pinned workflows, read only, and build the test fixture from it.

    python scripts/object-info-capture.py capture --base http://127.0.0.1:8188 --raw <dir outside the repo>
    python scripts/object-info-capture.py fixture --raw <that dir> --version 0.49.0

``capture`` sends GET requests only, to the one origin ``--base`` names (http://127.0.0.1:<port> or
http://localhost:<port>, nothing else; a redirect is refused, never followed, and no proxy is used): /system_stats,
/queue and /history (before and after, to show nothing was queued by the capture), /object_info/<class> for every class
a compile sends (each manifest's required_classes, every class_type of every workflow graph, the classes the H3 controls
add, every class the generation package's compile code names: its *_CLASSES lists and each ``"class_type": "<Class>"``
node it builds, the image-edit adapters' latent-mask nodes included; plus ResolutionSelector, BasicScheduler and
KSamplerSelect) and the full /object_info once. It never posts, never queues and never changes the server; it does not
look at what the server is doing (a busy queue is read like an idle one). Raw
answers are written byte for byte to ``--raw`` (outside the repository: the full answer lists the artist's files),
with requests.json (path, status, bytes, sha256 of each answer).

``fixture`` writes tests/backend/fixtures/h3/object_info_pinned_<version>.json and its .manifest.json: each class answer
re-serialized with sort_keys and indent 1, the combo lists of user files (TRIMMED) cut to the file names the pinned
workflows use (the rule of object_info_pinned_0.41.0.json and _0.48.0.json). Classes the server does not have are
listed in the manifest as missing, not invented.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import http.client
import importlib.util
import json
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GENERATION = ROOT / "backend" / "film-suite" / "dashboard" / "generation"
FIXTURES = ROOT / "tests" / "backend" / "fixtures" / "h3"
EXTRA = ("ResolutionSelector", "BasicScheduler", "KSamplerSelect")
# Inputs whose combo lists name the artist's files: cut to the names the pinned workflows use.
TRIMMED = ("CLIPLoader.clip_name", "CheckpointLoaderSimple.ckpt_name", "Drama3CodecLoader.codec_name", "Drama3Loader.model_name",
           "H3LoadMCtx.clip", "LoadAudio.audio", "LoadImage.image", "LoadVideo.file", "LoraLoaderBypassModelOnly.lora_name",
           "LoraLoaderModelOnly.lora_name", "MelBandRoFormerModelLoader.model_name", "MinimaxH3LatentUpscaler3D.model_name",
           "ModelPatchLoader.name", "UNETLoader.unet_name", "VAELoader.vae_name")


def _json_files(pattern: str) -> list[Path]:
    return sorted((ROOT / "workflows").glob(pattern))


def _compile_classes() -> set[str]:
    """The classes the generation package's compile code sends: every module-level ``*_CLASSES`` list of class names
    (the adapters' REQUIRED_CLASSES with the nodes they add at compile time) and every ``{"class_type": "<Class>"}``
    node literal; plus the H3 controls' tables (NEEDS, SPLIT_NEEDS, NOISE_NODES), read from the module itself."""
    found: set[str] = set()
    for path in sorted(GENERATION.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, (ast.Assign, ast.AnnAssign)) and node in tree.body and node.value is not None:
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                named = [t.id for t in targets if isinstance(t, ast.Name) and t.id.endswith("_CLASSES")]
                value = node.value.args[0] if isinstance(node.value, ast.Call) and node.value.args else node.value
                if named and isinstance(value, (ast.Tuple, ast.List, ast.Set)):
                    found.update(item.value for item in value.elts if isinstance(item, ast.Constant) and isinstance(item.value, str))
            elif isinstance(node, ast.Dict):
                for key, value in zip(node.keys, node.values):
                    if (isinstance(key, ast.Constant) and key.value == "class_type" and isinstance(value, ast.Constant)
                            and isinstance(value.value, str)):
                        found.add(value.value)
    spec = importlib.util.spec_from_file_location("object_info_capture_h3_controls", GENERATION / "h3_controls.py")
    controls = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(controls)
    found.update(need[0] for needs in [*controls.NEEDS.values(), controls.SPLIT_NEEDS] for need in needs)
    found.update(class_type for class_type, _inputs in controls.NOISE_NODES.values())
    return found


def classes() -> list[str]:
    """Every class a compile sends (manifests, workflow graphs, the generation package's compile code, H3 controls)
    plus EXTRA."""
    found = set(EXTRA)
    for path in _json_files("*/manifest.json"):
        found.update(json.loads(path.read_text(encoding="utf-8")).get("required_classes") or [])
    for path in _json_files("**/*.json"):
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            continue
        if isinstance(doc, dict):
            found.update(node["class_type"] for node in doc.values() if isinstance(node, dict) and isinstance(node.get("class_type"), str))
    found |= _compile_classes()
    return sorted(found)


def used_values() -> set[str]:
    """Every literal string input of every workflow graph node (any workflows/**/*.json node with a class_type) and
    every model file name of the manifests."""
    values: set[str] = set()
    for path in _json_files("**/*.json"):
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            continue
        nodes = doc.values() if isinstance(doc, dict) else []
        for node in nodes:
            if isinstance(node, dict) and isinstance(node.get("class_type"), str) and isinstance(node.get("inputs"), dict):
                values.update(v for v in node["inputs"].values() if isinstance(v, str))
        if path.name == "manifest.json" and isinstance(doc, dict):
            models = doc.get("models") or {}
            for model in (models.values() if isinstance(models, dict) else models):
                if isinstance(model, dict) and isinstance(model.get("filename"), str):
                    values.add(model["filename"])
    return values


def _origin(base: str) -> tuple[str, int]:
    """(host, port) of the one local origin ``base`` names; anything else is refused."""
    try:
        parts = urllib.parse.urlsplit(base)
        port = parts.port
    except ValueError:
        port, parts = None, None
    # Exactly scheme, host and port: user info, a path, a query or a fragment make the text differ and are refused.
    if (parts is None or parts.scheme != "http" or parts.hostname not in ("127.0.0.1", "localhost") or port is None
            or base.rstrip("/") != f"http://{parts.hostname}:{port}"):
        raise SystemExit("capture reads one local ComfyUI only: --base must be http://127.0.0.1:<port> or http://localhost:<port>.")
    return parts.hostname, port


def capture(base: str, raw: Path) -> int:
    host, port = _origin(base)
    raw = raw.resolve()
    if raw == ROOT or ROOT in raw.parents:
        raise SystemExit("the raw answers list the artist's files: write them outside the repository")
    (raw / "object_info").mkdir(parents=True, exist_ok=True)
    log: list[dict] = []

    def get(path: str) -> bytes:
        # http.client talks to this one origin only: it follows no redirect and uses no proxy.
        connection = http.client.HTTPConnection(host, port, timeout=120)
        try:
            connection.request("GET", path)
            answer = connection.getresponse()
            body = answer.read()
        finally:
            connection.close()
        if 300 <= answer.status < 400:
            raise SystemExit(f"ComfyUI at {host}:{port} answered {path} with a redirect ({answer.status}); the capture "
                             f"follows none and reads that one server only.")
        if answer.status != 200:
            raise SystemExit(f"ComfyUI at {host}:{port} answered {path} with status {answer.status}; nothing more was read.")
        log.append({"method": "GET", "path": path, "status": answer.status, "bytes": len(body),
                    "sha256": hashlib.sha256(body).hexdigest(), "at": time.strftime("%Y-%m-%dT%H:%M:%S")})
        return body
    (raw / "system_stats.json").write_bytes(get("/system_stats"))
    (raw / "queue-before.json").write_bytes(get("/queue"))
    (raw / "history-before.json").write_bytes(get("/history"))
    for name in classes():
        (raw / "object_info" / f"{name}.json").write_bytes(get("/object_info/" + urllib.parse.quote(name)))
    (raw / "object_info_full.json").write_bytes(get("/object_info"))
    (raw / "queue-after.json").write_bytes(get("/queue"))
    (raw / "history-after.json").write_bytes(get("/history"))
    (raw / "requests.json").write_text(json.dumps(log, indent=1), encoding="utf-8")
    print(f"{len(log)} GET requests, nothing else")
    return 0


def _trim(info: dict, used: set[str]) -> list[str]:
    trimmed = []
    for pointer in TRIMMED:
        cls, name = pointer.split(".", 1)
        node = info.get(cls)
        if not isinstance(node, dict):
            continue
        for part in ("required", "optional"):
            spec = (node.get("input") or {}).get(part, {}).get(name)
            if not isinstance(spec, list) or not spec:
                continue
            if isinstance(spec[0], list):
                spec[0] = [value for value in spec[0] if value in used]
            elif len(spec) > 1 and isinstance(spec[1], dict) and isinstance(spec[1].get("options"), list):
                spec[1]["options"] = [value for value in spec[1]["options"] if value in used]
            else:
                continue
            trimmed.append(pointer)
    return sorted(set(trimmed))


def fixture(raw: Path, version: str, folder: Path = FIXTURES) -> int:
    used, info, sizes, missing = used_values(), {}, {}, []
    for name in classes():
        path = raw / "object_info" / f"{name}.json"
        body = path.read_bytes() if path.is_file() else b"{}"
        answer = json.loads(body)
        if name not in answer:
            missing.append(name)
            continue
        info[name] = answer[name]
        sizes[name] = {"bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}
    trimmed = _trim(info, used)
    stats = json.loads((raw / "system_stats.json").read_text(encoding="utf-8"))
    out = folder / f"object_info_pinned_{version}.json"
    out.write_text(json.dumps(info, indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    manifest = {"schema": "continuo.object-info-fixture/1", "fixture": out.name, "recorded_at": time.strftime("%Y-%m-%dT%H:%M"),
                "how": "scripts/object-info-capture.py: GET only, nothing queued; combo lists of user files cut to the file "
                       "names the pinned workflows use; every other byte of each class answer is the parsed answer "
                       "re-serialized with sort_keys and indent 1.",
                "trimmed_inputs": trimmed, "missing_classes": missing, "system": stats.get("system"), "classes": sizes}
    (folder / f"object_info_pinned_{version}.manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n",
                                                                           encoding="utf-8", newline="\n")
    print(f"wrote {out.as_posix()} ({len(info)} classes, {len(missing)} missing)")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="mode", required=True)
    one = sub.add_parser("capture")
    one.add_argument("--base", default="http://127.0.0.1:8188")
    one.add_argument("--raw", type=Path, required=True)
    two = sub.add_parser("fixture")
    two.add_argument("--raw", type=Path, required=True)
    two.add_argument("--version", required=True)
    two.add_argument("--out", type=Path, default=FIXTURES, help="folder for the fixture (default tests/backend/fixtures/h3)")
    args = parser.parse_args(argv)
    return capture(args.base, args.raw) if args.mode == "capture" else fixture(args.raw, args.version, args.out)


if __name__ == "__main__":
    raise SystemExit(main())
