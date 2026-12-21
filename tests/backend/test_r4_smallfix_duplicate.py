"""A finished generation result whose file has exactly the bytes of an alternative
already at ITS place is not attached again (ComfyUI answers an identical graph from its cache in milliseconds; the film
test saw the same bytes land as a third alternative). The place job ends refused with code duplicate_of and names the
existing alternative (``refused.existing``); the result stays in Media untouched. The bytes are recognised by the
file's sha256 as recorded when it was made (Video ledger published_file_sha256, footage file:<sha>, picture
artifact_sha256); a file without a recorded hash is hashed once per file version and process.

Offline and synthetic: real files (ffmpeg), the real generation ledger, the real Video poll and Image announce paths,
no ComfyUI, no GPU, no network.
"""
from __future__ import annotations

import asyncio
import hashlib
import importlib
import json
import shutil
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.test_jobs_list_route import _PACKAGE_NAME, _load_package
from tests.backend.test_r4_place_jobs_real import _jobs, _poll, _replace, _slot, pictures, real  # noqa: F401
from tests.backend.test_r4_place_route import TC, _apply, _read, _video, api, env, media  # noqa: F401


def _sha(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _made(real, folder: Path, name: str, source: Path, recorded: bool = True):
    """A Video job of this project whose published file is a copy of ``source`` (same bytes, own path and name),
    published like the Comfy publisher does: its ledger row records the file's real sha256."""
    package = _load_package()
    renders = folder
    renders.mkdir(parents=True, exist_ok=True)
    out = renders / f"{name}.mp4"
    shutil.copyfile(source, out)
    pid = real.env.ref["project_id"]
    request = package.GenerationRequest(client_request_id=f"{folder.name}-{name}", provider_id="comfyui-local",
                                        target_id="minimax-h3-t2v", args={"duration_seconds": 5, "prompt": name, "seed": 1},
                                        save_to=str(out), approved_roots=[str(renders)], project_id=pid)
    job = real.videos.create_or_get_job(request, connection_id="local-loopback", frozen_destination=str(renders),
                                        requested_basename=f"{name}.mp4", state="queued")

    def publish():
        videos = real.videos
        videos.set_output_identity(job.studio_job_id, {"filename": f"{name}.mp4"})
        videos.transition(job.studio_job_id, "running")
        videos.transition(job.studio_job_id, "ready")
        lease = videos.acquire_publication_lease(job.studio_job_id, "fixture", now=2000.0, lease_seconds=100.0)
        videos.release_publication_lease(job.studio_job_id, lease.owner_id, lease.token, now=2000.0, published_path=str(out),
                                         source_media_sha256="s" * 64, published_file_sha256=_sha(out) if recorded else None)
    return job.studio_job_id, publish, out


def _ledger_bytes(env):
    return (env.directory / "state" / "timeline.place-jobs.json").read_bytes()


@pytest.fixture
def clips(real, tmp_path):
    """Distinct real sources: ``one`` and ``two`` differ in content; both differ from the project's own files."""
    src = tmp_path / "src"
    src.mkdir()
    return {"one": _video(src / "one.mp4", 30, "256x144", "rgbtestsrc"), "two": _video(src / "two.mp4", 30, "256x144", "smptebars")}


def test_the_same_bytes_again_at_the_same_place_are_refused_duplicate_of_and_name_the_existing_alternative(real, clips, tmp_path):
    env, p = real.env, real.p
    c = p.clips["C"]["id"]
    first, publish_first, _ = _made(real, tmp_path / "r1", "take", clips["one"])
    _replace(env, c, first)
    publish_first()
    assert _poll(env, first)["place_job"]["status"] == "attached"
    revision, state = _read(env)
    takes = list(_slot(state, "place_2")["takes"])

    again, publish_again, again_file = _made(real, tmp_path / "r2", "cached", clips["one"])  # ComfyUI's cache: same bytes
    _replace(env, c, again)
    revision, state = _read(env)
    publish_again()
    receipt = _poll(env, again)
    assert receipt["details"]["status"] == "ready", receipt
    job = receipt["place_job"]
    assert job["status"] == "refused" and job["result"] == again and "attached_revision" not in job, job
    assert job["refused"]["code"] == "duplicate_of" and job["refused"]["existing"] == first, job
    assert job["refused"]["message"] == f"this version already exists at place_2 as {first}"
    assert _jobs(env)[again] == job, "the read's place_jobs answers the same"
    assert _read(env) == (revision, state), "no revision, nothing attached, nothing selected"
    assert _slot(state, "place_2")["takes"] == takes and _slot(state, "place_2")["selected"] == TC
    assert again_file.is_file() and _sha(again_file) == _sha(clips["one"]), "the published duplicate stays untouched"
    feed = env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope=f"film_owner:{env.ref['project_id']}")
    assert again in {i.get("item_id") for i in feed["data"].get("items", [])}, "it stays in Media"

    ledger = _ledger_bytes(env)
    assert _poll(env, again)["place_job"] == job and _ledger_bytes(env) == ledger, "exactly once: a second poll changes nothing"
    assert env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"] == []
    assert _ledger_bytes(env) == ledger and _read(env) == (revision, state), "reconcile never attaches it"
    env.api._TAKE_SHA.clear()  # a new process: nothing cached; the record on disk is the state
    stored = next(e for e in json.loads(ledger)["jobs"] if e["job_id"] == again)
    assert stored["status"] == "refused" and stored["outcome"] == {"code": "duplicate_of", "message": job["refused"]["message"], "existing": first}
    assert env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref, job_id=again)["data"]["jobs"] == []
    assert _poll(env, again)["place_job"] == job and _ledger_bytes(env) == ledger and _read(env) == (revision, state)


