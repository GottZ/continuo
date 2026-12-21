"""Opt-in pytest evidence for either a plain serial run or the parallel runner.

Enable with ``-p scripts.parallel_test_report --parallel-report=FILE``. It records, it does not change a result:
no hook here returns a value or touches an item.

Lines: ``{"event": "collected", "nodeids": [...]}`` after selection (``-m``, deselection), ``{"event": "collect-error",
...}`` per failed collector, ``{"event": "deselected", "nodeids": [...]}`` per deselection notification,
``{"event": "report", ...}`` per setup/call/teardown report (subtest reports carry
``"subtest"``), and ``{"event": "finish", "exitstatus": N}`` last. A worker that dies has no ``finish`` line.
"""
from __future__ import annotations

import json
import os
import time


def pytest_addoption(parser):
    parser.addoption("--parallel-report", default="", metavar="FILE",
                     help="append one JSON line per collected id and test report (scripts/run-tests-parallel.py)")


class _Writer:
    def __init__(self, path: str) -> None:
        self.started = time.monotonic_ns()
        self.handle = open(path, "a", encoding="utf-8")

    def write(self, record: dict) -> None:
        record["elapsed_ns"] = time.monotonic_ns() - self.started
        self.handle.write(json.dumps(record, sort_keys=True) + "\n")
        self.handle.flush()
        os.fsync(self.handle.fileno())  # a worker killed later keeps every line written so far

    def close(self) -> None:
        self.handle.close()


def _writer(config):
    return getattr(config, "_parallel_report_writer", None)


def pytest_configure(config):
    path = config.getoption("parallel_report", "")
    if path:
        config._parallel_report_writer = _Writer(path)


def pytest_collectreport(report):
    if report.failed:
        writer = _writer(_CONFIG[0]) if _CONFIG else None
        if writer:
            writer.write({"event": "collect-error", "nodeid": report.nodeid,
                          "message": str(report.longrepr)[-2000:]})


_CONFIG: list = []


def pytest_sessionstart(session):
    _CONFIG[:] = [session.config]
    writer = _writer(session.config)
    if writer:  # the runner checks that this file, not another ``scripts`` package, was loaded
        writer.write({"event": "start", "plugin": os.path.normcase(os.path.abspath(__file__)), "pid": os.getpid()})


def pytest_collection_finish(session):
    writer = _writer(session.config)
    if writer:
        writer.write({"event": "collected", "nodeids": [item.nodeid for item in session.items]})


def pytest_deselected(items):
    writer = _writer(_CONFIG[0]) if _CONFIG else None
    if writer:
        writer.write({"event": "deselected", "nodeids": [item.nodeid for item in items]})


def pytest_runtest_logreport(report):
    writer = _writer(_CONFIG[0]) if _CONFIG else None
    if not writer:
        return
    record = {"event": "report", "nodeid": report.nodeid, "when": report.when, "outcome": report.outcome,
              "duration": round(float(getattr(report, "duration", 0.0) or 0.0), 6)}
    if hasattr(report, "wasxfail"):
        record["wasxfail"] = str(report.wasxfail)
    context = getattr(report, "context", None)
    if context is not None and type(report).__name__ == "SubtestReport":
        record["subtest"] = {"msg": getattr(context, "msg", None),
                             "kwargs": {k: repr(v) for k, v in (getattr(context, "kwargs", None) or {}).items()}}
    if report.failed:
        record["message"] = str(report.longrepr)[-2000:]
    elif report.skipped and isinstance(report.longrepr, tuple) and len(report.longrepr) == 3:
        record["message"] = str(report.longrepr[2])
    writer.write(record)


def pytest_sessionfinish(session, exitstatus):
    writer = _writer(session.config)
    if writer:
        writer.write({"event": "finish", "exitstatus": int(exitstatus)})
        writer.close()
        session.config._parallel_report_writer = None
