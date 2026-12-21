"""Lane w20-plan2 contract 2 (owner steer, architecture review): the shot record is the ONLY camera authority, in one
shape {lens_mm, sensor_w_mm, aspect, roll_deg, start {pos, at}, end? {pos, at}}, metres, y up; the height is derived
from start.pos[1] (a contradicting height_m is refused); details.lens and camera.lens_mm are one field; stored w20-plan
cameras migrate on read (never reset; changed by SCR-095: in the read's answer only, stored by the next explicit save)."""
from __future__ import annotations

import json

from tests.backend.test_timeline_routes import api, env, load_tools  # noqa: F401

S1 = "sh-0000000a"


def _d(out):
    return out["data"] if isinstance(out, dict) and "data" in out else out


def _read(env):  # noqa: F811
    return _d(env.call("continuo_shot_plan_read", project_ref=env.ref))


def _write(env, **a):  # noqa: F811
    return _d(env.call("continuo_shot_plan_write", project_ref=env.ref, **a))


def test_one_camera_shape_with_start_end_and_derived_height(env):  # noqa: F811
    out = _write(env, expected_revision=0, changes=[{"shot": S1, "camera": {"lens_mm": 50, "start": {"pos": [0, 1.4, 3], "at": [0, 1.2, 0]}, "end": {"pos": [0, 1.4, 1.5], "at": [0, 1.2, 0]}}}])
    assert out["ok"], out
    cam = out["shots"][S1]["camera"]
    assert cam["start"] == {"pos": [0.0, 1.4, 3.0], "at": [0.0, 1.2, 0.0]} and cam["end"]["pos"] == [0.0, 1.4, 1.5]
    assert cam["aspect"] == "16:9" and cam["sensor_w_mm"] == 36 and cam["roll_deg"] == 0 and cam["height_m"] == 1.4
    assert out["shots"][S1]["details"]["lens"] == 50, "one lens field: the detail mirrors the camera"
    stored = json.loads((env.directory / "state" / "shot-plan.json").read_text(encoding="utf-8"))
    assert "height_m" not in stored["shots"][S1]["camera"], "the height is derived, never stored"


def test_contradictions_are_refused(env):  # noqa: F811
    bad = _write(env, expected_revision=0, changes=[{"shot": S1, "camera": {"height_m": 2.0, "start": {"pos": [0, 1.4, 3], "at": [0, 1, 0]}}}])
    assert bad["reason_code"] == "camera_contradiction", bad
    lens = _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"lens": 85}, "camera": {"lens_mm": 24, "start": {"pos": [0, 1, 3], "at": [0, 1, 0]}}}])
    assert lens["reason_code"] == "lens_contradiction", lens
    same = _write(env, expected_revision=0, changes=[{"shot": S1, "camera": {"start": {"pos": [0, 1, 3], "at": [0, 1, 3]}}}])
    assert same["reason_code"] == "camera_invalid", same


def test_a_lens_detail_moves_the_camera_lens(env):  # noqa: F811
    out = _write(env, expected_revision=0, changes=[{"shot": S1, "camera": {"lens_mm": 24, "start": {"pos": [0, 1, 3], "at": [0, 1, 0]}}}])
    out = _write(env, expected_revision=out["revision"], changes=[{"shot": S1, "details": {"lens": 85}}])
    assert out["shots"][S1]["camera"]["lens_mm"] == 85 and out["shots"][S1]["details"]["lens"] == 85


def test_stored_w20_plan_camera_migrates(env):  # noqa: F811
    # Changed by SCR-095 (opening and reading write nothing, no forced migration): the read shows
    # the camera in the one shape IN MEMORY and keeps the stored revision; the first explicit save stores the migrated
    # camera with exactly one new revision. Before, the read itself stored it (revision 2 -> 3).
    state = env.directory / "state"
    state.mkdir(parents=True, exist_ok=True)
    path = state / "shot-plan.json"
    path.write_text(json.dumps({"schema": "studio.shot-plan/1", "revision": 2, "shots": {S1: {
        "details": {"size": "WS"}, "camera": {"lens_mm": 35, "height_m": 1.6}, "pictures": [], "elements": [], "joined": []}}, "board_order": {}}), encoding="utf-8")
    on_disk = path.read_bytes()
    for _ in range(2):
        read = _read(env)
        cam = read["shots"][S1]["camera"]
        assert cam["lens_mm"] == 35 and cam["height_m"] == 1.6 and "start" in cam and read["shots"][S1]["details"] == {"size": "WS"}
        assert read["revision"] == 2 and read["migrated"] == 1, read
        assert path.read_bytes() == on_disk, "the read stores nothing"
    stale = _write(env, expected_revision=3, changes=[{"shot": S1, "details": {"dur": 3}}])
    assert stale["reason_code"] == "plan_conflict" and path.read_bytes() == on_disk, stale
    saved = _write(env, expected_revision=2, changes=[{"shot": S1, "details": {"dur": 3}}])
    assert saved["ok"] and saved["revision"] == 3, saved
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored["revision"] == 3 and stored["shots"][S1]["camera"]["start"]["pos"][1] == 1.6 and "height_m" not in stored["shots"][S1]["camera"]
    # the save carries the migration, then the change (a touched shot's detail lens mirrors its camera: one lens field)
    assert stored["shots"][S1]["details"] == {"size": "WS", "dur": 3, "lens": 35}, stored["shots"][S1]
    again = _read(env)
    assert again["migrated"] == 0 and again["revision"] == 3 and again["shots"][S1]["camera"] == saved["shots"][S1]["camera"]
