"""w20-cat item 4 (BCK-204 step 4) and BCK-125: ``scripts/build-catalog.py`` produces the catalog tree, and
``scripts/check-catalog.py`` runs Hermes' own admission (``hermes_cli.plugin_validate.validate_plugin_dir``: manifest,
requires_hermes, deps, capability probe + declared tools, security scan, core override, private imports, desktop
surface) on it in a clean environment: all green. The public tree carries no credential, no private path, no paid
provider, no test hook and no test file (BCK-125)."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from tests.backend.helpers import hermes_agent_root

from tests.backend.media_fixture import standin_media

ROOT = Path(__file__).resolve().parents[2]
HERMES = hermes_agent_root()  # HERMES_AGENT_ROOT, else <LOCALAPPDATA>/hermes/hermes-agent (tests/backend/helpers.py)
# Secrets by shape, private paths of this machine or any user, and the names only paid code reads.
LEAKS = re.compile(
    r"(?i:[a-z]:[\\/]+users[\\/]+[a-z0-9._-]+[\\/])|/home/[a-z0-9._-]+/|/Users/[A-Za-z0-9._-]+/"
    r"|\bsk-[A-Za-z0-9_-]{20,}|\bhf_[A-Za-z0-9]{30,}|\bghp_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|xox[bp]-[A-Za-z0-9-]{10,}"
    r"|GMI_API_KEY|OPENAI_IMAGE_MODEL|read_nous_access_token|-----BEGIN [A-Z ]*PRIVATE KEY-----")


@pytest.fixture(scope="module")
def tree(tmp_path_factory):
    out = tmp_path_factory.mktemp("w20cat") / "catalog"
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "HERMES_AGENT_ROOT": str(HERMES)}
    run = subprocess.run([sys.executable, str(ROOT / "scripts" / "build-catalog.py"), "--out", str(out), "--no-private-list",
                          "--media", str(standin_media(out.parent / "media"))],
                         capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=900)
    assert run.returncode == 0, run.stdout[-2000:] + run.stderr[-4000:]
    return out


def test_tree_layout_excludes_paid_tests_and_hooks(tree):
    assert (tree / "plugin.yaml").is_file() and (tree / "__init__.py").is_file() and (tree / "desktop" / "plugin.js").is_file()
    assert (tree / "dashboard" / "plugin_api.py").is_file() and (tree / "dashboard" / "generation" / "paid_loader.py").is_file()
    assert not (tree / "dashboard" / "generation" / "paid").exists()
    assert sorted(p.name for p in (tree / "dashboard" / "workflows").iterdir()) == sorted(p.name for p in (ROOT / "workflows").iterdir())
    rels = [p.relative_to(tree).as_posix() for p in tree.rglob("*") if p.is_file()]
    assert not [r for r in rels if r.startswith("tests/") or "/tests/" in r or "__pycache__" in r or r.endswith(".pyc")]
    assert not [r for r in rels if r.endswith("README.md") and r != "README.md"], "route READMEs stay out"
    bundle = (tree / "desktop" / "plugin.js").read_text(encoding="utf-8")
    assert "__filmSuiteTestHooks" not in bundle and "export {" in bundle
    info = json.loads((tree / "BUILD-INFO.json").read_text(encoding="utf-8"))
    assert re.fullmatch(r"[0-9a-f]{40}(\+dirty)?", info["source_commit"]), info


def test_readme_helps_contributors_find_tasks_and_instructions(tree):
    readme = (tree / "README.md").read_text(encoding="utf-8")
    assert "## Helping\n" in readme
    assert "[agent-ready](https://github.com/realartsbro/continuo/labels/agent-ready)" in readme
    assert "[CONTRIBUTING.md](CONTRIBUTING.md)" in readme
    assert (tree / "CONTRIBUTING.md").is_file()


def test_public_tree_does_not_offer_excluded_gpt_image(tree):
    catalog = json.loads((tree / "dashboard/generation/model_catalog.v1.json").read_text(encoding="utf-8"))
    assert "gpt_image" not in {family["id"] for family in catalog["families"]}


def test_manifest_declares_every_registered_tool(tree):
    text = (tree / "plugin.yaml").read_text(encoding="utf-8")
    assert re.search(r'^requires_hermes: ">=0\.22\.7"$', text, re.M)
    declared = re.findall(r"^  - (continuo_[a-z0-9_]+)$", text, re.M)
    assert len(declared) == json.loads((tree / "BUILD-INFO.json").read_text(encoding="utf-8"))["tools"] > 150


def test_manifest_keeps_the_declared_settings(tree):
    """The tree's plugin.yaml is written from named fields; ``config_schema`` was once left out, and an install from
    the public repository then had no "Agent settings" form (Hermes draws it from this block and saves no key the
    block does not declare)."""
    import yaml
    source = yaml.safe_load((ROOT / "backend" / "film-suite" / "plugin.yaml").read_text(encoding="utf-8-sig"))
    built = yaml.safe_load((tree / "plugin.yaml").read_text(encoding="utf-8-sig"))
    assert sorted(source["config_schema"]) == ["comfy_models", "comfy_root", "comfy_url", "unload_after_minutes"]
    assert built.get("config_schema") == source["config_schema"]
    assert not [key for key in source if key not in built], "a source manifest key is missing from the built manifest"


def test_hermes_catalog_admission_is_green_on_the_tree(tree, tmp_path):
    report = tmp_path / "check.json"
    run = subprocess.run([sys.executable, str(ROOT / "scripts" / "check-catalog.py"), str(tree), "--hermes-root", str(HERMES),
                          "--json", str(report)], capture_output=True, text=True, encoding="utf-8", errors="replace",
                         env={**os.environ, "HERMES_AGENT_ROOT": str(HERMES)}, timeout=900)
    assert report.is_file(), run.stdout[-2000:] + run.stderr[-4000:]
    result = json.loads(report.read_text(encoding="utf-8"))
    failed = [c for c in result["checks"] if not c[1]]
    assert failed == [] and result["validate_ok"], failed
    names = {c[0] for c in result["checks"]}
    assert {"capability probe", "declared tools", "security scan", "no core override", "desktop surface"} <= names
    assert result["lints"]["desktop_surface"] == [] and result["lints"]["core_override"] == []
    assert result["unaccepted_private_imports"] == [] and result["lints"]["private_attributes"] == []
    assert result["ok"] is True and run.returncode == 0, run.stdout[-3000:]


def test_public_tree_has_no_credentials_private_paths_or_paid_reach(tree):
    hits = []
    for path in sorted(tree.rglob("*")):
        if not path.is_file() or path.suffix in {".png", ".jpg", ".gz", ".webp"}:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for i, line in enumerate(text.splitlines(), 1):
            if LEAKS.search(line):
                hits.append(f"{path.relative_to(tree).as_posix()}:{i}: {line.strip()[:140]}")
    assert hits == [], "\n".join(hits[:40])
