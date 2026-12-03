import json
import tempfile
import unittest
import zipfile
from argparse import Namespace
from pathlib import Path

from tools import zpk_tool


class ZpkCatalogPlatformTest(unittest.TestCase):
    def test_index_lists_only_the_platform_binary_present_in_package(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            packages = root / "packages"
            packages.mkdir()
            output = root / "index.json"
            self._write_package(packages / "desktop.zpk", {"jvm": "provider.jar"}, ("provider.jar",))
            self._write_package(packages / "android.zpk", {"android": "provider.dex"}, ("provider.dex",))

            result = zpk_tool.cmd_index(self._index_args(packages, output))

            self.assertEqual(0, result)
            catalog = json.loads(output.read_text(encoding="utf-8"))
            by_id = {provider["id"]: provider for provider in catalog["providers"]}
            self.assertIn("desktopArtifact", by_id["desktop"])
            self.assertNotIn("androidArtifact", by_id["desktop"])
            self.assertIn("androidArtifact", by_id["android"])
            self.assertNotIn("desktopArtifact", by_id["android"])

    def test_index_advertises_both_targets_for_a_dual_artifact_package(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            packages = root / "packages"
            packages.mkdir()
            output = root / "index.json"
            self._write_package(
                packages / "dual.zpk",
                {"jvm": "provider.jar", "android": "provider.dex"},
                ("provider.jar", "provider.dex"),
            )

            self.assertEqual(0, zpk_tool.cmd_index(self._index_args(packages, output)))
            provider = json.loads(output.read_text(encoding="utf-8"))["providers"][0]
            self.assertEqual(provider["androidArtifact"], provider["desktopArtifact"])

    def test_index_includes_author_and_supported_modes(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            packages = root / "packages"
            packages.mkdir()
            output = root / "index.json"
            manifest = {
                "id": "sample",
                "name": "Sample Provider",
                "version": "1.0.0",
                "author": "Sample Author",
                "supportedModes": ["API", "SCRAPING"],
                "capabilities": ["CATALOG"],
                "entrypoint": "index.js",
                "packageFormat": "zpk",
                "pros": ["Fast"],
                "cons": ["Limited"],
                "highlights": ["Dual-mode"],
                "isNsfw": True,
            }
            pkg_path = packages / "sample.zpk"
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")

            self.assertEqual(0, zpk_tool.cmd_index(self._index_args(packages, output)))
            catalog = json.loads(output.read_text(encoding="utf-8"))
            entry = catalog["providers"][0]
            self.assertEqual(entry["author"], "Sample Author")
            self.assertEqual(entry["supportedModes"], ["API", "SCRAPING"])
            self.assertEqual(entry["pros"], ["Fast"])
            self.assertEqual(entry["cons"], ["Limited"])
            self.assertEqual(entry["highlights"], ["Dual-mode"])
            self.assertTrue(entry["isNsfw"])

    def test_index_skips_package_with_missing_declared_binary(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            packages = root / "packages"
            packages.mkdir()
            output = root / "index.json"
            self._write_package(
                packages / "broken.zpk",
                {"jvm": "missing.jar", "android": "provider.dex"},
                ("provider.jar",),
            )

            self.assertEqual(0, zpk_tool.cmd_index(self._index_args(packages, output)))
            catalog = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual([], catalog["providers"])

    def test_index_advertises_both_targets_for_portable_v2_package(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            packages = root / "packages"
            packages.mkdir()
            output = root / "index.json"
            manifest = {
                "id": "portable_pilot",
                "name": "Portable Pilot",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
                "entry": {"js": "index.js"},
                "capabilities": ["CATALOG"],
            }
            pkg_path = packages / "portable.zpk"
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")

            self.assertEqual(0, zpk_tool.cmd_index(self._index_args(packages, output)))
            catalog = json.loads(output.read_text(encoding="utf-8"))
            provider = catalog["providers"][0]
            self.assertEqual("portable_pilot", provider["id"])
            self.assertIn("desktopArtifact", provider)
            self.assertIn("androidArtifact", provider)
            self.assertEqual(provider["desktopArtifact"], provider["androidArtifact"])

    def test_verify_portable_v2_package(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            pkg_path = Path(temp_dir) / "valid_v2.zpk"
            manifest = {
                "id": "valid_v2",
                "name": "Valid V2",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
            }
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")

            res = zpk_tool.cmd_verify(Namespace(package=str(pkg_path)))
            self.assertEqual(0, res)

    def test_verify_rejects_portable_v2_with_binary(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            pkg_path = Path(temp_dir) / "invalid_v2.zpk"
            manifest = {
                "id": "invalid_v2",
                "name": "Invalid V2",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
            }
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")
                archive.writestr("forbidden.dex", b"dexcode")

            res = zpk_tool.cmd_verify(Namespace(package=str(pkg_path)))
            self.assertEqual(1, res)

    def test_provider_artifact_platforms_rejects_index_js_in_legacy_package_without_v2_declaration(self):
        manifest = {"id": "legacy_missing", "entry": {"jvm": "missing.jar"}}
        archive_names = ["manifest.json", "index.js"]
        platforms = zpk_tool.provider_artifact_platforms(manifest, archive_names)
        self.assertEqual(set(), platforms)

    def test_verify_rejects_oversized_entrypoint(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            pkg_path = Path(temp_dir) / "oversized_js.zpk"
            manifest = {
                "id": "oversized_js",
                "name": "Oversized JS",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
            }
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"a" * (zpk_tool.MAX_ENTRYPOINT_BYTES + 1024))

            res = zpk_tool.cmd_verify(Namespace(package=str(pkg_path)))
            self.assertEqual(1, res)

    def test_verify_rejects_oversized_manifest(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            pkg_path = Path(temp_dir) / "oversized_manifest.zpk"
            manifest = {
                "id": "oversized_manifest",
                "name": "Oversized Manifest",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
                "extra": "x" * (zpk_tool.MAX_MANIFEST_BYTES + 1024),
            }
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")

            res = zpk_tool.cmd_verify(Namespace(package=str(pkg_path)))
            self.assertEqual(1, res)

    def test_verify_rejects_too_many_entries(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            pkg_path = Path(temp_dir) / "many_entries.zpk"
            manifest = {
                "id": "many_entries",
                "name": "Many Entries",
                "version": "1.0.0",
                "packageFormat": "zpk",
                "entrypoint": "index.js",
            }
            with zipfile.ZipFile(pkg_path, "w") as archive:
                archive.writestr("manifest.json", json.dumps(manifest))
                archive.writestr("index.js", b"console.log('test');")
                for i in range(zpk_tool.MAX_ENTRY_COUNT):
                    archive.writestr(f"file_{i}.txt", b"dummy")

            res = zpk_tool.cmd_verify(Namespace(package=str(pkg_path)))
            self.assertEqual(1, res)

    @staticmethod
    def _write_package(path, entry, executables):
        manifest = {
            "id": path.stem,
            "name": path.stem,
            "version": "0.1.0",
            "capabilities": [],
            "entryClass": "example.Provider",
            "entry": entry,
        }
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
            for executable in executables:
                archive.writestr(executable, b"binary")

    @staticmethod
    def _index_args(packages, output):
        return Namespace(
            repo_dir=str(packages),
            output=str(output),
            base_url="https://example.org/plugins",
            repo_name="Test providers",
            repo_desc="Provider fixtures",
            repo_icon=None,
        )


if __name__ == "__main__":
    unittest.main()
