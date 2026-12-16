"""A missing node class names the node package that brings it, with its source and commit (issue #50).

Before, a ComfyUI without Krea 2 Edit's nodes answered "ComfyUI 0.45.1 has no node Krea2EditGroundedEncode,
Krea2EditModelPatch" and a voice target "Node OmniVoiceVoiceDesignTTS is not installed": the person did not learn which
package brings them or where it goes. workflows/model-sources.json now names, per node package, the classes it brings
to its workflow (read in the package's NODE_CLASS_MAPPINGS at the pinned commit), Krea 2 Edit and the box edit name
their packages, and every sentence that names a missing class of a pinned workflow (Image readiness, Voice, Music,
Audio stems and effects) ends with the package, its source and commit, and where ComfyUI loads it from. A class no
package on record brings, and a ComfyUI core class, keep the sentence as it was.

Everything but ImageNodeTests reads files only (the standalone modules are loaded by path); ImageNodeTests loads the
plugin with a stand-in engine (object_info only).
"""
from __future__ import annotations

import asyncio
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.backend.helpers import repository_root

ROOT = repository_root()
WORKFLOWS = ROOT / "workflows"
DASHBOARD = ROOT / "backend" / "film-suite" / "dashboard"
KREA2_EDIT = ("krea2-general-edit-v2", "krea2-identity-edit-v2", "krea2-edit-kroma-v1", "krea2-edit-turbo-v1")
KREA_REPO = "https://github.com/lbouaraba/comfyui-krea2edit"
LOADS = "; ComfyUI loads node packages from the custom_nodes folder on the computer it runs on, only when it starts"
KREA_TEXT = f": the node package comfyui-krea2edit ({KREA_REPO}, commit 13ef60f) brings them" + LOADS
OMNI_TEXT = (": the node package ComfyUI-OmniVoice-TTS (https://github.com/Saganaki22/ComfyUI-OmniVoice-TTS, commit 3fe8e42) "
             "brings it" + LOADS)
VST_TEXT = ": the node package comfyui-vst-chain (https://github.com/awknode/comfyui-vst-chain, commit d646fed) brings it" + LOADS
# A package pinned in the repository at a commit that is not on GitHub names no classes: no package is named for them.
UNVERIFIED = {"https://github.com/PedroMarinhoDev/ComfyUI-Drama3"}
PLAIN_GITHUB = r"\Ahttps://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\Z"
# A list nested this deep makes json.loads raise RecursionError, which is no OSError or ValueError.
TOO_DEEP = "[" * 100_000 + "]" * 100_000


def _sources() -> dict:
    return json.loads((WORKFLOWS / "model-sources.json").read_text(encoding="utf-8"))


def _graph_classes(workflow_id: str) -> set[str]:
    """Every class_type of the workflow's pinned graphs (the manifest is not a graph)."""
    found: set[str] = set()
    for path in sorted((WORKFLOWS / workflow_id).glob("*.json")):
        if path.name == "manifest.json":
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        nodes = data.values() if isinstance(data, dict) else ()
        found |= {node["class_type"] for node in nodes if isinstance(node, dict) and isinstance(node.get("class_type"), str)}
    return found


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _fixture_sources(folder: str, packages: list[dict]) -> Path:
    path = Path(folder) / "model-sources.json"
    path.write_text(json.dumps({"workflows": {"wf-v1": {"models": [], "node_packages": packages}}}), encoding="utf-8")
    return path


def _package(repo: str, classes: list[str], commit: str = "c" * 40) -> dict:
    return {"repo": repo, "commit": commit, "classes": classes}


