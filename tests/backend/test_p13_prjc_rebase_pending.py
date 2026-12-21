"""Lane p13-prjc finding 1 (second cold review p13-prj, Minor 1): a copy whose re-base is pending never writes into the original.

Contract (p13-prjc-task.md, 1-4 + 6): the artist copies a pre-wave project (absolute folders naming its own place) and
opens the copy while an approved folder (``Z:/missing``) is offline. The open keeps the manifest as stored (p13-prjb),
so its folders still name the ORIGINAL's place. While that re-base is pending, every write into a folder at the old
place is refused ``project_rebase_pending`` naming the offline folder; reads of those folders stay; the copy's own
output folder still admits; with every folder online the open re-bases as before. Both trees stay byte-identical.
Reference: DaVinci Resolve keeps the old media links of a copied project until relink and never renders into them
as the copy's output; the copy's render location is its own.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import shutil
import threading
from collections import OrderedDict
from pathlib import Path
from unittest import mock

import pytest

from tests.backend.helpers import load_repository_plugin_api

MISSING = "Z:/missing"
MESSAGE = "Plug in Z:/missing to finish moving this project."


@pytest.fixture(scope="module")
def _api():
    return load_repository_plugin_api()


def _tree(root: Path) -> dict[str, str]:
    return {str(f.relative_to(root)): hashlib.sha256(f.read_bytes()).hexdigest() for f in root.rglob("*") if f.is_file()}


@pytest.fixture(params=["recent", "no-recent"])
def copied(_api, tmp_path, request):
    """probe10's layout: orig/ (pre-wave, absolute roots + Z:/missing), copy/ = an Explorer copy of it, the copy open."""
    if os.path.exists("Z:/"):
        pytest.fail("this machine has a Z: drive; the fixture needs an unmounted letter")
    hermes_home = tmp_path / "hh"
    hermes_home.mkdir()
    (tmp_path / "la").mkdir()
    recent = _api.studio_core.RecentProjectStore(hermes_home=hermes_home)
    patches = [
        mock.patch.object(_api, "_recent_project_store_factory", return_value=recent),
        mock.patch.object(_api, "_project_store_factory", return_value=recent.project_store),
        mock.patch.object(_api, "_image_film_root", return_value=mock.Mock()),
        mock.patch.dict(os.environ, {"LOCALAPPDATA": str(tmp_path / "la")}),
    ]
    for patch in patches:
        patch.start()
    orig = tmp_path / "orig" / "harbour-demo"
    orig.mkdir(parents=True)
    pid = recent.create_project(orig, "Harbour Demo")["project"]["project_id"]
    for sub in ("sound", "clips", "output"):
        (orig / sub).mkdir(exist_ok=True)
    (orig / "clips" / "shot1.mp4").write_bytes(b"\x00" * 64)
    manifest = json.loads((orig / "project.json").read_text(encoding="utf-8"))
    manifest["approved_roots"] = [str(orig), str(orig) + "\\sound", MISSING]
    (orig / "project.json").write_text(json.dumps(manifest), encoding="utf-8")
    if request.param == "recent":
        asyncio.run(_api.projects_open(_api.ProjectOpenRequest(directory=str(orig))))
    copy = tmp_path / "copy" / "harbour-demo"
    shutil.copytree(orig, copy)
    opened = asyncio.run(_api.projects_open(_api.ProjectOpenRequest(directory=str(copy))))
    assert "error" not in opened, opened
    # The open itself may mirror the manifest into the copy's Shoot state (as before this lane); the hashes start here,
    # so every write attempted by a test below must leave both trees byte-identical.
    before = (_tree(orig), _tree(copy))
    yield _api, orig, copy, pid, before
    for patch in reversed(patches):
        patch.stop()


def _request(api, pid, copy, roots, save_to, crid):
    return api.SubmitRequest(
        schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
        client_request_id=crid, args={"prompt": "harbour", "duration_seconds": 5, "seed": 1},
        approved_roots=roots, project_id=pid, project_ref=api.ProjectReference(project_id=pid, directory=str(copy)),
        save_to=save_to, requested_basename="harbour.mp4")


def _as(api, caller, fn):
    token = api._FILM_CALLER.set(caller)
    try:
        return fn()
    finally:
        api._FILM_CALLER.reset(token)


