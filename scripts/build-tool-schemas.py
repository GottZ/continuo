#!/usr/bin/env python3
"""Write the parameters of every route tool (backend/film-suite/agent_tools.py, ROUTE_TOOLS) from the backend's request
models to backend/film-suite/dashboard/routes/agent_tool_schemas.v1.json, one tool per line.

Plugin registration reads that file, so that it needs no backend. Run this after a change to a route tool or to the
request model of its route, with the packages of ci/requirements.txt (another Pydantic can word a schema differently).
tests/backend/test_register_without_backend.py fails while the file is behind.

Usage: python scripts/build-tool-schemas.py [--check] [--hermes-root DIR]
Never reads or writes a real Hermes home.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[1]
TOOLS = REPO / "backend" / "film-suite" / "agent_tools.py"
TARGET = TOOLS.parent / "dashboard" / "routes" / "agent_tool_schemas.v1.json"
DEFAULT_HERMES = Path(os.environ.get("HERMES_AGENT_ROOT") or Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "hermes" / "hermes-agent")


def render(schemas: dict[str, dict[str, Any]]) -> str:
    """The file for ``agent_tools.schemas_for(api)``: the parameters alone, in the order of the tools and unsorted."""
    rows = [f"{json.dumps(name)}: {json.dumps(schema['parameters'], ensure_ascii=False, separators=(',', ':'))}"
            for name, schema in schemas.items()]
    return "{\n" + ",\n".join(rows) + "\n}\n"


def current(hermes: Path) -> str:
    sys.path.append(str(hermes))
    spec = importlib.util.spec_from_file_location("film_suite_build_tool_schemas", TOOLS)
    if spec is None or spec.loader is None:
        raise SystemExit(f"cannot load {TOOLS}")
    tools = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tools)
    return render(tools.schemas_for(tools.backend_api()))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="change nothing; exit 1 when the file is behind")
    parser.add_argument("--hermes-root", type=Path, default=DEFAULT_HERMES)
    args = parser.parse_args(argv)
    with tempfile.TemporaryDirectory(prefix="continuo-tool-schemas-", ignore_cleanup_errors=True) as home:
        os.environ.update(HERMES_HOME=home, LOCALAPPDATA=home)
        text = current(args.hermes_root)
    same = TARGET.is_file() and TARGET.read_text(encoding="utf-8") == text
    if not same and args.check:
        print(f"{TARGET.relative_to(REPO).as_posix()} is behind the request models: run python scripts/build-tool-schemas.py")
        return 1
    if not same:
        TARGET.write_text(text, encoding="utf-8", newline="\n")
    print(f"{TARGET.relative_to(REPO).as_posix()}: {'unchanged' if same else 'written'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