def test_a_result_equal_to_the_places_original_is_named_and_a_file_without_a_recorded_hash_is_hashed_once(real, tmp_path):
    """TC (the original of C) is a project take with no recorded hash: its file is hashed once for both checks."""
    env, p = real.env, real.p
    c = p.clips["C"]["id"]
    original = Path(env.media["take"])
    env.api._TAKE_SHA.clear()
    hashed = []
    real_hash = env.api._h3_mctx_module.sha256_file

    def counting(path):
        hashed.append(Path(path).resolve())
        return real_hash(path)

    with mock.patch.object(env.api._h3_mctx_module, "sha256_file", side_effect=counting):
        for n in (1, 2):
            job_id, publish, _ = _made(real, tmp_path / f"o{n}", "orig", original)
            _replace(env, c, job_id)
            revision = _read(env)[0]
            publish()
            job = _poll(env, job_id)["place_job"]
            assert job["refused"] == {"code": "duplicate_of", "message": f"this version already exists at place_2 as {TC}", "existing": TC}, job
            assert _read(env)[0] == revision
    assert hashed.count(original.resolve()) == 1, hashed


def test_the_same_bytes_as_a_take_at_another_place_attach_normally(real, clips, tmp_path):
    env, p = real.env, real.p
    at_b, publish_b, _ = _made(real, tmp_path / "b", "take", clips["one"])
    _replace(env, p.clips["B"]["id"], at_b)
    publish_b()
    assert _poll(env, at_b)["place_job"]["status"] == "attached"
    at_c, publish_c, _ = _made(real, tmp_path / "c", "take", clips["one"])
    _replace(env, p.clips["C"]["id"], at_c)
    publish_c()
    assert _poll(env, at_c)["place_job"]["status"] == "attached", "B's alternative is not C's"
    footage = _made(real, tmp_path / "f", "b", Path(env.media["b"]))  # the bytes of B's original footage, made for C
    _replace(env, p.clips["C"]["id"], footage[0])
    footage[1]()
    assert _poll(env, footage[0])["place_job"]["status"] == "attached"
    state = _read(env)[1]
    assert {at_c, footage[0]} <= set(_slot(state, "place_2")["takes"]) and at_b in _slot(state, "place_1")["takes"]


def test_a_different_file_with_the_same_name_attaches_and_so_does_a_result_without_a_known_hash(real, clips, tmp_path):
    env, p = real.env, real.p
    c = p.clips["C"]["id"]
    first, publish_first, first_file = _made(real, tmp_path / "x", "clip", clips["one"])
    _replace(env, c, first)
    publish_first()
    assert _poll(env, first)["place_job"]["status"] == "attached"
    other, publish_other, other_file = _made(real, tmp_path / "y", "clip", clips["two"])
    assert other_file.name == first_file.name and _sha(other_file) != _sha(first_file)
    _replace(env, c, other)
    publish_other()
    assert _poll(env, other)["place_job"]["status"] == "attached"


