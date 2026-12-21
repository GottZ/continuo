"""Record (or check) the pinned class schemas the node-schema review compares against.

    python scripts/schema-baseline.py --write   # write backend/film-suite/dashboard/generation/schema_baseline.json
    python scripts/schema-baseline.py --check   # exit 1 when the file differs from what the pin captures give

Each target's baseline is derived from the capture its fingerprint was pinned against (the same capture the
target's own fingerprint test re-derives from), keyed by the sha256 of the manifest's ``schema_fingerprint``.
The manifests themselves are not touched.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "backend" / "film-suite" / "dashboard" / "generation" / "schema_baseline.json"
H3 = ROOT / "tests" / "backend" / "fixtures" / "h3"
VSR = ROOT / "tests" / "backend" / "fixtures" / "vsr"
PIN_CAPTURE = {
    "minimax-h3-t2v": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-frames-v1": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-references-v1": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-finish-v1": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-extend-mctx-v1": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-prepend-mctx-v1": H3 / "object_info_pinned_0.41.0.json",
    "minimax-h3-bridge-mctx-v1": H3 / "object_info_pinned_0.41.0.json",
    "lbh-video-upscale-v1": H3 / "object_info_upscale_0.45.0.json",
    "relayvsr-video-upscale-v1": VSR / "object_info_relayvsr_0.44.0.json",
    "seedvr2-video-upscale-v1": VSR / "object_info_seedvr2_0.45.0.json",
}
# Versioned projections that reuse a pinned target's manifest fingerprint and graph.
PROJECTIONS = {"minimax-h3-t2v": ["minimax-h3-t2v-sampling-v2"]}


def _policy():
    spec = importlib.util.spec_from_file_location(
        "schema_baseline_script_policy", ROOT / "backend" / "film-suite" / "dashboard" / "generation" / "runtime_policy.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def build() -> bytes:
    policy = _policy()
    fingerprints: dict = {}
    for target, capture in PIN_CAPTURE.items():
        manifest = json.loads((ROOT / "workflows" / target / "manifest.json").read_text(encoding="utf-8"))
        graph = json.loads((ROOT / "workflows" / target / "workflow-api.json").read_text(encoding="utf-8"))
        info = json.loads(capture.read_text(encoding="utf-8"))
        key = policy.fingerprint_sha256(manifest["schema_fingerprint"])
        classes = policy.derive_baseline(graph, manifest, info)
        entry = fingerprints.setdefault(key, {"targets": [], "capture": capture.relative_to(ROOT).as_posix(), "classes": classes})
        if entry["classes"] != classes:
            raise SystemExit(f"{target}: same fingerprint, other baseline")
        entry["targets"] = sorted(set(entry["targets"]) | {target, *PROJECTIONS.get(target, [])})
    payload = {"schema": policy.BASELINE_SCHEMA, "fingerprints": dict(sorted(fingerprints.items()))}
    return (json.dumps(payload, indent=1, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    data = build()
    if args.write:
        OUT.write_bytes(data)
        print(f"wrote {OUT.relative_to(ROOT).as_posix()} ({len(data)} bytes)")
        return 0
    if not OUT.exists() or OUT.read_bytes().replace(b"\r\n", b"\n") != data:
        print(f"{OUT.relative_to(ROOT).as_posix()} differs from the pin captures")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
