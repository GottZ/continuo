#!/usr/bin/env python3
"""Build the catalog tree of Continuo (film-suite) for the Hermes plugin catalog (w20-cat, BCK-204 step 4).

Reference: Hermes ``website/docs/developer-guide/plugins/catalog-submission.md`` (rules 6, 8, 9, 11, 13, 14, 17) and the
packaging plan in research CATALOG.md sections 2-3. The repository keeps every feature; this script writes a separate
tree (default ``dist/catalog``) that a public repo publishes as its root (``subdir: ""``):

    plugin.yaml          generated: provides_tools (from register()), requires_hermes, bounded deps, license field
    __init__.py, agent_tools.py, dashboard/**   allowlisted backend files; never tests/, __pycache__, generation/paid/,
                         route README.md files
    dashboard/workflows/ the repo-root workflows/ (the installed layout the code resolves)
    desktop/plugin.js    bundled from desktop/film-suite/src with ONLY the default export (no __filmSuiteTestHooks)
    README.md            rendered from catalog/README.template.md (w21-pkg BCK-206)
    LICENSE, THIRD_PARTY_NOTICES.md   from the repo root; plugin.yaml/BUILD-INFO license: the SPDX id (w21-pkg BCK-204)
    BUILD-INFO.json      source commit, so a reviewer traces every catalog commit back to source
    .github/**, CONTRIBUTING.md, AGENTS.md, SECURITY.md, CODE_OF_CONDUCT.md   what GitHub reads from the default
                         branch: the tree is branch `main` of the repository whose branch `dev` is this source

Usage: python scripts/build-catalog.py [--out DIR] [--hermes-root DIR] [--no-private-list]
A release build needs the maintainer's hashed private word list (CONTINUO_PRIVATE_GUARD_LIST); without it the build
refuses unless --no-private-list says so on purpose. The built tree must pass the privacy guard's comment rules.
Needs only the Hermes checkout (its Node packages, found by tools/node-packages.cjs, and the register() probe); never
touches HERMES_HOME.
"""
from __future__ import annotations

import argparse
import gzip
import importlib.util
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zlib
import urllib.parse
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BACKEND = REPO / "backend" / "film-suite"
WORKFLOWS = REPO / "workflows"
SRC = REPO / "desktop" / "film-suite" / "src"
DEFAULT_HERMES = Path(os.environ.get("HERMES_AGENT_ROOT") or Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "hermes" / "hermes-agent")

# Backend allowlist: top-level files and directories copied into the tree root.
BACKEND_FILES = ("__init__.py", "agent_tools.py")
# w21-pkg BCK-209: skills/ holds skills/continuo/SKILL.md, which register() hands to ctx.register_skill (a real
# PluginContext raises FileNotFoundError without it; validate stubs register_skill, so only a real load sees it).
BACKEND_DIRS = ("dashboard", "skills")
# Never in the catalog tree (relative to the backend root, posix).
EXCLUDED_DIRS = {"tests", "__pycache__", "dashboard/generation/paid", "dashboard/workflows"}
EXCLUDED_NAMES = {"README.md"}
EXCLUDED_SUFFIXES = (".pyc", ".pyo", ".log", ".tmp")

REQUIRES_HERMES = ">=0.22.7"  # CATALOG.md #1: desktop_plugin_halves is v0.22.6; ctx.runAction/ctx.files unverified there
# w39-readme: the demo video link on the README's first screen. Empty = no line (never a placeholder in a published
# README); the orchestrator sets the X post URL before the release build. https only.
DEMO_URL = ""
CATALOG_ENTRY = 'export { default } from "./desktop/film-suite/src/shared/api/runtime.js";\n'


def _excluded(rel: str, is_dir: bool) -> bool:
    parts = rel.split("/")
    if "__pycache__" in parts or any(rel == d or rel.startswith(d + "/") for d in EXCLUDED_DIRS):
        return True
    if not is_dir and (parts[-1] in EXCLUDED_NAMES or parts[-1].endswith(EXCLUDED_SUFFIXES)):
        return True
    return False


def copy_backend(out: Path) -> list[str]:
    copied: list[str] = []
    for name in BACKEND_FILES:
        shutil.copy2(BACKEND / name, out / name)
        copied.append(name)
    for top in BACKEND_DIRS:
        for current, dirs, files in os.walk(BACKEND / top):
            here = Path(current)
            rel_dir = here.relative_to(BACKEND).as_posix()
            dirs[:] = sorted(d for d in dirs if not _excluded(f"{rel_dir}/{d}", True))
            for name in sorted(files):
                rel = f"{rel_dir}/{name}"
                if _excluded(rel, False):
                    continue
                target = out / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(here / name, target)
                copied.append(rel)
    return copied


def copy_engine_installers(out: Path) -> list[str]:
    """Ship only the installer entry points, their helpers and the locks they use."""
    names = [f"install-{engine}-engine.py" for engine in ("beat", "song", "scene", "lama", "speech")]
    names += ["engine_env.py", "pinned_source.py", "engine_models.py"]
    names += [f"engine-locks/{lock}{suffix}.txt" for lock in ("beat-this", "song-analysis", "scene-analysis")
              for suffix in ("", ".cpu", ".macos", ".linux")]
    copied = []
    for name in names:
        target = out / "scripts" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(REPO / "scripts" / name, target)
        copied.append(target.relative_to(out).as_posix())
    return copied


def copy_workflows(out: Path) -> list[str]:
    copied: list[str] = []
    target_root = out / "dashboard" / "workflows"
    for path in sorted(WORKFLOWS.rglob("*")):
        rel = path.relative_to(WORKFLOWS).as_posix()
        if path.is_dir() or "__pycache__" in rel or rel.split("/")[-1].startswith("."):
            continue
        target = target_root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
        copied.append(f"dashboard/workflows/{rel}")
    return copied


