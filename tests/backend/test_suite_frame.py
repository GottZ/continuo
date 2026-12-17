"""The Continuo frame (lane w1-frame): the Jobs popover's GPU line and the frame's page bridge."""
from __future__ import annotations

import importlib.util
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.helpers import load_repository_plugin_api, run_async

ROOT = Path(__file__).resolve().parents[2]
AGENT_PATH = ROOT / "backend" / "film-suite" / "__init__.py"


def load_agent():
    spec = importlib.util.spec_from_file_location("artist_agent_studio_suite_frame_test", AGENT_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def snapshot(page="script", scenes=None):
    return {
        "schema": "studio.suite-ui-state/1",
        "page": page,
        "screen": "page",
        "project": {"project_id": "prj_" + "a" * 32, "name": "Harbour film"},
        "surface_visible": True,
        "script": {"state": "ready", "revision": 2, "title": "Harbour", "scenes": scenes if scenes is not None else [
            {"id": "s-0000000a", "number": "1", "heading": "EXT. HARBOUR - DAWN"},
        ]},
    }


class GpuLineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = load_repository_plugin_api()
        cls.bridge = cls.api.suite_bridge

    def setUp(self):
        self.bridge._GPU_CACHE.update({"at": None, "value": None})

    def test_parses_nvidia_smi_lines(self):
        gpus = self.bridge.parse_nvidia_smi("NVIDIA GeForce RTX 5090, 12034, 32607\nbad line\nX, 1, 0\n")
        self.assertEqual(gpus, [{"name": "NVIDIA GeForce RTX 5090", "memory_used_mb": 12034, "memory_total_mb": 32607}])

    def test_route_answers_used_and_total_with_the_exact_command(self):
        calls = []

        def run(argv, timeout):
            calls.append((argv, timeout))
            return "GPU A, 2048, 8192\n"

        with mock.patch.object(self.api, "_gpu_run", run):
            out = run_async(self.api.system_gpu())
        self.assertEqual(out["schema"], "studio.gpu-status/1")
        self.assertTrue(out["available"])
        self.assertEqual(out["gpus"], [{"name": "GPU A", "memory_used_mb": 2048, "memory_total_mb": 8192}])
        self.assertEqual(calls, [(["nvidia-smi", "--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"], 3.0)])

    def test_cached_two_seconds(self):
        now = [100.0]
        runs = []

        def run(argv, timeout):
            runs.append(1)
            return f"G, {len(runs)}, 10\n"

        first = self.bridge.gpu_status(run, clock=lambda: now[0])
        now[0] = 101.9
        second = self.bridge.gpu_status(run, clock=lambda: now[0])
        now[0] = 102.1
        third = self.bridge.gpu_status(run, clock=lambda: now[0])
        self.assertEqual(len(runs), 2)
        self.assertEqual(first, second)
        self.assertEqual(third["gpus"][0]["memory_used_mb"], 2)

    def test_no_gpu_is_not_an_error(self):
        with mock.patch.object(self.api, "_gpu_run", lambda argv, timeout: None):
            out = run_async(self.api.system_gpu())
        self.assertEqual(out["available"], False)
        self.assertEqual(out["gpus"], [])

    def test_missing_program_answers_none(self):
        with mock.patch.object(self.api.shutil, "which", return_value=None):
            self.assertIsNone(self.api._gpu_run(["nvidia-smi"], 3.0))

    def test_agent_tool_maps_the_route(self):
        tools = load_agent()
        spec = importlib.util.spec_from_file_location("suite_frame_route_tools", ROOT / "backend" / "film-suite" / "agent_tools.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        rows = [row for row in module.ROUTE_TOOLS if row[0] == "continuo_gpu_status"]
        self.assertEqual([row[1:3] for row in rows], [("GET", "/system/gpu")])
        self.assertTrue(tools)


class SuiteBridgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.agent = load_agent()
        cls.bridge = cls.agent.suite_bridge

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = self.bridge.SuiteBridgeStore(Path(self.tmp.name))
        self.window_id = "win_" + "7" * 32
        self.store.write_snapshot(self.window_id, snapshot())
        patch = mock.patch.object(self.agent, "_suite_bridge_store", return_value=self.store)
        patch.start()
        self.addCleanup(patch.stop)

    def test_state_tool_reads_page_and_script(self):
        result = json.loads(self.agent._handle_suite_state({}))
        self.assertTrue(result["ok"])
        state = result["windows"][0]["state"]
        self.assertEqual(state["page"], "script")
        self.assertEqual(state["script"]["scenes"][0]["heading"], "EXT. HARBOUR - DAWN")
        self.assertEqual(result["page_labels"]["shoot"], "Video")
        self.assertEqual(result["page_labels"]["timeline"], "Cut")
        self.assertEqual(result["page_labels"]["music"], "Audio")
        self.assertNotIn(self.tmp.name, json.dumps(result))

    def test_state_refuses_paths_and_unknown_pages(self):
        with self.assertRaises(self.bridge.SuiteBridgeError):
            self.store.write_snapshot(self.window_id, {**snapshot(), "page": "media"})
        bad = snapshot(scenes=[{"id": "s-0000000a", "number": "1", "heading": "C:\\Users\\artist\\secret"}])
        with self.assertRaises(self.bridge.SuiteBridgeError):
            self.store.write_snapshot(self.window_id, bad)

    def test_script_page_state_and_actions_validate(self):
        # w2-script: the Script page adds the caret scene, its element, focus mode and typewriter,
        # and the script_* commands (same runs as its palette rows); anything else is refused.
        state = snapshot()
        state["script"].update({"current_scene": "s-0000000a", "element": "dialogue", "focus_mode": True, "typewriter": False, "shots": True})
        self.assertEqual(self.store.write_snapshot(self.window_id, state)["state"]["script"]["element"], "dialogue")
        for bad in ({"current_scene": "C:/x"}, {"element": "poem"}, {"focus_mode": "yes"}, {"shots": "on"}):
            with self.assertRaises(self.bridge.SuiteBridgeError):
                self.store.write_snapshot(self.window_id, {**state, "script": {**state["script"], **bad}})
        ok = [("script_set_element", {"type": "transition"}), ("script_go_to_scene", {"scene": "s-0000000a"}), ("script_undo", {}),
              ("script_replace_all", {"query": "Mara", "replacement": "Maya"}), ("script_focus_mode", {"on": True}),
              ("script_typewriter", {}), ("script_shots", {"on": False}), ("script_export", {"format": "pdf"}), ("script_paste_fountain", {"text": "INT. A - DAY"})]
        for action, payload in ok:
            self.assertEqual(self.bridge.validate_action(action, payload), payload, action)
        refused = [("script_set_element", {"type": "poem"}), ("script_go_to_scene", {"scene": "../x"}), ("script_undo", {"x": 1}),
                   ("script_find_next", {"query": ""}), ("script_export", {"format": "docx"}), ("script_focus_mode", {"on": "yes"}), ("script_shots", {"on": "yes"}),
                   ("script_delete_everything", {})]
        for action, payload in refused:
            with self.assertRaises(self.bridge.SuiteBridgeError, msg=action):
                self.bridge.validate_action(action, payload)
        self.assertLessEqual(set(self.bridge.SCRIPT_ACTIONS), self.bridge.ALL_ACTIONS)

    def test_open_page_waits_for_the_renderer_ack(self):
        def renderer():
            deadline = time.monotonic() + 2.0
            pending = []
            while time.monotonic() < deadline and not pending:
                pending = self.store.pending(self.window_id)
                time.sleep(0.01)
            self.store.ack(self.window_id, pending[0]["action_id"], {"ok": True, "reason_code": None, "message": None, "applied": {"page": pending[0]["payload"]["page"]}})

        worker = threading.Thread(target=renderer)
        worker.start()
        result = json.loads(self.agent._handle_suite_action({"action": "open_page", "payload": {"page": "timeline"}}))
        worker.join(timeout=2.0)
        self.assertEqual(result["status"], "acknowledged")
        self.assertTrue(result["ok"])
        self.assertEqual(result["applied"], {"page": "timeline"})

    def test_unacknowledged_action_is_withdrawn_not_success(self):
        with mock.patch.object(self.agent.time, "monotonic", side_effect=[0.0, 10.0]):
            result = json.loads(self.agent._handle_suite_action({"action": "open_page", "payload": {"page": "image"}}))
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "withdrawn")
        self.assertEqual(self.store.pending(self.window_id), [])

    def test_start_screen_state_and_project_actions_validate(self):
        # FRM-028: the suite is visible to Hermes on Start before any project decision (page start, no project,
        # the Recent tiles), and Hermes picks a Recent project or Loose work through the same handlers as the tiles.
        start = {"schema": "studio.suite-ui-state/1", "page": "start", "screen": "start", "project": None, "surface_visible": True,
                 "script": None, "start": {"recent": [{"project_id": "prj_" + "7" * 32, "name": "Harbour film", "available": True},
                                                      {"project_id": "prj_" + "8" * 32, "name": "Old reel", "available": False}], "busy": ""}}
        record = self.store.write_snapshot(self.window_id, start)
        self.assertEqual(record["state"]["start"]["recent"][1]["available"], False)
        for bad in ({"recent": [{"project_id": "../x", "name": "a", "available": True}], "busy": ""},
                    {"recent": [{"project_id": "prj_" + "7" * 32, "name": "C:\\Users\\artist\\film", "available": True}], "busy": ""},
                    {"recent": [], "busy": "spinning"}, {"recent": [], "busy": "", "extra": 1}):
            with self.assertRaises(self.bridge.SuiteBridgeError, msg=json.dumps(bad)):
                self.store.write_snapshot(self.window_id, {**start, "start": bad})
        self.assertEqual(self.bridge.validate_action("open_project", {"project_id": "prj_" + "7" * 32}), {"project_id": "prj_" + "7" * 32})
        self.assertEqual(self.bridge.validate_action("no_project", {}), {})
        for action, payload in (("open_project", {"project_id": "prj_1"}), ("open_project", {}), ("open_project", {"project_id": "prj_" + "7" * 32, "directory": "D:/x"}),
                                ("no_project", {"x": 1}), ("new_project", {})):
            with self.assertRaises(self.bridge.SuiteBridgeError, msg=action):
                self.bridge.validate_action(action, payload)
        # Hermes never opens a folder picker: there is no action for a new project or a folder.
        self.assertFalse({a for a in self.bridge.ALL_ACTIONS if "new" in a or "folder" in a or "directory" in a})

    def test_state_tool_lists_connected_windows_and_removes_old_ones(self):
        # HER-045: 39 windows ever seen (oldest 3.8 days, all disconnected) reached Hermes on every read. Now only the
        # connected windows come back; a window silent for longer than an hour is removed on read with its actions.
        clock = [1_000.0]
        store = self.bridge.SuiteBridgeStore(Path(self.tmp.name) / "aged", clock=lambda: clock[0])
        old, quiet, live = "win_" + "1" * 32, "win_" + "2" * 32, "win_" + "3" * 32
        store.write_snapshot(old, snapshot())
        store.enqueue(old, "open_page", {"page": "image"})
        clock[0] = 1_000.0 + 3_700.0
        store.write_snapshot(quiet, snapshot(page="image"))
        clock[0] += 30.0
        store.write_snapshot(live, snapshot(page="timeline"))
        clock[0] += 1.0
        with mock.patch.object(self.agent, "_suite_bridge_store", return_value=store):
            result = json.loads(self.agent._handle_suite_state({}))
        self.assertEqual([row["window_id"] for row in result["windows"]], [live])
        self.assertTrue(result["has_fresh_window"])
        root = Path(self.tmp.name) / "aged"
        self.assertFalse((root / "states" / f"{old}.json").exists())
        self.assertFalse((root / "actions" / old).exists())
        self.assertTrue((root / "states" / f"{quiet}.json").exists())

    def test_unknown_page_is_refused(self):
        result = json.loads(self.agent._handle_suite_action({"action": "open_page", "payload": {"page": "media"}}))
        self.assertIn("error", json.dumps(result).lower())
        self.assertEqual(self.store.pending(self.window_id), [])


def media_state(**over):
    media = {"visible": True, "bin": "all", "types": ["image"], "query": "", "sort": "newest", "min_rating": 0, "count": 7, "total": 13, "selected": "imgjob_" + "b" * 32}
    media.update(over)
    return {**snapshot(page="image"), "media": media}


class SuiteMediaColumnTests(unittest.TestCase):
    """Lane w2-shell (G1): the Media column in the frame bridge. State media {...} and the actions
    media_filter / media_select / media_toggle, validated before anything reaches the page."""

    @classmethod
    def setUpClass(cls):
        cls.agent = load_agent()
        cls.bridge = cls.agent.suite_bridge

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = self.bridge.SuiteBridgeStore(Path(self.tmp.name))
        self.window_id = "win_" + "8" * 32
        patch = mock.patch.object(self.agent, "_suite_bridge_store", return_value=self.store)
        patch.start()
        self.addCleanup(patch.stop)

    def test_state_carries_the_media_column(self):
        self.store.write_snapshot(self.window_id, media_state())
        result = json.loads(self.agent._handle_suite_state({}))
        media = result["windows"][0]["state"]["media"]
        self.assertEqual(media, {"visible": True, "bin": "all", "types": ["image"], "query": "", "sort": "newest", "min_rating": 0, "count": 7, "total": 13, "selected": "imgjob_" + "b" * 32})
        # Pages without the column publish null; an older page without the key still validates.
        self.store.write_snapshot(self.window_id, {**snapshot(page="script"), "media": None})
        self.store.write_snapshot(self.window_id, snapshot(page="script"))

    def test_state_refuses_a_bad_media_column(self):
        for bad in ({"bin": "trash"}, {"types": []}, {"types": ["image", "image"]}, {"types": ["pdf"]}, {"sort": "size"}, {"count": -1},
                    {"selected": "C:\\Users\\artist\\a.png"}, {"query": "C:\\Users\\artist"}, {"visible": "yes"}):
            with self.subTest(bad=bad), self.assertRaises(self.bridge.SuiteBridgeError):
                self.store.write_snapshot(self.window_id, media_state(**bad))
        with self.assertRaises(self.bridge.SuiteBridgeError):
            self.store.write_snapshot(self.window_id, {**media_state(), "media": {"visible": True}})

    def test_media_actions_are_validated_and_enqueued(self):
        self.store.write_snapshot(self.window_id, media_state())
        ok = [("media_filter", {"bin": "kept"}), ("media_filter", {"types": ["video", "image"], "query": "harbour", "sort": "rating"}),
              ("media_select", {"id": "studio:" + "a" * 32}), ("media_select", {"id": "imgjob_" + "c" * 32}), ("media_toggle", {"visible": False})]
        for action, payload in ok:
            record = self.store.enqueue(self.window_id, action, payload)
            self.assertEqual(record["payload"], payload)
        self.assertEqual([row["action"] for row in self.store.pending(self.window_id)], [a for a, _ in ok])
        bad = [("media_filter", {}), ("media_filter", {"bin": "trash"}), ("media_filter", {"types": []}), ("media_filter", {"page": "image"}),
               ("media_select", {"id": "../etc"}), ("media_select", {}), ("media_toggle", {"visible": 1}), ("media_drop", {"id": "x"})]
        for action, payload in bad:
            with self.subTest(action=action, payload=payload), self.assertRaises(self.bridge.SuiteBridgeError):
                self.store.enqueue(self.window_id, action, payload)

    def test_media_select_waits_for_the_page_ack(self):
        self.store.write_snapshot(self.window_id, media_state())

        def renderer():
            deadline = time.monotonic() + 2.0
            pending = []
            while time.monotonic() < deadline and not pending:
                pending = self.store.pending(self.window_id)
                time.sleep(0.01)
            self.store.ack(self.window_id, pending[0]["action_id"], {"ok": True, "reason_code": None, "message": None, "applied": {"selected": pending[0]["payload"]["id"], "opened": "image"}})

        worker = threading.Thread(target=renderer)
        worker.start()
        result = json.loads(self.agent._handle_suite_action({"action": "media_select", "payload": {"id": "imgjob_" + "c" * 32}}))
        worker.join(timeout=2.0)
        self.assertEqual(result["status"], "acknowledged")
        self.assertEqual(result["applied"], {"selected": "imgjob_" + "c" * 32, "opened": "image"})

    def test_the_tool_schema_names_the_media_actions(self):
        tools = {name: (description, properties) for name, description, properties, *_ in self.agent._SUITE_TOOLS}
        # Merged with lane w2-script: the enum is exactly the frame, Start (FRM-028), Media column and Script page actions.
        # Spec change FRM-028: open_project and no_project join the enum (the Start tiles), and the description names them.
        self.assertEqual(tools["continuo_suite_action"][1]["action"]["enum"],
                         sorted(["media_filter", "media_select", "media_toggle", "open_page", "open_project", "no_project", "cut_inspector", "delete_take", *self.bridge.SCRIPT_ACTIONS]))  # w17-pcut CUT-121: cut_inspector joins; delete_take: the page's Delete confirmation
        for word in ("media_filter", "media_select", "media_toggle", "open_project {project_id}", "no_project"):
            self.assertIn(word, tools["continuo_suite_action"][0])
        self.assertIn("media {visible, bin", tools["continuo_suite_state"][0])
        self.assertIn("start {recent: [{project_id, name, available}]", tools["continuo_suite_state"][0])



class P11MedFolderRefSelectTests(unittest.TestCase):
    """Lane p11-med item 2 (MED-053): Hermes selects a folder file by its path-free ref folder:<32 hex>, like the click."""

    @classmethod
    def setUpClass(cls):
        cls.agent = load_agent()
        cls.bridge = cls.agent.suite_bridge

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = self.bridge.SuiteBridgeStore(Path(self.tmp.name))
        self.window_id = "win_" + "9" * 32
        patch = mock.patch.object(self.agent, "_suite_bridge_store", return_value=self.store)
        patch.start()
        self.addCleanup(patch.stop)

    def test_media_select_payload_takes_a_folder_ref_and_refuses_a_path(self):
        ref = "folder:" + "3c" * 16
        self.store.write_snapshot(self.window_id, media_state(selected=ref))
        self.assertEqual(self.store.enqueue(self.window_id, "media_select", {"id": ref})["payload"], {"id": ref})
        for bad in ("D:/harbour-demo/pictures/live107-kf0.png", "folder:" + "3c" * 15, "folder:" + "G" * 32, "folder:", ref + "0"):
            with self.subTest(bad=bad), self.assertRaises(self.bridge.SuiteBridgeError):
                self.store.enqueue(self.window_id, "media_select", {"id": bad})
        self.assertEqual([row["payload"]["id"] for row in self.store.pending(self.window_id)], [ref])

    def test_the_tool_descriptions_name_the_folder_ref(self):
        tools = {name: description for name, description, *_ in self.agent._SUITE_TOOLS}
        self.assertIn("folder:<32 hex>", tools["continuo_suite_action"])
        self.assertIn("never its path", tools["continuo_suite_action"])
        rows = (AGENT_PATH.parent / "agent_tools.py").read_text(encoding="utf-8")
        line = next(row for row in rows.splitlines() if '"continuo_media_list"' in row)
        self.assertIn("ref folder:<32 hex>", line)

if __name__ == "__main__":
    unittest.main()