class NodePackageDataTests(unittest.TestCase):
    def test_krea2_edit_and_the_box_edit_name_their_packages(self) -> None:
        workflows = _sources()["workflows"]
        for workflow_id in KREA2_EDIT:
            self.assertEqual(workflows[workflow_id]["node_packages"], [
                {"repo": KREA_REPO, "commit": "13ef60f20828949becada815d3cbc371eb5ccaab",
                 "classes": ["Krea2EditGroundedEncode", "Krea2EditModelPatch"]}], workflow_id)
        self.assertEqual(workflows["flux3-klein-box-edit-v1"]["node_packages"], [
            {"repo": "https://github.com/Nekodificador/ComfyUI-NKD-Klein-Tools", "commit": "a9cc507b097dcff8891a594c4eac2d54dd6ccc1a",
             "classes": ["NKDKleinPostsampling", "NKDKleinPresampling"]}])

    def test_every_pinned_package_names_classes_of_its_own_graph(self) -> None:
        seen = 0
        for workflow_id, workflow in _sources()["workflows"].items():
            graph = _graph_classes(workflow_id)
            for package in workflow.get("node_packages", []):
                pinned = len(package.get("commit") or "") == 40 and (package.get("repo") or "").startswith("https://github.com/")
                if not pinned or package["repo"] in UNVERIFIED:
                    self.assertNotIn("classes", package, (workflow_id, package))
                    continue
                seen += 1
                classes = package["classes"]
                self.assertTrue(classes and classes == sorted(set(classes)), (workflow_id, package["repo"]))
                self.assertLessEqual(set(classes), graph, (workflow_id, package["repo"]))
        self.assertGreaterEqual(seen, 21)

    def test_no_class_is_on_record_under_two_packages_and_every_address_is_plain(self) -> None:
        packages_of: dict[str, set[tuple[str, str]]] = {}
        for workflow_id, workflow in _sources()["workflows"].items():
            for package in workflow.get("node_packages", []):
                if "classes" not in package:
                    continue
                self.assertRegex(package["repo"], PLAIN_GITHUB, (workflow_id, package["repo"]))
                for name in package["classes"]:
                    packages_of.setdefault(name, set()).add((package["repo"].lower(), package["commit"]))
        self.assertEqual({name: found for name, found in packages_of.items() if len(found) > 1}, {})


class ReasonTests(unittest.TestCase):
    """The one rule (generation/node_packages.py) every page's sentence ends with."""

    def setUp(self) -> None:
        self.node_packages = _load("node_packages_under_test", DASHBOARD / "generation" / "node_packages.py")

    def test_the_package_on_record_follows_the_missing_classes(self) -> None:
        reason = self.node_packages.missing_node_reason
        self.assertEqual(reason(["Krea2EditGroundedEncode", "Krea2EditModelPatch"]), KREA_TEXT)
        self.assertEqual(reason(["OmniVoiceVoiceDesignTTS"]), OMNI_TEXT)
        # Only some of the missing classes come with a package: it names the ones it brings.
        self.assertEqual(reason(["ResolutionSelector", "Krea2EditModelPatch"]),
                         f": the node package comfyui-krea2edit ({KREA_REPO}, commit 13ef60f) brings Krea2EditModelPatch" + LOADS)
        self.assertEqual(reason(["H3LoadMCtx", "H3V2VInit"]),
                         ": the node package comfyui-obvpm-timeline (https://github.com/chanon/comfyui-obvpm-timeline, commit 03a4b83) "
                         "brings H3LoadMCtx; the node package ComfyUI-MAINodes (https://github.com/matlowai/ComfyUI-MAINodes, "
                         "commit f4868b4) brings H3V2VInit" + LOADS)

    def test_no_package_is_guessed(self) -> None:
        reason = self.node_packages.missing_node_reason
        # Unknown, a ComfyUI core node a newer ComfyUI has, a package whose pinned commit is not on GitHub.
        for missing in (["NoSuchNodeAnywhere"], ["ResolutionSelector"], ["SeedVR2Preprocess"], ["Drama3EncodeVoice"], []):
            self.assertEqual(reason(missing), "", missing)
        with tempfile.TemporaryDirectory() as folder:
            path = _fixture_sources(folder, [
                _package("https://github.com/comfyanonymous/ComfyUI", ["CoreNode"]),
                _package("https://github.com/o/short-commit", ["ShortNode"], commit="c" * 7),
                {"repo": "https://github.com/o/no-classes", "commit": "c" * 40},
                _package("https://gitlab.example/o/elsewhere", ["ElsewhereNode"]),
                _package("https://github.com/o/nodes", ["PackNode"])])
            self.assertEqual(reason(["CoreNode", "ShortNode", "ElsewhereNode"], path), "")
            self.assertEqual(reason(["PackNode"], path), ": the node package nodes (https://github.com/o/nodes, commit ccccccc) brings it" + LOADS)

    def test_the_no_instruction_gate_reads_the_sentence_and_finds_a_fact(self) -> None:
        from tests.backend import test_no_instruction_texts as gate  # noqa: PLC0415

        texts = [text for rel, _line, text in gate.collect() if rel == "dashboard/generation/node_packages.py"]
        self.assertTrue(any("custom_nodes" in text for text in texts), texts)
        self.assertEqual([text for text in texts if gate.judge(text)], [])