def build_desktop(out: Path, hermes: Path) -> int:
    """esbuild with the catalog entry: the default export only, the same options as tools/build.cjs (package files
    named node_modules/<package>@<version>/<file> by tools/bundle-paths.cjs, whatever folder holds them)."""
    node = os.environ.get("NODE") or os.environ.get("NODE_EXE") or shutil.which("node")
    if not node:
        raise SystemExit("node not found: set NODE (or NODE_EXE) to the node executable")
    # The one lookup of build, checks and installer (tools/node-packages.cjs): HERMES_NODE_MODULES, else the given
    # Hermes checkout's own folders (flat node_modules before its pnpm switch in commit 7062229090, the pnpm hoist since).
    looked = subprocess.run([node, str(REPO / "tools" / "node-packages.cjs")], capture_output=True, text=True,
                            env={**os.environ, "HERMES_AGENT_ROOT": str(hermes)}, cwd=REPO)
    if looked.returncode != 0:
        raise SystemExit(looked.stderr.strip() or "tools/node-packages.cjs found no Node packages")
    node_modules = Path(looked.stdout.strip())
    target = out / "desktop" / "plugin.js"
    target.parent.mkdir(parents=True, exist_ok=True)
    script = (
        "const esbuild=require(process.argv[1]);const fs=require('fs');const {normalise}=require(process.argv[6]);"
        "const r=esbuild.buildSync({absWorkingDir:process.argv[2],stdin:{contents:process.argv[3],resolveDir:process.argv[2],sourcefile:'catalog-entry.js'},"
        "outfile:'desktop/film-suite/plugin.js',bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',"
        "external:['react','react/jsx-runtime','@hermes/plugin-sdk'],nodePaths:[process.argv[4]],charset:'utf8',legalComments:'inline',logLevel:'warning',metafile:true,"
        "define:{__FILM_SUITE_CATALOG__:'true'},"
        "banner:{js:'// GENERATED from desktop/film-suite/src by scripts/build-catalog.py (catalog entry: default export only) - do not edit'}});"
        "fs.writeFileSync(process.argv[5],normalise(r.outputFiles[0].text,r.metafile,process.argv[2]));"
    )
    subprocess.run([node, "-e", script, str(node_modules / "esbuild"), str(REPO), CATALOG_ENTRY, str(node_modules), str(target),
                    str(REPO / "tools" / "bundle-paths.cjs")],
                   check=True, cwd=REPO)
    return target.stat().st_size


_TOOLS_PROBE = r"""
import importlib.util, json, sys
from pathlib import Path
from unittest import mock
root = Path(sys.argv[1]); sys.path.insert(0, sys.argv[2])
spec = importlib.util.spec_from_file_location("film_suite_catalog_probe", root / "__init__.py", submodule_search_locations=[str(root)])
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
ctx = mock.Mock(); module.register(ctx)
print("TOOLS " + json.dumps(sorted(call.kwargs["name"] for call in ctx.register_tool.call_args_list)))
"""


def registered_tools(out: Path, hermes: Path) -> list[str]:
    """The names register() registers, read from the catalog tree itself in a child process with a scratch home."""
    python = hermes / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    with tempfile.TemporaryDirectory(prefix="film-suite-catalog-") as home:
        env = {**os.environ, "HERMES_HOME": home, "PYTHONDONTWRITEBYTECODE": "1", "HERMES_DISABLE_LAZY_INSTALLS": "1"}
        run = subprocess.run([str(python if python.is_file() else sys.executable), "-c", _TOOLS_PROBE, str(out), str(hermes)],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=600)
    line = next((l for l in run.stdout.splitlines() if l.startswith("TOOLS ")), None)
    if line is None:
        raise SystemExit("register() probe failed:\n" + run.stdout[-2000:] + run.stderr[-4000:])
    names = json.loads(line[6:])
    if len(names) != len(set(names)):
        raise SystemExit("register() registered a tool name twice")
    return names