def _lock(env, locked):
    revision, state = _read(env)
    state = json.loads(json.dumps(state))
    state["timelines"][0]["tracks"][0]["locked"] = locked
    assert env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=revision, state=state, label="Lock")["ok"]


def test_a_duplicate_on_a_locked_lane_is_refused_duplicate_of_and_never_reopened(real, clips, tmp_path):
    env, p = real.env, real.p
    c = p.clips["C"]["id"]
    first, publish_first, _ = _made(real, tmp_path / "l1", "take", clips["two"])
    _replace(env, c, first)
    publish_first()
    _poll(env, first)
    again, publish_again, _ = _made(real, tmp_path / "l2", "take", clips["two"])
    _replace(env, c, again)
    _lock(env, True)
    publish_again()
    assert _poll(env, again)["place_job"]["refused"]["code"] == "duplicate_of", "the true reason, not locked"
    _lock(env, False)
    revision = _read(env)[0]
    assert env.call("continuo_timeline_place_job_reconcile", project_ref=env.ref)["data"]["jobs"] == []
    assert _jobs(env)[again]["refused"]["existing"] == first and _read(env)[0] == revision


def _picture_again(real, pictures, seed: int, salt: str):
    """A second producer job of the same scope whose published PNG has the same bytes as ``accepted(seed)``'s
    (another request: its own idempotency key), as a cached workflow run answers."""
    env = real.env
    import io
    import secrets
    import numpy as np
    from PIL import Image
    imported = importlib.import_module(env.api._image_contract_module().__package__ + ".image_import")
    buf = io.BytesIO()
    Image.fromarray(np.random.default_rng(seed).integers(0, 256, size=(48, 80, 3), dtype=np.uint8), "RGB").save(buf, format="PNG")
    png, facts = imported.decode(buf.getvalue())
    handoff = env.api._image_operations_handoff(env.api._image_producer_root(pictures.scope), pictures.scope)
    jobs, states = handoff.producer_jobs(), handoff.image_states()
    collector, _reader = handoff.result_services()
    key = imported.idempotency_key(pictures.scope, facts["source_sha256"]) + salt
    working = states.ensure_working_context("imgop_" + secrets.token_hex(16))
    claim = states.load_current_owner(working["context_id"], working["work_id"], "draft", None)
    basis = {k: claim[k] for k in ("context_id", "work_id", "basis_kind", "revision_id", "draft_generation", "basis_content_sha256")}
    policy = {"mode": "current", "owner_token": claim["owner_token"], "expected_revision": claim["expected_revision"]}
    provenance = {"schema": imported.SCHEMA, "file_name": f"again {seed}.png",
                  **{k: facts[k] for k in ("source_sha256", "picture_sha256", "source_format", "bit_depth", "orientation", "icc", "alpha")}}
    job, _ = jobs.accept(key, imported.build_snapshot(provenance, facts["width"], facts["height"], basis, policy), key)

    def publish():
        before = job.get("state")
        done = imported.publish(jobs, collector.ingestor, job, png)
        env.api._announce_image_jobs([(job["image_producer_job_id"], before, done.get("state"))], pictures.scope)
        return done
    return job["image_producer_job_id"], publish


def _status(env, scope, job_id):
    return asyncio.run(env.api.image_producer_status(env.api.ImageProducerStatusRequest(
        schema="studio.image-producer-operation/1", kind="image_producer_status", owner_scope=scope, image_producer_job_id=job_id)))


def test_an_identical_picture_at_the_same_place_is_refused_duplicate_of_and_named_by_status(real, pictures):
    env, p = real.env, real.p
    first, publish_first = pictures.accepted(21)
    _replace(env, p.clips["C"]["id"], first)
    assert publish_first()["state"] == "published" and _jobs(env)[first]["status"] == "attached"
    again, publish_again = _picture_again(real, pictures, 21, ":again")
    assert again != first
    _replace(env, p.clips["C"]["id"], again)
    revision, state = _read(env)
    assert publish_again()["state"] == "published"
    job = _jobs(env)[again]
    assert job["refused"] == {"code": "duplicate_of", "message": f"this version already exists at place_2 as {first}", "existing": first}, job
    assert _read(env) == (revision, state)
    status = _status(env, pictures.scope, again)
    assert status["state"] == "published" and status["place_job"] == job, status
    feed = env.call("continuo_media_feed", schema="studio.media-feed/1", owner_scope=pictures.scope)
    assert again in {i.get("item_id") for i in feed["data"].get("items", [])}, "it stays in Media"
    other, publish_other = _picture_again(real, pictures, 21, ":for-b")
    _replace(env, p.clips["B"]["id"], other)
    publish_other()
    assert _jobs(env)[other]["status"] == "attached", "the same picture at another place attaches"


