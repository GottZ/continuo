"""continuo_image_workflow_submit (a catalog Image target) takes for_place too (one picture, batch 1).

Offline engine of test_image_catalog_workflow (Qwen-Image create, its object_info fixture); the picture id is worked
out before the coordinator accepts it and registered for the place; a stale revision and batch 2 accept nothing.
"""
from __future__ import annotations

import json
import secrets
from unittest import mock

from tests.backend.helpers import repository_root
from tests.backend.test_r4_loop_image import _still_cut, studio  # noqa: F401
from tests.backend.test_r4_place_jobs_real import _jobs, _slot, real  # noqa: F401
from tests.backend.test_r4_place_route import _read, api, env, media  # noqa: F401


def _body(studio, for_place, batch=None):
    return {"schema": "studio.image-workflow-request/1", "owner_scope": studio.scope, "operation_id": "imgop_" + secrets.token_hex(16),
            "target_id": "qwen-image-2.1-create-pe-v3-v2", "prompt": "the still, again", "controls": {"prompt_enhancer": False, "seed": 71},
            "references": [], "for_place": for_place, **({"batch": batch} if batch else {})}


def _engine(studio):
    fixture = json.loads((repository_root() / "tests/backend/fixtures/qwen-image-pe-v3/health-object-info.json").read_text())

    async def info(name=None):
        return fixture if name is None else {name: fixture[name]} if name in fixture else {}
    return mock.patch.object(studio.engine, "object_info", info)


def test_a_workflow_picture_for_a_place_is_registered_before_it_is_accepted_and_lands_once(real, studio):
    env = real.env
    _still, clip = _still_cut(env, studio)
    with _engine(studio):
        body = _body(studio, {"clip": clip, "expected_revision": _read(env)[0]})
        sent = env.call("continuo_image_workflow_submit", **body)
    assert sent["ok"], sent
    job = sent["data"]["image_producer_job_id"]
    assert sent["data"]["place"]["job"]["job_id"] == job and sent["data"]["place"]["job"]["request"]["kind"] == "image", sent["data"]["place"]
    assert _jobs(env)[job]["status"] == "pending"


def test_a_stale_workflow_submit_or_a_batch_accepts_nothing(real, studio):
    env = real.env
    _still, clip = _still_cut(env, studio)
    revision = _read(env)[0]
    with _engine(studio):
        stale = env.call("continuo_image_workflow_submit", **_body(studio, {"clip": clip, "expected_revision": revision - 1}))
        batch = env.call("continuo_image_workflow_submit", **_body(studio, {"clip": clip, "expected_revision": revision}, batch=2))
    assert stale["ok"] is False and stale["data"]["error"]["code"] == "timeline_conflict", stale
    assert batch["ok"] is False and batch["data"]["error"]["code"] == "for_place_one_take", batch
    assert _jobs(env) == {} and _read(env)[0] == revision and studio.engine.submits == []
