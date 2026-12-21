"""w20-cat item 7 (BCK-124): the local installer never starts or restarts Hermes (it only runs git and node to read
the source state), and the catalog tree never ships the installer (catalog users update with ``hermes plugins
update``). A regression guard: green on 576677d1 too; the real rollback on the bench is the row's evidence."""
from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INSTALLER = ROOT / "scripts" / "install-local.py"


def _subprocess_argv_heads(tree: ast.AST) -> list[str]:
    heads = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in {"run", "Popen", "call", "check_call", "check_output"}:
            if isinstance(node.func.value, ast.Name) and node.func.value.id == "subprocess":
                first = node.args[0] if node.args else None
                head = first.elts[0] if isinstance(first, (ast.List, ast.Tuple)) and first.elts else first
                heads.append(ast.unparse(head) if head is not None else "")
    return heads


def test_installer_runs_only_git_and_node_never_hermes():
    source = INSTALLER.read_text(encoding="utf-8")
    tree = ast.parse(source)
    assert sorted(_subprocess_argv_heads(tree)) == ["'git'", "'git'", "node"]
    for word in ("os.system", "os.startfile", "os.exec", "os.spawn", "taskkill", "hermes serve", "hermes gateway"):
        assert word not in source, word
    assert "the installer never does this" in source


def test_installer_offers_rollback_and_drift_refusal():
    source = INSTALLER.read_text(encoding="utf-8")
    assert '"--rollback"' in source and "def rollback_local(" in source
    assert '"--accept-live-drift"' in source  # drift is refused unless the user acknowledges it explicitly


def test_catalog_build_never_copies_the_installer():
    build = (ROOT / "scripts" / "build-catalog.py").read_text(encoding="utf-8")
    tree = ast.parse(build)
    copied = {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and n.value.endswith(".py")}
    # Changed by owner (run 193): h3_controls.py is the tree's OWN file that strip_unwired_loras edits in place
    # (gen / "h3_controls.py" under the built tree), not a copy of a repo script; the installer stays out (below).
    # Other runtime helpers may be added over time; only the local installer is forbidden.
    assert "install-local.py" not in copied
    assert 'h3 = gen / "h3_controls.py"' in build
    assert "install-local" not in build