def test_the_ledger_and_accept_rules_of_duplicate_of(real):
    env = real.env
    place_jobs = env.api._timeline_module("place_jobs")
    ops_place = env.api._timeline_module("ops_place")
    pid = env.ref["project_id"]
    binding = {"project_id": pid, "timeline": "tl_1", "clip": "c1", "place": "place_1", "revision": 1, "source_ref": TC}
    ledger, _ = place_jobs.register(place_jobs.empty(pid), "studio:" + "1" * 32, binding, "hermes")
    ledger, _ = place_jobs.finish(ledger, "studio:" + "1" * 32, "studio:" + "1" * 32)
    refusal = place_jobs.TimelineError("duplicate_of", "this version already exists at place_1 as " + TC)
    refusal.existing = TC
    done = place_jobs.settle(ledger, "studio:" + "1" * 32, refusal=refusal)
    assert place_jobs.check(done, pid)["jobs"][0]["outcome"]["existing"] == TC
    assert place_jobs.public(done["jobs"][0])["refused"]["existing"] == TC
    assert place_jobs.reopen(done, "studio:" + "1" * 32) is done, "a duplicate is final: never finished again"
    for outcome in ({"code": "duplicate_of", "message": "m"}, {"code": "place_gone", "message": "m", "existing": TC},
                    {"code": "duplicate_of", "message": "m", "existing": "C:/x.mp4"}):
        bad = json.loads(json.dumps(done))
        bad["jobs"][0]["outcome"] = outcome
        with pytest.raises(place_jobs.TimelineError) as caught:
            place_jobs.check(bad, pid)
        assert caught.value.code == "invalid_timeline", outcome
    state = _read(env)[1]
    place = real.p
    binding = ops_place.binding(state, {"clip": place.clips["C"]["id"]}, project_id=pid, revision=_read(env)[0])
    asked = []
    after, result = ops_place.accept(state, binding, "studio:" + "2" * 32, project_id=pid,
                                     same_bytes=lambda ref, alts: asked.append((ref, alts)) or None)
    assert result["added"] and asked == [("studio:" + "2" * 32, _slot(state, "place_2")["takes"])], "only THIS place's alternatives"
    with pytest.raises(ops_place.TimelineError) as caught:
        ops_place.accept(state, binding, "studio:" + "2" * 32, project_id=pid, same_bytes=lambda ref, alts: alts[1])
    assert caught.value.code == "duplicate_of" and caught.value.existing == _slot(state, "place_2")["takes"][1]
    gone = {**binding, "clip": "nope"}
    with pytest.raises(ops_place.TimelineError) as caught:
        ops_place.accept(state, gone, "studio:" + "2" * 32, project_id=pid, same_bytes=lambda ref, alts: alts[0])
    assert caught.value.code == "place_gone", "a gone place is the truer reason"


def test_a_recorded_hash_is_used_and_the_file_is_not_read_again(real, clips, tmp_path):
    """The cost: a ledger take with a recorded published_file_sha256 is compared by that value; its file is never hashed."""
    env, p = real.env, real.p
    c = p.clips["C"]["id"]
    env.api._TAKE_SHA.clear()
    hashed = []
    real_hash = env.api._h3_mctx_module.sha256_file

    def counting(path):
        hashed.append(Path(path).resolve())
        return real_hash(path)

    with mock.patch.object(env.api._h3_mctx_module, "sha256_file", side_effect=counting):
        first, publish_first, first_file = _made(real, tmp_path / "h1", "take", clips["one"])
        _replace(env, c, first)
        publish_first()
        assert _poll(env, first)["place_job"]["status"] == "attached"
        again, publish_again, again_file = _made(real, tmp_path / "h2", "take", clips["one"])
        _replace(env, c, again)
        publish_again()
        assert _poll(env, again)["place_job"]["refused"]["existing"] == first
    assert first_file.resolve() not in hashed and again_file.resolve() not in hashed, hashed
