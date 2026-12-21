"""Whether a restart left a local video take behind, told from its two stores without the backend.

Plugin registration resumes such a take (video_line_1._vq_on_startup), and that needs the whole backend, which takes
seconds to import. A start with nothing to resume is the usual one, so registration looks here first. This module
changes no row, loads by path, and needs the standard library alone. A store it cannot read counts as holding a take: the
backend then decides, as it does for every store.
"""
from __future__ import annotations

import sqlite3
from pathlib import Path

LINE, LEDGER = "video-line.sqlite3", "generation-jobs.sqlite3"
# What _vq_on_startup looks for: a take that waits or is being started, a cancel not settled yet, a given-up take whose
# late copy may still reach ComfyUI, a job ended here whose prompt its engine may still hold, and a sent take whose end
# nobody has recorded.
LEFT = {
    "video_line": "state IN ('waiting', 'starting') OR cancel_requested IN (1, 3)",
    "take_tombstones": "stopped_at IS NULL",
    "engine_tombstones": "1",
    "studio_jobs": "provider_id = 'comfyui-local' AND connection_id = 'comfyui-local' AND row_contract = 4"
                   " AND state IN ('submitting', 'queued', 'running')",
}


def left(folder: Path) -> bool:
    """Whether a take may be left in the stores of ``folder``; a store that was never written holds none."""
    try:
        return any((folder / store).is_file() and _any(folder / store) for store in (LINE, LEDGER))
    except (OSError, sqlite3.Error):
        return True


def _any(path: Path) -> bool:
    connection = sqlite3.connect(path, timeout=1.0)
    try:
        tables = [name for (name,) in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~'")]
        # Any row of a table not named above counts: a new kind of rest then costs one load too many, never a lost take.
        return any(connection.execute(f'SELECT 1 FROM "{table}" WHERE {LEFT.get(table, "1")} LIMIT 1').fetchone()
                   for table in tables)
    finally:
        connection.close()
