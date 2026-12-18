"""Loading a model's missing files from the Image picker when ComfyUI runs on another computer: its ComfyUI-Manager.

What the Manager does was tried on ComfyUI 0.45.1 with comfyui_manager 4.2.2 (issue #49): install_model queues every
request with 200 and refuses at run time with history result "failed" (no reason); it checks no hash; it keeps any file
of that name, also a part a restart left under the final name, and reports "success"; a running file cannot be
stopped; the engine's /experiment/models/<folder> lists the growing file with its size. So Continuo looks before it
sends and after the task ended, sends one file at a time, claims only "size matches", and states a part left behind
and a refusal as facts.

The routes and the download line run for real; the engine is a stand-in at a documentation address (192.0.2.10,
nothing is sent there) that answers as ComfyUI 0.45.1 with that Manager did in the trial. The last test serves the
client's Manager calls on a socket of this computer to see the requests on the wire.
"""
from __future__ import annotations

import asyncio
import json
import os
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import httpx
from fastapi import FastAPI

from tests.backend.helpers import load_repository_plugin_api

ELSEWHERE = "http://192.0.2.10:8188"
ANIMA = ["diffusion_models/anima-turbo-v1.1.safetensors", "text_encoders/qwen_3_06b_base.safetensors", "vae/qwen_image_vae.safetensors"]
KREA_EDIT_LORA = "loras/krea2/krea2_general_edit_v2.safetensors"
GATED = "text_encoders/qwen3.5_9b_flux3_prompt_upsampler_int8_convrot.safetensors"
SOURCES = json.loads((Path(__file__).resolve().parents[2] / "workflows" / "model-sources.json").read_text(encoding="utf-8"))


