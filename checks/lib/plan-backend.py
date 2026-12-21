"""Stand-in shot-plan backend for the page-live section W20Plan (lane w20-plan).

A stdlib HTTP server on 127.0.0.1 that answers /projects/shot-plan/read|write with the REAL rules of
dashboard/planning/shot_plan.py, in memory, shaped like routes/planning/plan_1.py answers them (the file, the lock and
the Media marks are the route's; the marks given with /reset stand in for Media marks shot:<id>).
SCR-095, as the route: a read writes nothing. The shot plan read and the previz
read show the legacy marks and older cameras in memory (``migrated`` counts what is not stored yet; the revision
is the stored one); the shot plan write (after its revision check) and the previz camera / review-undo saves carry them
in first, then their own change, in one new revision. Previz set and figure saves never store the shot record.
As the route: marks that cannot be read (a damaged marks file; here ``unreadable``) are
"unknown", not "none". The reads stay tolerant (nothing extra shows; the answer carries the optional warning, as do
saved writes, and only for a failed marks read), a shot plan write that changes pictures or
pictures_ops answers shot_marks_unavailable (retryable, the stored revision) after its revision check and stores
nothing; every other save goes through and carries nothing.

  python checks/lib/plan-backend.py <backend/film-suite>   -> prints {"port": N}
  POST /call {url, body}   -> {status, body}
  POST /reset {marked?, unreadable?, doc?, derived?, references?, previz?}   -> {}  (doc = the stored shot record, e.g.
       an older camera; derived/references seed the elements as the route does)
  POST /marks {marked?, unreadable?}   -> {}  (the Media marks change under the running backend; the record stays)
  GET  /doc | /elements    -> the stored shot record | elements document
  /projects/elements/read|write answer with the REAL dashboard/planning/elements.py rules (lane w20-plan item 6).
  SCR-095, Elements included (as plan_1.py): the read projects seed/migrate in memory at the stored revision; the write
  (after its revision check) carries them first, in its one revision; a shot plan write that names an element only the
  read projected stores the projection with it. /reset takes els (a stored elements document, e.g. an older shape).
"""
from __future__ import annotations

import copy
import importlib
import shutil
import tempfile
import importlib.util
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

_spec = importlib.util.spec_from_file_location("plan_check_shot_plan", Path(sys.argv[1]) / "dashboard" / "planning" / "shot_plan.py")
plan = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(plan)
_spec2 = importlib.util.spec_from_file_location("plan_check_elements", Path(sys.argv[1]) / "dashboard" / "planning" / "elements.py")
elements = importlib.util.module_from_spec(_spec2)
_spec2.loader.exec_module(elements)
_spec3 = importlib.util.spec_from_file_location("plan_check_previz", Path(sys.argv[1]) / "dashboard" / "planning" / "previz.py")
previz = importlib.util.module_from_spec(_spec3)
_spec3.loader.exec_module(previz)


def _generation():
    """The REAL catalog, H3 rules and take-length read behind POST /generation/take-length (lane VID-214): the
    registry is a package member, so the generation folder is loaded as a package under a private name."""
    gen = Path(sys.argv[1]) / "dashboard" / "generation"
    spec = importlib.util.spec_from_file_location("plan_check_generation", gen / "__init__.py", submodule_search_locations=[str(gen)])
    package = importlib.util.module_from_spec(spec)
    sys.modules["plan_check_generation"] = package
    spec.loader.exec_module(package)
    registry = importlib.import_module("plan_check_generation.registry")
    loaded = []
    for name in ("h3_conditioning", "take_length"):
        one = importlib.util.spec_from_file_location("plan_check_" + name, gen / (name + ".py"))
        module = importlib.util.module_from_spec(one)
        one.loader.exec_module(module)
        loaded.append(module)
    return registry, loaded[0], loaded[1]


REGISTRY, H3C, TAKE_LENGTH = _generation()
_spec4 = importlib.util.spec_from_file_location("plan_check_previz_clip", Path(sys.argv[1]) / "dashboard" / "planning" / "previz_clip.py")
previz_clip = importlib.util.module_from_spec(_spec4)
_spec4.loader.exec_module(previz_clip)
CLIP_MEDIA = Path(tempfile.mkdtemp(prefix="w49-previz-clip-")) / "media"


