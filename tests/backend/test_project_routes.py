from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import httpx
from fastapi import FastAPI

from tests.backend.helpers import load_repository_plugin_api


class ProjectRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "hermes-home"
        self.projects = self.root / "projects"
        self.home.mkdir()
        self.projects.mkdir()
        self.recent_store = self.api.studio_core.RecentProjectStore(hermes_home=self.home)
        self.project_store = self.recent_store.project_store
        self.recent_patch = mock.patch.object(
            self.api, "_recent_project_store_factory", return_value=self.recent_store
        )
        self.project_patch = mock.patch.object(
            self.api, "_project_store_factory", return_value=self.project_store
        )
        # Public project success now hands the validated directory and trusted
        # project ID to the Image/Film composition root.  Keep this route suite
        # isolated from the process profile and assert the handoff separately.
        self.image_root = mock.Mock()
        self.image_root_patch = mock.patch.object(
            self.api, "_image_film_root", return_value=self.image_root
        )
        self.recent_patch.start()
        self.project_patch.start()
        self.image_root_patch.start()
        self.addCleanup(self.recent_patch.stop)
        self.addCleanup(self.project_patch.stop)
        self.addCleanup(self.image_root_patch.stop)

    @staticmethod
    def run_async(awaitable):
        return asyncio.run(awaitable)

    def _create(self, directory: Path | None = None, name: str = "Project A", **kwargs):
        directory = directory or self.projects / "booth"
        directory.mkdir()
        return self.run_async(
            self.api.projects_create(
                self.api.ProjectCreateRequest(directory=str(directory), name=name, **kwargs)
            )
        )

    def _http_client(self):
        app = FastAPI()
        app.include_router(self.api.router)
        return app

    async def _http_post(self, path: str, payload: object):
        app = self._http_client()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post(path, json=payload)

    def test_subtitle_binding_follows_the_open_folder_not_the_project_id(self) -> None:
        import shutil

        api = self.api
        a, b = self.projects / "first", self.projects / "copy"
        made = self._create(a, bind_subtitles=True)
        token = made["subtitle_binding"]
        self.assertRegex(token, r"^[0-9a-f]{64}$")
        self.assertEqual(set(made), {"project", "shoot", "subtitle_binding"})
        pid = made["project"]["project_id"]
        state = api._timeline_module("schema").default_state()
        self.project_store.write_timeline(a, project_id=pid, expected_revision=0, state=state, label="Test")
        query = dict(project_ref={"project_id": pid}, timeline_id=state["active"])

        def post(route, **body):
            response = self.run_async(self._http_post("/projects/" + route, body))
            self.assertEqual(response.status_code, 200)
            return response.json()

        read = "subtitles/read"
        apply = "subtitles/apply"
        edit = dict(expected_revision=1, ops=[{"op": "set_track", "enabled": False}])
        seed = post(apply, **query, expected_revision=0, ops=[{"op": "set_track", "preset": "social"}])
        self.assertEqual(seed["revision"], 1)
        shutil.copytree(a, b)
        files = [d / "state/subtitles.json" for d in (a, b)]
        before = [f.read_bytes() for f in files]
        for route, args in [("open", dict(directory=str(a))), ("open-recent", dict(project_id=pid))]:
            plain = post(route, **args)
            self.assertNotIn("subtitle_binding", plain)
            self.assertEqual(post(route, **args, bind_subtitles=True), dict(plain, subtitle_binding=token))
            bound = dict(query, subtitle_binding=token)
            self.assertEqual(post(read, **bound), post(read, **query))
            other = post("open", directory=str(b), bind_subtitles=True)
            self.assertEqual(other["project"]["project_id"], pid)
            self.assertNotEqual(other["subtitle_binding"], token)
            for endpoint, extra in [(read, {}), (apply, edit)]:
                refusal = post(endpoint, **bound, **extra)
                self.assertFalse(refusal["ok"])
                self.assertEqual(refusal["reason_code"], "subtitle_binding_changed")
                self.assertEqual(refusal["error"]["code"], "subtitle_binding_changed")
                self.assertNotIn(token, json.dumps(refusal))
            self.assertEqual([f.read_bytes() for f in files], before)
            post("open", directory=str(a))

        resolve = api._project_reference_directory

        def switch_after_resolution(ref):
            selected = resolve(ref)
            self.recent_store.open_project(b)
            return selected

        with mock.patch.object(api, "_project_reference_directory", side_effect=switch_after_resolution) as lookup:
            saved = post(apply, **bound, **edit)
            lookup.assert_called_once()
        self.assertEqual(saved["revision"], 2)
        self.assertFalse(saved["track"]["enabled"])
        self.assertNotEqual(files[0].read_bytes(), before[0])
        self.assertEqual(files[1].read_bytes(), before[1])
        bound["project_ref"] = dict(project_id=pid, directory=str(a))
        self.assertEqual(post(apply, **bound, **edit)["reason_code"], "subtitles_conflict")
        self.assertEqual(post(read, **bound)["revision"], 2)

    def test_recent_switch_before_locked_open_uses_one_selection(self) -> None:
        import shutil

        a, b = self.projects / "a", self.projects / "b"
        made = self._create(a, bind_subtitles=True)
        pid = made["project"]["project_id"]
        shutil.copytree(a, b)

        def switch():
            self.recent_store.open_project(b)
            return self.image_root, None

        with mock.patch.object(self.api, "_module_root_or_state", side_effect=switch):
            answer = self.run_async(self.api.projects_open_recent(
                self.api.ProjectOpenRecentRequest(project_id=pid, bind_subtitles=True)))
        self.image_root.open_project.assert_called_with(str(b), expected_project_id=pid)
        self.assertNotEqual(answer["subtitle_binding"], made["subtitle_binding"])
        picker = self.run_async(self.api.projects_open(self.api.ProjectOpenRequest(directory=str(b), bind_subtitles=True)))
        self.assertEqual(answer["subtitle_binding"], picker["subtitle_binding"])

    def test_subtitle_binding_is_strict_and_only_on_read_apply_and_transcribe(self) -> None:
        api = self.api
        ref = {"project_id": "prj_" + "a" * 32}
        for model, args in [(api.ProjectCreateRequest, dict(directory="a", name="A")),
                            (api.ProjectOpenRequest, dict(directory="a")), (api.ProjectOpenRecentRequest, ref)]:
            self.assertFalse(model(**args).bind_subtitles)
            for value in (1, "true", None):
                with self.assertRaises(ValueError):
                    model(**args, bind_subtitles=value)
        for model, args in [(api.SubtitlesReadRequest, {}), (api.SubtitlesApplyRequest, dict(expected_revision=0, ops=[{}])),
                            (api.SubtitlesTranscribeRequest, {})]:
            self.assertIsNone(model(**args, project_ref=ref).subtitle_binding)
            self.assertEqual(model(**args, project_ref=ref, subtitle_binding="a" * 64).subtitle_binding, "a" * 64)
            for bad in (None, 1, "", "0" * 63, "A" * 64, "a" * 65):
                with self.assertRaises(ValueError):
                    model(**args, project_ref=ref, subtitle_binding=bad)
        with self.assertRaises(ValueError):
            api.ProjectReference(**ref, subtitle_binding="a" * 64)
        for model, extra in [(api.SubtitlesExportRequest, {}), (api.SubtitlesFrameRequest, {"cue": "st-12345678"}),
                             (api.SubtitlesStatusRequest, {"job_id": "subtx_" + "a" * 32})]:
            args = extra if model is api.SubtitlesStatusRequest else dict(extra, project_ref=ref)
            model(**args)
            with self.assertRaises(ValueError):
                model(**args, subtitle_binding="a" * 64)

    def test_subtitle_binding_transcribe_checks_start_worker_and_locked_folder(self) -> None:
        import shutil

        api = self.api
        a, b = self.projects / "first", self.projects / "copy"
        made = self._create(a, bind_subtitles=True)
        pid, token = made["project"]["project_id"], made["subtitle_binding"]
        state = api._timeline_module("schema").default_state()
        state["timelines"][0]["tracks"][0]["items"].append({"type": "gap", "id": "gap_1", "duration_frames": 96})
        self.project_store.write_timeline(a, project_id=pid, expected_revision=0, state=state, label="Test")
        shutil.copytree(a, b)
        payload = dict(project_ref={"project_id": pid}, timeline_id=state["active"], subtitle_binding=token, wait_ms=20000)
        files = [folder / "state/subtitles.json" for folder in (a, b)]

        def post(body=payload, suffix=""):
            response = self.run_async(self._http_post("/projects/subtitles/transcribe" + suffix, body))
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(token, response.text)
            self.assertNotIn(self.root.name, response.text)
            return response.json()

        def refused(answer):
            self.assertFalse(answer["ok"])
            self.assertEqual(answer["reason_code"], "subtitle_binding_changed")
            self.assertEqual(answer["error"]["code"], "subtitle_binding_changed")
            self.assertFalse(any(f.exists() for f in files))

        def failed_job(answer):
            refused(answer)
            self.assertEqual(answer["state"], "failed")
            self.assertIsNone(answer["result"])
            self.assertEqual(post({"job_id": answer["job_id"]}, "/status"), answer)

        worker = api._subtitles_transcribe_work

        def switch_then_run(*args):
            self.recent_store.open_project(b)
            return worker(*args)

        def recognize(*args):
            return [{"w": "Test", "start": 4, "end": 20}], "en"

        def replace_before_lock(*args):
            # Keep the selected path and project ID, change the actual directory under it.
            a.rename(self.projects / "original")
            b.rename(a)
            return recognize(*args)

        with mock.patch.object(api, "_subtitles_recognize", side_effect=recognize) as engine:
            self.recent_store.open_project(b)
            jobs = set(api._SUBTITLES_JOBS)
            rejected = post()
            refused(rejected)
            self.assertNotIn("job_id", rejected)
            self.assertEqual(set(api._SUBTITLES_JOBS), jobs)
            self.recent_store.open_project(a)
            with mock.patch.object(api, "_subtitles_transcribe_work", side_effect=switch_then_run):
                failed_job(post())
            engine.assert_not_called()
            self.recent_store.open_project(a)
            engine.side_effect = replace_before_lock
            failed_job(post())
            engine.assert_called_once()
            self.assertFalse((self.projects / "original/state/subtitles.json").exists())
            a.rename(b)
            (self.projects / "original").rename(a)
            engine.side_effect = recognize
            success = post()
            self.assertEqual(success["state"], "done")
            self.assertEqual(success["result"]["revision"], 1)
            self.assertEqual(success["result"]["words"], 1)
            self.assertTrue(files[0].is_file())
            self.assertFalse(files[1].exists())
            legacy = post({k: v for k, v in payload.items() if k != "subtitle_binding"})
            self.assertEqual(legacy["result"]["revision"], 2)
            self.assertEqual(engine.call_count, 3)
            self.assertFalse(files[1].exists())

    def test_create_open_and_open_recent_return_public_project_and_state(self) -> None:
        directory = self.projects / "booth"
        created = self._create(directory)
        self.assertEqual(set(created), {"project", "shoot"})
        project = created["project"]
        self.assertEqual(set(project), {"project_id", "name", "revision"})
        self.assertTrue(project["project_id"].startswith("prj_"))
        self.assertEqual(created["shoot"]["revision"], 1)
        self.assertNotIn(str(directory), json.dumps(created))
        self.assertNotIn(str(self.home), json.dumps(created))

        opened = self.run_async(
            self.api.projects_open(self.api.ProjectOpenRequest(directory=str(directory)))
        )
        self.assertEqual(opened["project"]["project_id"], project["project_id"])
        self.assertEqual(set(opened["shoot"]), {"revision", "state"})
        self.assertEqual(opened["shoot"]["state"], created["shoot"]["state"])
        self.assertNotIn(str(directory), json.dumps(opened))

        recent = self.run_async(
            self.api.projects_open_recent(
                self.api.ProjectOpenRecentRequest(project_id=project["project_id"])
            )
        )
        self.assertEqual(recent["project"]["project_id"], project["project_id"])
        self.assertEqual(set(recent["shoot"]), {"revision", "state"})
        self.assertEqual(recent["shoot"]["state"], created["shoot"]["state"])
        self.assertNotIn(str(directory), json.dumps(recent))
        self.assertEqual(
            self.image_root.open_project.call_args_list,
            [
                mock.call(str(directory), expected_project_id=project["project_id"]),
                mock.call(str(directory), expected_project_id=project["project_id"]),
                mock.call(str(directory), expected_project_id=project["project_id"]),
            ],
        )

        # The public recent projection is deliberately path-free.  Every later
        # project operation must therefore accept an ID-only ProjectReference
        # and resolve its directory solely through the backend-private recent
        # registry; otherwise opening a recent project succeeds but its first
        # automatic state save fails validation in the renderer.
        path_free_ref = self.api.ProjectReference(project_id=project["project_id"])
        current = self.run_async(
            self.api.projects_state(self.api.ProjectStateReadRequest(project_ref=path_free_ref))
        )
        candidate = dict(current["state"])
        candidate["prompt"] = "saved after recent open"
        written = self.run_async(
            self.api.projects_state_write(
                self.api.ProjectStateWriteRequest(
                    project_ref=path_free_ref,
                    expected_revision=current["revision"],
                    state=candidate,
                )
            )
        )
        self.assertEqual(written["revision"], current["revision"] + 1)
        self.assertEqual(written["state"]["prompt"], "saved after recent open")
        self.assertNotIn(str(directory), json.dumps(written))

        approved = self.root / "recent-approved-media"
        approved.mkdir()
        metadata = self.run_async(
            self.api.projects_metadata(
                self.api.ProjectMetadataRequest(
                    project_ref=path_free_ref,
                    expected_revision=project["revision"],
                    name=project["name"],
                    approved_roots=[str(approved)],
                )
            )
        )
        self.assertEqual(metadata["revision"], project["revision"] + 1)
        self.assertNotIn(str(directory), json.dumps(metadata))
        mirrored = self.run_async(
            self.api.projects_state(self.api.ProjectStateReadRequest(project_ref=path_free_ref))
        )
        self.assertEqual(mirrored["state"]["approvedRoots"], [str(approved)])

    def test_project_create_initializes_trusted_root_before_project_store(self) -> None:
        events: list[str] = []
        root = mock.Mock()
        store = mock.Mock()
        store.create_project.side_effect = lambda *args, **kwargs: (
            events.append("create")
            or {
                "project": {
                    "project_id": "prj_11111111111111111111111111111111",
                    "name": "Ordered",
                    "revision": 1,
                },
                "shoot": {"revision": 1, "state": {}},
            }
        )
        root.open_project.side_effect = lambda *args, **kwargs: events.append("handoff")
        directory = self.projects / "ordered"
        directory.mkdir()
        with mock.patch.object(self.api, "_image_film_root", side_effect=lambda: events.append("root") or root), mock.patch.object(
            self.api, "_recent_project_store_factory", return_value=store
        ):
            result = self.run_async(
                self.api.projects_create(
                    self.api.ProjectCreateRequest(directory=str(directory), name="Ordered")
                )
            )
        self.assertEqual(events, ["root", "create", "handoff"])
        self.assertEqual(result["project"]["project_id"], "prj_11111111111111111111111111111111")

    def test_recent_get_is_read_only_for_missing_and_corrupt_registry(self) -> None:
        missing = self.run_async(self.api.projects_recent())
        self.assertEqual(missing, {"projects": [], "warning": "recents_unavailable"})
        self.assertFalse(self.recent_store.registry_path.exists())

        self.recent_store._ensure_private_space()
        self.recent_store.registry_path.write_bytes(b"{\"future\":true}")
        before_bytes = self.recent_store.registry_path.read_bytes()
        before_mtime = self.recent_store.registry_path.stat().st_mtime_ns
        before_members = sorted(path.name for path in self.recent_store.plugin_data_dir.iterdir())
        corrupt = self.run_async(self.api.projects_recent())
        self.assertEqual(corrupt, {"projects": [], "warning": "recents_unavailable"})
        self.assertEqual(self.recent_store.registry_path.read_bytes(), before_bytes)
        self.assertEqual(self.recent_store.registry_path.stat().st_mtime_ns, before_mtime)
        self.assertEqual(
            sorted(path.name for path in self.recent_store.plugin_data_dir.iterdir()),
            before_members,
        )

    def test_state_read_write_and_metadata_cas_use_explicit_project_reference(self) -> None:
        directory = self.projects / "state-project"
        created = self._create(directory)
        project_id = created["project"]["project_id"]
        project_ref = self.api.ProjectReference(project_id=project_id, directory=str(directory))

        current = self.run_async(self.api.projects_state(self.api.ProjectStateReadRequest(project_ref=project_ref)))
        self.assertEqual(current["revision"], 1)
        candidate = dict(current["state"])
        candidate["prompt"] = "updated prompt"
        written = self.run_async(
            self.api.projects_state_write(
                self.api.ProjectStateWriteRequest(
                    project_ref=project_ref,
                    expected_revision=current["revision"],
                    state=candidate,
                )
            )
        )
        self.assertEqual(written["revision"], 2)
        self.assertEqual(written["state"]["prompt"], "updated prompt")

        approved = self.root / "approved"
        approved.mkdir()
        metadata = self.run_async(
            self.api.projects_metadata(
                self.api.ProjectMetadataRequest(
                    project_ref=project_ref,
                    expected_revision=1,
                    name="Renamed Project",
                    approved_roots=[str(approved)],
                )
            )
        )
        self.assertEqual(metadata["name"], "Renamed Project")
        self.assertEqual(metadata["revision"], 2)
        self.assertNotIn("approved_roots", metadata)
        self.assertNotIn(str(approved), json.dumps(metadata))
        mirrored = self.run_async(self.api.projects_state(self.api.ProjectStateReadRequest(project_ref=project_ref)))
        self.assertEqual(mirrored["state"]["approvedRoots"], [str(approved)])

        stale_candidate = dict(candidate)
        stale_candidate["prompt"] = "stale local prompt"
        stale = self.run_async(
            self.api.projects_state_write(
                self.api.ProjectStateWriteRequest(
                    project_ref=project_ref,
                    expected_revision=1,
                    state=stale_candidate,
                )
            )
        )
        self.assertEqual(stale, {"error": {"code": "project_conflict", "message": "Project changed since this revision"}})
        after_conflict = self.run_async(
            self.api.projects_state(self.api.ProjectStateReadRequest(project_ref=project_ref))
        )
        self.assertEqual(after_conflict["revision"], mirrored["revision"])
        self.assertEqual(after_conflict["state"]["prompt"], "updated prompt")

    def test_create_copy_state_is_backend_sanitized_and_recent_warning_does_not_rollback(self) -> None:
        directory = self.projects / "copied"
        source_state = self.api.studio_core.ProjectStore(hermes_home=self.home)
        source_dir = self.projects / "source"
        source_dir.mkdir()
        source = source_state.create_project(source_dir, "Source")
        copied_state = dict(source["shoot"]["state"])
        copied_state["jobs"] = [{"id": "must-not-copy"}]
        copied_state["pending"] = [{"id": "must-not-copy"}]
        copied_state["outgoing"] = {"id": "must-not-copy"}
        copied_state["lastSubmitAt"] = 123456789
        with mock.patch.object(self.recent_store, "record_recent", return_value="recents_unavailable"):
            result = self._create(directory, copy_state=copied_state)
        self.assertEqual(result["warning"], "recents_unavailable")
        self.assertEqual(result["shoot"]["state"]["jobs"], [])
        self.assertEqual(result["shoot"]["state"]["pending"], [])
        self.assertIsNone(result["shoot"]["state"]["outgoing"])
        self.assertEqual(result["shoot"]["state"]["heldQueue"], [])
        self.assertEqual(result["shoot"]["state"]["lastSubmitAt"], 0)
        self.assertTrue((directory / "project.json").is_file())
        self.assertTrue((directory / "state" / "shoot.json").is_file())

    def test_http_create_copy_state_rejects_non_allowlisted_key_without_create(self) -> None:
        source_dir = self.projects / "source-for-allowlist"
        source_dir.mkdir()
        source_store = self.api.studio_core.ProjectStore(hermes_home=self.home)
        source = source_store.create_project(source_dir, "Source")
        copy_state = dict(source["shoot"]["state"])
        copy_state["receipts"] = []

        directory = self.projects / "rejected-forbidden-copy-key"
        directory.mkdir()
        response = self.run_async(
            self._http_post(
                "/projects/create",
                {"directory": str(directory), "name": "Rejected", "copy_state": copy_state},
            )
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"error": {"code": "invalid_project", "message": "Project request is invalid"}},
        )
        self.assertEqual(list(directory.iterdir()), [])

    def test_http_create_copy_state_preserves_approved_roots_and_rejects_invalid_roots_without_create(self) -> None:
        source_dir = self.projects / "source-for-copy"
        source_dir.mkdir()
        source_store = self.api.studio_core.ProjectStore(hermes_home=self.home)
        source = source_store.create_project(source_dir, "Source")
        copy_state = dict(source["shoot"]["state"])
        approved = self.root / "approved-media"
        approved.mkdir()
        copy_state["approvedRoots"] = [str(approved)]

        copied_dir = self.projects / "copied-with-roots"
        copied_dir.mkdir()
        response = self.run_async(
            self._http_post(
                "/projects/create",
                {"directory": str(copied_dir), "name": "Copied", "copy_state": copy_state},
            )
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("project", response.json())
        manifest = json.loads((copied_dir / "project.json").read_text(encoding="utf-8"))
        state = json.loads((copied_dir / "state" / "shoot.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["approved_roots"], [str(approved)])
        self.assertEqual(state["state"]["approvedRoots"], [str(approved)])

        invalid_root = self.root / "not-a-directory.txt"
        invalid_root.write_text("not a root", encoding="utf-8")
        cases = {
            "invalid": [1],
            "outside": [str(invalid_root)],
            "duplicate": [str(approved), str(approved)],
        }
        for label, roots in cases.items():
            with self.subTest(label=label):
                directory = self.projects / f"rejected-{label}"
                directory.mkdir()
                candidate = dict(copy_state)
                candidate["approvedRoots"] = roots
                rejected = self.run_async(
                    self._http_post(
                        "/projects/create",
                        {"directory": str(directory), "name": "Rejected", "copy_state": candidate},
                    )
                )
                self.assertEqual(rejected.status_code, 200)
                self.assertEqual(
                    rejected.json(),
                    {"error": {"code": "invalid_project", "message": "Project request is invalid"}},
                )
                self.assertEqual(list(directory.iterdir()), [])

    def test_project_errors_are_finite_and_do_not_echo_exception_details(self) -> None:
        expected_messages = {
            "invalid_project": "Project request is invalid",
            "project_not_found": "Project not found",
            "project_exists": "Project already exists",
            "project_not_empty": "Project directory must be empty",
            "project_conflict": "Project changed since this revision",
            "project_unavailable": "Project is unavailable",
            "project_io_failed": "Project could not be saved",
        }
        fake = mock.Mock()
        self.recent_patch.stop()
        patcher = mock.patch.object(self.api, "_recent_project_store_factory", return_value=fake)
        patcher.start()
        self.addCleanup(patcher.stop)
        for code, message in expected_messages.items():
            with self.subTest(code=code):
                fake.create_project.side_effect = self.api.studio_core.ProjectError(
                    code, "C:/private/project.json\nraw details"
                )
                result = self._create(self.projects / f"error-{code}")
                self.assertEqual(result, {"error": {"code": code, "message": message}})
                self.assertNotIn("private", json.dumps(result))
                self.assertNotIn("project.json", json.dumps(result))

    def test_validation_route_returns_one_fixed_422_for_wrong_extra_and_nested_values(self) -> None:
        response = self.run_async(
            self._http_post(
                "/projects/state",
                {
                    "project_ref": {
                        "project_id": "prj_00000000000000000000000000000000",
                        "directory": str(self.projects),
                        "unexpected": "C:/private/raw",
                    },
                    "expected_revision": True,
                    "state": [],
                    "extra": "ignored?",
                },
            )
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"error": {"code": "invalid_project", "message": "Project request is invalid"}},
        )
        self.assertNotIn("unexpected", response.text)
        self.assertNotIn("private", response.text)
        self.assertNotIn("details", response.text)

    def test_non_validation_exceptions_are_not_swallowed_by_finite_route(self) -> None:
        directory = self.projects / "unexpected"
        directory.mkdir()
        error = RuntimeError("private internal failure")
        with mock.patch.object(self.recent_store, "create_project", side_effect=error):
            with self.assertRaisesRegex(RuntimeError, "private internal failure"):
                self.run_async(
                    self.api.projects_create(
                        self.api.ProjectCreateRequest(directory=str(directory), name="Unexpected")
                    )
                )


    def test_v4_destination_rejects_roots_that_diverge_from_project_manifest(self) -> None:
        # A project submit must be authorized against the authoritative manifest
        # roots, not merely a syntactically valid directory + any valid roots.
        project_dir = self.projects / "rooted"
        project_dir.mkdir()
        approved = self.root / "approved-media"
        approved.mkdir()
        foreign = self.root / "foreign-media"
        foreign.mkdir()
        created = self.recent_store.create_project(
            project_dir, "Rooted", approved_roots=[str(approved)]
        )
        project_id = created["project"]["project_id"]
        out = approved / "out"
        out.mkdir()
        foreign_out = foreign / "out"
        foreign_out.mkdir()
        ref = self.api.ProjectReference(project_id=project_id)

        # Divergent roots: a valid, self-consistent request (save_to IS covered by
        # the supplied foreign root) that nonetheless does not match the project
        # manifest. Without the manifest-root check the old validate_confined_path
        # would admit it; the manifest check must reject it before provider work.
        diverged = self.api.SubmitRequest(
            schema="studio.generation-request/1",
            provider_id="flux3-managed",
            target_id="text-to-video",
            mode="text_to_video",
            args={"prompt": "x"},
            project_id=project_id,
            project_ref=ref,
            save_to=str(foreign_out),
            requested_basename="clip.mp4",
            approved_roots=[str(foreign)],
        )
        with self.assertRaises(ValueError):
            self.api._v4_destination(diverged)

        # The matching manifest roots are admitted.
        matching = self.api.SubmitRequest(
            schema="studio.generation-request/1",
            provider_id="flux3-managed",
            target_id="text-to-video",
            mode="text_to_video",
            args={"prompt": "x"},
            project_id=project_id,
            project_ref=ref,
            save_to=str(out),
            requested_basename="clip.mp4",
            approved_roots=[str(approved)],
        )
        directory, basename, resolved_id = self.api._v4_destination(matching)
        self.assertEqual(basename, "clip.mp4")
        self.assertEqual(resolved_id, project_id)


if __name__ == "__main__":
    unittest.main(verbosity=2)