def _state_roots(api, pid, copy):
    state = asyncio.run(api.projects_state(api.ProjectStateReadRequest(
        project_ref=api.ProjectReference(project_id=pid, directory=str(copy)))))
    assert state["offline_roots"] == [MISSING], state
    return list(state["approved_roots"])


@pytest.mark.parametrize("caller", ["hermes", "artist"])
def test_every_write_into_the_original_is_refused_naming_the_offline_folder(copied, caller):
    api, orig, copy, pid, before = copied
    roots = _state_roots(api, pid, copy)
    assert any(str(orig).lower() in r.lower() for r in roots)  # the manifest keeps naming the original (p13-prjb)
    for label, sent, save_to in (("state list -> orig/output", roots, orig / "output"),
                                 ("[] -> orig/output", [], orig / "output"),
                                 ("state list -> orig/sound", roots, orig / "sound")):
        with pytest.raises(api.studio_core.ProjectError) as caught:
            _as(api, caller, lambda: api._v4_destination(_request(api, pid, copy, sent, str(save_to), "prjc-" + label[:6])))
        assert caught.value.code == "project_rebase_pending", (label, caught.value)
        assert str(caught.value) == MESSAGE, label
    ref = api.ProjectReference(project_id=pid, directory=str(copy))

    def trim_destination():
        media_roots = api._request_roots(roots, ref, path=[str(orig / "clips" / "shot1.mp4")], server_list=True)
        return api._confined_output_path(str(orig / "clips" / "cr13-trim.mp4"), media_roots)

    with pytest.raises(api.RecipeError) as trim:
        _as(api, caller, trim_destination)
    assert getattr(trim.value, "reason_code", None) == "project_rebase_pending" and str(trim.value) == MESSAGE
    assert (_tree(orig), _tree(copy)) == before


