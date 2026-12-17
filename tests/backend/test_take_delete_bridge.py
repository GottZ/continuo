"""Delete a take, asked by Hermes: continuo_suite_action delete_take {take_id} opens the open page's own Delete
confirmation (the same dialog and the same service as the artist's right click) and answers what the artist decided:
deleted, cancelled, or refused with the reason; without a connected page nothing happens."""
from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.test_suite_frame import load_agent, snapshot

TAKE = "studio:" + "1" * 32


class TakeDeleteBridgeTests(unittest.TestCase):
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

    def page(self, ack, delay=0.0):
        def renderer():
            deadline = time.monotonic() + 5.0
            pending = []
            while time.monotonic() < deadline and not pending:
                pending = self.store.pending(self.window_id)
                time.sleep(0.01)
            time.sleep(delay)
            self.store.ack(self.window_id, pending[0]["action_id"], {**ack, "applied": {**(ack.get("applied") or {}), "take_id": pending[0]["payload"]["take_id"]}})
        worker = threading.Thread(target=renderer)
        worker.start()
        self.addCleanup(worker.join, 6.0)

    def test_the_action_is_validated(self):
        self.assertIn("delete_take", self.bridge.ALL_ACTIONS)
        self.assertEqual(self.bridge.validate_action("delete_take", {"take_id": TAKE}), {"take_id": TAKE})
        self.assertEqual(self.bridge.validate_action("delete_take", {"take_id": "local-1765900000000-abc123"}), {"take_id": "local-1765900000000-abc123"})
        for bad in ({}, {"take_id": "../video.mp4"}, {"take_id": TAKE, "confirm": True}, {"take_id": 7}):
            with self.subTest(bad=bad), self.assertRaises(self.bridge.SuiteBridgeError):
                self.bridge.validate_action("delete_take", bad)

    def test_the_answer_is_the_artists_decision_after_the_human_wait(self):
        self.store.write_snapshot(self.window_id, snapshot(page="shoot"))
        self.page({"ok": True, "reason_code": None, "message": None, "applied": {"outcome": "deleted", "left": []}}, delay=4.5)
        result = json.loads(self.agent._handle_suite_action({"action": "delete_take", "payload": {"take_id": TAKE}}))
        self.assertEqual((result["status"], result["ok"], result["applied"]["outcome"]), ("acknowledged", True, "deleted"))

    def test_a_cancel_and_a_refusal_come_back_with_their_reason(self):
        self.store.write_snapshot(self.window_id, snapshot(page="shoot"))
        self.page({"ok": False, "reason_code": "take_in_cut", "message": "The take is used in a cut.", "applied": {"outcome": "refused"}})
        result = json.loads(self.agent._handle_suite_action({"action": "delete_take", "payload": {"take_id": TAKE}}))
        self.assertEqual((result["ok"], result["reason_code"], result["message"]), (False, "take_in_cut", "The take is used in a cut."))

    def test_without_a_connected_page_nothing_happens(self):
        result = json.loads(self.agent._handle_suite_action({"action": "delete_take", "payload": {"take_id": TAKE}}))
        self.assertEqual((result["ok"], result["reason_code"]), (False, "suite_window_unavailable"))

    def test_an_open_confirmation_without_a_decision_is_pending_not_success(self):
        self.store.write_snapshot(self.window_id, snapshot(page="shoot"))
        with mock.patch.object(self.agent, "_SUITE_DELETE_ACK_SECONDS", 0.3):
            result = json.loads(self.agent._handle_suite_action({"action": "delete_take", "payload": {"take_id": TAKE}}))
        # The page may be showing the confirmation: the action is not withdrawn (it expires by itself when no page took it).
        self.assertEqual((result["ok"], result["status"], result["reason_code"]), (False, "pending", "awaiting_artist"))
        self.assertEqual(len(self.store.pending(self.window_id)), 1)

    def test_the_tool_names_the_action_and_says_who_decides(self):
        tools = {name: (description, properties) for name, description, properties, *_ in self.agent._SUITE_TOOLS}
        self.assertIn("delete_take", tools["continuo_suite_action"][1]["action"]["enum"])
        self.assertIn("delete_take {take_id}", tools["continuo_suite_action"][0])
        self.assertIn("the artist confirms", tools["continuo_suite_action"][0])


if __name__ == "__main__":
    unittest.main()