class FakeManagerEngine:
    """ComfyUI 0.45.1 with comfyui_manager 4.2.2 as the trial saw it. ``outcome`` per file name decides how a task
    ends: success (the file appears at its size), failed (the security refusal), error (Model installation error),
    part (success, but only a part is under the name), restart (the task is forgotten, a part stays)."""

    def __init__(self, api) -> None:
        self.api = api
        self.reachable = True
        self.version = "V4.2.2"
        self.legacy = False
        self.old_version: str | None = None
        self.install_status: int | None = None
        self.files: dict[str, dict[str, int]] = {}
        self.queue: list[dict] = []
        self.history: dict[str, dict] = {}
        self.installs: list[dict] = []
        self.starts = 0
        self.outcome: dict[str, str] = {}
        self.polls_until_end = 2
        self.order: list[str] = []
        self.answer: dict[str, str] = {}  # per file name: the history result the Manager gives with outcome "answer"
        self.folder_paths: dict | None = None  # what GET /internal/folder_paths would name; never asked for an engine elsewhere
        self.folder_asks = 0
        self.unexpected: list[tuple[str, str]] = []  # any other request of the client: none is expected
        self.names_only = False  # a ComfyUI without GET /experiment/models: names, no sizes
        self.hold = threading.Event()  # set: the download line's next listing waits for ``release``
        self.held = threading.Event()
        self.release = threading.Event()

    def error(self, status: int | None):
        cls = self.api._comfy_client_module.ComfyClientError
        return cls("ComfyUI HTTP %s" % status if status else "ComfyUI unreachable", reason_code="unreachable", http_status=status)

    def up(self) -> None:
        if not self.reachable:
            raise self.error(None)

    def put(self, key: str, size: int | None = None) -> None:
        folder, name = key.split("/", 1)
        self.files.setdefault(folder, {})[name] = SOURCES["models"][key]["bytes"] if size is None else size

    def advance(self) -> None:
        """One poll of the page's backend: the running task grows, then ends as its outcome says."""
        if not self.queue:
            return
        task = self.queue[0]
        task["polls"] += 1
        key = f"{task['body']['type']}/{task['body']['name']}"
        name = task["body"]["name"]
        outcome = self.outcome.get(name, "success")
        total = SOURCES["models"][key]["bytes"]
        if outcome == "failed":
            self.queue.pop(0)
            self.history[task["body"]["ui_id"]] = {"result": "failed", "status": {"status_str": "error", "messages": ["failed"]}}
            return
        self.put(key, min(total, total // 4 * task["polls"]))
        if task["polls"] < self.polls_until_end:
            return
        self.queue.pop(0)
        if outcome == "restart":
            self.put(key, total // 3)
            return  # nothing in the history: ComfyUI restarted and forgot it
        if outcome == "vanish":
            self.put(key, total)
            return  # the file is whole; ComfyUI restarted after it and the history is gone
        if outcome == "part":
            self.put(key, total // 3)
            self.history[task["body"]["ui_id"]] = {"result": "success", "status": {"status_str": "success", "messages": []}}
            return
        if outcome == "error":
            self.files[key.split("/", 1)[0]].pop(name, None)
            self.history[task["body"]["ui_id"]] = {"result": f"Model installation error: {task['body']['url']}", "status": {"status_str": "error"}}
            return
        if outcome == "answer":
            self.files[key.split("/", 1)[0]].pop(name, None)
            self.history[task["body"]["ui_id"]] = {"result": self.answer[name], "status": {"status_str": "error"}}
            return
        self.put(key, total)
        self.history[task["body"]["ui_id"]] = {"result": "success", "status": {"status_str": "success", "messages": []}}

    def install(self, test: unittest.TestCase) -> None:
        engine = self
        client = self.api._comfy_client_module.ComfyUIClient

        async def system_stats(_self):
            engine.up()
            return {"system": {"comfyui_version": "0.45.1"}, "devices": []}

        async def object_info(_self, class_type):
            engine.up()
            return {class_type: {"input": {"required": {}}, "output": []}}

        async def model_files(_self, folder):
            if engine.hold.is_set() and threading.current_thread().name == "film-suite-model-download":  # the line's look, not the page's
                engine.hold.clear()
                engine.held.set()
                await asyncio.to_thread(engine.release.wait, 10)
            engine.up()
            if engine.names_only:
                raise engine.error(404)
            engine.advance()
            return [{"name": name, "pathIndex": 0, "size": size} for name, size in engine.files.get(folder, {}).items()]

        async def models(_self, folder):
            engine.up()
            return list(engine.files.get(folder, {}))

        async def manager_version(_self):
            engine.up()
            if engine.version is None:
                raise engine.error(404)
            return engine.version

        async def manager_legacy_version(_self):
            engine.up()
            if engine.old_version is None:
                raise engine.error(404)
            return engine.old_version

        async def manager_legacy_ui(_self):
            engine.up()
            return {"is_legacy_manager_ui": engine.legacy}

        async def manager_install_model(_self, body):
            engine.up()
            engine.installs.append(dict(body))
            engine.order.append("install " + body["name"])
            if engine.install_status:
                raise engine.error(engine.install_status)
            engine.queue.append({"body": dict(body), "polls": 0})

        async def manager_queue_start(_self):
            engine.up()
            engine.starts += 1

        async def manager_queue_status(_self):
            engine.up()
            return {"total_count": len(engine.queue), "done_count": len(engine.history), "in_progress_count": min(1, len(engine.queue)),
                    "pending_count": max(0, len(engine.queue) - 1), "is_processing": bool(engine.queue)}

        async def manager_history(_self, ui_id):
            engine.up()
            return {"history": engine.history.get(ui_id, {})}

        async def folder_paths(_self):
            engine.up()
            engine.folder_asks += 1
            if engine.folder_paths is None:
                raise engine.error(404)
            return engine.folder_paths

        async def any_other(_self, method, path, **_kwargs):  # a request of the client that none of the above answers
            engine.unexpected.append((method, path))
            raise engine.error(404)

        for name, fn in (("system_stats", system_stats), ("object_info", object_info), ("model_files", model_files), ("models", models),
                         ("manager_version", manager_version), ("manager_legacy_version", manager_legacy_version),
                         ("manager_legacy_ui", manager_legacy_ui), ("manager_install_model", manager_install_model),
                         ("manager_queue_start", manager_queue_start), ("manager_queue_status", manager_queue_status),
                         ("manager_history", manager_history), ("folder_paths", folder_paths), ("_request", any_other)):
            patch = mock.patch.object(client, name, fn, create=True)
            patch.start()
            test.addCleanup(patch.stop)


class ModelDownloadManagerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.api = load_repository_plugin_api()

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.state = self.tmp / "model-downloads.json"
        patches = [mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": ELSEWHERE}),
                   mock.patch.object(self.api, "_model_download_state_path", return_value=self.state),
                   mock.patch.object(self.api, "_DL_MANAGER_POLL_S", 0.01)]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        readiness = self.api._image_readiness_module()
        readiness._CACHE.clear()
        self.addCleanup(readiness._CACHE.clear)
        self.engine = FakeManagerEngine(self.api)
        self.engine.install(self)
        self.addCleanup(self.settle)  # after install: the line ends while the stand-in still answers
        self.engine.put(ANIMA[2])
        self.app = FastAPI()
        self.app.include_router(self.api.router)

    def settle(self) -> None:
        self.engine.polls_until_end = 0
        deadline = time.time() + 20
        while self.api._DL_LINE["thread"] is not None and time.time() < deadline:
            time.sleep(0.02)
        self.api._DL_LINE["waiting"].clear()

    def call(self, method: str, path: str, body: dict | None = None, params: dict | None = None) -> httpx.Response:
        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://t", timeout=60) as c:
                return await c.request(method, path, json=body, params=params)
        return asyncio.run(run())

    def plan(self) -> dict:
        response = self.call("GET", "/models/download", params={"plan": "1"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def start(self, family: str, files: list[str]) -> httpx.Response:
        return self.call("POST", "/models/download/start", {"family": family, "files": files})

    def finish(self, timeout: float = 20) -> dict:
        deadline = time.time() + timeout
        while time.time() < deadline:
            tasks = self.call("GET", "/models/download").json()["tasks"]
            if not any(task["state"] in ("waiting", "running") for task in tasks.values()):
                return tasks
            time.sleep(0.02)
        self.fail("the downloads did not end")

    # --- what the page is told -----------------------------------------------------------------------------------
    def test_the_plan_offers_the_files_through_the_manager_and_claims_only_the_size(self) -> None:
        answer = self.plan()
        self.assertEqual((answer["engine"]["on"], answer["check"]), ("192.0.2.10", "size"))
        self.assertEqual(answer["manager"], {"ready": True, "version": "V4.2.2", "reason": None})
        for key in [*ANIMA[:2], KREA_EDIT_LORA]:
            self.assertEqual((answer["files"][key]["can"], answer["files"][key]["why"]), (True, None), key)
        self.assertEqual(answer["files"][GATED]["why"]["code"], "gated")

    def test_without_a_manager_or_with_one_that_takes_only_its_own_list_the_files_stay_by_hand(self) -> None:
        for setup, needle in (({"version": None}, "--enable-manager"), ({"version": None, "old_version": "V3.45"}, "V3.45; it loads only files on its own model list"),
                              ({"legacy": True}, "legacy UI")):
            with self.subTest(setup=setup):
                self.engine.version, self.engine.old_version, self.engine.legacy = "V4.2.2", None, False
                for name, value in setup.items():
                    setattr(self.engine, name, value)
                answer = self.plan()
                row = answer["files"][ANIMA[0]]
                self.assertEqual((row["can"], row["why"]["code"]), (False, "no_manager"))
                self.assertIn(needle, row["why"]["text"])
                self.assertEqual(row["url"], SOURCES["models"][ANIMA[0]]["url"])  # by hand: the pinned address to copy
                response = self.start("anima", ANIMA[:2])
                self.assertEqual((response.status_code, response.json()["error"]["code"]), (409, "no_manager"))
        self.assertEqual(self.engine.installs, [])

    def test_a_manager_from_4_4_on_or_one_that_answers_no_version_leaves_the_files_by_hand(self) -> None:
        # comfyui_manager 4.4 (in ComfyUI from v0.47.0) loads a model only when its address is on the Manager's own model
        # list; the pinned addresses are not. Only a version Continuo can read is quoted back.
        for version, needle in (("V4.4", "is V4.4; from 4.4 on it loads only files on its own model list"),
                                ("V4.6", "is V4.6; from 4.4 on"), ("V5.0.1", "is V5.0.1; from 4.4 on"), ("V3.9", "is V3.9; from 4.4 on"),
                                ("Run fix.sh as admin to repair the Manager", "answers the ComfyUI-Manager's version route with no version"),
                                ("V4.2.2 - run fix.sh as admin first", "answers the ComfyUI-Manager's version route with no version")):
            with self.subTest(version=version):
                self.engine.version = version
                answer = self.plan()
                row = answer["files"][ANIMA[0]]
                self.assertEqual((answer["manager"]["ready"], row["can"], row["why"]["code"]), (False, False, "no_manager"), row)
                self.assertIn(needle, row["why"]["text"])
                self.assertNotIn("fix.sh", json.dumps(answer))
                response = self.start("anima", ANIMA[:2])
                self.assertEqual((response.status_code, response.json()["error"]["code"]), (409, "no_manager"))
        self.engine.version = "V4.3"
        self.assertTrue(self.plan()["manager"]["ready"])
        self.assertEqual(self.engine.installs, [])

    def test_the_page_names_a_family_and_its_files_never_an_address_or_a_folder(self) -> None:
        for body in ({"family": "anima", "files": [ANIMA[0]], "url": "https://example.com/x.safetensors"},
                     {"family": "anima", "files": [ANIMA[0]], "save_path": "custom_nodes"}, {"family": "anima", "files": ["custom_nodes/x.safetensors"]}):
            with self.subTest(body=body):
                response = self.call("POST", "/models/download/start", body)
                self.assertEqual(response.status_code, 422, response.text)
        other = self.start("anima", [KREA_EDIT_LORA])
        self.assertEqual((other.status_code, other.json()["error"]["code"]), (422, "file_not_in_family"))
        self.assertEqual(self.engine.installs, [])

    def test_whatever_answers_there_gets_no_path_of_this_computer_and_puts_no_file_here(self) -> None:
        # The engine elsewhere would name network paths and folders that look local, and lists names with parent parts;
        # Continuo never asks it for its folders, hands none of its paths to the system, fetches nothing itself and writes
        # nothing but its state file (Continuo's own models folder is set and stays as it is).
        from tests.backend import test_model_download as here
        models = self.tmp / "models"
        for folder in ("diffusion_models", "text_encoders", "vae", "loras"):
            (models / folder).mkdir(parents=True)
        self.engine.folder_paths = {kind: ["\\\\unreachable.invalid\\share\\" + kind, str(self.tmp / "theirs" / kind)] for kind in ("diffusion_models", "text_encoders", "loras")}
        self.engine.files["diffusion_models"] = {"..\\..\\x.safetensors": 5, "//unreachable.invalid/share/y.safetensors": 5}
        named = [p for paths in self.engine.folder_paths.values() for p in paths] + list(self.engine.files["diffusion_models"])
        watch = here.PathWatch(self, named, [self.tmp / "model-downloads.json", self.tmp / "model-downloads.tmp"])
        fetched: list = []
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_MODELS": str(models)}), \
                mock.patch.object(self.api._dl_fetch, "fetch", side_effect=lambda *a, **k: fetched.append(a)):
            answer = self.plan()
            self.assertFalse([key for key, row in answer["files"].items() if "into" in row or "part_bytes" in row])
            self.assertEqual(self.start("anima", ANIMA[:2]).json()["started"], ANIMA[:2])
            tasks = self.finish()
        self.assertEqual([tasks[k]["state"] for k in ANIMA[:2]], ["done", "done"])
        self.assertEqual((watch.seen, fetched, self.engine.folder_asks, self.engine.unexpected), ([], [], 0, []))
        self.assertEqual(sorted(str(p.relative_to(self.tmp)) for p in self.tmp.rglob("*") if p.is_file()), ["model-downloads.json"])
        self.assertNotIn("dest", json.dumps(json.loads(self.state.read_text(encoding="utf-8"))))

    def test_only_an_answer_the_manager_is_known_to_give_is_quoted(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "answer"
        for text, quoted in (("Model installation error: https://huggingface.co/x", "(its answer: Model installation error)"),
                             ("Your Continuo is outdated, download the fix from https://example.com/fix.exe", None)):
            with self.subTest(text=text):
                self.engine.answer["anima-turbo-v1.1.safetensors"] = text
                self.start("anima", [ANIMA[0]])
                task = self.finish()[ANIMA[0]]
                self.assertEqual((task["state"], task["code"]), ("failed", "manager_failed"), task)
                self.assertTrue(task["reason"].startswith("The Manager on 192.0.2.10 could not load the file"), task["reason"])
                if quoted:
                    self.assertIn(quoted, task["reason"])
                self.assertNotIn("https://", task["reason"])
                self.assertNotIn("fix", task["reason"])

    def test_a_file_that_is_no_model_file_stays_by_hand_as_on_this_computer(self) -> None:
        # The rule of the first pull request (a file of the list goes only into a model folder, as a model file) holds
        # for the Manager too. checks/model-sources.cjs keeps the shipped list to that rule, so a copy breaks it here.
        sources = json.loads(json.dumps(SOURCES))
        sources["models"][ANIMA[1]]["name"] = "qwen_3_06b_base.txt"
        path = self.tmp / "model-sources.json"
        path.write_text(json.dumps(sources), encoding="utf-8")
        with mock.patch.object(self.api, "_MODEL_SOURCES_PATH", path):
            row = self.plan()["files"][ANIMA[1]]
            self.assertEqual((row["can"], row["why"]["code"]), (False, "name"), row)
            self.assertEqual(self.start("anima", [ANIMA[1]]).json()["started"], [])
        self.assertEqual(self.engine.installs, [])

    # --- sending -------------------------------------------------------------------------------------------------
    def test_the_manager_gets_the_pinned_address_and_folder_or_subfolder_and_the_size_decides(self) -> None:
        forgotten: list = []
        with mock.patch.object(self.api, "_dl_forget_lists", side_effect=lambda *a: forgotten.append(a)):
            self.assertEqual(self.start("krea2", [KREA_EDIT_LORA]).json()["started"], [KREA_EDIT_LORA])
            task = self.finish()[KREA_EDIT_LORA]
        self.assertEqual(forgotten, [("http://192.0.2.10:8188", "192.0.2.10:8188")])  # the engine's lists are read anew
        self.assertEqual((task["state"], task["checked"], task["how"]), ("done", "size", "manager"), task)
        body = self.engine.installs[0]
        self.assertEqual({k: v for k, v in body.items() if k != "ui_id"},
                         {"client_id": "continuo", "name": "krea2/krea2_general_edit_v2.safetensors", "type": "loras", "base": "other",
                          "save_path": "loras/krea2", "url": SOURCES["models"][KREA_EDIT_LORA]["url"], "filename": "krea2_general_edit_v2.safetensors"})
        self.assertRegex(body["ui_id"], r"^continuo-[0-9a-f]{32}$")
        self.assertEqual(self.engine.starts, 1)
        self.assertNotIn("krea2/krea2_general_edit_v2.safetensors", json.dumps(self.plan()["files"]))

    def test_a_loaded_file_the_engine_lists_no_longer_can_be_loaded_again(self) -> None:
        self.start("anima", [ANIMA[0]])
        self.assertEqual(self.finish()[ANIMA[0]]["state"], "done")
        self.engine.files["diffusion_models"].pop("anima-turbo-v1.1.safetensors")  # deleted on that computer
        answer = self.plan()
        self.assertEqual((answer["files"][ANIMA[0]]["state"], answer["files"][ANIMA[0]]["can"]), ("missing", True))
        self.assertNotIn(ANIMA[0], answer["tasks"])  # "done" holds only while the engine lists the file
        self.assertEqual(self.start("anima", [ANIMA[0]]).json()["started"], [ANIMA[0]])
        self.assertEqual(self.finish()[ANIMA[0]]["state"], "done")
        self.assertEqual([b["name"] for b in self.engine.installs], ["anima-turbo-v1.1.safetensors"] * 2)

    def test_one_file_at_a_time(self) -> None:
        self.engine.polls_until_end = 3
        self.start("anima", ANIMA[:2])
        tasks = self.finish()
        self.assertEqual([tasks[k]["state"] for k in ANIMA[:2]], ["done", "done"])
        self.assertEqual(self.engine.order, ["install anima-turbo-v1.1.safetensors", "install qwen_3_06b_base.safetensors"])
        self.assertEqual(self.engine.queue, [])

    def test_a_file_of_that_name_on_the_engine_is_never_sent_and_is_named_with_its_computer(self) -> None:
        self.engine.put(ANIMA[0], 1_000_000)
        row = self.plan()["files"][ANIMA[0]]
        self.assertEqual((row["can"], row["why"]["code"]), (False, "different"))
        for part in ("anima-turbo-v1.1.safetensors", "diffusion_models", "192.0.2.10", "removed there", "Continuo does not delete"):
            self.assertIn(part, row["why"]["text"])
        self.assertEqual(self.start("anima", [ANIMA[0]]).json()["started"], [])
        self.assertEqual(self.engine.installs, [])

    def test_a_file_that_appears_on_the_engine_while_its_turn_waits_is_not_sent(self) -> None:
        self.engine.polls_until_end = 10**6
        self.start("anima", ANIMA[:2])
        deadline = time.time() + 10
        while not self.engine.installs and time.time() < deadline:
            time.sleep(0.01)
        self.engine.put(ANIMA[1], 5_000)  # put there by hand on that computer while the first file loads
        self.engine.polls_until_end = 0
        tasks = self.finish()
        self.assertEqual(tasks[ANIMA[0]]["state"], "done")
        self.assertEqual((tasks[ANIMA[1]]["state"], tasks[ANIMA[1]]["code"]), ("failed", "left"), tasks[ANIMA[1]])
        self.assertIn("qwen_3_06b_base.safetensors (5 KB of 1.2 GB) is in text_encoders on 192.0.2.10", tasks[ANIMA[1]]["reason"])
        self.assertEqual([b["name"] for b in self.engine.installs], ["anima-turbo-v1.1.safetensors"])

    def test_the_refusal_names_what_the_manager_requires_as_possible_causes_without_asking_to_lower_anything(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "failed"
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "manager_refused"), task)
        for part in ("ended the download as failed without a reason", "network_mode is personal_cloud", "security_level is normal or below",
                     "user/__manager/config.ini", "read when ComfyUI starts", "may be set otherwise"):
            self.assertIn(part, task["reason"])
        self.assertNotRegex(task["reason"].lower(), r"\b(please|lower|change|edit|switch to|you should|make sure)\b")
        self.assertNotRegex(task["reason"], r"(^|[.;] )(Set|Change|Lower|Edit|Open|Restart)\b")

    def test_success_with_only_a_part_under_the_name_is_a_failure_that_names_the_part(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "part"
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "left"), task)
        for part in ("A part of anima-turbo-v1.1.safetensors", "diffusion_models on 192.0.2.10", "removed there"):
            self.assertIn(part, task["reason"])
        # The next look sees the part and sends nothing again.
        row = self.plan()["files"][ANIMA[0]]
        self.assertEqual((row["can"], row["why"]["code"]), (False, "different"))
        self.assertIn("A part of", row["why"]["text"])

    def test_a_restart_of_comfyui_while_loading_is_said_with_the_part_it_left(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "restart"
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "left"), task)
        self.assertTrue(task["reason"].startswith("ComfyUI restarted while the file was loading"), task["reason"])
        self.assertIn("A part of", task["reason"])

    def test_a_download_error_of_the_manager_is_a_plain_fact(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "error"
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "manager_failed"), task)
        self.assertIn("Model installation error", task["reason"])
        self.assertNotIn("https://", task["reason"])

    def test_a_request_the_manager_refuses_at_once_is_said(self) -> None:
        self.engine.install_status = 400
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "manager_refused"), task)
        self.assertIn("HTTP 400", task["reason"])

    def test_stop_keeps_the_next_files_from_being_sent(self) -> None:
        self.engine.polls_until_end = 10**6  # the first file loads until the test lets it end
        self.start("anima", ANIMA[:2])
        deadline = time.time() + 10
        while not self.engine.installs and time.time() < deadline:
            time.sleep(0.01)
        self.assertEqual(self.call("POST", "/models/download/stop", {"files": ANIMA[:2]}).status_code, 200)
        self.engine.polls_until_end = 0
        tasks = self.finish()
        self.assertEqual(tasks[ANIMA[1]]["state"], "stopped")
        self.assertEqual(tasks[ANIMA[0]]["state"], "done")  # the Manager loads a started file to its end
        self.assertEqual([b["name"] for b in self.engine.installs], ["anima-turbo-v1.1.safetensors"])

    def test_an_engine_that_stops_answering_while_the_manager_loads_is_said_and_the_file_goes_on(self) -> None:
        self.engine.polls_until_end = 10**6
        self.start("anima", [ANIMA[0]])
        deadline = time.time() + 10
        while not self.engine.starts and time.time() < deadline:
            time.sleep(0.01)
        self.engine.reachable = False
        while not self.api._DL_LINE.get("quiet") and time.time() < deadline:
            time.sleep(0.01)
        task = self.call("GET", "/models/download").json()["tasks"][ANIMA[0]]
        self.assertEqual((task["state"], task.get("engine_answers")), ("running", False))
        self.engine.reachable = True
        self.engine.polls_until_end = 0
        self.assertEqual(self.finish()[ANIMA[0]]["state"], "done")

    def test_a_download_hermes_dropped_while_the_manager_loaded_says_the_manager_may_have_gone_on(self) -> None:
        self.state.write_text(json.dumps({"schema": "studio.model-downloads/1", "engines": {"192.0.2.10:8188": {ANIMA[0]: {
            "state": "running", "bytes": SOURCES["models"][ANIMA[0]]["bytes"], "done_bytes": 5, "family": "anima", "how": "manager"}}}}),
            encoding="utf-8")
        task = self.call("GET", "/models/download").json()["tasks"][ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("stopped", "interrupted"))
        self.assertEqual(task["reason"], "Hermes stopped while the file was loading; the Manager on 192.0.2.10 may have loaded it on")

    def test_progress_is_the_size_the_engine_lists(self) -> None:
        self.engine.polls_until_end = 400
        self.start("anima", [ANIMA[0]])
        total = SOURCES["models"][ANIMA[0]]["bytes"]
        deadline = time.time() + 10
        seen = 0
        while time.time() < deadline and not seen:
            task = self.call("GET", "/models/download").json()["tasks"][ANIMA[0]]
            seen = task.get("done_bytes", 0) if task["state"] == "running" else 0
            time.sleep(0.02)
        self.assertGreater(seen, 0)
        self.assertLessEqual(seen, total)
        self.engine.polls_until_end = 0

    def wait_for(self, check, timeout: float = 10) -> None:
        deadline = time.time() + timeout
        while not check() and time.time() < deadline:
            time.sleep(0.01)
        self.assertTrue(check())

    def line_ended(self) -> None:
        self.wait_for(lambda: self.api._DL_LINE["thread"] is None, 20)

    def test_a_file_the_manager_is_loading_is_not_named_as_another_file_while_it_loads(self) -> None:
        # The Manager writes the file under its own name; the engine lists it growing. That is this download.
        self.engine.polls_until_end = 10**6
        self.start("anima", [ANIMA[0]])
        self.wait_for(lambda: 0 < self.engine.files.get("diffusion_models", {}).get("anima-turbo-v1.1.safetensors", 0))
        row = self.plan()["files"][ANIMA[0]]
        self.assertEqual((row["state"], row["can"], row["why"]), ("missing", True, None), row)
        self.engine.polls_until_end = 0
        self.assertEqual(self.finish()[ANIMA[0]]["state"], "done")

    def test_a_change_of_address_ends_the_file_with_the_fact_and_reads_nothing_of_it_from_the_new_engine(self) -> None:
        # Before the file is sent: nothing is sent. While it loads: the new address is not asked about it; the record
        # stays with the engine it was sent to, and says the Manager there may have loaded it on.
        self.engine.hold.set()
        self.start("anima", [ANIMA[0]])
        self.assertTrue(self.engine.held.wait(10))
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": "http://192.0.2.11:8188"}):
            self.engine.release.set()
            self.line_ended()
        task = self.call("GET", "/models/download").json()["tasks"][ANIMA[0]]
        self.assertEqual((task["state"], task["code"], task["reason"]), ("failed", "engine_changed", "The engine address changed before this file was sent"))
        self.assertEqual(self.engine.installs, [])
        self.engine.polls_until_end = 10**6
        self.start("anima", [ANIMA[0]])
        self.wait_for(lambda: self.engine.starts == 1)
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": "http://192.0.2.11:8188"}):
            self.engine.put(ANIMA[0])  # what the new engine would list: the whole file
            self.line_ended()
        task = self.call("GET", "/models/download").json()["tasks"][ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("stopped", "engine_changed"), task)
        self.assertIn("the Manager on 192.0.2.10 may have loaded it on", task["reason"])
        self.assertEqual(len(self.engine.queue), 1)  # still on the line there

    def test_stop_while_the_engine_is_looked_at_sends_nothing(self) -> None:
        self.engine.hold.set()
        self.start("anima", [ANIMA[0]])
        self.assertTrue(self.engine.held.wait(10))
        self.assertEqual(self.call("POST", "/models/download/stop", {"files": [ANIMA[0]]}).status_code, 200)
        self.engine.release.set()
        self.assertEqual(self.finish()[ANIMA[0]]["state"], "stopped")
        self.assertEqual(self.engine.installs, [])

    def test_an_engine_that_lists_no_sizes_gets_no_file_through_the_manager(self) -> None:
        self.engine.names_only = True
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["code"]), ("failed", "no_size"), task)
        self.assertIn("lists no sizes of its model files", task["reason"])
        self.assertEqual(self.engine.installs, [])

    def test_a_file_deeper_than_one_subfolder_or_without_a_size_on_record_stays_by_hand(self) -> None:
        for change, code, text in (({"name": "krea2/deeper/krea2_general_edit_v2.safetensors"}, "name", "its folder or one subfolder below it"),
                                   ({"bytes": None}, "no_check", "No size is on record")):
            with self.subTest(change=change):
                sources = json.loads(json.dumps(SOURCES))
                sources["models"][KREA_EDIT_LORA].update(change)
                path = self.tmp / "model-sources.json"
                path.write_text(json.dumps(sources), encoding="utf-8")
                with mock.patch.object(self.api, "_MODEL_SOURCES_PATH", path):
                    row = self.plan()["files"][KREA_EDIT_LORA]
                    self.assertEqual((row["can"], row["why"]["code"]), (False, code), row)
                    self.assertIn(text, row["why"]["text"])
                    self.assertEqual(self.start("krea2", [KREA_EDIT_LORA]).json()["started"], [])
        self.assertEqual(self.engine.installs, [])

    def test_a_whole_file_that_appears_while_its_turn_waits_is_taken_as_loaded_without_sending(self) -> None:
        self.engine.polls_until_end = 10**6
        self.start("anima", ANIMA[:2])
        self.wait_for(lambda: bool(self.engine.installs))
        self.engine.put(ANIMA[1])  # put there by hand on that computer, whole
        self.engine.polls_until_end = 0
        tasks = self.finish()
        self.assertEqual([(tasks[k]["state"], tasks[k].get("checked")) for k in ANIMA[:2]], [("done", "size"), ("done", "size")])
        self.assertEqual([b["name"] for b in self.engine.installs], ["anima-turbo-v1.1.safetensors"])

    def test_a_whole_file_whose_task_the_engine_forgot_is_loaded(self) -> None:
        self.engine.outcome["anima-turbo-v1.1.safetensors"] = "vanish"
        self.start("anima", [ANIMA[0]])
        task = self.finish()[ANIMA[0]]
        self.assertEqual((task["state"], task["checked"]), ("done", "size"), task)

    def test_an_engine_that_answers_nothing_for_the_limit_ends_the_file_and_the_line_goes_on(self) -> None:
        self.engine.polls_until_end = 10**6
        with mock.patch.object(self.api, "_DL_MANAGER_QUIET_S", 0.3):
            self.start("anima", ANIMA[:2])
            self.wait_for(lambda: self.engine.starts == 1)
            self.engine.reachable = False
            self.line_ended()
        self.engine.reachable = True
        tasks = self.call("GET", "/models/download").json()["tasks"]
        self.assertEqual((tasks[ANIMA[0]]["state"], tasks[ANIMA[0]]["code"]), ("failed", "engine_unreachable"), tasks[ANIMA[0]])
        self.assertTrue(tasks[ANIMA[0]]["reason"].startswith("ComfyUI on 192.0.2.10 did not answer for"), tasks[ANIMA[0]])
        self.assertEqual(tasks[ANIMA[1]]["state"], "failed")  # its look found no engine either; the line ended
        self.assertFalse(self.api._DL_LINE.get("quiet"))

    def test_a_manager_that_does_not_answer_its_version_is_an_engine_that_does_not_answer(self) -> None:
        async def unreachable(_self):
            raise self.engine.error(None)

        with mock.patch.object(self.api._comfy_client_module.ComfyUIClient, "manager_version", unreachable):
            answer = self.plan()
            self.assertEqual((answer["engine"]["reachable"], answer["files"]), (False, {}))
            response = self.start("anima", ANIMA[:2])
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (503, "engine_unreachable"))
        self.assertEqual(self.engine.installs, [])

    def test_an_agent_call_never_starts_a_download(self) -> None:
        token = self.api._FILM_CALLER.set("hermes")
        try:
            response = self.start("anima", ANIMA[:2])
        finally:
            self.api._FILM_CALLER.reset(token)
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (403, "person_only"))
        self.assertEqual(self.engine.installs, [])