def test_the_submit_route_answers_the_named_refusal(copied):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    request = _request(api, pid, copy, _state_roots(api, pid, copy), str(orig / "output"), "prjc-route")
    with mock.patch.object(api, "_comfy_store", side_effect=RuntimeError("stop-before-provider")) as reached:
        with mock.patch.object(api, "_vq_path", side_effect=RuntimeError("stop-before-queue")) as queue:
            answer = _as(api, "hermes", lambda: asyncio.run(route(request)))
    assert answer.get("reason_code") == "project_rebase_pending", answer
    assert MESSAGE in answer.get("error", ""), answer
    assert not reached.called
    assert not queue.called
    assert api.generation.contract.public_reason("project_rebase_pending") == "Moving this project is not finished"
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("target", ["minimax-h3-frames-v1", "minimax-h3-references-v1"])
@pytest.mark.parametrize("count", [1, 2])
def test_h3_count_lookup_precedes_the_full_submit_timeout(copied, target, count):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    crid = f"prjc-time-{target}-{count}"
    request = _request(api, pid, copy, _state_roots(api, pid, copy), str(copy / "output"), crid).model_copy(
        update={"target_id": target, "args": {"prompt": "harbour", "seed": 3, "count": count}})
    entered, release = threading.Event(), threading.Event()
    events = []
    destination, wait_for = api._v4_destination, asyncio.wait_for

    def check(take):
        result = destination(take)
        events.append("destination")
        return result

    def lookup(take):
        events.append("lookup")
        entered.set()
        assert release.wait(10)
        return {"target_id": target, "project_id": pid, "args": {"steps": 17}}

    async def observe(coro, timeout):
        events.append(("start", timeout, crid in api._V4_SUBMITS_IN_FLIGHT))
        try:
            return await wait_for(coro, timeout)
        finally:
            events.append("end")

    async def dispatch(take, started):
        assert take.args["steps"] == started.args["steps"] == 17
        assert crid in api._V4_SUBMITS_IN_FLIGHT
        events.append("dispatch")
        return {"details": {"id": take.client_request_id, "status": "ready"}}

    async def exercise():
        task = asyncio.create_task(route(request))
        try:
            held = await asyncio.to_thread(entered.wait, 5)
            snapshot = list(events), crid in api._V4_SUBMITS_IN_FLIGHT
        finally:
            release.set()
        answer = await task
        assert held and snapshot == (["destination", "lookup"], False), snapshot
        assert answer["details"]["id"] == crid
        assert events == ["destination", "lookup", ("start", 120.0, True), "dispatch",
                          *(["destination", "dispatch"] if count == 2 else []), "end"]
        assert crid not in api._V4_SUBMITS_IN_FLIGHT

    with mock.patch.object(api, "_H3K_PENDING", OrderedDict()), \
            mock.patch.object(api, "_v4_destination", side_effect=check), \
            mock.patch.object(api, "_submit_stored_request", side_effect=lookup), \
            mock.patch.object(asyncio, "wait_for", observe), \
            mock.patch.object(api, "_read_client_row", return_value=None), \
            mock.patch.object(api, "_h3k_previous_ended", return_value=True), \
            mock.patch.object(api, "_announce_shoot_job"), mock.patch.object(api, "_job_refusal_note"), \
            mock.patch.object(api, "_vq_direct_submit", side_effect=dispatch):
        _as(api, "hermes", lambda: asyncio.run(exercise()))
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("seed", [-1, 4294967296])
@pytest.mark.parametrize("target", ["minimax-h3-frames-v1", "minimax-h3-references-v1"])
@pytest.mark.parametrize("count", [1, 2])
def test_h3_count_rejects_out_of_range_start_seed_before_dispatch(copied, target, count, seed):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    request = api.SubmitRequest(
        schema="studio.generation-request/1", provider_id="comfyui-local", target_id=target,
        client_request_id=f"prjc-{target}-{count}-{seed}",
        args={"prompt": "harbour", "duration_seconds": 5, "seed": seed, "count": count,
              "aspect_ratio": "16:9 (Widescreen)", "megapixels": 0.4, "steps": 8,
              "sampler_name": "euler", "scheduler": "simple"},
        approved_roots=_state_roots(api, pid, copy), project_id=pid,
        project_ref=api.ProjectReference(project_id=pid, directory=str(copy)),
        save_to=str(copy / "output"), requested_basename="harbour.mp4")
    with mock.patch.object(api, "_H3K_PENDING", OrderedDict()) as pending, \
            mock.patch.object(api, "_vq_direct_submit", return_value={"details": {"id": "first"}}) as dispatch, \
            mock.patch.object(api, "_v4_destination", return_value=(copy / "output", "harbour.mp4", pid)) as destination, \
            mock.patch.object(api, "_vq_path", return_value=copy / "absent.db") as queue, \
            mock.patch.object(api, "_read_client_row", return_value=None) as ledger, \
            mock.patch.object(api, "_comfy_store") as store, \
            mock.patch.object(api, "_job_causes_write") as causes, \
            mock.patch.object(api, "_announce_shoot_job"), \
            mock.patch.object(api, "_h3k_previous_ended", return_value=False), \
            mock.patch.object(api, "_h3k_start_runner") as start:
        answer = _as(api, "hermes", lambda: asyncio.run(route(request)))
        assert answer.get("reason_code") == "invalid_request", answer
        assert answer.get("error") == "seed must be a whole number from 0 to 4294967295", answer
        assert "batch" not in answer
        dispatch.assert_not_called()
        destination.assert_not_called()
        queue.assert_not_called()
        ledger.assert_not_called()
        store.assert_not_called()
        causes.assert_not_called()
        start.assert_not_called()
        assert not pending

        valid = request.model_copy(update={"args": {**request.args, "seed": 4294967295}})
        accepted = _as(api, "hermes", lambda: asyncio.run(route(valid)))
        assert accepted["details"]["id"] == "first"
        dispatch.assert_awaited_once()
        take = dispatch.await_args_list[0].args[0]
        assert take.args["seed"] == 4294967295
        if count == 1:
            assert "count" not in take.args and "take_index" not in take.args
        else:
            assert take.args["take_index"] == 0
            assert accepted["batch"]["takes"][1]["seed"] == 0
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("target", ["minimax-h3-frames-v1", "minimax-h3-references-v1"])
@pytest.mark.parametrize("count", [1, 2])
def test_h3_count_refuses_the_first_destination_before_replay(copied, target, count):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    crid = f"prjc-{target}-{count}"
    request = api.SubmitRequest(
        schema="studio.generation-request/1", provider_id="comfyui-local", target_id=target,
        client_request_id=crid, args={"prompt": "harbour", "duration_seconds": 5, "seed": 3, "count": count},
        approved_roots=_state_roots(api, pid, copy), project_id=pid,
        project_ref=api.ProjectReference(project_id=pid, directory=str(copy)),
        save_to=str(orig / "output"), requested_basename="harbour.mp4")
    with mock.patch.object(api, "_H3K_PENDING", OrderedDict()) as pending, \
            mock.patch.object(api, "_comfy_store", side_effect=RuntimeError("stop-before-provider")) as store, \
            mock.patch.object(api, "_vq_path", side_effect=RuntimeError("stop-before-queue")) as queue, \
            mock.patch.object(api, "_v4_destination", wraps=api._v4_destination) as destination:
        answer = _as(api, "hermes", lambda: asyncio.run(route(request)))
    error = f"Generation submission failed: {MESSAGE}"
    assert answer.get("reason_code") == "project_rebase_pending" and answer.get("error") == error, answer
    if count == 1:
        assert "batch" not in answer
    else:
        assert answer["batch"] == {
            "id": api._h3k_module.batch_id(crid), "count": count, "seed": "seed + index",
            "takes": [{"index": 0, "seed": 3, "id": None, "status": None,
                       "reason_code": "project_rebase_pending", "error": error}],
        }
        assert answer["batch"]["id"] not in pending
    destination.assert_called_once()
    queue.assert_not_called()
    store.assert_not_called()
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("target", ["minimax-h3-frames-v1", "minimax-h3-references-v1"])
@pytest.mark.parametrize("reason", ["project_rebase_pending", "request_id_conflict"])
def test_h3_refused_retry_keeps_waiting_take_for_runner(copied, target, reason):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    crid = "prjc-waiting"
    batch = api._h3k_module.batch_id(crid)
    original = _request(api, pid, copy, _state_roots(api, pid, copy), str(copy / "output"), crid).model_copy(
        update={"target_id": target, "args": {"prompt": "harbour", "seed": 3, "count": 2}})
    retry = original.model_copy(update={"save_to": str(orig / "output")} if reason == "project_rebase_pending"
                                else {"args": {**original.args, "seed": 4}})
    pending = OrderedDict([(batch, original)])

    async def run():
        api._h3k_start_runner(batch)
        await api._H3K_RUNNERS[batch]
        assert not api._H3K_RUNNERS

    with mock.patch.object(api, "_H3K_PENDING", pending), mock.patch.object(api, "_H3K_RUNNERS", {}), \
            mock.patch.object(api, "_H3K_RUNNER_POLL_SECONDS", 0), \
            mock.patch.object(api, "_h3k_active_take", side_effect=[mock.Mock(state="ready") for _ in range(3)]) as active, \
            mock.patch.object(api, "_h3k_previous_ended", return_value=True), \
            mock.patch.object(api, "_vq_path", return_value=copy / "absent.db"), \
            mock.patch.object(api, "_read_client_row", return_value=None), \
            mock.patch.object(api, "_v4_identity_args", return_value={}), \
            mock.patch.object(api, "_announce_shoot_job"), mock.patch.object(api, "_job_refusal_note"), \
            mock.patch.object(api, "_vq_direct_submit", return_value={"reason_code": "request_id_conflict"}) as dispatch:
        refused = _as(api, "hermes", lambda: asyncio.run(route(retry)))
        assert refused["reason_code"] == reason
        assert refused["batch"]["takes"][0]["reason_code"] == reason
        assert dispatch.await_count == (1 if reason == "request_id_conflict" else 0)
        assert pending.get(batch) is original

        dispatch.reset_mock()
        dispatch.side_effect = [{"details": {"id": "first"}}, {"details": {"id": "second"}}]
        _as(api, "hermes", lambda: asyncio.run(run()))
        assert [call.args[0].client_request_id for call in dispatch.await_args_list] == [crid, crid + ":take-1"]
        second = dispatch.await_args_list[1].args[0]
        assert second.args["seed"] == 4 and second.save_to == original.save_to
        assert not pending

        # A refusal of the runner's own replay must still stop it, not retry until timeout.
        pending[batch] = original
        active.side_effect = [mock.Mock(state="ready") for _ in range(3)]
        dispatch.reset_mock()
        dispatch.side_effect = None
        _as(api, "hermes", lambda: asyncio.run(run()))
        dispatch.assert_awaited_once()
        assert not pending
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("target", ["minimax-h3-frames-v1", "minimax-h3-references-v1"])
@pytest.mark.parametrize("outcome", ["runner-success", "runner-busy", "external-success",
                                     "replace-busy", "replace-success", "replace-waiting"])
