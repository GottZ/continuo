"""Delete a take (#53) on 1.3.0's takes per place, through the real routes.

A deleted take is answered as deleted wherever a cut meets it, never as an unknown take:
* a place verb (add_alternative with the take as ref, bind_place on a clip that plays it) is refused before anything is
  resolved, source_offline "offline (deleted)", and writes nothing (the delete wrapper in front of _timeline_enrich);
* Undo (a whole write) back to a revision where the deleted take plays is accepted; the take stands offline with the
  reason "deleted" (timeline/resolver.py), an unknown take still reads "not_found";
* the export check names a deleted take as deleted (its clip ids under "deleted"), never as a file that moved;
* the delete plan names the place jobs of the project: a take that is a place job's result and not yet among the
  place's takes (pending, or finished and not attached), and a take an open place job was asked for while it played;
* /recipe/stamp refuses a deleted take (take_removed), also when its file is back from the trash, with or without the
  project named in the request.
"""
from __future__ import annotations

import asyncio
import importlib
from fractions import Fraction
from types import SimpleNamespace
from unittest import mock

import pytest

from tests.backend.test_r4_place_route import C2, TA, TC, UNKNOWN, _abc, _apply, _file, _read, _refused, _v1, api, env, media  # noqa: F401


@pytest.fixture
def denv(env, tmp_path):
    """The place route fixture with a ledger folder for the removed marks (take_delete_1.py)."""
    ledger = SimpleNamespace(get_job=env.api._comfy_store().get_job, path=str(tmp_path / "plugin-data" / "generation-jobs.sqlite3"))
    with mock.patch.object(env.api, "_comfy_store", return_value=ledger):
        env.scope = "film_owner:" + env.ref["project_id"]
        yield env


def _deleted(env, take):
    env.api._take_removal_write(env.scope, take, [], [])
    assert env.api._take_removed(take, env.scope)


def test_add_alternative_of_a_deleted_take_is_refused_as_deleted(denv):
    _abc(denv)
    revision, state = _read(denv)
    _deleted(denv, C2)
    error = _refused(denv, revision, [{"op": "add_alternative", "clip": _v1(state)["C"]["id"], "ref": C2}], "source_offline")
    assert "offline (deleted)" in error["message"], error


def test_bind_place_on_a_clip_whose_take_was_deleted_is_refused_as_deleted(denv):
    _abc(denv)
    revision, state = _read(denv)
    _deleted(denv, TC)
    error = _refused(denv, revision, [{"op": "bind_place", "clip": _v1(state)["C"]["id"]}], "source_offline")
    assert "offline (deleted)" in error["message"], error


def test_the_wrapper_itself_answers_both_place_verbs_before_the_cut_is_resolved(denv):
    """The one question is _take_removed: the wrapped _timeline_enrich is never reached for a deleted take."""
    _abc(denv)
    _revision, state = _read(denv)
    clip = _v1(state)["C"]["id"]
    _deleted(denv, TC)
    base = mock.Mock(side_effect=AssertionError("the wrapped function was reached"))
    with mock.patch.object(denv.api, "_take_delete_base_timeline_enrich", base):
        for ops in ([{"op": "add_alternative", "clip": _v1(state)["A"]["id"], "ref": TC}], [{"op": "bind_place", "clip": clip}]):
            with pytest.raises(denv.api.studio_core.ProjectError) as caught:
                denv.api._timeline_enrich(ops, denv.ref["project_id"], state, frozenset())
            assert caught.value.code == "source_offline" and "offline (deleted)" in str(caught.value), ops
            assert caught.value.op_index == 0
    # A clip of another timeline than the one named, or a clip that is not there, is left to the verb.
    ok = [{"op": "bind_place", "clip": "no-such-clip"}, {"op": "add_alternative", "clip": clip, "ref": TA}]
    with mock.patch.object(denv.api, "_take_delete_base_timeline_enrich", side_effect=lambda ops, *a, **k: ops):
        assert denv.api._timeline_enrich(ok, denv.ref["project_id"], state, frozenset()) == ok


