"""Private overlay of the local installer: files kept outside the public source go over the installed tree."""
from __future__ import annotations

import json
import os
import unittest
from pathlib import Path
from unittest import mock

from tests.backend import test_install_local as base

CATALOG = "dashboard/music_core/private-catalog.v1.json"
THUMB = "dashboard/music_core/thumbs/char/a.jpg"


class InstallOverlayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.installer = base._load_installer()

    def setUp(self) -> None:
        base.InstallLocalTests.setUp(self)  # the same fixture repository and Hermes home
        self.public_catalog = self.music_core_src / "private-catalog.v1.json"
        self.public_catalog.write_text('{"options": []}\n', encoding="utf-8")
        baseline = json.loads(self.baseline_path.read_text(encoding="utf-8"))
        baseline["packages"]["music_core"]["files"]["private-catalog.v1.json"] = self.installer._sha256(self.public_catalog)
        self.baseline_path.write_text(json.dumps(baseline), encoding="utf-8")
        self.overlay = self.base / "private" / "overlay"
        (self.overlay / "dashboard" / "music_core" / "thumbs" / "char").mkdir(parents=True)
        (self.overlay / CATALOG).write_bytes(b'{"options": ["private preset"]}\r\n')
        (self.overlay / THUMB).write_bytes(b"\xff\xd8\xff private thumbnail")
        self.plugin = self.hermes / "plugins" / "film-suite"
        self.environ = mock.patch.dict(os.environ, {}, clear=False)
        self.environ.start()
        os.environ.pop(self.installer.OVERLAY_ENV, None)

    def tearDown(self) -> None:
        self.environ.stop()
        self.tempdir.cleanup()

    def install(self, **kwargs):
        with mock.patch.object(self.installer, "_git_dirty", return_value=False), \
                mock.patch.object(self.installer, "_git_head", return_value="overlay-test"):
            return self.installer.install_local(repository_root=self.repo, hermes_home=self.hermes, **kwargs)

    def manifest(self) -> dict:
        return json.loads((self.plugin / "install-manifest.json").read_text(encoding="utf-8"))

    def test_without_overlay_the_public_files_are_installed(self) -> None:
        self.install()
        self.assertEqual((self.plugin / CATALOG).read_bytes(), self.public_catalog.read_bytes())
        self.assertFalse((self.plugin / THUMB).exists())
        self.assertFalse([k for k in self.manifest()["files"] if k.startswith("overlay:")])

    def test_overlay_files_are_installed_byte_equal_and_recorded(self) -> None:
        self.install(overlay=self.overlay)
        for relative in (CATALOG, THUMB):
            self.assertEqual((self.plugin / relative).read_bytes(), (self.overlay / relative).read_bytes())
            self.assertEqual(self.manifest()["files"]["overlay:" + relative], self.installer._sha256(self.overlay / relative))

    def test_overlay_from_environment_and_listed_by_dry_run(self) -> None:
        os.environ[self.installer.OVERLAY_ENV] = str(self.overlay)
        result = self.install(dry_run=True)
        labels = {surface["label"] for surface in result["surfaces"]}
        self.assertTrue({"overlay:" + CATALOG, "overlay:" + THUMB} <= labels)
        self.assertFalse((self.plugin / THUMB).exists(), "a dry run writes nothing")
        self.install()
        self.assertEqual((self.plugin / THUMB).read_bytes(), (self.overlay / THUMB).read_bytes())

    def test_reinstall_with_overlay_is_not_drift_and_without_it_restores_public(self) -> None:
        self.install(overlay=self.overlay)
        self.install(overlay=self.overlay)
        self.assertEqual((self.plugin / CATALOG).read_bytes(), (self.overlay / CATALOG).read_bytes())
        self.install()
        self.assertEqual((self.plugin / CATALOG).read_bytes(), self.public_catalog.read_bytes())
        self.assertFalse((self.plugin / THUMB).exists(), "an overlay file the next install drops is removed")
        self.assertFalse([k for k in self.manifest()["files"] if k.startswith("overlay:")])

    def test_rollback_restores_overlay_and_extra_workflow_manifest(self) -> None:
        workflow = self.repo / "workflows" / "private-workflow"
        workflow.mkdir()
        (workflow / "manifest.json").write_text('{"private": true}', encoding="utf-8")
        baseline = json.loads(self.baseline_path.read_text(encoding="utf-8"))
        baseline["workflows"]["private"] = {
            "repository_path": "workflows/private-workflow/manifest.json",
            "sha256": self.installer._sha256(workflow / "manifest.json"),
        }
        self.baseline_path.write_text(json.dumps(baseline), encoding="utf-8")
        self.install(overlay=self.overlay)
        before = self.manifest()
        del baseline["workflows"]["private"]
        self.baseline_path.write_text(json.dumps(baseline), encoding="utf-8")
        self.install()
        self.installer.rollback_local(repository_root=self.repo, hermes_home=self.hermes)
        restored = self.manifest()
        self.assertEqual(restored["files"], before["files"])
        self.assertEqual(restored["packages"], before["packages"])
        self.install()

    def test_rollback_restores_the_install_before_the_overlay(self) -> None:
        self.install()
        self.install(overlay=self.overlay)
        self.installer.rollback_local(repository_root=self.repo, hermes_home=self.hermes)
        self.assertEqual((self.plugin / CATALOG).read_bytes(), self.public_catalog.read_bytes())

    def test_overlay_path_outside_the_plugin_packages_is_refused(self) -> None:
        for bad in ("config.yaml", "plugin_api.py", "dashboard/plugin_api.py", "dashboard/not_a_package/x.json"):
            with self.subTest(bad=bad):
                overlay = self.base / ("bad-" + bad.replace("/", "_"))
                (overlay / bad).parent.mkdir(parents=True, exist_ok=True)
                (overlay / bad).write_text("x", encoding="utf-8")
                with self.assertRaisesRegex(self.installer.InstallError, "outside the plugin"):
                    self.install(overlay=overlay)
                self.assertFalse((self.plugin / "dashboard" / "music_core" / "__init__.py").exists())

    def test_missing_overlay_folder_is_refused(self) -> None:
        with self.assertRaisesRegex(self.installer.InstallError, "overlay is not a regular directory"):
            self.install(overlay=self.base / "missing", dry_run=True)

    def test_installer_names_no_default_overlay_folder(self) -> None:
        source = (Path(self.installer.__file__)).read_text(encoding="utf-8")
        self.assertNotIn("continuo-" + "private", source)
        self.assertNotIn("Users/", source)


if __name__ == "__main__":
    unittest.main()
