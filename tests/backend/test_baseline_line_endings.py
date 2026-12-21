from __future__ import annotations

import json
import subprocess
from pathlib import Path, PurePosixPath


def test_baseline_files_have_fixed_checkout_bytes() -> None:
    root = Path(__file__).resolve().parents[2]
    baseline = json.loads((root / "docs/references/baseline.json").read_text(encoding="utf-8"))
    paths = {
        entry["repository_path"]
        for section in ("sources", "workflows")
        for entry in baseline[section].values()
    }
    paths.update(
        (PurePosixPath(package["repository_directory"]) / relative).as_posix()
        for package in baseline["packages"].values()
        for relative in package["files"]
    )
    # Ask Git for the effective attributes, including wildcard rules and binary macros.
    output = subprocess.run(
        ["git", "check-attr", "-z", "--stdin", "text", "eol"],
        cwd=root,
        input=b"".join(path.encode("utf-8") + b"\0" for path in sorted(paths)),
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8")
    fields = output.split("\0")[:-1]
    attributes: dict[str, dict[str, str]] = {}
    for path, name, value in zip(fields[::3], fields[1::3], fields[2::3], strict=True):
        attributes.setdefault(path, {})[name] = value
    assert attributes.keys() == paths
    unfixed = [
        path for path, attrs in attributes.items()
        if attrs["text"] != "unset" and attrs != {"text": "set", "eol": "lf"}
    ]
    assert not unfixed, "Baseline files need text eol=lf (or -text for byte-exact assets):\n" + "\n".join(unfixed)
