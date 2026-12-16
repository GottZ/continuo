"""The node package that brings a node class a pinned workflow needs (``node_packages`` in workflows/model-sources.json).

A ComfyUI without a class of a pinned workflow was answered with the class name alone, so the person did not learn
which package brings it or where it goes. Each ``node_packages`` entry names the package's repository, the commit the
workflow was made with and, in ``classes``, the classes it brings to that workflow (keys of the package's
NODE_CLASS_MAPPINGS at that commit). :func:`missing_node_reason` turns missing classes into the facts that follow the
sentence naming them: the package, its source and commit, and that ComfyUI loads node packages from the custom_nodes
folder on the computer it runs on, only when it starts. A node package is a program that runs with full rights on that
computer, so Continuo names it with its source and commit and never installs it.

Nothing is guessed: a class no package on record brings adds nothing, and a class of ComfyUI itself (a core node only
a newer ComfyUI has) is never named as a package.

Standalone (stdlib only): image_readiness imports it; the standalone voice, music and audio modules load it by path.
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any, Iterable

_HERE = Path(__file__).resolve()
# The repository keeps the list at <root>/workflows/, the installed plugin at dashboard/workflows/.
SOURCES = next((root / "workflows" / "model-sources.json" for root in (_HERE.parents[4], _HERE.parents[1])
                if (root / "workflows" / "model-sources.json").is_file()), _HERE.parents[1] / "workflows" / "model-sources.json")
CORE_REPOSITORY = "https://github.com/comfyanonymous/ComfyUI"
_COMMIT = re.compile(r"[0-9a-f]{40}")
_CACHE: dict[str, Any] = {"key": None, "by_class": {}}
_LOCK = threading.Lock()


def packages_by_class(path: Path | None = None) -> dict[str, dict[str, str]]:
    """Class name -> {name, repo, commit} of the first package on record that brings it (read again when the list
    changes). Only a GitHub repository other than ComfyUI's own, at a full commit, with its classes named counts."""
    path = SOURCES if path is None else path
    try:
        stat = path.stat()
    except OSError:
        return {}
    key = (str(path), stat.st_size, stat.st_mtime_ns)
    with _LOCK:
        if _CACHE["key"] == key:
            return _CACHE["by_class"]
    try:
        workflows = json.loads(path.read_text(encoding="utf-8-sig")).get("workflows")
    except (OSError, ValueError, AttributeError):
        return {}
    if not isinstance(workflows, dict):
        return {}
    by_class: dict[str, dict[str, str]] = {}
    for workflow in workflows.values():
        packages = workflow.get("node_packages") if isinstance(workflow, dict) else None
        for package in packages if isinstance(packages, list) else ():
            if not isinstance(package, dict):
                continue
            repo, commit, classes = package.get("repo"), package.get("commit"), package.get("classes")
            if not (isinstance(repo, str) and repo.startswith("https://github.com/") and repo.rstrip("/") != CORE_REPOSITORY
                    and isinstance(commit, str) and _COMMIT.fullmatch(commit) and isinstance(classes, list)):
                continue
            entry = {"name": repo.rstrip("/").rsplit("/", 1)[-1], "repo": repo, "commit": commit}
            for name in classes:
                if isinstance(name, str):
                    by_class.setdefault(name, entry)
    with _LOCK:
        _CACHE.update(key=key, by_class=by_class)
    return by_class


def missing_node_reason(missing: Iterable[str], path: Path | None = None) -> str:
    """The facts appended to a sentence that names missing node classes: ``: the node package P (repo, commit c)
    brings them; ComfyUI loads node packages …`` for the classes a package on record brings, else ``""``."""
    names = list(missing)
    by_class = packages_by_class(path)
    groups: dict[tuple[str, str], list[str]] = {}
    for name in names:
        if name in by_class:
            groups.setdefault((by_class[name]["repo"], by_class[name]["commit"]), []).append(name)
    if not groups:
        return ""
    parts = []
    for (repo, commit), brought in groups.items():
        what = ("it" if len(brought) == 1 else "them") if brought == names else ", ".join(brought)
        parts.append(f"the node package {by_class[brought[0]]['name']} ({repo}, commit {commit[:7]}) brings {what}")
    return (f": {'; '.join(parts)}; ComfyUI loads node packages from the custom_nodes folder on the computer it runs on, "
            "only when it starts")