def test_h3_second_take_pending_ownership(copied, target, outcome):
    api, orig, copy, pid, before = copied
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/submit" and "POST" in r.methods)
    crid = "prjc-second"
    batch = api._h3k_module.batch_id(crid)
    request = _request(api, pid, copy, _state_roots(api, pid, copy), str(copy / "output"), crid).model_copy(
        update={"target_id": target, "args": {"prompt": "harbour", "seed": 3, "count": 2}})
    stored = {"steps": 17, "sampler_name": "euler", "scheduler": "beta"}
    assert api._submit_sampling_defaults(request)[1] != stored
    connection = mock.Mock()
    connection.execute.return_value.fetchone.return_value = {
        "target_id": target, "project_id": pid,
        "request_json": json.dumps({"args": {**request.args, "take_index": 0, **stored}}),
    }
    pending = OrderedDict()
    first = mock.Mock(state="running")
    phase = "initial"
    sent = []

    async def dispatch(take, started):
        index = take.args["take_index"]
        sent.append((phase, index, {key: take.args.get(key) for key in stored}))
        assert len(sent) <= 5  # even a busy runner must stop after its own refusal
        if phase == "external" and outcome.startswith("replace-") and index == 0:
            pending[batch] = replacement
        if index == 0:
            return {"details": {"id": "first", "status": first.state}}
        if (phase == "external" and outcome not in ("external-success", "replace-success")) or phase == "runner-busy":
            return {"reason_code": "provider_busy", "retryable": True, "details": None}
        return {"details": {"id": "second", "status": "ready"}}

    async def exercise():
        nonlocal phase, replacement
        # Hold only scheduling until the external retry has answered.
        with mock.patch.object(api, "_h3k_start_runner") as start:
            initial = await route(request)
            start.assert_called_once_with(batch)
            assert initial["defaults"] == stored
            assert initial["batch"]["takes"][1]["status"] == "waiting"
            original = pending[batch]
            replacement = original.model_copy()
            assert {key: original.args[key] for key in stored} == stored
            assert sent == [("initial", 0, stored)]
            if outcome != "replace-waiting":
                first.state = "ready"
            phase = "external"
            retry = await route(request.model_copy())
            one, two = retry["batch"]["takes"]
            assert one["id"] == "first" and one["status"] == first.state
            if outcome == "replace-waiting":
                assert two["status"] == "waiting" and pending[batch] is replacement
                return
            assert sent[1:] == [(phase, 0, stored), (phase, 1, stored)]
            if outcome in ("external-success", "replace-success"):
                assert two["id"] == "second"
            else:
                assert two["reason_code"] == "provider_busy" and two["id"] is None
            if outcome.startswith("replace-"):
                assert pending[batch] is replacement
                return
            if outcome == "external-success":
                assert not pending
                return
            assert pending.get(batch) is original
        phase = outcome
        api._h3k_start_runner(batch)
        await api._H3K_RUNNERS[batch]
        assert sent[3:] == [(phase, 0, stored), (phase, 1, stored)]
        assert not pending and not api._H3K_RUNNERS

    replacement = None
    with mock.patch.object(api, "_H3K_PENDING", pending), mock.patch.object(api, "_H3K_RUNNERS", {}), \
            mock.patch.object(api, "_H3K_RUNNER_POLL_SECONDS", 0), \
            mock.patch.object(api, "_vq_path", return_value=mock.Mock(is_file=lambda: True)), \
            mock.patch.object(api, "_vq_connect", return_value=connection), \
            mock.patch.object(api, "_read_client_row", return_value=None), \
            mock.patch.object(api, "_read_ledger_row", return_value=first), \
            mock.patch.object(api, "_announce_shoot_job"), mock.patch.object(api, "_job_refusal_note"), \
            mock.patch.object(api, "_vq_direct_submit", side_effect=dispatch):
        _as(api, "hermes", lambda: asyncio.run(exercise()))
    assert (_tree(orig), _tree(copy)) == before


