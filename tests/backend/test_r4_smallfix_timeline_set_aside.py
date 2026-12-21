"""Issue #44: a cut that uses a set-aside image job resolves and exports offline with the
true reason (unreadable_job), never a 500, and the timeline of another project reads it like an unknown picture."""
from __future__ import annotations

import copy
import json

from tests.backend.test_r4_place_jobs_real import pictures, real  # noqa: F401
from tests.backend.test_r4_place_route import api, env, media  # noqa: F401
from tests.backend.test_r4_smallfix_unreadable_routes import unreadable  # noqa: F401


def _document_using(u, real, ref):
    state = copy.deepcopy(u.env.call("continuo_timeline_read", project_ref=u.env.ref)["data"]["state"])
    for item in state["timelines"][0]["tracks"][0]["items"]:
        if item.get("id") == real.p.clips["C"]["id"]:
            item["source"]["ref"] = ref
    return state


def test_resolve_check_and_export_of_a_cut_using_a_set_aside_picture_are_offline_with_the_reason(unreadable, real):
    u = unreadable
    lookups = u.api._timeline_lookups(u.env.ref["project_id"])
    resolved = u.api._timeline_module("resolver").resolve_refs([u.old], **{k: lookups[k] for k in ("project_id", "video_job", "image_job", "probe")})
    assert (resolved[u.old]["status"], resolved[u.old]["reason"]) == ("offline", "unreadable_job"), resolved
    document = _document_using(u, real, u.old)
    check = u.env.call("continuo_timeline_export_check", project_ref=u.env.ref, document=document)
    assert check["http_status"] == 200, check
    offline = [item for item in check["data"]["items"] if item["code"] == "offline"]
    assert offline and real.p.clips["C"]["id"] in offline[0]["clips"] and check["data"]["ok"] is False, check
    exported = u.env.call("continuo_timeline_export", schema="studio.timeline-export-request/1", project_ref=u.env.ref,
                          kind="edl", document=document)
    assert exported["http_status"] == 200 and exported["data"]["error"]["code"] == "source_offline", exported
    # The export's refusal names the offline clips (its shape for every offline cause); the reason is the resolver's.
    assert exported["data"]["error"]["details"]["items"] == [real.p.clips["C"]["id"]], exported
    assert "Traceback" not in json.dumps(exported)