class BoundsTests(unittest.TestCase):
    """What the rule never does: take a page's health down with an unreadable list, name ComfyUI itself, name an address
    that is not a plain GitHub repository, choose between two packages for one class, or grow without limit."""

    def setUp(self) -> None:
        self.node_packages = _load("node_packages_bounds_under_test", DASHBOARD / "generation" / "node_packages.py")

    def test_an_unreadable_or_missing_list_names_no_package(self) -> None:
        reason = self.node_packages.missing_node_reason
        with tempfile.TemporaryDirectory() as folder:
            for name, content in (("too-deep", TOO_DEEP.encode()), ("not-json", b"{not json"), ("not-utf8", b"\xff\xfe\x00"),
                                  ("a-list", b"[]"), ("workflows-a-list", b'{"workflows": []}'), ("workflow-a-list", b'{"workflows": {"w": []}}')):
                path = Path(folder) / f"{name}.json"
                path.write_bytes(content)
                self.assertEqual(self.node_packages.packages_by_class(path), {}, name)
                self.assertEqual(reason(["PackNode"], path), "", name)
            self.assertEqual(reason(["PackNode"], Path(folder) / "absent.json"), "")

    def test_comfyui_itself_is_never_named_under_either_owner_or_spelling(self) -> None:
        reason = self.node_packages.missing_node_reason
        for repo in ("https://github.com/comfyanonymous/ComfyUI", "https://github.com/Comfy-Org/ComfyUI", "https://github.com/comfy-org/comfyui",
                     "https://github.com/COMFYANONYMOUS/COMFYUI", "https://github.com/Comfy-Org/ComfyUI.git", "https://github.com/comfyanonymous/ComfyUI.GIT",
                     "https://github.com/Comfy-Org/ComfyUI/"):
            with tempfile.TemporaryDirectory() as folder:
                path = _fixture_sources(folder, [_package(repo, ["CoreNode"]), _package("https://github.com/o/nodes", ["PackNode"])])
                self.assertEqual(reason(["CoreNode"], path), "", repo)
                self.assertEqual(reason(["PackNode"], path), ": the node package nodes (https://github.com/o/nodes, commit ccccccc) brings it" + LOADS)

    def test_only_a_plain_github_repository_address_is_named(self) -> None:
        reason = self.node_packages.missing_node_reason
        for repo in ("https://github.com/o/nodes\n", "https://github.com/o/nodes?tab=readme", "https://github.com/o/nodes#readme",
                     "https://github.com/o/nodes/tree/main", "https://github.com/o/nodes/", "https://github.com/o", "https://github.com/o/no des",
                     "http://github.com/o/nodes", "https://github.com.example/o/nodes", " https://github.com/o/nodes", "https://github.com/o/nödes"):
            with tempfile.TemporaryDirectory() as folder:
                self.assertEqual(reason(["PackNode"], _fixture_sources(folder, [_package(repo, ["PackNode"])])), "", repr(repo))
        with tempfile.TemporaryDirectory() as folder:
            path = _fixture_sources(folder, [_package("https://github.com/o.x/nodes_2-b.js", ["PackNode"])])
            self.assertEqual(reason(["PackNode"], path),
                             ": the node package nodes_2-b.js (https://github.com/o.x/nodes_2-b.js, commit ccccccc) brings it" + LOADS)

    def test_a_class_on_record_under_two_packages_names_neither(self) -> None:
        reason = self.node_packages.missing_node_reason
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "model-sources.json"
            path.write_text(json.dumps({"workflows": {
                "wf-a": {"node_packages": [_package("https://github.com/o/first", ["Shared", "OnlyFirst"])]},
                "wf-b": {"node_packages": [_package("https://github.com/o/second", ["Shared"])]},
                "wf-c": {"node_packages": [_package("https://github.com/o/first", ["Pinned"]), _package("https://github.com/o/first", ["Pinned"], commit="d" * 40)]},
                "wf-d": {"node_packages": [_package("https://github.com/O/First", ["OnlyFirst"])]}}}), encoding="utf-8")
            self.assertEqual(reason(["Shared"], path), "")
            self.assertEqual(reason(["Pinned"], path), "")  # the same package at two commits: which one is not known
            # The same package and commit in two workflows (the address in another case) is one package.
            self.assertEqual(reason(["OnlyFirst"], path), ": the node package first (https://github.com/o/first, commit ccccccc) brings it" + LOADS)

    def test_the_sentence_is_bounded_and_counts_what_it_does_not_name(self) -> None:
        reason = self.node_packages.missing_node_reason

        def sources(folder: str, sizes: list[int]) -> tuple[Path, list[str]]:
            packages = [_package(f"https://github.com/o/pack{i}", [f"Pack{i}Node{j}" for j in range(size)]) for i, size in enumerate(sizes)]
            return _fixture_sources(folder, packages), [name for package in packages for name in package["classes"]]

        with tempfile.TemporaryDirectory() as folder:
            path, missing = sources(folder, [5, 1, 2, 1])
            self.assertEqual(reason(["CoreNode", *missing], path),
                             ": the node package pack0 (https://github.com/o/pack0, commit ccccccc) brings Pack0Node0, Pack0Node1, Pack0Node2 and 2 more; "
                             "the node package pack1 (https://github.com/o/pack1, commit ccccccc) brings Pack1Node0; "
                             "2 more node packages bring the other 3 nodes" + LOADS)
        with tempfile.TemporaryDirectory() as folder:
            path, missing = sources(folder, [40] * 30)
            self.assertEqual(reason(missing, path),
                             ": the node package pack0 (https://github.com/o/pack0, commit ccccccc) brings Pack0Node0, Pack0Node1, Pack0Node2 and 37 more; "
                             "the node package pack1 (https://github.com/o/pack1, commit ccccccc) brings Pack1Node0, Pack1Node1, Pack1Node2 and 37 more; "
                             "28 more node packages bring the other 1120 nodes" + LOADS)
        with tempfile.TemporaryDirectory() as folder:
            path, missing = sources(folder, [3, 2, 1])
            self.assertEqual(reason(missing, path),
                             ": the node package pack0 (https://github.com/o/pack0, commit ccccccc) brings Pack0Node0, Pack0Node1, Pack0Node2; "
                             "the node package pack1 (https://github.com/o/pack1, commit ccccccc) brings Pack1Node0, Pack1Node1; "
                             "1 more node package brings the other node" + LOADS)
            path, missing = sources(folder, [9])
            self.assertEqual(reason(missing, path), ": the node package pack0 (https://github.com/o/pack0, commit ccccccc) brings them" + LOADS)