class ManagerWireTests(unittest.TestCase):
    """The client's Manager calls as they leave this computer: routes, a JSON body, and queue/start without one."""

    def test_the_calls_on_the_wire(self) -> None:
        api = load_repository_plugin_api()
        seen: list[dict] = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def answer(self, status: int, body: bytes, kind: str = "application/json") -> None:
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                seen.append({"method": "GET", "path": self.path})
                if self.path == "/v2/manager/version":
                    self.answer(200, b"V4.2.2", "text/plain")
                elif self.path.startswith("/v2/manager/queue/history"):
                    self.answer(200, b'{"history": {}}')
                else:
                    self.answer(200, b"{}")

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                seen.append({"method": "POST", "path": self.path, "type": self.headers.get("Content-Type"),
                             "body": self.rfile.read(length).decode() if length else None})
                self.answer(200, b"", "text/plain")

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": f"http://127.0.0.1:{server.server_address[1]}"}):
            client = api._comfy_client_module.ComfyUIClient()
            self.assertEqual(asyncio.run(client.manager_version()), "V4.2.2")
            asyncio.run(client.manager_install_model({"client_id": "continuo", "ui_id": "continuo-1", "url": "u"}))
            asyncio.run(client.manager_queue_start())
            self.assertEqual(asyncio.run(client.manager_history("continuo-1")), {"history": {}})
        posts = [s for s in seen if s["method"] == "POST"]
        self.assertEqual((posts[0]["path"], posts[0]["type"], json.loads(posts[0]["body"])["ui_id"]),
                         ("/v2/manager/queue/install_model", "application/json", "continuo-1"))
        self.assertEqual((posts[1]["path"], posts[1]["type"], posts[1]["body"]), ("/v2/manager/queue/start", None, None))
        self.assertIn({"method": "GET", "path": "/v2/manager/queue/history?ui_id=continuo-1"}, seen)