@pytest.mark.parametrize("caller", ["hermes", "artist"])
def test_the_copys_own_output_still_admits_and_reads_of_the_original_stay(copied, caller):
    api, orig, copy, pid, before = copied
    roots = _state_roots(api, pid, copy)
    (copy / "output").mkdir(exist_ok=True)
    before = (_tree(orig), _tree(copy))
    for sent in (roots, []):
        directory, basename, got = _as(api, caller, lambda: api._v4_destination(
            _request(api, pid, copy, sent, str(copy / "output"), "prjc-own")))
        assert directory == (copy / "output").absolute() and got == pid
    ref = api.ProjectReference(project_id=pid, directory=str(copy))
    source = orig / "clips" / "shot1.mp4"
    media_roots = _as(api, caller, lambda: api._request_roots(roots, ref, path=str(source), server_list=True))
    assert api._confined_local_path(str(source), media_roots) == source.resolve()
    route = next(r.endpoint for r in api.router.routes if getattr(r, "path", None) == "/media/list" and "POST" in r.methods)
    listed = _as(api, caller, lambda: asyncio.run(route(api.MediaListRequest(approved_roots=roots, project_ref=ref))))
    assert any(str(item.get("path", "")).lower() == str(source).lower() for item in listed.get("assets", [])), listed
    assert (_tree(orig), _tree(copy)) == before