class PageTests(unittest.TestCase):
    """Voice, Music, Audio stems and Audio effects: the sentence that names a missing class ends with its package."""

    def test_an_unreadable_or_missing_list_keeps_every_page_sentence(self) -> None:
        voice = _load("voice_targets_unreadable", DASHBOARD / "voice" / "targets.py")
        music = _load("music_targets_unreadable", DASHBOARD / "music_gen" / "targets.py")
        stems = _load("audio_stems_unreadable", DASHBOARD / "generation" / "audio_stems.py")
        effects = _load("audio_effects_unreadable", DASHBOARD / "generation" / "audio_effects.py")
        music_manifest = music.load_target("sa3-small-music-v1")["manifest"]
        music_info = {name: {"input": {"required": {}, "optional": {}}} for name in music_manifest["graphs"]["main"]["required_classes"]}
        music_info.pop("AudioAdjustVolume")
        with tempfile.TemporaryDirectory() as folder:
            too_deep = Path(folder) / "model-sources.json"
            too_deep.write_text(TOO_DEEP, encoding="utf-8")
            for path in (too_deep, Path(folder) / "absent.json"):
                with mock.patch.object(voice._node_packages, "SOURCES", path), mock.patch.object(music._node_packages, "SOURCES", path), \
                        mock.patch.object(stems._node_packages, "SOURCES", path), mock.patch.object(effects._node_packages, "SOURCES", path):
                    self.assertIn("Node OmniVoiceVoiceDesignTTS is not installed",
                                  voice.health(voice.load_target("omnivoice-design-v1")["manifest"], {}, {})["reasons"], path.name)
                    self.assertIn("Node AudioAdjustVolume is not installed", music.health(music_manifest, music_info, {})["reasons"], path.name)
                    self.assertEqual(stems.health("four", {"LoadAudio": {}, "SaveAudio": {}}, {})["reasons"],
                                     ["AudioSeparation is not installed in ComfyUI"], path.name)
                    answer = effects.readiness(reachable=True, object_info={"LoadAudio": {}, "SaveAudio": {}}, pack_health=None, chains=None)
                    self.assertEqual(answer["reason"], "The VST chain node pack is not installed in ComfyUI (VSTChain missing)", path.name)

    def test_voice(self) -> None:
        targets = _load("voice_targets_under_test", DASHBOARD / "voice" / "targets.py")
        reasons = targets.health(targets.load_target("omnivoice-design-v1")["manifest"], {}, {})["reasons"]
        self.assertIn("Node OmniVoiceVoiceDesignTTS is not installed" + OMNI_TEXT, reasons)
        drama = targets.health(targets.load_target("drama3-clone-v1")["manifest"], {}, {})["reasons"]
        self.assertIn("Node Drama3EncodeVoice is not installed", drama)

    def test_music(self) -> None:
        targets = _load("music_targets_under_test", DASHBOARD / "music_gen" / "targets.py")
        manifest = targets.load_target("sa3-small-music-v1")["manifest"]
        info = {name: {"input": {"required": {}, "optional": {}}} for name in manifest["graphs"]["main"]["required_classes"]}
        info.pop("AudioAdjustVolume")
        self.assertIn("Node AudioAdjustVolume is not installed", targets.health(manifest, info, {})["reasons"])
        with tempfile.TemporaryDirectory() as folder:
            path = _fixture_sources(folder, [_package("https://github.com/o/nodes", ["AudioAdjustVolume"])])
            with mock.patch.object(targets._node_packages, "SOURCES", path):
                reasons = targets.health(manifest, info, {})["reasons"]
        self.assertIn("Node AudioAdjustVolume is not installed: the node package nodes (https://github.com/o/nodes, commit "
                      "ccccccc) brings it" + LOADS, reasons)

    def test_audio_stems(self) -> None:
        stems = _load("audio_stems_under_test", DASHBOARD / "generation" / "audio_stems.py")
        info = {"LoadAudio": {}, "SaveAudio": {}}
        self.assertEqual(stems.health("four", info, {})["reasons"], ["AudioSeparation is not installed in ComfyUI"])
        with tempfile.TemporaryDirectory() as folder:
            path = _fixture_sources(folder, [_package("https://github.com/o/separation", ["AudioSeparation"])])
            with mock.patch.object(stems._node_packages, "SOURCES", path):
                reasons = stems.health("four", info, {})["reasons"]
        self.assertEqual(reasons, ["AudioSeparation is not installed in ComfyUI: the node package separation "
                                   "(https://github.com/o/separation, commit ccccccc) brings it" + LOADS])

    def test_audio_effects(self) -> None:
        effects = _load("audio_effects_under_test", DASHBOARD / "generation" / "audio_effects.py")
        answer = effects.readiness(reachable=True, object_info={"LoadAudio": {}, "SaveAudio": {}}, pack_health=None, chains=None)
        self.assertEqual(answer["reason"], "The VST chain node pack is not installed in ComfyUI (VSTChain missing)" + VST_TEXT)