def _undo_across_a_delete(env):
    """C bound to its place with C2; C2 selected; the original TC deleted; Undo writes back the revision that plays TC."""
    _abc(env)
    revision, state = _read(env)
    clip = _v1(state)["C"]["id"]
    bound = _apply(env, revision, [{"op": "bind_place", "clip": clip}, {"op": "add_alternative", "clip": clip, "ref": C2}])
    assert bound["ok"], bound
    playing_tc, _state = _read(env)
    swapped = _apply(env, playing_tc, [{"op": "swap_take", "clip": clip, "ref": C2}])
    assert swapped["ok"], swapped
    _deleted(env, TC)
    now, _state = _read(env)
    previous = env.call("continuo_timeline_revisions", project_ref=env.ref, revision=playing_tc)["data"]["state"]
    undo = env.call("continuo_timeline_write", project_ref=env.ref, expected_revision=now, state=previous, label="Undo")
    assert undo["ok"], undo
    return clip


def test_undo_across_a_delete_is_kept_and_the_take_stands_offline_as_deleted(denv):
    clip = _undo_across_a_delete(denv)
    _revision, state = _read(denv)
    assert _v1(state)["C"]["id"] == clip and _v1(state)["C"]["source"]["ref"] == TC
    sources = {s["ref"]: s for s in denv.call("continuo_timeline_read", project_ref=denv.ref, resolve=True)["data"]["sources"]}
    assert sources[TC]["status"] == "offline" and sources[TC]["reason"] == "deleted", sources[TC]
    assert sources[TA]["status"] == "online", sources[TA]


def test_the_resolver_says_deleted_only_for_a_deleted_take_of_this_project(denv):
    _deleted(denv, C2)
    lookups = denv.api._timeline_lookups(denv.ref["project_id"])
    lookups.pop("music_file", None)
    resolver = denv.api._timeline_module("resolver")
    assert resolver.resolve_ref(C2, **lookups)["reason"] == "deleted"
    assert resolver.resolve_ref(UNKNOWN, **lookups)["reason"] == "not_found"
    assert resolver.resolve_ref(TA, **lookups)["status"] == "online"
    # A lookup that fails for any other reason stays not_found.
    assert resolver.resolve_ref(TA, **{**lookups, "video_job": mock.Mock(side_effect=OSError("disk"))})["reason"] == "not_found"


def test_the_export_check_says_deleted_not_moved(denv):
    _undo_across_a_delete(denv)
    doc = denv.call("continuo_timeline_read", project_ref=denv.ref)["data"]
    check = denv.call("continuo_timeline_export_check", project_ref=denv.ref, document={k: doc[k] for k in ("schema", "revision", "state") if k in doc})
    assert check["data"]["schema"] == "studio.timeline-export-check/1" and check["data"]["blocking"] == 1, check
    (item,) = [i for i in check["data"]["items"] if i["code"] == "offline"]
    clip = _v1(doc["state"])["C"]["id"]
    assert item["clips"] == [clip] and item["deleted"] == [clip], item
    assert "moved" not in item["hint"] and "deleted in Continuo" in item["hint"], item["hint"]


class _Resolver:
    """A cut's sources for check_document: refs in ``gone`` are offline, those in ``deleted`` too."""

    def __init__(self, info, gone, deleted):
        self.info, self.gone, self.deleted = info, gone, frozenset(deleted)

    def resolve(self, source):
        return None if source["ref"] in self.gone else self.info

    def resolve_music(self, music):
        return None


def _check_cut(api, refs, gone, deleted, rng=None):
    api._timeline_export_package()
    checker = importlib.import_module(f"{api._TIMELINE_EXPORT_PACKAGE_NAME}.export_check")
    items = [{"id": f"c{i}", "type": "clip", "duration_frames": 24, "source_in_frame": 0, "source": {"kind": "take", "ref": ref}}
             for i, ref in enumerate(refs)]
    document = {"schema": "studio.timeline/1", "revision": 1, "state": {"active": "t", "timelines": [
        {"id": "t", "rate": {"num": 24, "den": 1}, "tracks": [{"id": "v1", "kind": "video", "items": items}]}]}}
    info = SimpleNamespace(frames=48, rate=Fraction(24), vfr=False)
    return checker.check_document(document, _Resolver(info, gone, deleted), rng=rng)


