"""Lane w20-plan item 2: one shot record per project (studio.shot-plan/1, state/shot-plan.json), keyed by the script's
shot id: details (size, type, angle, movement, equipment, lens, duration, notes), the previz seam camera, pictures with an
optional role, elements with a version, board order. Durable (atomic replace), append-safe (expected_revision, per-shot
patches; another shot's fields are never touched), and the old ShotMargin data (Media marks shot:<id>) shows in the
record on read, nothing lost (changed by SCR-095: the read writes nothing; the join is stored by the next explicit save). Hand and Hermes use the same routes (continuo_shot_plan_read / _write).
Reference: StudioBinder shot list fields, ShotDeck vocabulary; OpenShotDesigner's one Shot record behind every view.
"""
from __future__ import annotations

import json

from tests.backend.test_timeline_routes import api, env, load_tools  # noqa: F401

S1, S2 = "sh-0000000a", "sh-0000000b"
PIC = "imgjob_" + "a1" * 16
PIC2 = "imgjob_" + "b2" * 16


def _data(out):
    return out["data"] if isinstance(out, dict) and "data" in out else out


def _read(env):  # noqa: F811
    return _data(env.call("continuo_shot_plan_read", project_ref=env.ref))


def _write(env, **args):  # noqa: F811
    return _data(env.call("continuo_shot_plan_write", project_ref=env.ref, **args))


def test_tools_are_registered_at_the_end():
    names = [row[0] for row in load_tools().ROUTE_TOOLS]
    assert "continuo_shot_plan_read" in names and "continuo_shot_plan_write" in names
    assert names.index("continuo_shot_plan_read") > names.index("continuo_reference_use")


def test_new_project_reads_an_empty_record(env):  # noqa: F811
    read = _read(env)
    assert read["ok"] and read["schema"] == "studio.shot-plan/1" and read["revision"] == 0 and read["shots"] == {}, read


def test_write_details_is_durable_and_read_back(env):  # noqa: F811
    out = _write(env, expected_revision=0, changes=[{"shot": S1, "details": {
        "size": "MCS", "type": "ots", "angle": "low", "move": "dolly_in", "equipment": "dolly", "lens": 35, "dur": 4.5, "notes": "Hold."}}])
    assert out["ok"] and out["revision"] == 1, out
    stored = json.loads((env.directory / "state" / "shot-plan.json").read_text(encoding="utf-8"))
    assert stored["schema"] == "studio.shot-plan/1" and stored["shots"][S1]["details"]["size"] == "MCS"
    shot = _read(env)["shots"][S1]
    assert shot["details"] == {"size": "MCS", "type": "ots", "angle": "low", "move": "dolly_in", "equipment": "dolly", "lens": 35, "dur": 4.5, "notes": "Hold."}
    assert shot["by"] == "hermes"


def test_patch_keeps_other_fields_and_other_shots(env):  # noqa: F811
    _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"size": "CU", "lens": 85}}, {"shot": S2, "details": {"size": "WS"}}])
    out = _write(env, expected_revision=1, changes=[{"shot": S1, "details": {"lens": None, "dur": 2}}])
    assert out["ok"], out
    shots = _read(env)["shots"]
    assert shots[S1]["details"] == {"size": "CU", "dur": 2}, shots[S1]
    assert shots[S2]["details"] == {"size": "WS"}


def test_stale_revision_is_refused_and_nothing_changes(env):  # noqa: F811
    _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"size": "CU"}}])
    out = _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"size": "WS"}}])
    assert out["ok"] is False and out["reason_code"] == "plan_conflict" and out["revision"] == 1, out
    assert _read(env)["shots"][S1]["details"]["size"] == "CU"


def test_vocabulary_is_closed_and_drone_is_equipment(env):  # noqa: F811
    assert _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"move": "drone"}}])["reason_code"] == "move_unknown"
    assert _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"size": "XL"}}])["reason_code"] == "size_unknown"
    assert _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"lens": 2}}])["reason_code"] == "lens_out_of_range"
    ok = _write(env, expected_revision=0, changes=[{"shot": S1, "details": {"size": "FS", "equipment": "drone", "lens": 28}}])
    assert ok["ok"], ok
    vocab = _read(env)["vocabulary"]
    assert [s["code"] for s in vocab["size"]] == ["ECU", "CU", "MCU", "MCS", "MS", "MWS", "FS", "WS", "EWS", "INSERT"]
    assert next(s for s in vocab["size"] if s["code"] == "MCS")["name"] == "Medium Close Shot"
    assert "drone" not in [m["code"] for m in vocab["move"]] and "drone" in [m["code"] for m in vocab["equipment"]]
    assert vocab["lens"] == [18, 24, 35, 50, 85, 135]