class ImageNodeTests(unittest.TestCase):
    """Krea 2 General Edit on an engine without the Krea 2 Edit nodes: the readiness reason the picker, health and
    submit show (generation/image_readiness.py)."""

    def test_the_image_reason_names_the_package(self) -> None:
        from tests.backend.helpers import load_repository_plugin_api  # noqa: PLC0415

        readiness = load_repository_plugin_api()._image_readiness_module()
        readiness._CACHE.clear()

        class Engine:
            async def system_stats(self):
                return {"system": {"comfyui_version": "0.45.1"}}

            async def object_info(self, class_type):
                return {} if class_type.startswith("Krea2Edit") else {class_type: {"input": {"required": {}}, "output": []}}

        answer = asyncio.run(readiness.image_target_readiness("krea2-general-edit-v2", client=Engine()))
        self.assertEqual(answer["missing_classes"], ["Krea2EditGroundedEncode", "Krea2EditModelPatch"])
        self.assertTrue(answer["reason"].startswith("ComfyUI 0.45.1 has no node Krea2EditGroundedEncode, Krea2EditModelPatch"
                                                    + KREA_TEXT), answer["reason"])
        readiness._CACHE.clear()
        # An unreadable list keeps the sentence as it was and the answer standing.
        with tempfile.TemporaryDirectory() as folder:
            too_deep = Path(folder) / "model-sources.json"
            too_deep.write_text(TOO_DEEP, encoding="utf-8")
            with mock.patch.object(readiness.node_packages, "SOURCES", too_deep):
                answer = asyncio.run(readiness.image_target_readiness("krea2-general-edit-v2", client=Engine()))
        self.assertIn("ComfyUI 0.45.1 has no node Krea2EditGroundedEncode, Krea2EditModelPatch", answer["reason"])
        self.assertNotIn("node package", answer["reason"])
        readiness._CACHE.clear()


if __name__ == "__main__":
    unittest.main()
