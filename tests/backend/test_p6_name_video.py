"""Lane p6-name item 2a (PRJ-002, VID-060, GEM-068): Video takes are named by the project rule at submit time.

- A project submit without a typed name lands in <project>/output as <Project>_video_free_<take>_<date>.mp4, the take
  counter moving per submit; a typed name wins as is.
- /jobs/list answers result_name for a Video job (the file name the take gets), so Jobs shows it while running.
"""
from __future__ import annotations

import re
import types
from pathlib import Path
from unittest import mock

from tests.backend.test_p5_prj_media_roots import _api, env  # noqa: F401 - shared fixture


def _submit(api, env, cid, basename=None):  # noqa: F811
    return api.SubmitRequest(
        schema="studio.generation-request/1", provider_id="comfyui-local", target_id="minimax-h3-t2v",
        client_request_id=cid, args={"prompt": "harbour", "duration_seconds": 5, "seed": 1},
        approved_roots=[str(env["approved"])], project_id=env["project"]["project_id"],
        project_ref=api.ProjectReference(project_id=env["project"]["project_id"]),
        **({"requested_basename": basename} if basename else {}))


def test_video_names_follow_the_project_rule_and_a_typed_name_wins(env):  # noqa: F811
    api = env["api"]
    _d, first, _p = api._v4_destination(_submit(api, env, "p6-v-1"))
    _d, second, _p = api._v4_destination(_submit(api, env, "p6-v-2"))
    assert re.fullmatch(r"ProjectA_video_free_1_\d{8}-\d{6}\.mp4", first), first
    assert re.fullmatch(r"ProjectA_video_free_2_\d{8}-\d{6}\.mp4", second), second
    _d, typed, _p = api._v4_destination(_submit(api, env, "p6-v-3", "harbour-wide.mp4"))
    assert typed == "harbour-wide.mp4"
    _d, third, _p = api._v4_destination(_submit(api, env, "p6-v-4"))
    assert re.fullmatch(r"ProjectA_video_free_3_\d{8}-\d{6}\.mp4", third), third  # a typed name never moves the counter


def test_video_destination_preflight_does_not_spend_a_project_take(env):  # noqa: F811
    api = env["api"]
    request = _submit(api, env, "p6-v-wait")
    project = Path(api._project_reference_directory(request.project_ref))
    state = project / "naming.json"
    before = state.read_bytes() if state.exists() else None
    for _ in range(2):
        _, refusal = api._vq_validated(request, identity=False)
        assert refusal is None
        assert (state.read_bytes() if state.exists() else None) == before
    waiting, refusal = api._vq_validated(request)
    assert refusal is None
    assert re.fullmatch(r"ProjectA_video_free_1_\d{8}-\d{6}\.mp4", waiting.requested_basename)
    assert not request.requested_basename and not request.save_to
    folder, reserved, _ = api._v4_destination(waiting)
    assert reserved == waiting.requested_basename
    (folder / reserved).touch()
    assert api._v4_destination(waiting)[1] == reserved[:-4] + " (2).mp4"
    direct = _submit(api, env, "p6-v-direct")
    assert api._vq_validated(direct, identity=False)[1] is None
    assert re.fullmatch(r"ProjectA_video_free_2_\d{8}-\d{6}\.mp4", api._v4_destination(direct)[1])


def test_jobs_list_answers_the_result_name_of_a_running_video_job(env):  # noqa: F811
    api = env["api"]
    record = types.SimpleNamespace(
        studio_job_id="sj-1", state="running", request={"args": {"prompt": "harbour"}}, requested_basename="ProjectA_video_free_7_20261029-140509.mp4",
        target_id="minimax-h3-t2v", created_at=1.0, running_at=2.0, completed_at=None, reason_code=None, provider_id="comfyui-local")
    store = mock.Mock()
    store.list_recent.return_value = [record]
    with mock.patch.object(api, "_comfy_store", return_value=store), mock.patch.object(api, "_h3_is_take", return_value=False), \
            mock.patch.object(api, "_job_refusals_for_scope", return_value=[]):
        jobs = api._video_jobs_for_scope(env["project"]["project_id"], 10)
    assert jobs[0]["result_name"] == "ProjectA_video_free_7_20261029-140509.mp4"
    assert jobs[0]["label"] == "harbour"
