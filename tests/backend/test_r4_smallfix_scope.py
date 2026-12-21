"""Issue #44: a set-aside image job is named only to its own scope.

Every route and agent tool that takes an image job id, called from ANOTHER scope with the id of a set-aside job, answers
exactly what it answers for an id that does not exist (same HTTP status, same body: no reason, no creation time). Called
from the job's own scope, the same call still names the job and its reason. Enumerated from the job lookups of the
routes (grep ``get_job(`` under dashboard/routes): producer status/cancel/picture/keep/stage-opening-frame, preview,
preview live, steps, mask, geometry, edit, upscale, export, box find, workflow references, control extract, timeline.
"""
from __future__ import annotations

import asyncio
import json
import secrets

import pytest

from tests.backend.test_r4_smallfix_unreadable_routes import REASON, unreadable  # noqa: F401
from tests.backend.test_r4_place_jobs_real import pictures, real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401

SCRATCH = "film_owner:scratch"
UNKNOWN = "imgjob_" + "0" * 32
OP = "imgop_" + "5" * 32


def _producer(kind, **extra):
    return lambda scope, job: dict(schema="studio.image-producer-operation/1", kind=kind, owner_scope=scope,
                                   image_producer_job_id=job, **extra)


def _source(schema, **extra):
    return lambda scope, job: dict(schema=schema, owner_scope=scope, source={"image_producer_job_id": job}, **extra)


# tool -> (args for (scope, job id), whether the job's own scope names the set-aside job)
CALLS = {
    "continuo_image_poll": (_producer("image_producer_status"), True),
    "continuo_image_cancel": (_producer("image_producer_cancel"), True),
    "continuo_image_picture": (_producer("image_producer_picture"), True),
    "continuo_image_keep": (_producer("image_producer_keep", name="kept"), True),
    "continuo_use_in_shoot": (_producer("image_producer_stage_opening_frame"), True),
    "continuo_image_preview": (_producer("image_producer_preview"), True),
    "continuo_image_preview_live": (lambda scope, job: dict(job=job, scope=scope), True),
    "continuo_image_steps": (lambda scope, job: dict(job=job, scope=scope), True),
    "continuo_image_mask": (lambda scope, job: dict(schema="studio.image-mask-job/1", owner_scope=scope,
                                                    picture={"image_producer_job_id": job}, mode="background"), True),
    "continuo_image_geometry": (lambda scope, job: dict(schema="studio.image-geometry-job/1", owner_scope=scope,
                                                        picture={"image_producer_job_id": job}), True),
    "continuo_image_edit": (_source("studio.image-edit-request/1", operation_id=OP, operation="restyle", prompt="night"), True),
    "continuo_image_upscale": (_source("studio.image-upscale-request/1", operation_id=OP, factor=2), True),
    "continuo_image_export": (_source("studio.image-export-request/1"), True),
    "continuo_image_box_find": (_source("studio.image-box-find/1", query="lighthouse"), True),
    "continuo_image_workflow_submit": (lambda scope, job: dict(
        schema="studio.image-workflow-request/1", owner_scope=scope, operation_id=OP, target_id="qwen-image-2.1-edit-pe-v3-v2",
        prompt="night", controls={}, references=[{"image_producer_job_id": job, "role": "image"}]), True),
    # The control source names a set-aside picture to its own scope like every route above.
    "continuo_control_extract": (lambda scope, job: dict(schema="studio.control-layers/1", owner_scope=scope, source_id=job,
                                                         layers=["depth"]), True),
}


_HANDLERS = {}


def _call(u, tool, args):
    """The agent tool as Hermes calls it (handlers_for), with the arguments as one mapping ("name" is an argument)."""
    if not _HANDLERS:
        from tests.backend.test_agent_route_tools import load_tools
        _HANDLERS.update(load_tools().handlers_for(u.api))
    return json.loads(asyncio.run(_HANDLERS[tool](args)))


def _strip(answer):
    return json.dumps(answer, sort_keys=True)


@pytest.mark.parametrize("tool", sorted(CALLS))
def test_another_scope_gets_the_unknown_answer_and_the_own_scope_the_named_job(unreadable, tool):
    u = unreadable
    args, names_own = CALLS[tool]
    foreign = _call(u, tool, args(SCRATCH, u.old))
    unknown = _call(u, tool, args(SCRATCH, UNKNOWN))
    assert foreign.get("http_status") == unknown.get("http_status"), (foreign, unknown)
    assert _strip(foreign).replace(u.old, UNKNOWN) == _strip(unknown), (foreign, unknown)
    text = _strip(foreign)
    assert "image_job_unreadable" not in text and REASON not in text and "created_at" not in text, foreign
    if names_own:
        own = json.dumps(_call(u, tool, args(u.scope, u.old)))
        assert "image_job_unreadable" in own and REASON in own and u.old in own, own


def test_a_timeline_of_another_project_reads_the_set_aside_job_as_not_found(unreadable, real, tmp_path):
    """The timeline lookup checks the scope before it names the job."""
    u = unreadable
    store = u.api.studio_core.RecentProjectStore(hermes_home=u.env.home)
    other_dir = tmp_path / "other"
    other_dir.mkdir()
    other = {"project_id": store.create_project(other_dir, name="Other")["project"]["project_id"]}
    u.root.open_project(other_dir, expected_project_id=other["project_id"])  # its Image state is reachable
    lookups = u.api._timeline_lookups(other["project_id"])
    missing = "imgjob_" + "0" * 32
    with pytest.raises(Exception) as unknown:
        lookups["image_job"](missing)
    with pytest.raises(Exception) as caught:
        lookups["image_job"](u.old)
    resolver = u.api._timeline_module("resolver")
    facts = resolver.resolve_refs([missing, u.old], **{k: lookups[k] for k in ("project_id", "video_job", "image_job", "probe")})
    assert facts[u.old]["reason"] == facts[missing]["reason"] == "not_found", facts  # read as an id that does not exist
    cause, seen = caught.value, 0
    while cause is not None and seen < 8:
        assert getattr(cause, "image_job_unreadable", False) is not True, caught.value
        cause, seen = cause.__cause__ or cause.__context__, seen + 1
    own = u.api._timeline_lookups(u.env.ref["project_id"])
    with pytest.raises(Exception) as named:
        own["image_job"](u.old)
    assert getattr(named.value, "image_job_unreadable", False) is True


def test_the_unknown_answer_shape_is_the_same_for_a_fresh_id_each_time(unreadable):
    """The comparison above is meaningful: an unknown id is answered alike whatever its digits."""
    u = unreadable
    other = "imgjob_" + secrets.token_hex(16)
    args, _ = CALLS["continuo_image_poll"]
    a = u.env.call("continuo_image_poll", **args(SCRATCH, UNKNOWN))
    b = u.env.call("continuo_image_poll", **args(SCRATCH, other))
    assert _strip(a).replace(UNKNOWN, other) == _strip(b)