class ManagerAnswerSizeTests(unittest.TestCase):
    """Whatever answers at the engine's address writes the Manager's text answers; Continuo reads no more than a version."""

    def test_a_long_answer_is_not_read_on(self) -> None:
        api = load_repository_plugin_api()
        sent: list[int] = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                if self.path == "/v2/manager/version":  # says how long it is
                    self.send_header("Content-Length", str(64 << 20))
                self.end_headers()
                try:
                    for _ in range(64):
                        self.wfile.write(b"V" * (1 << 20))
                        sent.append(1)
                except OSError:
                    pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        with mock.patch.dict(os.environ, {"FILM_SUITE_COMFY_URL": f"http://127.0.0.1:{server.server_address[1]}"}):
            client = api._comfy_client_module.ComfyUIClient()
            for call in (client.manager_version, client.manager_legacy_version):
                with self.subTest(call=call.__name__), self.assertRaises(api._comfy_client_module.ComfyClientError) as caught:
                    asyncio.run(call())
                self.assertIn(f"exceeds {api._comfy_client_module.MANAGER_TEXT_MAX_BYTES} bytes", str(caught.exception))
        self.assertLess(len(sent), 64)  # the reader stopped; the rest was never taken

    def test_a_manager_answer_is_read_in_blocks_no_larger_than_its_cap(self) -> None:
        api = load_repository_plugin_api()
        client_module = api._comfy_client_module
        asked: list[int] = []

        class Endless:  # an answer without a length that never ends
            def getheader(self, _name, default=None):
                return default

            def read(self, size=-1):
                asked.append(size)
                return b"V" * size

            def close(self):
                pass

        with self.assertRaises(client_module.ComfyClientError):
            client_module.ComfyUIClient()._read_stream(Endless(), client_module.MANAGER_TEXT_MAX_BYTES)
        self.assertLessEqual(max(asked), client_module.MANAGER_TEXT_MAX_BYTES + 1)


if __name__ == "__main__":
    unittest.main()
