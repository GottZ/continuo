"""A model file in a subfolder reaches ComfyUI with the path separator of the computer ComfyUI runs on.

ComfyUI lists ``krea2\\x.safetensors`` on Windows and ``krea2/x.safetensors`` elsewhere and refuses any other spelling
("Value not in list"), so with Hermes and ComfyUI on different systems a LoRA chain built with this computer's separator,
or a pinned graph written on Windows, never ran. Each test runs a stand-in engine on 127.0.0.1 that reports a system in
``/system_stats`` and keeps every body sent to ``/prompt``. What is stored (snapshots, pins, the caller's graph) stays
as it is; only the copy on the wire changes, and only for a loader's model file.
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import importlib
import importlib.util
import json
import os
import socket
import sys
import threading
import time
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from tests.backend.helpers import repository_root

DASHBOARD = repository_root() / "backend" / "film-suite" / "dashboard"
_PACKAGE = "engine_model_paths_test_generation"
_SILENT = object()  # the engine answers /system_stats with an error
_GARBLED = object()  # the engine answers /system_stats with no HTTP status line at all
_STARTING = object()  # the engine answers /system_stats with 200 and no system at all
KREA2_LORA = "krea2\\krea2_general_edit_v2.safetensors"  # pinned in the Krea 2 edit graphs, written on Windows
# canonical sha256 of what dev builds for the requests below (snapshots and the compiled Krea 2 edit graph)
DEV_EDIT_SNAPSHOT = "3fcc223b65d14e59365637c2ba02d2bad316906c71e4340551c75775f8e2af5b"
DEV_EDIT_GRAPH = "c3df8a00dc26a2456636063c10b1b9ea539e77cf35c0721347c59fd7f966250a"
DEV_WORKFLOW_SNAPSHOT = "f470d5d54ae2d17de69f5caeb5b8f3cc7445b562ec8bdabd679e97322072e59c"


def _generation():
    if _PACKAGE not in sys.modules:
        folder = DASHBOARD / "generation"
        spec = importlib.util.spec_from_file_location(_PACKAGE, folder / "__init__.py", submodule_search_locations=[str(folder)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[_PACKAGE] = package
        spec.loader.exec_module(package)
    return sys.modules[_PACKAGE]


def _module(name: str):
    _generation()
    return importlib.import_module(f"{_PACKAGE}.{name}")


def _by_path(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _Engine:
    """A stand-in ComfyUI: ``/system_stats`` says ``system`` (None: no ``os`` key, _SILENT: HTTP 500), ``/prompt`` keeps
    the body it got."""

    def __init__(self, system) -> None:
        self.system, self.posted, self.asked, self.on_ask = system, [], 0, None
        engine = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args) -> None:
                return None

            def _answer(self, code: int, payload) -> None:
                data = json.dumps(payload).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:  # noqa: N802 - http.server hook
                if self.path == "/queue":
                    return self._answer(200, {"queue_running": [], "queue_pending": []})
                if self.path.startswith("/history/"):  # every prompt ran and made one picture
                    return self._answer(200, {self.path.rsplit("/", 1)[1]: {
                        "status": {"completed": True, "status_str": "success"},
                        "outputs": {"3": {"images": [{"filename": "f.png", "subfolder": "", "type": "temp"}]}}}})
                if self.path.startswith("/view?"):
                    self.send_response(200)
                    self.send_header("Content-Length", "4")
                    self.end_headers()
                    self.wfile.write(b"\x89PNG")
                    return None
                if self.path != "/system_stats":
                    return self._answer(404, {})
                engine.asked += 1
                answer = engine.on_ask() if engine.on_ask is not None else None  # a hook may answer this one read
                answer = engine.system if answer is None else answer
                if answer is _SILENT:
                    return self._answer(500, {})
                if answer is _GARBLED:
                    self.wfile.write(b"not http\r\n\r\n")
                    self.close_connection = True
                    return None
                if answer is _STARTING:
                    return self._answer(200, {"error": "starting"})
                system = {"comfyui_version": "0.45.1"} if answer is None else {"os": answer, "comfyui_version": "0.45.1"}
                return self._answer(200, {"system": system, "devices": []})

            def do_POST(self) -> None:  # noqa: N802 - http.server hook
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if self.path != "/prompt":
                    return self._answer(404, {})
                engine.posted.append(body)
                return self._answer(200, {"prompt_id": f"p-{len(engine.posted)}", "number": len(engine.posted), "node_errors": {}})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.origin = f"http://127.0.0.1:{self.server.server_address[1]}"

    def sent(self, index: int = -1) -> dict:
        return json.loads(self.posted[index])["prompt"]

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def engine(monkeypatch):
    endpoint = _module("comfy_endpoint")
    started = []

    def start(system):
        started.append(_Engine(system))
        monkeypatch.setenv("FILM_SUITE_COMFY_URL", started[-1].origin)
        return started[-1]

    endpoint.forget()
    yield start
    endpoint.forget()
    for one in started:
        one.close()


def _graph(lora: str, clip: str = "encoders/clip_l.safetensors", text: str = "a cat", patch: str = "patches/union.safetensors") -> dict:
    return {"0": {"class_type": "ModelPatchLoader", "inputs": {"name": patch}},
            "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "base.safetensors", "weight_dtype": "default"}},
            "2": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": lora, "strength_model": 1.0}},
            "3": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": clip, "clip_name2": "t5.safetensors", "type": "flux"}},
            "4": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["3", 0], "text": text}},
            "5": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "exponential/etdrk2_2s"}},
            "6": {"class_type": "SaveImage", "inputs": {"images": ["2", 0], "filename_prefix": "shots\\take"}}}


def _submit(graph: dict, **kwargs) -> dict:
    return asyncio.run(_module("comfyui_client").ComfyUIClient().submit(graph, client_id="c", **kwargs))


def _todays_bytes(graph: dict) -> bytes:
    """The body the client sends for ``graph`` when nothing in it changes (its own encoding)."""
    return json.dumps({"prompt": graph, "client_id": "c"}, ensure_ascii=False).encode("utf-8")


@pytest.mark.parametrize("system", ["win32", "nt"])  # sys.platform; older ComfyUI reports os.name
def test_a_windows_engine_gets_backslashes_from_a_graph_built_elsewhere(engine, system):
    e = engine(system)
    _submit(_graph("krea2/krea2_general_edit_v2.safetensors", text="keep a/b.safetensors and c\\d.safetensors"))
    sent = e.sent()
    assert sent["2"]["inputs"]["lora_name"] == KREA2_LORA
    assert sent["3"]["inputs"]["clip_name1"] == "encoders\\clip_l.safetensors"
    assert sent["0"]["inputs"]["name"] == "patches\\union.safetensors"
    assert sent["4"]["inputs"]["text"] == "keep a/b.safetensors and c\\d.safetensors"
    assert sent["5"]["inputs"]["sampler_name"] == "exponential/etdrk2_2s"
    assert sent["6"]["inputs"]["filename_prefix"] == "shots\\take"


@pytest.mark.parametrize("system", ["linux", "darwin", "posix"])
def test_a_linux_or_mac_engine_gets_slashes_from_a_graph_built_on_windows(engine, system):
    e = engine(system)
    _submit(_graph(KREA2_LORA, clip="encoders\\clip_l.safetensors", text="keep a\\b.safetensors", patch="patches\\union.safetensors"))
    sent = e.sent()
    assert sent["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"
    assert sent["3"]["inputs"]["clip_name1"] == "encoders/clip_l.safetensors"
    assert sent["0"]["inputs"]["name"] == "patches/union.safetensors"
    assert sent["4"]["inputs"]["text"] == "keep a\\b.safetensors"
    assert sent["6"]["inputs"]["filename_prefix"] == "shots\\take"


@pytest.mark.parametrize(("system", "separator"), [("linux", "/"), ("win32", "\\")])
def test_the_same_system_on_both_sides_sends_todays_bytes(engine, system, separator):
    e = engine(system)
    graph = _graph(f"krea2{separator}krea2_general_edit_v2.safetensors", clip=f"encoders{separator}clip_l.safetensors",
                   patch=f"patches{separator}union.safetensors")
    _submit(graph)
    assert e.posted == [_todays_bytes(graph)]


@pytest.mark.parametrize("system", ["linux", "win32"])
def test_text_and_files_without_a_folder_are_sent_as_today_without_asking_the_engine(engine, system):
    e = engine(system)
    graph = _graph("style.safetensors", clip="clip_l.safetensors", text="a\\b.safetensors c/d.safetensors", patch="union.safetensors")
    graph["7"] = {"class_type": "PrimitiveString", "inputs": {"value": "lora_name: x\\y.safetensors"}}
    graph["8"] = {"class_type": "TextEncodeQwenImageEdit", "inputs": {"prompt": "replace x/y.safetensors"}}
    _submit(graph)
    assert e.posted == [_todays_bytes(graph)]
    assert e.asked == 0  # nothing to spell: no extra request


@pytest.mark.parametrize("system", [None, _SILENT, _GARBLED, "Windows", "os2"])  # no answer, or a system not known
def test_an_engine_that_does_not_say_its_system_gets_the_graph_as_today(engine, system):
    e = engine(system)
    for graph in (_graph(KREA2_LORA), _graph("krea2/krea2_general_edit_v2.safetensors")):
        _submit(graph)
        assert e.posted[-1] == _todays_bytes(graph)


def test_the_system_is_kept_per_address_and_another_address_is_asked_anew(engine):
    endpoint = _module("comfy_endpoint")
    linux = engine("linux")
    _submit(_graph(KREA2_LORA))
    _submit(_graph(KREA2_LORA))
    assert [linux.sent(i)["2"]["inputs"]["lora_name"] for i in (0, 1)] == ["krea2/krea2_general_edit_v2.safetensors"] * 2
    assert linux.asked == 1
    windows = engine("win32")  # the address changes: its own answer, never the one kept for the other address
    _submit(_graph("krea2/krea2_general_edit_v2.safetensors"))
    assert windows.sent()["2"]["inputs"]["lora_name"] == KREA2_LORA and windows.asked == 1
    endpoint.forget()  # what saving the address setting does: every address is asked again
    _submit(_graph("krea2/krea2_general_edit_v2.safetensors"))
    assert windows.asked == 2


def test_an_answer_read_while_the_address_setting_is_saved_is_not_kept(engine):
    e = engine("linux")
    e.on_ask = _module("comfy_endpoint").forget  # saving the address setting while the engine answers
    _submit(_graph(KREA2_LORA))
    _submit(_graph(KREA2_LORA))
    assert e.asked == 2 and e.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"


def test_the_callers_graph_is_never_changed(engine):
    engine("linux")
    graph = _graph(KREA2_LORA, clip="encoders\\clip_l.safetensors", patch="patches\\union.safetensors")
    before = copy.deepcopy(graph)
    _submit(graph)
    assert graph == before


@pytest.mark.parametrize("system", [_SILENT, _GARBLED])
def test_a_failed_system_read_is_not_repeated_by_the_next_submits(engine, system):
    endpoint = _module("comfy_endpoint")
    e = engine(system)
    for _ in range(3):
        _submit(_graph(KREA2_LORA))
    assert e.asked == 1 and e.posted == [_todays_bytes(_graph(KREA2_LORA))] * 3
    endpoint.forget()  # saving the address setting: asked again
    _submit(_graph(KREA2_LORA))
    assert e.asked == 2
    other = engine(system)  # another address is asked anew
    _submit(_graph(KREA2_LORA))
    assert (e.asked, other.asked) == (2, 1)


def test_a_failed_system_read_is_asked_again_after_a_few_seconds(engine, monkeypatch):
    endpoint = _module("comfy_endpoint")
    monkeypatch.setattr(endpoint, "MISS_SECONDS", 0.2, raising=False)
    e = engine(_SILENT)
    _submit(_graph(KREA2_LORA))
    _submit(_graph(KREA2_LORA))
    assert e.asked == 1
    time.sleep(0.3)
    _submit(_graph(KREA2_LORA))
    assert e.asked == 2


@pytest.mark.parametrize("answer", [_STARTING, None, "os2"])  # 200 without a system, without system.os, an unknown one
def test_an_answer_without_a_usable_system_is_kept_only_as_briefly_as_a_failed_read(engine, monkeypatch, answer):
    endpoint = _module("comfy_endpoint")
    monkeypatch.setattr(endpoint, "MISS_SECONDS", 0.2)
    e = engine(answer)
    _submit(_graph(KREA2_LORA))
    _submit(_graph(KREA2_LORA))
    assert e.asked == 1 and e.sent()["2"]["inputs"]["lora_name"] == KREA2_LORA
    e.system = "linux"  # the engine has started and says its system
    time.sleep(0.3)
    _submit(_graph(KREA2_LORA))
    assert e.asked == 2 and e.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"


def test_a_slow_failed_read_never_replaces_the_answer_of_a_later_read(engine):
    """Two submits read at once: the first read hangs and fails after the second one got the system."""
    endpoint = _module("comfy_endpoint")
    e = engine("linux")
    started, release, slow = threading.Event(), threading.Event(), []

    def first_read_hangs_then_fails():
        if started.is_set():
            return None
        started.set()
        release.wait(5)
        return _SILENT
    e.on_ask = first_read_hangs_then_fails
    reader = threading.Thread(target=lambda: slow.append(endpoint.engine_system(e.origin)))
    reader.start()
    assert started.wait(5)
    assert endpoint.engine_system(e.origin) == "linux"  # the later read answers while the first still hangs
    release.set()
    reader.join(5)
    assert slow == ["linux"]  # the slow read takes the later answer instead of keeping its failure
    _submit(_graph(KREA2_LORA))
    assert e.asked == 2 and e.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"


def test_a_switched_off_engine_is_asked_for_its_system_once(engine, monkeypatch):
    """With the engine off a submit waits for the refused prompt only: the refused system read is not repeated."""
    endpoint, client = _module("comfy_endpoint"), _module("comfyui_client")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{probe.getsockname()[1]}"
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", origin)
    reads, opener = [], endpoint._opener.open

    def counted(url, *args, **kwargs):
        reads.append(url)
        return opener(url, *args, **kwargs)
    monkeypatch.setattr(endpoint._opener, "open", counted)
    for _ in range(3):
        with pytest.raises(client.ComfyClientError):
            _submit(_graph(KREA2_LORA))
    assert reads == [origin + "/system_stats"]


def _move_to(other):
    """What saving another address in the settings does while an engine answers: the setting changes, kept answers go."""
    def move() -> None:
        os.environ["FILM_SUITE_COMFY_URL"] = other.origin
        _module("comfy_endpoint").forget()
    return move


def test_a_submit_sends_its_prompt_to_the_engine_whose_system_it_read(engine, monkeypatch):
    linux, windows = engine("linux"), engine("win32")
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", linux.origin)
    linux.on_ask = _move_to(windows)  # the address changes while the system is read
    _submit(_graph(KREA2_LORA))
    assert windows.posted == [] and linux.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"
    _submit(_graph(KREA2_LORA))  # the next submit goes to the new address, with its spelling
    assert windows.sent()["2"]["inputs"]["lora_name"] == KREA2_LORA and len(linux.posted) == 1


def _rife():
    name = "engine_model_paths_test_timeline_export"
    if name not in sys.modules:
        folder = DASHBOARD / "timeline_export"
        spec = importlib.util.spec_from_file_location(name, folder / "__init__.py", submodule_search_locations=[str(folder)])
        package = importlib.util.module_from_spec(spec)
        sys.modules[name] = package
        spec.loader.exec_module(package)
    return importlib.import_module(f"{name}.rife_comfy")


def test_the_rife_export_sends_its_prompt_to_the_engine_whose_system_it_read(engine, monkeypatch, tmp_path):
    rife = _rife()
    windows, linux = engine("win32"), engine("linux")
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", windows.origin)
    windows.on_ask = _move_to(linux)
    monkeypatch.setattr(rife, "MODEL", "frames/rife_v4.26.safetensors")  # a model file in a subfolder
    monkeypatch.setattr(rife, "available", lambda _origin=None: (True, ""))
    monkeypatch.setattr(rife, "subprocess", types.SimpleNamespace(run=lambda *args, **kwargs: None))  # no ffmpeg here
    made = rife.interpolate(Path("ffmpeg"), tmp_path / "in.yuv", (64, 64), 1, 2, tmp_path / "out.yuv", tmp_path, sleep=lambda _s: None)
    assert made == 1 and linux.posted == []
    assert windows.sent()["4"]["inputs"]["model_name"] == "frames\\rife_v4.26.safetensors"


@pytest.mark.parametrize("runner", ["music_gen", "voice"])
def test_the_music_and_voice_clients_send_to_the_engine_whose_system_they_read(engine, monkeypatch, runner):
    """Each music or voice client keeps the address it was made with, for the system read and the prompt alike."""
    linux, windows = engine("linux"), engine("win32")
    monkeypatch.setenv("FILM_SUITE_COMFY_URL", linux.origin)
    module = _by_path(f"engine_model_paths_{runner}_runner_origin", DASHBOARD / runner / "runner.py")
    client = module.ComfyHTTP(client_id="c")
    linux.on_ask = _move_to(windows)
    assert client.submit(_graph(KREA2_LORA)) == "p-1"
    assert windows.posted == [] and linux.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"


def _krea2_info(separator: str, lora: str) -> dict:
    """/object_info of an engine that lists the Krea 2 Edit files with ``separator``, every slot as pinned."""
    info: dict = {}
    for target in ("krea2-general-edit-v2", "krea2-identity-edit-v2"):
        manifest = json.loads((repository_root() / "workflows" / target / "manifest.json").read_text(encoding="utf-8"))
        for slot in manifest["slots"]:
            node = info.setdefault(slot["class_type"], {"input": {"required": {}, "optional": {}}})
            node["input"][slot["schema_group"]][slot["input_name"]] = copy.deepcopy(slot["schema"])
    files = {"CLIPLoader": ("clip_name", ["qwen3vl_4b_fp8_scaled.safetensors"]), "VAELoader": ("vae_name", ["qwen_image_vae.safetensors"]),
             "LoraLoaderModelOnly": ("lora_name", [lora.replace("/", separator)])}
    for class_type, (name, listed) in files.items():
        info.setdefault(class_type, {"input": {"required": {}, "optional": {}}})["input"]["required"][name] = [listed, {}]
    for class_type in ("PrimitiveStringMultiline", "GetImageSize", "EmptySD3LatentImage", "VAEEncode", "VAEDecode",
                       "PreviewAny", "PreviewImage", "LoadImage"):
        info.setdefault(class_type, {"input": {"required": {}, "optional": {}}})
    return info


@pytest.mark.parametrize("target", ["krea2-general-edit-v2", "krea2-identity-edit-v2"])
@pytest.mark.parametrize("separator", ["/", "\\"])
def test_the_pinned_krea2_lora_is_ready_on_an_engine_that_lists_it_with_its_own_separator(target, separator):
    adapter = _module("krea2_edit_workflow_adapter").create_adapter()
    pinned = {"krea2-general-edit-v2": KREA2_LORA, "krea2-identity-edit-v2": "krea2\\krea2_identity_edit_v2.safetensors"}[target]
    request = {"schema": "studio.image-workflow-request/1", "target_id": target, "prompt": "Static check", "controls": {},
               "references": [{"image": "filmsuite-ref-" + "0" * 32 + ".png [temp]", "role": "target"}]}
    assert adapter.compile(request)["13"]["inputs"]["lora_name"] == pinned
    health = adapter.static_health(request, _krea2_info(separator, pinned.replace("\\", "/")))
    assert (health["state"], health["missing_files"], health["schema_mismatches"]) == ("ready_static", [], [])
    # Another file is still missing, named as the graph names it.
    other = adapter.static_health(request, _krea2_info(separator, "krea2/another.safetensors"))
    assert other["state"] == "missing" and other["missing_files"] == [pinned]


@pytest.mark.parametrize("separator", ["/", "\\"])
def test_a_model_file_slot_is_compared_by_path(separator):
    """The slot rule (image_readiness.graph_problems for inputs outside the file inputs, slot_problems of every
    workflow target): ``clip_name1`` written with one separator is the file the engine lists with the other."""
    readiness = _module("image_readiness")
    other = "/" if separator == "\\" else "\\"
    graph = {"3": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": f"encoders{other}clip_l.safetensors", "type": "flux"}}}
    info = {"DualCLIPLoader": {"input": {"required": {"clip_name1": [[f"encoders{separator}clip_l.safetensors"], {}],
                                                      "type": [["flux", "sd3"], {}]}}}}
    assert readiness.graph_problems(graph, info)["schema_problems"] == []
    info["DualCLIPLoader"]["input"]["required"]["clip_name1"] = [[f"encoders{separator}clip_g.safetensors"], {}]
    assert [p["problem"] for p in readiness.graph_problems(graph, info)["schema_problems"]] == ["option_removed"]
    # A choice that is no model file is compared as it is.
    graph = {"5": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": f"exponential{other}etdrk2_2s"}}}
    info = {"KSamplerSelect": {"input": {"required": {"sampler_name": [[f"exponential{separator}etdrk2_2s"], {}]}}}}
    assert [p["problem"] for p in readiness.graph_problems(graph, info)["schema_problems"]] == ["option_removed"]


@pytest.mark.parametrize("runner", ["music_gen", "voice"])
def test_the_music_and_voice_clients_spell_model_files_for_the_engine(engine, runner):
    e = engine("linux")
    module = _by_path(f"engine_model_paths_{runner}_runner", DASHBOARD / runner / "runner.py")
    graph = _graph(KREA2_LORA)
    before = copy.deepcopy(graph)
    assert module.ComfyHTTP(client_id="c").submit(graph) == "p-1"
    assert e.sent()["2"]["inputs"]["lora_name"] == "krea2/krea2_general_edit_v2.safetensors"
    assert e.sent()["4"]["inputs"]["text"] == "a cat" and graph == before


def _spelled(graph: dict, separator: str) -> dict:
    out = copy.deepcopy(graph)
    for node in out.values():
        for key in ("lora_name", "clip_name1", "name"):
            if key in node["inputs"]:
                node["inputs"][key] = node["inputs"][key].replace("\\", separator).replace("/", separator)
    return out


def test_comfyuis_copy_in_the_engine_spelling_is_still_the_jobs_own():
    runtime = _module("image_workflow_runtime").ImageWorkflowRuntime
    compiled = _graph(KREA2_LORA, clip="encoders\\clip_l.safetensors")
    body = {"prompt": compiled, "client_id": "c", "extra_data": {"studio": {"image_producer_job_id": "imgjob_" + "1" * 32}}}
    echoed = [0, "p-1", _spelled(compiled, "/"), {**body["extra_data"], "client_id": "c"}, []]
    assert runtime._owned(echoed, "p-1", body)
    other_text = copy.deepcopy(echoed)
    other_text[2]["4"]["inputs"]["text"] = "a dog"
    other_file = copy.deepcopy(echoed)
    other_file[2]["2"]["inputs"]["lora_name"] = "krea2/another.safetensors"
    other_spelling_of_text = copy.deepcopy(echoed)
    other_spelling_of_text[2]["6"]["inputs"]["filename_prefix"] = "shots/take"
    for foreign in (other_text, other_file, other_spelling_of_text):
        assert not runtime._owned(foreign, "p-1", body)


_BASIS = ({"context_id": "imgctx_" + "2" * 32, "work_id": "imgwork_" + "3" * 32, "basis_kind": "draft", "revision_id": None,
           "draft_generation": 0, "basis_content_sha256": "d" * 64}, {"mode": "current", "owner_token": "tok_abc", "expected_revision": 1})


@pytest.mark.parametrize(("target", "prompt"), [("qwen-image-2.1-create-pe-v3-v2", "a lighthouse"),
                                                ("ideogram4-create-v1", '{"caption": "a lighthouse"}')])
def test_the_effective_prompt_is_read_from_comfyuis_copy_in_the_engine_spelling(target, prompt):
    workflow, run = _module("image_workflow_contract"), _module("image_workflow_run")
    request = {"schema": "studio.image-workflow-request/1", "target_id": target, "prompt": prompt, "controls": {"seed": 3},
               "loras": [{"file": "styles/qwen21-style-e.safetensors", "strength": 0.9}]}
    snapshot = workflow.build_snapshot(request, [], *_BASIS)
    adapter = workflow.compiler(target)
    graph = run.compile_request(adapter, snapshot["effective_input"]["workflow"])
    body = {"prompt": graph, "client_id": "c", "extra_data": {"studio": {"target_id": target}}}
    node = adapter.load_assets(target)[0]["outputs"]["effective_prompt"]["node_id"]
    for separator in ("/", "\\"):
        entry = {"prompt": [0, "p-1", _spelled(graph, separator), dict(body["extra_data"])], "outputs": {node: {"text": ["what ran"]}}}
        assert adapter.effective_prompt(entry, body) == "what ran"


def test_a_stored_krea2_edit_job_still_opens_and_a_new_one_has_devs_bytes(engine):
    contract, image_contract = _module("image_edit_contract"), _module("image_contract")
    edit = {"schema": contract.SNAPSHOT_EDIT_SCHEMA, "edit_id": "imgedit_" + "1" * 32, "operation": "replace", "prompt": "a red cargo ship",
            "negative": "", "target": "", "instruction_mode": "template", "prompt_enhancer": True, "color_match": False,
            "context_factor": 1.2, "references": [], "variants": 2, "variant_index": 0, "source_sha256": "a" * 64,
            "source_size": [1024, 1024], "mask_sha256": "b" * 64, "mask_bbox": [400, 400, 560, 560], "crop_box": [256, 256, 512, 512],
            "work_size": contract.work_size(512, 512), "crop_sha256": "c" * 64, "image": contract.upload_name("c" * 64),
            "latent_mask": dict(contract.LATENT_MASK_SPECS["replace"])}
    snapshot = contract.build_edit_snapshot(edit, contract.KREA_REPLACE_TARGET_ID, *_BASIS, 4321)
    stored = image_contract.canonical_bytes(snapshot)
    assert hashlib.sha256(stored).hexdigest() == DEV_EDIT_SNAPSHOT  # a new job: the bytes dev writes
    assert contract.EDIT_TARGETS[contract.KREA_REPLACE_TARGET_ID]["files"]["lora"] == KREA2_LORA
    adapter_type = _module("krea2_edit_adapter").Krea2EditAdapter
    compiled = adapter_type(object()).compile_graph(copy.deepcopy(snapshot))
    assert hashlib.sha256(image_contract.canonical_bytes(compiled)).hexdigest() == DEV_EDIT_GRAPH
    for system, lora in (("linux", "krea2/krea2_general_edit_v2.safetensors"), ("win32", KREA2_LORA)):
        e = engine(system)
        outcome = asyncio.run(adapter_type(_module("comfyui_client").ComfyUIClient()).submit(
            image_producer_job_id="imgjob_" + "4" * 32, request_snapshot=json.loads(stored), client_request_id="req-1",
            request_snapshot_sha256=hashlib.sha256(stored).hexdigest()))
        assert (outcome.kind, outcome.provider_prompt_id) == ("accepted", "p-1")
        sent = e.sent()
        assert sent["13"]["inputs"]["lora_name"] == lora
        assert sent == (compiled if system == "win32" else {**compiled, "13": {**compiled["13"], "inputs": {**compiled["13"]["inputs"], "lora_name": lora}}})
        # The stored job is read like any older one: same bytes, no snapshot mismatch.
        assert image_contract.validate_snapshot(json.loads(stored)) == stored
    assert image_contract.canonical_bytes(snapshot) == stored


def test_a_stored_workflow_job_with_a_lora_in_a_folder_still_opens_and_a_new_one_has_devs_bytes():
    workflow, image_contract = _module("image_workflow_contract"), _module("image_contract")
    request = {"schema": "studio.image-workflow-request/1", "target_id": "qwen-image-2.1-create-pe-v3-v2", "prompt": "a lighthouse",
               "controls": {"seed": 3}, "loras": [{"file": "styles/qwen21-style-e.safetensors", "strength": 0.9}]}
    snapshot = workflow.build_snapshot(request, [], *_BASIS)
    stored = image_contract.canonical_bytes(snapshot)
    assert hashlib.sha256(stored).hexdigest() == DEV_WORKFLOW_SNAPSHOT
    assert image_contract.validate_snapshot(json.loads(stored)) == stored
