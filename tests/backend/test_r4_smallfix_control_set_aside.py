"""Issue #44: control extract names a set-aside picture to its own scope.

Called from the job's own scope with the id of a set-aside picture, continuo_control_extract answers the job's id and
reason through the shared answer (image_job_unreadable), like every other route that takes an image job id. From
another scope the same call stays exactly the answer for an id that does not exist.
"""
from __future__ import annotations

import asyncio
import json

from tests.backend.test_r4_smallfix_unreadable_routes import REASON, unreadable  # noqa: F401
from tests.backend.test_r4_place_jobs_real import pictures, real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401
from tests.backend.test_r4_smallfix_scope import CALLS, SCRATCH, UNKNOWN

_HANDLERS: dict = {}


def _call(u, tool, args):
    """The agent tool as Hermes calls it (handlers_for) on THIS test's plugin api (the scope test module caches its
    handlers for its own api; a shared cache would call another module's api)."""
    from tests.backend.test_agent_route_tools import load_tools
    handlers = _HANDLERS.get(id(u.api))
    if handlers is None:
        handlers = _HANDLERS[id(u.api)] = load_tools().handlers_for(u.api)
    return json.loads(asyncio.run(handlers[tool](args)))


TOOL = "continuo_control_extract"


def test_the_own_scope_gets_the_set_aside_picture_named_with_its_reason(unreadable):
    u = unreadable
    args, _ = CALLS[TOOL]
    own = _call(u, TOOL, args(u.scope, u.old))
    assert own["http_status"] == 409, own
    assert own["data"] == {"error": {"code": "image_job_unreadable", "message": f"{u.old} is set aside: {REASON}; it cannot be used",
                                     "image_producer_job_id": u.old, "reason": REASON}}, own


def test_another_scope_and_an_unknown_id_stay_not_in_this_project(unreadable):
    u = unreadable
    args, _ = CALLS[TOOL]
    foreign = _call(u, TOOL, args(SCRATCH, u.old))
    unknown = _call(u, TOOL, args(u.scope, UNKNOWN))
    expected = {"error": {"code": "control_source", "message": "That picture is not in this project."}}
    assert foreign["http_status"] == unknown["http_status"] == 404 and foreign["data"] == unknown["data"] == expected, (foreign, unknown)
    assert "image_job_unreadable" not in json.dumps(foreign) and REASON not in json.dumps(foreign)