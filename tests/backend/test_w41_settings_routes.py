"""Lane w41-settings item 2 (HER-091): one read and one write path for Continuo's engine settings.

GET /settings and PUT /settings are the routes the settings page uses; continuo_settings_read / _write are the same
routes for the agent (in-process dispatch, agent_tools.py). The write goes through Hermes' own writer
(hermes_cli.plugins_settings.save_plugin_settings), so the page, the automatic form and the agent land in the same
key: plugins.entries.film-suite.settings.comfy_url. The agent may set an address on this machine or clear it; another
host is refused with a fact. Every test runs on its own temporary Hermes home; no test reaches 8188 or 8000.
"""
from __future__ import annotations

import asyncio
import importlib.util
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
import yaml
from fastapi import FastAPI

from tests.backend.helpers import load_repository_plugin_api, repository_root


class _Fake(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path == "/system_stats":
            body = json.dumps({"system": {"comfyui_version": "0.3.99-fake"}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, *args):
        pass


@pytest.fixture()
def engine():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture()
def home(tmp_path, monkeypatch):
    target = tmp_path / "hermes-home"
    target.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(target))
    monkeypatch.setenv("FILM_SUITE_COMFY_NO_PROBE", "settings")  # this test's own home: the setting may be read
    monkeypatch.delenv("FILM_SUITE_COMFY_URL", raising=False)
    return target


@pytest.fixture(autouse=True)
def settings_door(monkeypatch):
    """The door register() leaves (ctx.set_config); here PluginContext.set_config's own body on Hermes' writer."""
    import sys
    import types
    from hermes_cli.plugins_state import _plugin_relative_segments, save_plugin_setting
    door = types.ModuleType("film_suite_settings_door")
    door.set_config = lambda key, value: save_plugin_setting("film-suite", _plugin_relative_segments(key), value)
    monkeypatch.setitem(sys.modules, "film_suite_settings_door", door)
    return door


@pytest.fixture()
def api(home):
    module = load_repository_plugin_api()
    endpoint = module._comfy_endpoint_module
    saved = endpoint._STATE.candidates
    endpoint._STATE.candidates = ("http://127.0.0.1:9", "http://127.0.0.1:7")
    endpoint.forget()
    yield module
    endpoint._STATE.candidates = saved
    endpoint.forget()


def _tools():
    spec = importlib.util.spec_from_file_location("w41_settings_agent_tools", repository_root() / "backend" / "film-suite" / "agent_tools.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _page(api, method: str, path: str, body=None):
    """A page request: the default caller (artist), the same router."""
    app = FastAPI()
    app.include_router(api.router)

    async def go():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            return await client.request(method, path, json=body, params={"profile": "default"})
    response = asyncio.run(go())
    return response.status_code, response.json()


def _agent(api, name: str, args=None):
    return json.loads(asyncio.run(_tools().handlers_for(api)[name](args or {})))


def _saved(home):
    data = yaml.safe_load((home / "config.yaml").read_text(encoding="utf-8")) or {}
    return data["plugins"]["entries"]["film-suite"]["settings"]["comfy_url"]


def test_read_with_nothing_set_says_nothing_answers(api, home):
    status, data = _page(api, "GET", "/settings")
    assert status == 200
    field = data["settings"]["comfy_url"]
    assert field["value"] == "" and field["variable_set"] is False and field["variable"] == "FILM_SUITE_COMFY_URL"
    assert field["source"] == "none" and field["reachable"] is False and field["version"] is None
    assert field["tried"] == ["127.0.0.1:9", "127.0.0.1:7"]
    assert field["reason"] == "No ComfyUI answers at 127.0.0.1:9 or 127.0.0.1:7"


def test_page_writes_through_hermes_writer_and_reads_the_version(api, home, engine):
    status, data = _page(api, "PUT", "/settings", {"comfy_url": engine + "/"})
    assert status == 200, data
    assert data["written"] == ["comfy_url"]
    assert _saved(home) == engine  # normalized, in Hermes' own key
    from hermes_cli.plugins_settings import plugin_settings_fields
    fields = plugin_settings_fields("film-suite", repository_root() / "backend" / "film-suite")
    assert [(f["key"], f["value"]) for f in fields][:1] == [("comfy_url", engine)]  # the automatic form shows the same
    field = data["settings"]["comfy_url"]
    assert field["value"] == engine and field["source"] == "setting" and field["address"] == engine.split("//")[1]
    assert field["reachable"] is True and field["version"] == "0.3.99-fake" and field["reason"] is None
    status, data = _page(api, "PUT", "/settings", {"comfy_url": ""})
    assert status == 200 and _saved(home) == "" and data["settings"]["comfy_url"]["source"] == "none"


def test_a_value_hermes_form_saved_is_what_the_route_reads(api, home, engine):
    """The automatic form (plugins.manage settings) writes with save_plugin_settings; the route reads the same key."""
    from hermes_cli.plugins_settings import save_plugin_settings
    save_plugin_settings("film-suite", repository_root() / "backend" / "film-suite", {"comfy_url": engine})
    _status, data = _page(api, "GET", "/settings")
    assert data["settings"]["comfy_url"]["value"] == engine and data["settings"]["comfy_url"]["source"] == "setting"
    result = _agent(api, "continuo_settings_read")
    assert result["ok"] is True and result["data"]["settings"]["comfy_url"]["version"] == "0.3.99-fake"


@pytest.mark.parametrize("bad", ["http://127.0.0.1:8188/api", "127.0.0.1:8188", "http://u:p@127.0.0.1:8188", "http://127.0.0.1"])
def test_an_invalid_address_is_refused_and_nothing_is_written(api, home, bad):
    status, data = _page(api, "PUT", "/settings", {"comfy_url": bad})
    assert status == 422 and data["error"] == {"code": "settings_invalid", "message": "Not a valid address (scheme://host:port)"}
    assert not (home / "config.yaml").exists() or "comfy_url" not in (home / "config.yaml").read_text(encoding="utf-8")


def test_the_page_may_save_another_host(api, home, monkeypatch):
    probes = []

    def offline(url, *, timeout):
        probes.append(url)
        raise ConnectionRefusedError

    monkeypatch.setattr(api._comfy_endpoint_module._opener, "open", offline)
    status, data = _page(api, "PUT", "/settings", {"comfy_url": "http://10.0.0.5:8188"})
    assert status == 200 and _saved(home) == "http://10.0.0.5:8188"
    assert data["settings"]["comfy_url"]["source"] == "setting"
    assert probes == ["http://10.0.0.5:8188/system_stats"]
    assert data["settings"]["comfy_url"]["reachable"] is False


def test_the_agent_sets_this_machine_and_clears(api, home, engine):
    result = _agent(api, "continuo_settings_write", {"comfy_url": engine})
    assert result["ok"] is True and _saved(home) == engine
    result = _agent(api, "continuo_settings_write", {"comfy_url": "http://localhost:8000"})
    assert result["ok"] is True and _saved(home) == "http://localhost:8000"
    result = _agent(api, "continuo_settings_write", {"comfy_url": ""})
    assert result["ok"] is True and _saved(home) == ""


@pytest.mark.parametrize("other", ["http://10.0.0.5:8188", "https://studio-box:8188", "http://example.com:80"])
def test_the_agent_is_refused_another_host_with_a_fact(api, home, engine, other):
    _page(api, "PUT", "/settings", {"comfy_url": engine})
    result = _agent(api, "continuo_settings_write", {"comfy_url": other})
    assert result["ok"] is False and result["http_status"] == 403
    assert result["data"]["error"]["code"] == "settings_other_host"
    assert "prompts and pictures" in result["data"]["error"]["message"]
    assert _saved(home) == engine  # unchanged


def test_the_variable_overrides_and_a_write_is_refused(api, home, engine, monkeypatch):
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", engine)
    _status, data = _page(api, "GET", "/settings")
    field = data["settings"]["comfy_url"]
    assert field["variable_set"] is True and field["source"] == "variable" and field["variable_value"] == engine.split("//")[1]
    status, data = _page(api, "PUT", "/settings", {"comfy_url": "http://127.0.0.1:8000"})
    assert status == 409 and data["error"]["code"] == "settings_overridden"


def test_the_tools_are_registered_and_declared():
    tools = _tools()
    names = {name: (method, path) for name, method, path, _ in tools.ROUTE_TOOLS}
    assert names["continuo_settings_read"] == ("GET", "/settings")
    assert names["continuo_settings_write"] == ("PUT", "/settings")
    text = (repository_root() / "backend" / "film-suite" / "plugin.yaml").read_text(encoding="utf-8")
    declared = yaml.safe_load(text)["provides_tools"]
    assert "continuo_settings_read" in declared and "continuo_settings_write" in declared


def test_register_leaves_ctx_set_config_as_the_one_writer(monkeypatch):
    """register() publishes ctx.set_config (Hermes' public writer); without it a write is refused, nothing written."""
    import sys
    from unittest import mock
    monkeypatch.delitem(sys.modules, "film_suite_settings_door", raising=False)
    spec = importlib.util.spec_from_file_location("w41_settings_plugin", repository_root() / "backend" / "film-suite" / "__init__.py",
                                                  submodule_search_locations=[str(repository_root() / "backend" / "film-suite")])
    plugin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(plugin)
    ctx = mock.Mock()
    plugin.register(ctx)
    assert sys.modules["film_suite_settings_door"].set_config is ctx.set_config


def test_without_the_door_a_write_is_a_stated_fact(api, home, monkeypatch):
    import sys
    monkeypatch.delitem(sys.modules, "film_suite_settings_door", raising=False)
    status, data = _page(api, "PUT", "/settings", {"comfy_url": "http://127.0.0.1:8000"})
    assert status == 503 and data["error"]["code"] == "settings_unavailable"
    assert not (home / "config.yaml").exists()


def test_the_minutes_take_the_same_path_and_hermes_may_write_them(api, home):
    """Lane w47-q2: unload_after_minutes is read and written here too; Hermes may set it (it moves no data)."""
    _status, data = _page(api, "GET", "/settings")
    assert data["settings"]["unload_after_minutes"]["value"] == 10
    result = _agent(api, "continuo_settings_write", {"unload_after_minutes": 15})
    assert result["ok"] is True and result["data"]["written"] == ["unload_after_minutes"]
    status, data = _page(api, "PUT", "/settings", {"unload_after_minutes": 2000})
    assert status == 422 and data["error"]["code"] == "settings_minutes"
    _status, data = _page(api, "GET", "/settings")
    assert data["settings"]["unload_after_minutes"]["value"] == 15