def _yaml_str(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _settings_block(source: str) -> list[str]:
    """The source manifest's ``config_schema``, line for line (comments dropped).

    Hermes draws the plugin's "Agent settings" form from it and refuses to save a key it does not declare
    (hermes_cli/plugins_settings.py). The tree's manifest is written from named fields, so a block that is not
    carried here is silently missing from every published install."""
    block: list[str] = []
    inside = False
    for line in source.splitlines():
        if re.match(r"^config_schema:\s*$", line):
            inside = True
            block.append("config_schema:")
            continue
        if not inside or not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line.startswith((" ", "\t")):
            break
        block.append(line.rstrip())
    return block


def write_manifest(out: Path, tools: list[str], license_id: str | None) -> None:
    """plugin.yaml of the tree: the source manifest's identity and deps plus the generated catalog fields."""
    source = (BACKEND / "plugin.yaml").read_text(encoding="utf-8-sig")
    def field(key: str) -> str:
        m = re.search(rf"^{key}:\s*(.+)$", source, re.M)
        if not m:
            raise SystemExit(f"plugin.yaml has no {key}")
        return m.group(1).strip()
    deps = re.findall(r"^\s+-\s*\"([^\"]+)\"", source.split("python_dependencies:", 1)[1], re.M) if "python_dependencies:" in source else []
    lines = [
        "# GENERATED by scripts/build-catalog.py from backend/film-suite/plugin.yaml - do not edit",
        f"name: {field('name')}",
        f"version: {field('version')}",
        f"description: {field('description')}",
        f"requires_hermes: {_yaml_str(REQUIRES_HERMES)}",
    ]
    if license_id:
        lines.append(f"license: {_yaml_str(license_id)}")
    lines.append("python_dependencies:")
    lines += [f"  - {_yaml_str(d)}" for d in deps]
    lines += _settings_block(source)
    lines.append("provides_tools:")
    lines += [f"  - {name}" for name in tools]
    lines += ["provides_hooks: []", "provides_middleware: []", ""]
    (out / "plugin.yaml").write_text("\n".join(lines), encoding="utf-8", newline="\n")


README_TEMPLATE = REPO / "catalog" / "README.template.md"
DISCLOSURES = Path(__file__).with_name("catalog-disclosures.json")


def _gb(n: int) -> str:
    return f"{n / 1e9:.2f} GB"


def _tree_bytes(out: Path) -> int:
    return sum(p.stat().st_size for p in out.rglob("*") if p.is_file())


def _source_of(entry: dict) -> str:
    """The Hugging Face repo a model file comes from: its repo field, else the repo part of its pinned url."""
    if entry.get("repo"):
        return entry["repo"]
    url = str(entry.get("url") or "")
    m = re.match(r"https://huggingface\.co/([^/]+/[^/]+)/", url)
    return m.group(1) if m else "see continuo_models_missing"


def model_rows(purposes: dict | None = None) -> list[str]:
    """One row per workflow of workflows/model-sources.json: what it is for (catalog-disclosures.json
    workflow_purposes), summed bytes (the /models/missing data), file count and where the files and nodes come from."""
    data = json.loads((WORKFLOWS / "model-sources.json").read_text(encoding="utf-8-sig"))
    models = data["models"]
    purposes = purposes or {}
    missing = sorted(set(data["workflows"]) - set(purposes))
    if purposes and missing:
        raise SystemExit(f"catalog-disclosures.json workflow_purposes lacks: {missing}")
    rows = []
    for name, wf in sorted(data["workflows"].items(), key=lambda kv: (purposes.get(kv[0], ""), kv[0])):
        files = wf.get("models", [])
        total = sum(int((models.get(f) or {}).get("bytes") or 0) for f in files)
        nodes = [n.get("repo") or (f"ComfyUI core {n['core_node']} (ComfyUI >= {n['comfyui_min']})") for n in wf.get("node_packages", [])
                 if n.get("repo") or n.get("core_node")]
        nodes = [n.replace("https://github.com/", "") for n in nodes if n != "https://github.com/comfyanonymous/ComfyUI"]
        repos = sorted({_source_of(models.get(f) or {}) for f in files})
        # w39-readme: no raw HTML in the README. The catalog docs page drops it (remark-rehype without
        # allowDangerousHtml), so "<br>" glued two repo names together there.
        where = "; ".join(repos)
        if nodes:
            where += "; Nodes: " + ", ".join(nodes)
        rows.append(f"| {name} | {purposes.get(name, '')} | {_gb(total)} | {len(files)} | {where} |")
    return rows


# w31-readme (owner REVIEW-1): the README shows one summary row per page; the full table sits in a <details>.
SUMMARY_GROUPS = (("Image", "Create", "Image \u203a Create"), ("Image", "Edit", "Image \u203a Edit"),
                  ("Video", "", "Video:"), ("Audio", "", "Audio:"))


def model_summary_rows(purposes: dict) -> list[str]:
    """Per page: how many workflows and the size range of one workflow; "earlier pin" rows are left out."""
    data = json.loads((WORKFLOWS / "model-sources.json").read_text(encoding="utf-8-sig"))
    models = data["models"]
    rows = []
    for page, tool, prefix in SUMMARY_GROUPS:
        sizes, in_progress = [], 0
        for name, wf in data["workflows"].items():
            purpose = purposes.get(name, "")
            if not purpose.startswith(prefix) or "earlier pin" in purpose:
                continue
            sizes.append(sum(int((models.get(f) or {}).get("bytes") or 0) for f in wf.get("models", [])))
            in_progress += "(in progress)" in purpose
        if not sizes:
            raise SystemExit(f"model summary: no workflow for {prefix}")
        label = (f"**{page} \u203a {tool}**" if tool else f"**{page}**") + (f" ({in_progress} in progress)" if in_progress else "")
        count = f"{len(sizes)}"
        rows.append(f"| {label} | {count} | {min(sizes) / 1e9:.1f}\u2013{max(sizes) / 1e9:.1f} GB |")
    return rows


def write_readme(out: Path, tools: list[str]) -> None:
    """The judge's README: catalog/README.template.md filled from catalog-disclosures.json and model-sources.json."""
    d = json.loads(DISCLOSURES.read_text(encoding="utf-8"))
    # w39-p4-be (catalog review point 1): Continuo uses no private Hermes name, and the README says so in one sentence.
    # A name added back here has no place in the README: refuse the build instead of publishing a wrong sentence.
    if d.get("hermes_internals"):
        raise SystemExit(f"catalog-disclosures.json hermes_internals is not empty: {d['hermes_internals']}; "
                         "catalog/README.template.md states that Continuo uses no private Hermes interface")
    bullets = lambda items: "\n".join(f"- {i}" for i in items)
    ext = d["external_parts"]
    # w43: what each optional engine downloads, from the one table its installer reads (scripts/engine_models.py).
    spec = importlib.util.spec_from_file_location("film_suite_engine_models", REPO / "scripts" / "engine_models.py")
    engine_models = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(engine_models)
    env_gb = lambda name: f"{d['engine_environment_bytes_measured'][name] / 1e9:.1f} GB"
    values = {
        "TOOLS": str(len(tools)),
        "REQUIRES_HERMES": REQUIRES_HERMES,
        "REQUIRES_HERMES_BADGE": urllib.parse.quote(REQUIRES_HERMES.replace("-", "--"), safe=""),
        "TREE_MB": "{{TREE_MB}}",
        "DEPS_MB": f"{d['dependency_environment_bytes_measured']['bytes'] / 1e6:.0f}",
        "EXTERNAL_ROWS": "\n".join(f"| {k} | {v} |" for k, v in ext.items()),
        "MODEL_ROWS": "\n".join(model_rows({k: v for k, v in d["workflow_purposes"].items() if k != "note"})),
        "MODEL_SUMMARY": "\n".join(model_summary_rows({k: v for k, v in d["workflow_purposes"].items() if k != "note"})),
        "HOSTS": "\n".join(f"| `{h}` | {why} |" for h, why in d["network_hosts"].items()),
        "DOC_HOSTS": ", ".join(f"`{h}`" for h in d["documentation_hosts"]),
        "CITATION_HOSTS": ", ".join(f"`{h}`" for h in d["citation_hosts"]["hosts"]),
        "SUBPROCESSES": "\n".join(f"| `{s}` | {d['subprocess_purposes'][s]} |" for s in d["subprocesses"]),
        "WORKERS": bullets(d["background_workers"]),
        "STATE": bullets(d["state_locations"]),
        "DEMO_LINE": demo_line(DEMO_URL),
        "SONG_MODELS": engine_models.gigabytes(engine_models.total_bytes("song")),
        "SCENE_MODELS": engine_models.gigabytes(engine_models.total_bytes("scene", "face")),
        "LAMA_MODELS": engine_models.gigabytes(engine_models.total_bytes("lama")),
        "BEAT_ENV": env_gb("beat-this"), "SONG_ENV": env_gb("song-analysis"), "SCENE_ENV": env_gb("scene-analysis"),
        "SONG_ENV_CPU": f"{d['engine_environment_bytes_measured']['cpu_only']['song-analysis'] / 1e9:.1f} GB",
        "SCENE_ENV_CPU": f"{d['engine_environment_bytes_measured']['cpu_only']['scene-analysis'] / 1e9:.1f} GB",
    }
    text = README_TEMPLATE.read_text(encoding="utf-8")
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", value)
    target = out / "README.md"
    # {{TREE_MB}} stays in the text here: build() fills it in at the very end (fill_tree_size), when every file of the
    # tree exists. Measured here, the number left out everything written later (the README pictures above all: the
    # second pin's README said 17 MB for a 21.8 MB tree).
    target.write_text(text, encoding="utf-8", newline="\n")
    left = [name for name in re.findall(r"\{\{[A-Z_]+\}\}", text) if name != "{{TREE_MB}}"]
    if left:
        raise SystemExit(f"README template placeholders without a value: {left}")


def fill_tree_size(out: Path) -> None:
    """The README's measured plugin size: the whole published tree, this README included (the digits that replace the
    placeholder change the sum by a few bytes, far below the rounding to whole MB)."""
    target = out / "README.md"
    text = target.read_text(encoding="utf-8")
    target.write_text(text.replace("{{TREE_MB}}", f"{_tree_bytes(out) / 1e6:.0f}"), encoding="utf-8", newline="\n")
    left = re.findall(r"\{\{[A-Z_]+\}\}", target.read_text(encoding="utf-8"))
    if left:
        raise SystemExit(f"README template placeholders without a value: {left}")


def demo_line(url: str) -> str:
    """The README's demo line: empty without a URL, else one line with the https link."""
    if not url:
        return ""
    if not re.fullmatch(r"https://[^\s()<>]+", url):
        raise SystemExit(f"DEMO_URL must be one https URL: {url!r}")
    return f"\n**Demo (under 90 seconds):** {url}\n"


# w39-readme: the README's pictures. The README names them as relative paths under docs/media/ (GitHub and the catalog
# docs page resolve them against the pinned commit); the build ships docs/media/** (pictures only) and fails when the
# README names a picture the repo lacks, a picture outside docs/media/, or a placeholder. Placeholders are the stand-ins
# a lane uses before the approved screenshots arrive: they carry PLACEHOLDER_MARK in a PNG text chunk, and only a build
# with allow_placeholders (tests) accepts them, so a release build can never publish one.
MEDIA = REPO / "docs" / "media"
MEDIA_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif")
MEDIA_MAX_BYTES = 10_000_000
PLACEHOLDER_MARK = b"continuo-placeholder"
_README_IMAGE_RE = re.compile(r"!\[[^\]]*\]\(([^)\s]+)\)")


def readme_pictures(text: str) -> list[str]:
    """Every picture a README names (markdown image syntax), in order, without duplicates."""
    seen: list[str] = []
    for ref in _README_IMAGE_RE.findall(text):
        if ref not in seen:
            seen.append(ref)
    return seen


# The catalog entry's image (2:1 banner) and screenshots point at these files at the pinned commit (raw GitHub URLs),
# so the tree must carry them even where the README does not show them.
CATALOG_PICTURES = ("docs/media/banner-1200x600.png", "docs/media/01-cut.png", "docs/media/02-image.png",
                    "docs/media/03-video.png", "docs/media/04-script.png", "docs/media/05-audio.png",
                    "docs/media/06-hermes.png")


def copy_media(out: Path, readme: str, media: Path = MEDIA, allow_placeholders: bool = False) -> list[str]:
    """Copy docs/media/** (pictures only) into the tree; fail on a picture the README or the catalog entry names that
    is missing, remote, outside docs/media/, too large, or a placeholder in a release build."""
    problems = []
    for ref in readme_pictures(readme) + [p for p in CATALOG_PICTURES if p not in readme_pictures(readme)]:
        if re.match(r"[a-z][a-z0-9+.-]*:", ref, re.I) or ref.startswith("/"):
            problems.append(f"{ref}: the README names pictures by relative path under docs/media/ only")
        elif not ref.startswith("docs/media/") or ".." in ref.split("/"):
            problems.append(f"{ref}: not under docs/media/")
        elif not (media / ref[len("docs/media/"):]).is_file():
            problems.append(f"{ref}: missing from the repository")
    if problems:
        raise SystemExit("README pictures:\n" + "\n".join(problems))
    copied = []
    if not media.is_dir():
        return copied
    for path in sorted(p for p in media.rglob("*") if p.is_file()):
        if path.suffix.lower() not in MEDIA_SUFFIXES:
            continue
        rel = "docs/media/" + path.relative_to(media).as_posix()
        data = path.read_bytes()
        if len(data) > MEDIA_MAX_BYTES:
            raise SystemExit(f"{rel}: {len(data)} bytes, above the {MEDIA_MAX_BYTES} byte limit for a README picture")
        if PLACEHOLDER_MARK in data and not allow_placeholders:
            raise SystemExit(f"{rel} is a placeholder picture; put the approved picture in its place")
        target = out / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        copied.append(rel)
    return copied


# One repository, two branches: `dev` is the source, `main` is this built tree and the default branch. GitHub reads
# issue forms, the pull request template, the community files and dependabot.yml from the default branch only, so the
# tree carries them. The repository's own issue forms are the forms; the two pointer files send a visitor to `dev`.
ISSUE_TEMPLATES = REPO / ".github" / "ISSUE_TEMPLATE"
COMMUNITY_FILES = (  # (file in the repository, path in the tree)
    ("catalog/CONTRIBUTING.md", "CONTRIBUTING.md"), ("catalog/AGENTS.md", "AGENTS.md"),
    ("SECURITY.md", "SECURITY.md"), ("CODE_OF_CONDUCT.md", "CODE_OF_CONDUCT.md"),
    (".github/pull_request_template.md", ".github/pull_request_template.md"),
    (".github/dependabot.yml", ".github/dependabot.yml"),
)


def _copy_text(source: Path, target: Path) -> None:
    """Copy a text file with LF line ends, whatever the checkout wrote (the tree is published with ``* -text``)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(source.read_bytes().replace(b"\r\n", b"\n"))


def copy_issue_templates(out: Path) -> list[str]:
    copied = []
    for path in sorted(ISSUE_TEMPLATES.glob("*.yml")):
        _copy_text(path, out / ".github" / "ISSUE_TEMPLATE" / path.name)
        copied.append(f".github/ISSUE_TEMPLATE/{path.name}")
    return copied


def copy_community_files(out: Path) -> list[str]:
    for source, target in COMMUNITY_FILES:
        _copy_text(REPO / source, out / target)
    return [target for _source, target in COMMUNITY_FILES]


# w21-pkg BCK-204: the SPDX id of the repo LICENSE, from an SPDX line or the MIT licence text itself.
_MIT_GRANT = "Permission is hereby granted, free of charge, to any person obtaining a copy"


def license_of(path: Path) -> str | None:
    if not path.is_file():
        return None
    text = path.read_text(encoding="utf-8", errors="replace")
    m = re.search(r"SPDX-License-Identifier:\s*(\S+)", text)
    if m:
        return m.group(1)
    flat = " ".join(text.split())
    if flat.startswith("MIT License") and _MIT_GRANT in flat:
        return "MIT"
    return None


def source_commit() -> str:
    try:
        sha = subprocess.run(["git", "-C", str(REPO), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "-C", str(REPO), "status", "--porcelain", "--", "backend", "desktop/film-suite/src", "workflows"],
                               capture_output=True, text=True, check=True).stdout.strip()
        return sha + ("+dirty" if dirty else "")
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


# w25-fresh2 (BCK-205/207, maintainer decision): the published tree carries no character preset (community handles, likeness texts).
# w27-catalog (maintainer decision): no builder preset at all ships. Every option (LoRA
# files of the artist, style/scene/shot/outfit prompt texts written for his mascot) and every thumbnail (his renders)
# stays in the repository and the local install; this tree drops them, hides the empty axes and fails the build when
# a LoRA file name, a preset text or a thumbnail is left. A user's own LoRAs come from ComfyUI's loras folder
# (/projects/image-producer/loras), never from this catalog. Same mechanism as w25-fresh2's character strip.
BUILDER_CATALOG = "dashboard/image_builder/krea2-builder-catalog.v1.json"
BUILDER_DIR = "dashboard/image_builder"


def strip_characters(out: Path, files: list[str]) -> list[dict]:
    """Drop every builder preset (characters, their outfits, and since w27-catalog all LoRA/style/scene/shot/outfit
    options) with their thumbnails from the tree's builder catalog; returns the removed options."""
    path = out / BUILDER_CATALOG
    catalog = json.loads(path.read_text(encoding="utf-8"))
    removed = list(catalog["options"])
    catalog["options"] = []
    # w27-catalog: an axis without a tile is hidden (no empty row); the mascot palette sentence and the key aliases
    # of the removed presets go with them.
    catalog["axes"] = [axis for axis in catalog.get("axes", []) if any(o.get("axis") == axis for o in catalog["options"])]
    catalog.pop("palette", None)
    catalog.pop("key_aliases", None)
    thumbs = out / BUILDER_DIR / "thumbs"
    if thumbs.is_dir():
        for tile in sorted(p for p in thumbs.rglob("*") if p.is_file()):
            tile.unlink()
            files.remove(tile.relative_to(out).as_posix())
        shutil.rmtree(thumbs)
    missing = [o["thumb"] for o in catalog["options"] if o.get("thumb") and not (out / BUILDER_DIR / o["thumb"]).is_file()]
    if missing:
        raise SystemExit(f"builder catalog names thumbnails the tree lacks: {missing[:5]}")
    path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return removed


# w27-catalog: the classic pane's defaults name the artist's presets; the tree starts with nothing picked.
# w48-os5: the English preset names live in the private catalog itself (label_en / group_en), so the renderer carries
# no label table to strip; the build fails if one ever comes back (any IMAGE_*_EN object or *_LABEL_EN/_GROUP_EN map).
_BUNDLE_LABEL_TABLE_RE = re.compile(r"(?:var|const|let)\s+(?:IMAGE_\w*_EN|\w*_(?:LABEL|GROUP)S?_EN)\s*=\s*\{")
_BUNDLE_DEFAULTS_RE = re.compile(r"var IMAGE_BUILDER_DEFAULTS = \{[^}]*\};")
_BUNDLE_DEFAULTS = 'var IMAGE_BUILDER_DEFAULTS = { character: null, shot: "none", outfit: "free", scene: "none", style: "none", loras: [] };'


def check_bundle_labels(out: Path, removed: list[dict]) -> int:
    """Fail if the bundle declares a catalog label table, or quotes a removed preset label or key of more than
    seven characters; pin the preset defaults (fails if that declaration is not found)."""
    target = out / "desktop" / "plugin.js"
    text = target.read_text(encoding="utf-8")
    tables = _BUNDLE_LABEL_TABLE_RE.findall(text)
    if tables:
        raise SystemExit(f"bundle declares a catalog label table again: {sorted(set(tables))}")
    names = {str(o.get(field)) for o in removed for field in ("label", "label_en", "source_label")
             if o.get(field) and len(str(o.get(field))) > 7}
    quoted = sorted(n for n in names if f'"{n}"' in text or f"'{n}'" in text)
    if quoted:
        raise SystemExit(f"bundle quotes {len(quoted)} removed preset label(s)")
    text, n_defaults = _BUNDLE_DEFAULTS_RE.subn(_BUNDLE_DEFAULTS, text)
    if n_defaults != 1:
        raise SystemExit(f"bundle preset declaration not found (IMAGE_BUILDER_DEFAULTS {n_defaults})")
    target.write_text(text, encoding="utf-8", newline="")
    return target.stat().st_size


# pub136 (maintainer rule): the published tree names only LoRAs that a shipped workflow loads as a core function
# (krea2 identity/general edit v2, the P-H3 image LoRA, the Qwen 8-step and H3 turbo speed LoRAs), each with link +
# sha256 in model-sources.json. Catalog rows naming any other LoRA (a legacy variant without workflow, optional H3
# slots no workflow wires, a guard name, a not-wired workflow's LoRA) are dropped from the tree copy only.
UNWIRED_LORAS = ("krea2_identity_edit_v1_2", "minimax_h3_lms_v1.0_r64", "minimax_h3_fl2v_turbo_4step",
                 "minimax_h3_turbo_v4_step600_ema.safetensors", "bfs_head")


def strip_unwired_loras(out: Path) -> dict:
    gen = out / "dashboard" / "generation"
    path = gen / "model_catalog.v1.json"
    catalog = json.loads(path.read_text(encoding="utf-8"))
    # The public package excludes the subscription adapter; never advertise its targets.
    catalog["families"] = [family for family in catalog["families"] if family["id"] != "gpt_image"]
    dropped = {"variants": [], "slots": []}
    for family in catalog["families"]:
        keep = []
        for variant in family["variants"]:
            names = [n for spec in (variant.get("files") or {}).values() if spec.get("folder") == "loras" for n in spec["names"]]
            if family["id"] == "krea2" and variant["id"] == "identity_edit" and "workflow" not in variant:
                dropped["variants"].append(f"{family['id']}/{variant['id']} ({', '.join(names)})")
                continue
            for slot in ("lms_lora", "temporal_lora"):
                if slot in (variant.get("files") or {}):
                    dropped["slots"].append(f"{family['id']}/{variant['id']}.{slot} ({', '.join(variant['files'].pop(slot)['names'])})")
            keep.append(variant)
        family["variants"] = keep
    path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    h3 = gen / "h3_controls.py"
    text = h3.read_text(encoding="utf-8")
    old = ('PINNED_TURBO_LORAS = frozenset({"minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors",\n'
           '                                "minimax_h3_turbo_v4_step600_ema.safetensors"})')
    if old not in text:
        raise SystemExit("h3_controls.PINNED_TURBO_LORAS declaration not found")
    h3.write_text(text.replace(old, 'PINNED_TURBO_LORAS = frozenset({"minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors"})'),
                  encoding="utf-8", newline="")
    caps = gen / "image_edit_capabilities.v1.json"
    text = caps.read_text(encoding="utf-8")
    old = "Head swap needs the bfs_head LoRA workflow; not wired yet."
    if old not in text:
        raise SystemExit("image_edit_capabilities head-swap reason not found")
    caps.write_text(text.replace(old, "Head swap is not wired yet."), encoding="utf-8", newline="")
    if not dropped["variants"] or len(dropped["slots"]) != 2:
        raise SystemExit(f"unwired LoRA rows not found as expected: {dropped}")
    return dropped


def _preset_tokens(removed: list[dict]) -> list[str]:
    """What identifies the removed presets in any file: LoRA file names (with and without the suffix) and the first
    48 characters of every preset prompt text of 24 characters or more."""
    tokens = set()
    for option in removed:
        if option.get("axis") == "lora" and option.get("file"):
            base = str(option["file"]).replace("\\", "/").split("/")[-1]
            tokens |= {base, base.rsplit(".", 1)[0]}
        text = str(option.get("text") or "").strip()
        if len(text) >= 24:
            tokens.add(text[:48])
    return sorted(tokens, key=len, reverse=True)


def preset_findings(root: Path, tokens: list[str]) -> list[str]:
    """``rel: token`` for every removed LoRA file name or preset text left in a file of the tree (the .gz too)."""
    if not tokens:
        return []
    rx = re.compile("|".join(re.escape(t) for t in tokens), re.IGNORECASE)
    found = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        data = path.read_bytes()
        if path.suffix == ".gz":
            data = gzip.decompress(data)
        m = rx.search(data.decode("latin-1"))
        if m:
            found.append(f"{path.relative_to(root).as_posix()}: {m.group(0)}")
        if "image_builder/thumbs/" in path.relative_to(root).as_posix():
            found.append(f"{path.relative_to(root).as_posix()}: builder thumbnail")
    return found


def _handle_tokens(removed: list[dict]) -> list[str]:
    """The removed characters' keys and labels (the community handles); the Hermes mascot's own key stays allowed."""
    tokens = set()
    for option in removed:
        if option.get("axis") == "character" and not str(option["key"]).startswith("nousgirl"):
            tokens |= {str(option["key"]), str(option["label"])}
    return sorted(tokens, key=len, reverse=True)


def _scannable_bytes(path: Path) -> bytes:
    """What the handle scan reads of a file: all of it, except a PNG's pixel data (IDAT), where a handle can only be a
    chance run of compressed bytes. Every other PNG chunk is read, compressed text chunks (zTXt, iTXt) decompressed."""
    data = path.read_bytes()
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data
    parts, i = [], 8
    while i + 12 <= len(data):
        size, kind = int.from_bytes(data[i:i + 4], "big"), data[i + 4:i + 8]
        body = data[i + 8:i + 8 + size]
        i += 12 + size
        if kind == b"IDAT":
            continue
        parts.append(kind + b" " + body)
        try:
            if kind == b"zTXt":
                parts.append(zlib.decompress(body.split(b"\x00", 1)[1][1:]))
            elif kind == b"iTXt":
                keyword, rest = body.split(b"\x00", 1)
                if rest[:1] == b"\x01":
                    parts.append(zlib.decompress(rest[2:].split(b"\x00", 2)[2]))
        except (IndexError, zlib.error):
            pass  # the raw chunk above is already in the scan
    return b"\n".join(parts)


def handle_findings(root: Path, tokens: list[str]) -> list[str]:
    """``rel: token`` for every removed handle left in a file name or file of the tree (empty = clean)."""
    if not tokens:
        return []
    rx = re.compile(r"(?<![A-Za-z0-9])(?:" + "|".join(re.escape(t) for t in tokens) + r")(?![A-Za-z0-9])", re.IGNORECASE)
    found = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        rel = path.relative_to(root).as_posix()
        if "thumbs/char/" in rel or rx.search(path.name):
            found.append(f"{rel}: file name")
        m = rx.search(_scannable_bytes(path).decode("latin-1"))
        if m:
            found.append(f"{rel}: {m.group(0)}")
    return found


def build(out: Path, hermes: Path, *, allow_placeholders: bool = False, media: Path | None = None) -> dict:
    out = out.resolve()
    if out == REPO or REPO in out.parents and out.relative_to(REPO).parts[:1] not in (("dist",),):
        raise SystemExit(f"refusing to build into {out}: the catalog tree goes under {REPO / 'dist'} or outside the repo")
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    # Git for Windows must not rewrite hash-locked workflow, manifest or lock bytes.
    (out / ".gitattributes").write_text("* -text\n", encoding="utf-8", newline="\n")
    files = [".gitattributes"]
    files += copy_backend(out)
    # These two references describe development tools, not files shipped to users.
    for rel, old, new in (
        ("dashboard/generation/runtime_policy.py", "scripts/h3-schema-fingerprint.py", "the development schema fingerprint tool"),
        ("dashboard/generation/style_boards.py", "scripts/build-style-boards.py", "the development style board builder"),
    ):
        path = out / rel
        text = path.read_text(encoding="utf-8")
        if old not in text:
            raise SystemExit(f"development reference missing from {rel}")
        path.write_text(text.replace(old, new), encoding="utf-8", newline="\n")
    files += copy_engine_installers(out)
    files += copy_workflows(out)
    removed = strip_characters(out, files)
    unwired = strip_unwired_loras(out)
    build_desktop(out, hermes)
    bundle = check_bundle_labels(out, removed)
    # w21-pkg BCK-206: the catalog README is rendered from catalog/README.template.md (the dev README stays in the repo).
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):  # w21-pkg BCK-204
        if (REPO / name).is_file():
            shutil.copy2(REPO / name, out / name)
            files.append(name)
    license_id = license_of(REPO / "LICENSE")
    tools = registered_tools(out, hermes)
    write_manifest(out, tools, license_id)
    write_readme(out, tools)
    files.append("README.md")
    files += copy_media(out, (out / "README.md").read_text(encoding="utf-8"), media or MEDIA, allow_placeholders)
    files += copy_issue_templates(out)
    files += copy_community_files(out)
    # w22-dlv (BCK-215): the count is the final tree (BUILD-INFO.json included), never the bookkeeping list plus a
    # constant: the list missed desktop/plugin.js (546 of 547). The assertion keeps both in step.
    files += ["desktop/plugin.js", "plugin.yaml", "BUILD-INFO.json"]
    info = {"schema": "film-suite.catalog-build/1", "source_commit": source_commit(), "tools": len(tools),
            "files": len(files), "desktop_bytes": bundle, "requires_hermes": REQUIRES_HERMES,
            "license": license_id, "excluded": sorted(EXCLUDED_DIRS) + sorted(EXCLUDED_NAMES),
            "builder_options_removed": {axis: sum(o["axis"] == axis for o in removed)
                                        for axis in ("character", "shot", "outfit", "scene", "style", "lora")}}
    (out / "BUILD-INFO.json").write_text(json.dumps(info, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    fill_tree_size(out)  # last write into the tree: the README's size sentence measures everything above
    check_published(out)  # w23-first: before the count, so a finding names the file, never a count mismatch
    left = handle_findings(out, _handle_tokens(removed))
    if left:
        raise SystemExit("removed character handles still in the published tree:\n" + "\n".join(left[:50]))
    info_unwired = preset_findings(out, list(UNWIRED_LORAS))
    if info_unwired:
        raise SystemExit("LoRAs no shipped workflow loads still in the published tree:\n" + "\n".join(info_unwired[:50]))
    print(json.dumps({"unwired_loras_dropped": unwired}), file=sys.stderr)
    left = preset_findings(out, _preset_tokens(removed))
    if left:
        raise SystemExit("removed builder presets (LoRA files, preset texts, thumbnails) still in the published tree:\n" + "\n".join(left[:50]))
    on_disk = count_tree(out)
    if on_disk != info["files"]:
        raise SystemExit(f"BUILD-INFO.json counts {info['files']} files, the tree holds {on_disk}")
    return info


# w23-first (BCK-205 prep, publish hygiene): the published tree never names internal notes, the build machine's user
# folder or the artist's private material. Reference: GitHub's secret scanning / gitleaks fail a push on a match; this
# build fails before anything is written for publishing. Case-insensitive; every text file of the tree (binary files,
# i.e. a NUL byte in the first 8000 bytes, are pictures, clips and sounds). C:/Users/ also in its backslash form.
# The public markers are structural (a user folder, a pointer at private notes); private words live only in the
# maintainer's hashed list (CONTINUO_PRIVATE_GUARD_LIST, sha256 of each lower-cased word), never in this file.
PRIVATE_MARKERS = ("C:/Users/", "AppData/Local/hermes/cache")
_PRIVATE_RE = re.compile("|".join(re.escape(m).replace("/", r"[\\/]+") for m in PRIVATE_MARKERS), re.IGNORECASE)


def _hashed_private_words() -> list[dict]:
    raw = os.environ.get("CONTINUO_PRIVATE_GUARD_LIST")
    if not raw or not Path(raw).is_file():
        return []
    return json.loads(Path(raw).read_text(encoding="utf-8")).get("entries", [])


def _hashed_hits(text: str, entries: list[dict]) -> list[tuple[int, str]]:
    low = text.lower()
    want = {e["sha256"]: e for e in entries}
    lengths = sorted({e["len"] for e in entries})
    firsts = {e["head"] for e in entries}
    hits = []
    for i, ch in enumerate(low):
        if ch in firsts:
            for n in lengths:
                if i + n > len(low):
                    continue
                digest = hashlib.sha256(low[i:i + n].encode("utf-8")).hexdigest()
                if digest in want:
                    # A word the list marks for review (a public brand fact, a question not yet decided) is reported,
                    # never a stop: the same reading as the maintainer's own guard over that list.
                    kind = "review word " if want[digest].get("review") else "private word "
                    hits.append((i, kind + digest[:12]))
    return hits


def _published_names(root: Path) -> tuple[list[str], list[str]]:
    """``rel:line: marker`` for every private marker in a text file under ``root``, and apart from them the places of
    the words the private list marks for review."""
    found: list[str] = []
    review: list[str] = []
    entries = _hashed_private_words()
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        data = path.read_bytes()
        if b"\x00" in data[:8000]:
            continue
        text = data.decode("utf-8", "replace")
        for m in _PRIVATE_RE.finditer(text):
            if m.group(0).lower().startswith("c:") and re.match(r"[\\/]*artist\b", text[m.end():], re.IGNORECASE):
                continue  # the neutral example user
            found.append(f"{path.relative_to(root).as_posix()}:{text.count(chr(10), 0, m.start()) + 1}: {m.group(0)}")
        for at, label in _hashed_hits(text, entries):
            (review if label.startswith("review word ") else found).append(
                f"{path.relative_to(root).as_posix()}:{text.count(chr(10), 0, at) + 1}: {label}")
    return found, review


def private_findings(root: Path) -> list[str]:
    """``rel:line: marker`` for every private marker in a text file under ``root`` (empty = clean)."""
    return _published_names(root)[0]


def comment_findings(root: Path) -> list[str]:
    """The privacy guard's comment rules (checks/privacy-guard.py) over the built tree: a dated mention, a role next to
    a date, a remark attributed to a person, German quoted wording or a pointer to private notes in a comment, a
    shipped JSON note or a skill reference. The same rules the build workflow's guard step runs on this tree."""
    spec = importlib.util.spec_from_file_location("build_catalog_privacy_guard", REPO / "checks" / "privacy-guard.py")
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    return [line for line in guard.scan(root) if line.rsplit(": ", 1)[-1] in guard.COMMENT_RULES]


def check_published(root: Path) -> None:
    found, review = _published_names(root)
    if review:
        print("words the private list marks for review (reported, not a stop):\n" + "\n".join(review[:50]), file=sys.stderr)
    if found:
        raise SystemExit("private or internal names in the published tree:\n" + "\n".join(found[:50]))
    found = comment_findings(root)
    if found:
        raise SystemExit("dated or personal notes in the published tree (comments give the reason, never who said "
                         "what or when):\n" + "\n".join(found[:50]))


def require_private_list(optional: bool) -> None:
    """A release build reads the maintainer's hashed private word list; without it the private words would pass
    unseen, so the build refuses unless ``--no-private-list`` says on purpose that this build runs without it."""
    raw = os.environ.get("CONTINUO_PRIVATE_GUARD_LIST")
    if optional or (raw and Path(raw).is_file()):
        return
    where = f" ({raw} is not a file)" if raw else ""
    raise SystemExit("the private word list is missing: set CONTINUO_PRIVATE_GUARD_LIST to the hashed list" + where
                     + ", or pass --no-private-list for a build that is not a release (CI, tests)")


def count_tree(root: Path) -> int:
    """Every file under ``root`` (what a judge's tree walk counts)."""
    return sum(1 for path in root.rglob("*") if path.is_file())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=REPO / "dist" / "catalog")
    parser.add_argument("--hermes-root", type=Path, default=DEFAULT_HERMES)
    parser.add_argument("--allow-placeholder-media", action="store_true",
                        help="accept placeholder README pictures (tests only; a release build refuses them)")
    parser.add_argument("--media", type=Path, default=None, help="the README pictures folder (default docs/media)")
    parser.add_argument("--no-private-list", action="store_true",
                        help="build without the maintainer's private word list (CI and tests; a release build has it)")
    args = parser.parse_args(argv)
    require_private_list(args.no_private_list)
    info = build(args.out, args.hermes_root, allow_placeholders=args.allow_placeholder_media, media=args.media)
    print(json.dumps({"out": str(args.out.resolve()), **info}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