def test_the_export_check_words_for_moved_deleted_and_both(denv):
    api = denv.api
    moved = _check_cut(api, [TA, TC], {TC}, set())["items"][0]
    assert moved["hint"].startswith("The files moved") and "deleted" not in moved, moved
    deleted = _check_cut(api, [TA, TC], {TC}, {TC})["items"][0]
    assert deleted["deleted"] == ["c1"] and deleted["hint"] == "The take was deleted in Continuo; the export refuses offline sources.", deleted
    both = _check_cut(api, [TA, TC, C2], {TA, TC}, {TC, C2})["items"][0]
    assert both["clips"] == ["c0", "c1"] and both["deleted"] == ["c1"], both
    assert both["hint"].startswith("1 take was deleted in Continuo. The other files moved"), both["hint"]
    outside = [i for i in _check_cut(api, [TA, TC], {TC}, {TC}, rng=(0, 24))["items"] if i["code"] == "offline_outside"][0]
    assert outside["deleted"] == ["c1"] and "files are back" not in outside["hint"], outside


Y = "studio:" + "8" * 32  # a take made for clip A's place by a place job


def _usage(env, take):
    ledger = env.api._comfy_store()
    with mock.patch.object(ledger, "all_records", create=True, new=lambda: []), \
            mock.patch.object(env.api, "_vq_read", return_value=[]), \
            mock.patch.object(env.api, "_h3_facts_root", side_effect=OSError("no facts")):
        return env.api._take_delete_usage(take, env.ref["project_id"], None)


def test_the_plan_names_place_jobs_of_the_take(denv):
    api, pid = denv.api, denv.ref["project_id"]
    _abc(denv)
    revision, state = _read(denv)
    clip = _v1(state)["A"]["id"]
    assert _apply(denv, revision, [{"op": "bind_place", "clip": clip}])["ok"]
    revision, _state = _read(denv)
    bound = denv.call("continuo_timeline_place_job_bind", project_ref=denv.ref, expected_revision=revision, clip=clip, job_id=Y, by="artist")
    assert bound["ok"], bound
    pending, _blocked = _usage(denv, Y)
    assert pending["place_jobs"] == [{"place": "A", "role": "result", "status": "pending"}], pending
    source, _blocked = _usage(denv, TA)
    assert source["place_jobs"] == [{"place": "A", "role": "source", "status": "pending"}], source
    jobs = api._timeline_module("place_jobs")
    api._timeline_place_job_save(denv.store, str(denv.directory), pid, lambda ledger: jobs.finish(ledger, Y, Y)[0])
    finished, blocked = _usage(denv, Y)
    assert finished["place_jobs"] == [{"place": "A", "role": "result", "status": "finished"}], finished
    assert blocked is None  # named, not refused: the artist decides in the confirmation
    assert _usage(denv, C2)[0]["place_jobs"] == []
    # Settled (attached or refused): no longer named.
    refusal = api._timeline_module("schema").TimelineError("source_offline", "gone")
    api._timeline_place_job_save(denv.store, str(denv.directory), pid, lambda ledger: jobs.settle(ledger, Y, refusal=refusal))
    assert _usage(denv, Y)[0]["place_jobs"] == [] and _usage(denv, TA)[0]["place_jobs"] == []


def test_place_jobs_that_cannot_be_read_are_said(denv):
    _abc(denv)
    with mock.patch.object(denv.store, "read_place_jobs", side_effect=OSError("unreadable")):
        used, _blocked = _usage(denv, TA)
    assert used["place_jobs"] == [] and "The place jobs of this project could not be read." in used["unchecked"], used


def test_recipe_stamp_refuses_a_deleted_take(denv, tmp_path):
    api, pid = denv.api, denv.ref["project_id"]
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"back from the trash")
    row = SimpleNamespace(project_id=pid, request={"project_id": pid})

    def stamp(take, project_ref):
        request = api.RecipeStampRequest(path=str(clip), recipe={}, approved_roots=[str(tmp_path)], project_ref=project_ref, job_id=take)
        reached = mock.Mock(side_effect=RuntimeError("the stamp went on"))
        with mock.patch.object(api, "_read_ledger_row", return_value=row), mock.patch.object(api, "_v4_take_file", reached):
            try:
                answer = asyncio.run(api.recipe_stamp(request))
            except RuntimeError:
                answer = None
        return answer, reached.called

    _deleted(denv, C2)
    for project_ref in (api.ProjectReference(project_id=pid), None):
        answer, reached = stamp(C2, project_ref)
        assert answer == {"error": "That take was deleted", "reason_code": "take_removed"} and not reached, (project_ref, answer)
    answer, reached = stamp(TA, api.ProjectReference(project_id=pid))
    assert reached and answer is None  # a take that is not deleted goes on to the stamp
    assert sorted(p.name for p in tmp_path.iterdir() if p.name.startswith("clip")) == ["clip.mp4"]
