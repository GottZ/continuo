"""Lane w22-pv item 1 (SCR-078) through the routes, as Hermes calls them: the Sample film's script blocks INES and
FERRYMAN only (no second ferryman), Elements seeds no "A FERRYMAN", and an element "A FERRYMAN" an older install
already seeded stays (never silently deleted: the artist removes it, contract 4).
"""
from __future__ import annotations

import json
from pathlib import Path

from tests.backend.test_timeline_routes import api, env, load_tools  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = (ROOT / "backend" / "film-suite" / "dashboard" / "samples" / "sample_film" / "script.fountain").read_text(encoding="utf-8")
# the acceptance shot lines (Install 127) in scene 1
SCRIPT = SAMPLE.replace("It always left at seven.\n", "It always left at seven.\n\nWIDE ON THE PIER\n", 1).replace(
    "It left at seven for forty years.\n", "It left at seven for forty years.\n\nCLOSE ON THE FERRYMAN\n", 1)


def _d(out):
    return out["data"] if isinstance(out, dict) and "data" in out else out


def _call(env, name, **a):  # noqa: F811
    return _d(env.call(name, project_ref=env.ref, **a))


def _setup(env):  # noqa: F811
    out = _call(env, "continuo_script_import", expected_revision=0, by="hermes", format="fountain", text=SCRIPT)
    assert out.get("saved"), out
    read = _call(env, "continuo_script_read", view="structured")
    return read


def test_sample_film_blocks_two_figures(env):  # noqa: F811
    read = _setup(env)
    assert sorted(c["name"] for c in read["derived"]["characters"]) == ["FERRYMAN", "INES"]
    scene = read["derived"]["shots"][0]["scene"]
    blocked = _call(env, "continuo_previz_block_scene", scene=scene)
    assert blocked["ok"], blocked
    assert sorted(f["name"] for f in blocked["scenes"][scene]["figures"]) == ["FERRYMAN", "INES"], blocked["scenes"][scene]["figures"]
    names = sorted(e["name"] for e in _call(env, "continuo_elements_read")["elements"] if e["kind"] == "character")
    assert names == ["FERRYMAN", "INES"], names


def test_an_existing_a_ferryman_element_is_not_silently_deleted(env):  # noqa: F811
    _setup(env)
    path = env.directory / "state" / "elements.json"
    # Changed by SCR-095 (reads never write, Elements included): the read no longer stores the
    # seeded parts; the first explicit save does (stricter: the read wrote no file, the save stores them once).
    read = _call(env, "continuo_elements_read")
    assert not path.exists() and read["revision"] == 0 and read["seeded"] == len(read["elements"]) > 0, read
    saved = _call(env, "continuo_elements_write", expected_revision=0, changes=[])
    assert saved["ok"] and saved["revision"] == 1 and [e["id"] for e in saved["elements"]] == [e["id"] for e in read["elements"]], saved
    doc = json.loads(path.read_text(encoding="utf-8"))
    old = {"id": "el-0000a0a0", "key": "A FERRYMAN", "aliases": ["A FERRYMAN"], "name": "A FERRYMAN", "kind": "character",
           "versions": [dict(doc["elements"][0]["versions"][0], id="v-0000a0a0")], "joined": [], "by": "script", "at": None}
    doc["elements"].append(old)
    path.write_text(json.dumps(doc), encoding="utf-8")
    names = [e["name"] for e in _call(env, "continuo_elements_read")["elements"]]
    assert "A FERRYMAN" in names and names.count("FERRYMAN") == 1, names

def _head_share(cam, fig_pos, lens):
    """The head's share (top 1.735 to chin 1.505 m) of a 16:9 frame through ``cam`` (pinhole, 36 mm sensor)."""
    import math
    pos, at = cam["start"]["pos"], cam["start"]["at"]
    f = [at[i] - pos[i] for i in range(3)]
    n = math.sqrt(sum(v * v for v in f)); f = [v / n for v in f]
    r = [-f[2], 0.0, f[0]]; rn = math.hypot(r[0], r[2]); r = [r[0] / rn, 0.0, r[2] / rn]
    u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
    t = (36 / (16 / 9)) / 2 / lens

    def y(h):
        d = [fig_pos[0] - pos[0], h - pos[1], fig_pos[1] - pos[2]]
        z = sum(d[i] * f[i] for i in range(3))
        return 0.5 - sum(d[i] * u[i] for i in range(3)) / z / t / 2

    return y(1.505) - y(1.735), y(1.505)


def test_block_frames_the_close_shot_as_a_close_up(env):  # noqa: F811
    """Lane w22-pv item 3: Hermes' block frames CLOSE ON THE FERRYMAN (CU, 85 mm) with his head 1/2-2/3 of the frame
    height and the chin above the bottom edge (the size chart), as the page's default framing does."""
    read = _setup(env)
    shots = read["derived"]["shots"]
    scene = shots[0]["scene"]
    close = next(s for s in shots if "FERRYMAN" in s["text"])
    rev = _call(env, "continuo_shot_plan_read")["revision"]
    assert _call(env, "continuo_shot_plan_write", expected_revision=rev, changes=[{"shot": close["id"], "details": {"size": "CU", "lens": 85}}])["ok"]
    blocked = _call(env, "continuo_previz_block_scene", scene=scene)
    cam = _call(env, "continuo_shot_plan_read")["shots"][close["id"]]["camera"]
    fig = next(f for f in blocked["scenes"][scene]["figures"] if f["name"] == "FERRYMAN")
    share, chin = _head_share(cam, fig["pos"], 85)
    assert 0.5 <= share <= 0.667 and chin <= 0.97, (share, chin, cam)
