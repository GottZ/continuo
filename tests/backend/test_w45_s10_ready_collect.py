"""Lane w45-s10 item 5: every finished picture of a batch reaches Media through the Jobs list alone (no poll); a failed
bring-home is recorded where the Jobs list shows it. Fake engine; never contacts ComfyUI.

Seen in the 1.1.2 agent probe (fact 6): batch member 0 of a flux2-klein-9b run of 3 stayed ``ready`` and out of Media
through three continuo_jobs_list calls; one continuo_image_poll published it.
"""
from __future__ import annotations

import asyncio
from unittest import mock

from tests.backend import test_image_batch_lora as batch
from tests.backend import test_image_edit as support

LIST = {"schema": "studio.jobs-list/1", "owner_scope": support.SCOPE, "limit": 40}


def _states(scene, ids):
    jobs = scene.root.scratch_operations().producer_jobs()
    return [jobs.get_job(job_id)["state"] for job_id in ids]


async def _settle_engine(scene):
    for _ in range(3):
        await asyncio.sleep(0)


def _run(check):
    async def action(scene, run):
        answer = (await scene.http.post("/projects/image-producer/workflow-submit", json=batch.body(batch=3))).json()
        ids = [job["image_producer_job_id"] for job in answer["run"]["jobs"]]
        await check(scene, ids)
    asyncio.run(batch._scene(action))


def test_a_batch_of_three_is_published_by_jobs_list_calls_alone():
    async def check(scene, ids):
        clock = [1000.0]
        with mock.patch.object(scene.api, "_ready_collect_clock", lambda: clock[0]):
            for _ in range(4):
                listed = (await scene.http.post("/jobs/list", json=LIST)).json()
                clock[0] += 1.0  # the page polls every second or so; well inside any retry window
        assert _states(scene, ids) == ["published"] * 3, (_states(scene, ids), [j.get("raw_state") for j in listed["jobs"]])
    _run(check)


def test_a_bring_home_that_fails_is_shown_in_the_jobs_list_and_tried_again():
    async def check(scene, ids):
        clock = [1000.0]
        jobs = scene.root.scratch_operations().producer_jobs()
        collector = scene.root.scratch_operations().result_services()[0]
        real = type(collector).collect
        calls = {"n": 0}

        async def flaky(self, job_id, descriptor):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("disk full")
            return await real(self, job_id, descriptor)
        with mock.patch.object(scene.api, "_ready_collect_clock", lambda: clock[0]), \
                mock.patch.object(type(collector), "collect", flaky):
            seen = []
            for _ in range(4):
                listed = (await scene.http.post("/jobs/list", json=LIST)).json()
                seen.append(listed.get("collect"))
                clock[0] += 1.0
            failed = [entry for entry in seen if entry and entry.get("failed")]
            assert failed, seen
            first = failed[0]["failed"][0]
            assert first["job_id"] in ids and first["error"] == "RuntimeError", failed
            for _ in range(3):  # after its retry window the job is brought home
                clock[0] += 61.0
                await scene.http.post("/jobs/list", json=LIST)
        assert _states(scene, ids) == ["published"] * 3, _states(scene, ids)
    _run(check)



def test_a_slow_fetch_cut_by_the_list_timeout_is_shown_and_finished_on_the_next_list_call():
    """w45-s17 (no background publication; replaces s10/s11 'not cancelled by the list timeout', which needed work to
    outlive the request): the list waits at most its timeout; a fetch still running then is cut (it holds no bytes and
    no lock), shown as a TimeoutError on the run's row, and the NEXT list call - no poll - brings all three home."""
    async def check(scene, ids):
        clock = [1000.0]
        collector = scene.root.scratch_operations().result_services()[0]
        real = type(collector).collect
        slow = {"on": True}

        async def maybe_slow(self, job_id, descriptor):
            if slow["on"]:
                await asyncio.sleep(0.3)  # ComfyUI still busy with the other members: /view answers late
            return await real(self, job_id, descriptor)
        with mock.patch.object(scene.api, "_ready_collect_clock", lambda: clock[0]), \
                mock.patch.object(type(collector), "collect", maybe_slow):
            # Force only the first call to time out. Recovery uses the real list deadline.
            with mock.patch.object(scene.api, "_READY_COLLECT_TIMEOUT_SECONDS", 0.05):
                first = (await scene.http.post("/jobs/list", json=LIST)).json()
            assert sorted(f["job_id"] for f in (first.get("collect") or {}).get("failed", []) if f["error"] == "TimeoutError") == sorted(ids), first.get("collect")
            assert _states(scene, ids) == ["ready"] * 3, _states(scene, ids)
            row = next(job for job in first["jobs"] if job["job_id"] in ids)
            assert row.get("collect_error") == "TimeoutError", row
            slow["on"] = False
            clock[0] += 1.0
            second = (await scene.http.post("/jobs/list", json=LIST)).json()
        assert _states(scene, ids) == ["published"] * 3, _states(scene, ids)
        assert "collect" not in second, second.get("collect")
    _run(check)