def test_pictures_roles_elements_camera_and_board_order(env):  # noqa: F811
    # Changed by w20-plan2 (contracts 1 and 2, owner steer): a shot names an EXISTING element (resolved to its id) and
    # version; the camera reads back in the one shape (start {pos, at}, height derived). Same fields, stricter.
    els = _data(env.call("continuo_elements_write", project_ref=env.ref, expected_revision=0, changes=[{"key": "mara", "kind": "character"}]))
    mara = els["elements"][0]
    v1 = mara["versions"][0]["id"]
    out = _write(env, expected_revision=0, changes=[{"shot": S1,
        "pictures": [{"item": PIC, "role": "storyboard"}, {"item": PIC2}],
        "elements": [{"key": "mara", "version": v1}],
        "camera": {"lens_mm": 35, "height_m": 1.6}}], board={"scene": "s-0000000a", "order": [S2, S1]})
    assert out["ok"], out
    read = _read(env)
    assert read["shots"][S1]["pictures"] == [{"item": PIC, "role": "storyboard"}, {"item": PIC2, "role": None}]
    assert read["shots"][S1]["elements"] == [{"id": mara["id"], "key": "mara", "version": v1}]
    cam = read["shots"][S1]["camera"]
    assert cam["lens_mm"] == 35 and cam["height_m"] == 1.6 and cam["start"]["pos"][1] == 1.6
    assert read["board_order"] == {"s-0000000a": [S2, S1]}
    bad = _write(env, expected_revision=1, changes=[{"shot": S1, "pictures": [{"item": PIC, "role": "hero"}]}])
    assert bad["reason_code"] == "role_unknown", bad


def test_old_shot_marks_join_the_record_and_a_removed_one_stays_removed(env, api):  # noqa: F811
    scope = "film_owner:" + env.ref["project_id"]
    marks = api._media_marks_read(scope)
    api._media_marks_write(api.MediaMarksWriteRequest.model_validate({"schema": "studio.media-marks/1", "owner_scope": scope,
        "expected_revision": marks["revision"], "changes": [{"item_id": PIC, "tags": ["shot:" + S1]}]}))
    # Changed by SCR-095 (reading writes nothing): the marked picture still shows on its shot at
    # once, but only in the read's answer; the join becomes durable with the first EXPLICIT save (one revision), after
    # which it is joined once and a picture taken off stays off. Before, the read itself stored the join.
    path = env.directory / "state" / "shot-plan.json"
    assert not path.exists()
    for _ in range(2):
        read = _read(env)
        assert read["shots"][S1]["pictures"] == [{"item": PIC, "role": "storyboard"}], read
        assert read["migrated"] == 1 and read["revision"] == 0, read
        assert not path.exists(), "the read stores nothing"
    stale = _write(env, expected_revision=1, changes=[{"shot": S2, "details": {"size": "WS"}}])
    assert stale["reason_code"] == "plan_conflict" and not path.exists(), stale
    saved = _write(env, expected_revision=0, changes=[{"shot": S2, "details": {"size": "WS"}}])
    assert saved["ok"] and saved["revision"] == 1, saved
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored["revision"] == 1 and stored["shots"][S1]["pictures"] == [{"item": PIC, "role": "storyboard"}], "durable with the save"
    assert stored["shots"][S1]["joined"] == [PIC] and stored["shots"][S2]["details"] == {"size": "WS"}
    again = _read(env)
    assert again["migrated"] == 0 and again["shots"][S1]["pictures"] == [{"item": PIC, "role": "storyboard"}], "joined once"
    gone = _write(env, expected_revision=again["revision"], changes=[{"shot": S1, "pictures": []}])
    assert gone["ok"] and gone["revision"] == 2, gone
    after = _read(env)
    assert after["shots"][S1]["pictures"] == [] and after["migrated"] == 0, "a picture taken off stays off although its Media mark remains"
    assert json.loads(path.read_text(encoding="utf-8"))["shots"][S1]["joined"] == [PIC]


def test_bad_shot_id_and_no_path_in_answers(env):  # noqa: F811
    out = _write(env, expected_revision=0, changes=[{"shot": "../x", "details": {"size": "CU"}}])
    assert out.get("ok") is not True
    text = json.dumps(_read(env))
    assert str(env.directory) not in text and str(env.directory).replace("\\", "\\\\") not in text