def _previz_clip(body):
    """Shaped like routes/planning/previz_1.py _previz_clip: the page's frames -> a frame-exact mp4 + sidecar, probed."""
    try:
        out = previz_clip.encode(CLIP_MEDIA, body["shot"], int(body["width"]), int(body["height"]), int(body["fps_num"]),
                                 int(body["fps_den"]), list(body["frames"]), dict(body.get("sidecar") or {}),
                                 shutil.which("ffmpeg") or "ffmpeg")
    except previz_clip.ClipRefusal as exc:
        return {"ok": False, "reason_code": exc.reason_code, "message": exc.message}
    return {"ok": True, "reason_code": None, "message": None, **out}
WORKFLOWS = Path(sys.argv[1]).resolve().parents[1] / "workflows"


def _manifest(target_id):
    try:
        return json.loads((WORKFLOWS / target_id / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


STATE = {"doc": plan.empty(), "marked": {}, "unreadable": False, "els": elements.empty(), "derived": None, "references": [], "pv": previz.empty(), "caller": "artist"}


def _marks():
    """As plan_1.py _shot_plan_marks: the marks to carry, ``{}`` when there are none, None when they cannot be read."""
    return None if STATE["unreadable"] else STATE["marked"]


_PICTURE_CHANGE_KEYS = ("pictures", "pictures_ops")
# plan_1.py _shot_plan_marks_refusal, word for word (the page shows this message).
_MARKS_REFUSAL = ("The Media shot marks could not be read, so this picture change could come undone later; nothing "
                  "was saved.")


# plan_1.py _MARKS_WARNING, word for word: only a failed marks read adds it to a shot plan answer (partial, not empty).
_MARKS_WARNING = {"code": "shot_marks_unavailable",
                  "message": "The Media shot marks could not be read, so pictures marked for a shot in Media may be missing "
                             "here."}


def _partial(marked):
    return {"warning": dict(_MARKS_WARNING)} if marked is None else {}


def _carry(doc, marked):
    """SCR-095, as plan_1.py _shot_plan_carry: join the legacy marks and migrate old cameras in ``doc`` (memory only)."""
    return plan.join_marks(doc, marked or {}) + (1 if plan.migrate(doc) else 0)


def _pv_out(scene, doc, **extra):  # shaped like routes/planning/previz_1.py _previz_out (its in-memory shots)
    cams = {s: plan.camera_public(r.get("camera")) for s, r in (doc.get("shots") or {}).items() if r.get("camera")}
    return {"ok": True, "reason_code": None, "message": None, **previz.public(STATE["pv"], scene), "cameras": cams, "shot_plan_revision": doc["revision"], **extra}


def _links(pv):
    return {(f["element"], f.get("version")) for s in (pv.get("scenes") or {}).values() for f in s.get("figures") or [] if f.get("element")}


def _users(doc):
    """As plan_1.py _elements_users: who uses each element, shots and Previz figures apart."""
    derived = STATE["derived"] or {}
    numbers, shot_numbers = derived.get("numbers") or {}, {s.get("id"): s.get("number") for s in derived.get("shots") or []}
    first = {e["id"]: e["versions"][0]["id"] for e in doc["elements"] if e.get("id") and e.get("versions")}
    users = {}
    for sid, record in sorted((STATE["doc"].get("shots") or {}).items()):
        for row in record.get("elements") or ():
            if isinstance(row.get("id"), str):
                number = shot_numbers.get(sid)
                users.setdefault(row["id"], {"shots": [], "figures": []})["shots"].append(
                    {"shot": sid, "number": str(number) if number not in (None, "") else None, "version": row.get("version")})
    for scene, set_ in sorted((STATE["pv"].get("scenes") or {}).items()):
        for figure in set_.get("figures") or ():
            element = figure.get("element")
            version = figure.get("version") or first.get(element)
            if element and version:
                number = numbers.get(scene)
                users.setdefault(element, {"shots": [], "figures": []})["figures"].append(
                    {"scene": scene, "number": str(number) if number not in (None, "") else None, "figure": figure.get("id"), "name": figure.get("name") or "", "version": version})
    return users


def _link_elements(before, pv):
    """A link never points at an element that is stored nowhere, as previz_1.py: a figure link this
    save adds names a stored or projected element (else element_unknown / version_unknown); a projected one is returned
    to be stored with the save, a stored one needs no extra write."""
    added = _links(pv) - before
    if not added:
        return None
    catalogue = copy.deepcopy(STATE["els"])
    stored = {e.get("id") for e in catalogue["elements"] if e.get("id")}
    elements.seed(catalogue, STATE["derived"], STATE["references"])
    rows = {e["id"]: e for e in catalogue["elements"] if e.get("id")}
    for element, version in sorted(added, key=lambda x: (x[0], x[1] or "")):
        row = rows.get(element)
        if row is None:
            raise previz.PrevizRefusal("element_unknown", f"No element {element} is stored or shown by the Elements read; nothing was saved.")
        if version is not None and version not in {v["id"] for v in row["versions"]}:
            raise previz.PrevizRefusal("version_unknown", f"{row['name']} has no version {version}; nothing was saved.")
    return catalogue if {e for e, _v in added} - stored else None


def previz_call(url, body):
    """/projects/previz/* with the REAL previz.py + shot_plan.py rules (camera, figure, write, review, read); the route's
    script reads (block) are the route's own and are tested in test_w20_plan2_previz. ``caller`` hermes makes proposals."""
    pv, doc = copy.deepcopy(STATE["pv"]), copy.deepcopy(STATE["doc"])
    hermes = STATE["caller"] == "hermes"
    # SCR-095, as previz_1.py _previz_docs: old cameras in the one shape in memory; a route that may SAVE the shot record
    # (camera, review) also carries the Media marks. Only those saves store the shot record (save_plan below).
    plan.migrate(doc)
    if url in ("/projects/previz/camera", "/projects/previz/review"):
        plan.join_marks(doc, _marks() or {})  # unknown marks carry nothing; previz saves still go through (as the route)
    save_plan = False
    links = _links(pv)  # element links before this save
    try:
        if url == "/projects/previz/read":
            return _pv_out(body.get("scene"), doc)
        if url == "/projects/previz/write":
            if body.get("expected_revision") != pv["revision"]:
                return {"ok": False, "reason_code": "previz_conflict", "message": "The previz set changed meanwhile.", "revision": pv["revision"]}
            before = pv["scenes"].get(body["scene"])
            pv["scenes"][body["scene"]] = previz.apply_set(pv, body["scene"], body.get("set") or {})
            if hermes:
                previz.propose(pv, body["scene"], "hermes", "changed the set", "2026-11-05T12:00:00Z", {"set": before, "cameras": {}}, {"set": pv["scenes"][body["scene"]], "cameras": {}})
            scene = body["scene"]
        elif url == "/projects/previz/camera":
            # w22-pv SCR-080: refuses exactly like the route (revision required, a stale one is a conflict)
            if body.get("expected_revision") is None:
                return {"ok": False, "reason_code": "revision_required", "message": "Give expected_revision (continuo_previz_read shot_plan_revision)."}
            if body["expected_revision"] != doc["revision"]:
                return {"ok": False, "reason_code": "previz_conflict", "message": "The shot's camera changed meanwhile; nothing was saved.", "shot_plan_revision": doc["revision"]}
            scene = next((s["scene"] for s in (STATE["derived"] or {}).get("shots") or [] if s["id"] == body["shot"]), None)  # as the route reads it
            before = {body["shot"]: (doc["shots"].get(body["shot"]) or {}).get("camera")}
            plan.apply(doc, [{"shot": body["shot"], "camera": body.get("camera")}], None, STATE["caller"], "2026-11-05T12:00:00Z")
            doc["revision"] += 1
            save_plan = True
            if hermes and scene:  # w22-pv SCR-081: a camera-only change records no set (as the route)
                previz.propose(pv, scene, "hermes", "set the camera of a shot", "2026-11-05T12:00:00Z", {"cameras": before}, {"cameras": {body["shot"]: doc["shots"][body["shot"]]["camera"]}})
        elif url == "/projects/previz/figure":
            scene = body["scene"]
            cur = previz.scene_of(pv, scene)
            fid = (body.get("figure") or {}).get("id")
            if body.get("shot"):
                patch = {"overrides": {body["shot"]: {fid: {k: v for k, v in body["figure"].items() if k != "id"}}}}
            else:
                figs = [dict(f) for f in cur["figures"]]
                at = next((i for i, f in enumerate(figs) if f["id"] == fid), None)
                if at is None:
                    figs.append(body["figure"])
                else:
                    figs[at] = {**figs[at], **body["figure"]}
                patch = {"figures": figs}
            before = pv["scenes"].get(scene)
            pv["scenes"][scene] = previz.apply_set(pv, scene, patch)
            if hermes:
                previz.propose(pv, scene, "hermes", "placed a figure", "2026-11-05T12:00:00Z", {"set": before, "cameras": {}}, {"set": pv["scenes"][scene], "cameras": {}})
        elif url == "/projects/previz/review":
            p = previz.find_proposal(pv, body.get("proposal"))
            scene = p["scene"]
            if body["action"] == "undo":
                cams = p["after"].get("cameras") or {}
                previz.undo_check(p, pv["scenes"].get(scene), {s: (doc["shots"].get(s) or {}).get("camera") for s in cams})
                if "set" in p["after"] and not (p["before"].get("set") is None and p["after"].get("set") is None):  # w22-pv SCR-081: as the route
                    if p["before"].get("set") is None:
                        pv["scenes"].pop(scene, None)
                    else:
                        pv["scenes"][scene] = {**p["before"]["set"], "kept": (pv["scenes"].get(scene) or {}).get("kept") or {}}
                for s, c in (p["before"].get("cameras") or {}).items():
                    rec = doc["shots"].setdefault(s, {"details": {}, "camera": None, "pictures": [], "elements": [], "joined": []})
                    rec["camera"] = c
                    if c and c.get("lens_mm") is not None:
                        rec.setdefault("details", {})["lens"] = c["lens_mm"]
                    save_plan = True
                if save_plan:  # as the route: the shot record is saved (one revision) only when an undo restored a camera
                    doc["revision"] += 1
            p["state"] = "undone" if body["action"] == "undo" else "dismissed"
        else:
            return None
        carry = _link_elements(links, pv)  # F3, as previz_1.py _previz_link_elements
    except (previz.PrevizRefusal, plan.PlanRefusal) as exc:
        return {"ok": False, "reason_code": exc.reason_code, "message": exc.message}
    pv["revision"] += 1
    STATE["pv"] = pv
    if carry is not None:  # stored with the same save (all files or none)
        carry["revision"] += 1
        STATE["els"] = carry
    if save_plan:
        STATE["doc"] = doc
    return _pv_out(scene, doc)


def call(url, body):
    if url == "/projects/shot-plan/read":
        doc = copy.deepcopy(STATE["doc"])  # SCR-095: projected, never stored here; the revision is the stored one
        marked = _marks()
        migrated = _carry(doc, marked)  # tolerant: unknown marks show nothing extra, and the answer says so (warning)
        return 200, {"ok": True, "reason_code": None, "message": None, "migrated": migrated, **plan.public(doc), **_partial(marked)}
    if url == "/projects/shot-plan/write":
        doc = copy.deepcopy(STATE["doc"])
        if body.get("expected_revision") != doc["revision"]:
            return 200, {"ok": False, "reason_code": "plan_conflict", "message": "The plan changed meanwhile.", "revision": doc["revision"]}
        marked = _marks()
        if marked is None and any(isinstance(c, dict) and any(k in c for k in _PICTURE_CHANGE_KEYS) for c in body.get("changes") or []):
            # after the conflict check: a stale save still answers plan_conflict
            return 200, {"ok": False, "reason_code": "shot_marks_unavailable", "retryable": True, "revision": doc["revision"], "message": _MARKS_REFUSAL}
        _carry(doc, marked)  # SCR-095: what the read showed is stored first, then the change (one revision)
        try:
            catalogue = copy.deepcopy(STATE["els"])  # as the route resolves
            stored_ids = {e.get("id") for e in catalogue["elements"] if e.get("id")}
            names = any(isinstance(c, dict) and ("elements" in c or "elements_ops" in c) for c in body.get("changes") or [])
            if names:  # SCR-095: elements a shot names resolve against what the read shows (stored + projected)
                elements.seed(catalogue, STATE["derived"], STATE["references"])
            else:
                elements.migrate(catalogue)
            touched = plan.apply(doc, body.get("changes") or [], body.get("board"), "artist", "2026-11-05T12:00:00Z", plan.resolver(catalogue))
        except plan.PlanRefusal as exc:
            return 200, {"ok": False, "reason_code": exc.reason_code, "message": exc.message}
        doc["revision"] += 1
        STATE["doc"] = doc
        projected = {e.get("id") for e in catalogue["elements"]} - stored_ids
        named = {row.get("id") for rec in (doc.get("shots") or {}).values() for row in rec.get("elements") or ()}
        if names and named & projected:  # as the route: the projection a shot names is stored with it
            catalogue["revision"] += 1
            STATE["els"] = catalogue
        return 200, {"ok": True, "reason_code": None, "message": None, "touched": touched, **plan.public(doc), **_partial(marked)}
    if url == "/projects/elements/read":  # lane w20-plan item 6, shaped like plan_1.py _elements_read
        doc = copy.deepcopy(STATE["els"])  # SCR-095: projected, never stored here; the revision is the stored one
        seeded = elements.seed(doc, STATE["derived"], STATE["references"])
        return 200, {"ok": True, "reason_code": None, "message": None, "seeded": seeded, **elements.public(doc)}
    if url == "/projects/elements/write":
        doc = copy.deepcopy(STATE["els"])
        if body.get("expected_revision") != doc["revision"]:
            return 200, {"ok": False, "reason_code": "elements_conflict", "message": "The elements changed meanwhile.", "revision": doc["revision"]}
        elements.seed(doc, STATE["derived"], STATE["references"])  # SCR-095: what the read showed first, then the change
        try:
            in_use = plan.elements_in_use(STATE["doc"])
            touched = elements.apply(doc, body.get("changes") or [], body.get("remove") or [], "artist", "2026-11-05T12:00:00Z", in_use, _users(doc))
        except elements.ElementsRefusal as exc:
            return 200, {"ok": False, "reason_code": exc.reason_code, "message": exc.message, **(exc.detail or {})}
        doc["revision"] += 1
        STATE["els"] = doc
        return 200, {"ok": True, "reason_code": None, "message": None, "touched": touched, **elements.public(doc)}
    if url == "/generation/take-length":  # VID-214: answered like routes/generation/take_length_1.py, the same rules
        return 200, TAKE_LENGTH.read(REGISTRY.catalog(), body, manifest_of=_manifest, h3c=H3C)
    if url == "/projects/previz/clip":  # VID-214: the REAL encode (planning/previz_clip.encode, ffmpeg) into a temp media/
        return 200, _previz_clip(body)
    if url.startswith("/projects/previz/"):  # lane w20-plan2
        out = previz_call(url, body)
        if out is not None:
            return 200, out
    return 404, {"error": {"code": "not_found", "message": url}}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def answer(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):  # noqa: N802
        self.answer(200, STATE["els"] if self.path == "/elements" else STATE["pv"] if self.path == "/previz" else STATE["doc"])

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.path == "/reset":
            STATE["doc"] = copy.deepcopy(body["doc"]) if body.get("doc") else plan.empty()
            STATE["marked"] = body.get("marked") or {}
            STATE["unreadable"] = bool(body.get("unreadable"))
            STATE["els"] = copy.deepcopy(body["els"]) if body.get("els") else elements.empty()
            STATE["derived"] = body.get("derived")
            STATE["references"] = body.get("references") or []
            STATE["pv"] = body.get("previz") or previz.empty()
            STATE["caller"] = "artist"
            self.answer(200, {})
            return
        if self.path == "/marks":  # the marks file breaks or reads again; the stored record stays
            STATE["marked"] = body.get("marked") or {}
            STATE["unreadable"] = bool(body.get("unreadable"))
            self.answer(200, {})
            return
        if self.path == "/caller":  # lane w20-plan2: the next calls run as Hermes (proposals) or as the artist
            STATE["caller"] = body.get("caller") or "artist"
            self.answer(200, {})
            return
        status, out = call(body.get("url"), body.get("body") or {})
        self.answer(200, {"status": status, "body": out})


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
print(json.dumps({"port": server.server_address[1]}), flush=True)
server.serve_forever()
