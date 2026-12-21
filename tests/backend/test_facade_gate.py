"""Two loads of plugin_api.py in one process at the same moment: the dashboard mounts the backend while an agent tool or a
resumed take loads its own copy. Both register the same package names in sys.modules, so one waits for the other
(routes/__init__.py, begin_facade and end_facade)."""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
import types
import unittest
from unittest import mock

from tests.backend.helpers import hermes_agent_root, repository_root

DASHBOARD = repository_root() / "backend" / "film-suite" / "dashboard"
AT_ONCE = '''
import importlib.util, json, sys, threading
at_once, routes = threading.Barrier(2), {}
def load(name):
    spec = importlib.util.spec_from_file_location(name, sys.argv[1])
    module = sys.modules[name] = importlib.util.module_from_spec(spec)
    at_once.wait()
    try:
        spec.loader.exec_module(module)
        routes[name] = len(module.router.routes)
    except BaseException as exc:
        sys.modules.pop(name, None)
        routes[name] = repr(exc)
threads = [threading.Thread(target=load, args=(name,)) for name in sys.argv[2:]]
[thread.start() for thread in threads]; [thread.join() for thread in threads]
print(json.dumps(routes))
'''


def test_the_dashboard_and_a_tool_call_load_the_backend_at_the_same_moment(tmp_path):
    names = ("film_suite_agent_backend_api", "hermes_dashboard_plugin_film-suite")
    env = {**os.environ, "PYTHONWARNINGS": "ignore", "HERMES_HOME": str(tmp_path), "PYTHONPATH": str(hermes_agent_root())}
    run = subprocess.run([sys.executable, "-c", AT_ONCE, str(DASHBOARD / "plugin_api.py"), *names], capture_output=True,
                         text=True, encoding="utf-8", errors="replace", env=env, timeout=300)
    assert run.returncode == 0, run.stderr[-3000:]
    routes = json.loads(run.stdout.strip().splitlines()[-1])
    assert set(routes) == set(names) and len(set(routes.values())) == 1, routes
    assert all(type(count) is int and count > 200 for count in routes.values()), routes


class FacadeGate(unittest.TestCase):
    """routes/__init__.py is loaded once per facade; the gate is the process's."""

    NAMES = ("gate_test_first", "gate_test_second")

    @staticmethod
    def routes(number: int) -> types.ModuleType:
        spec = importlib.util.spec_from_file_location(f"test_routes_{number}", DASHBOARD / "routes" / "__init__.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def setUp(self) -> None:
        self.first, self.second = self.routes(1), self.routes(2)
        for name in self.NAMES:
            sys.modules[name] = types.ModuleType(name)
            self.addCleanup(sys.modules.pop, name, None)
        self.go, self.entered, self.threads = threading.Event(), threading.Event(), []

    def tearDown(self) -> None:
        self.go.set()
        for thread in self.threads:
            thread.join(10)

    def start(self, target) -> None:
        self.threads.append(threading.Thread(target=target, daemon=True))
        self.threads[-1].start()

    def hold(self, end=lambda: None) -> None:
        """The first facade is loading until ``go``; ``end`` is what its thread does then."""
        begun = threading.Event()

        def body() -> None:
            self.first.begin_facade(self.NAMES[0])
            begun.set()
            self.go.wait(30)
            end()
        self.start(body)
        self.assertTrue(begun.wait(10))
        self.start(lambda: (self.second.begin_facade(self.NAMES[1]), self.entered.set(), self.second.end_facade(self.NAMES[1])))
        self.assertFalse(self.entered.wait(.3))  # the second load waits

    def test_the_second_load_waits_for_the_end_of_the_first(self) -> None:
        self.hold(lambda: self.first.end_facade(self.NAMES[0]))
        self.go.set()
        self.assertTrue(self.entered.wait(10))

    def test_a_load_that_failed_keeps_nobody_waiting(self) -> None:
        # Hermes and backend_api take a module whose body raised out of sys.modules; its thread may live on.
        self.hold()
        sys.modules.pop(self.NAMES[0])
        self.assertTrue(self.entered.wait(3))

    def test_a_load_whose_thread_ended_keeps_nobody_waiting(self) -> None:
        self.start(lambda: self.first.begin_facade(self.NAMES[0]))
        self.threads[0].join(10)
        self.start(lambda: (self.second.begin_facade(self.NAMES[1]), self.entered.set(), self.second.end_facade(self.NAMES[1])))
        self.assertTrue(self.entered.wait(10))

    def test_a_load_that_hangs_keeps_the_next_one_only_for_a_time(self) -> None:
        with mock.patch.object(self.second, "_WAIT_SECONDS", 1.0):
            self.hold()
            self.assertTrue(self.entered.wait(10))

    def test_a_thread_does_not_wait_for_itself(self) -> None:
        self.first.begin_facade(self.NAMES[0])
        started = time.monotonic()
        self.second.begin_facade(self.NAMES[1])
        self.assertLess(time.monotonic() - started, 5)
        self.second.end_facade(self.NAMES[1])