def test_with_every_folder_online_the_copy_rebases_and_writes_go_to_the_copy(_api, tmp_path):
    hermes_home = tmp_path / "hh"
    hermes_home.mkdir()
    (tmp_path / "la").mkdir()
    recent = _api.studio_core.RecentProjectStore(hermes_home=hermes_home)
    with mock.patch.object(_api, "_recent_project_store_factory", return_value=recent), \
            mock.patch.object(_api, "_project_store_factory", return_value=recent.project_store), \
            mock.patch.object(_api, "_image_film_root", return_value=mock.Mock()), \
            mock.patch.dict(os.environ, {"LOCALAPPDATA": str(tmp_path / "la")}):
        orig = tmp_path / "orig" / "harbour-demo"
        orig.mkdir(parents=True)
        pid = recent.create_project(orig, "Harbour Demo")["project"]["project_id"]
        (orig / "sound").mkdir()
        manifest = json.loads((orig / "project.json").read_text(encoding="utf-8"))
        manifest["approved_roots"] = [str(orig), str(orig) + "\\sound"]
        (orig / "project.json").write_text(json.dumps(manifest), encoding="utf-8")
        asyncio.run(_api.projects_open(_api.ProjectOpenRequest(directory=str(orig))))
        copy = tmp_path / "copy" / "harbour-demo"
        shutil.copytree(orig, copy)
        orig_before = _tree(orig)
        asyncio.run(_api.projects_open(_api.ProjectOpenRequest(directory=str(copy))))
        stored = json.loads((copy / "project.json").read_text(encoding="utf-8"))["approved_roots"]
        assert all(str(orig).lower() not in str(r).lower() for r in stored), stored
        state = asyncio.run(_api.projects_state(_api.ProjectStateReadRequest(
            project_ref=_api.ProjectReference(project_id=pid, directory=str(copy)))))
        for caller in ("hermes", "artist"):
            directory, _b, _p = _as(_api, caller, lambda: _api._v4_destination(
                _request(_api, pid, copy, list(state["approved_roots"]), str(copy / "sound"), "prjc-online")))
            assert directory == (copy / "sound").absolute()
            with pytest.raises(Exception) as refused:
                _as(_api, caller, lambda: _api._v4_destination(
                    _request(_api, pid, copy, list(state["approved_roots"]), str(orig / "sound"), "prjc-online-o")))
            assert getattr(refused.value, "code", None) != "project_rebase_pending"
        assert _tree(orig) == orig_before


def test_a_stored_output_folder_at_the_original_is_refused_too(copied):
    """A pre-wave copy may store its output folder absolute (the original's output/): the default save is refused."""
    api, orig, copy, pid, _before = copied
    manifest = json.loads((copy / "project.json").read_text(encoding="utf-8"))
    manifest["output_folder"] = str(orig / "output")
    (copy / "project.json").write_text(json.dumps(manifest), encoding="utf-8")
    before = (_tree(orig), _tree(copy))
    for caller in ("hermes", "artist"):
        with pytest.raises(api.studio_core.ProjectError) as caught:
            _as(api, caller, lambda: api._v4_destination(api.SubmitRequest(
                schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
                client_request_id="prjc-default-" + caller, args={"prompt": "harbour", "duration_seconds": 5, "seed": 1},
                approved_roots=[], project_id=pid, project_ref=api.ProjectReference(project_id=pid, directory=str(copy)))))
        assert caught.value.code == "project_rebase_pending" and str(caught.value) == MESSAGE
    # reading the folder (no create) still answers it, as before
    assert api._project_output_dir(str(copy), pid) == orig / "output"
    assert (_tree(orig), _tree(copy)) == before
