#!/usr/bin/env python3
"""
Zenith Package (.zpk) & Extension Repository Packaging Tool.

Commands:
  pack     - Assemble a .zpk package bundle from manifest and binaries.
  index    - Generate index.json repository catalog from a folder of .zpk packages.
  verify   - Verify .zpk ZIP structure and required executable contents.
"""

import argparse
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

MAX_ENTRY_COUNT = 100
MAX_TOTAL_UNCOMPRESSED_BYTES = 32 * 1024 * 1024
MAX_MANIFEST_BYTES = 256 * 1024
MAX_ENTRYPOINT_BYTES = 5 * 1024 * 1024
MAX_SETTINGS_BYTES = 128 * 1024
MAX_ICON_BYTES = 256 * 1024


def cmd_pack(args):
    manifest_path = Path(args.manifest)
    if not manifest_path.exists():
        print(f"Error: Manifest not found at {manifest_path}", file=sys.stderr)
        return 1

    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest_data = json.load(f)
    manifest_data.pop("publicKey", None)

    locales_dir = manifest_path.parent / "locales"
    if locales_dir.exists() and locales_dir.is_dir():
        manifest_data.setdefault("i18n", {})
        for locale_file in sorted(locales_dir.glob("*.json")):
            lang = locale_file.stem
            try:
                with open(locale_file, "r", encoding="utf-8") as lf:
                    manifest_data["i18n"][lang] = json.load(lf)
            except Exception as e:
                print(f"Warning: Failed to parse locale file {locale_file}: {e}", file=sys.stderr)

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    jar_path = Path(args.jar) if args.jar else None
    dex_path = Path(args.dex) if args.dex else None
    js_path = Path(args.js) if getattr(args, "js", None) else None
    settings_path = Path(args.settings) if args.settings else None
    icon_path = Path(args.icon) if args.icon else None

    executable_artifacts = {}
    entry_names = {"manifest.json"}
    for artifact_path, platform in ((jar_path, "jvm"), (dex_path, "android")):
        if artifact_path and artifact_path.exists():
            default_name = "provider.jar" if platform == "jvm" else "provider.dex"
            entry_name = manifest_data.get("entry", {}).get(platform, default_name)
            if not is_safe_entry_name(entry_name):
                print(f"Error: Invalid executable entry name: {entry_name!r}", file=sys.stderr)
                return 1
            if entry_name in entry_names:
                print(f"Error: Duplicate executable entry name: {entry_name}", file=sys.stderr)
                return 1
            entry_names.add(entry_name)
            executable_artifacts[entry_name] = artifact_path.read_bytes()

    if js_path and js_path.exists():
        entry_name = manifest_data.get("entrypoint") or manifest_data.get("entry", {}).get("js", "index.js")
        if not is_safe_entry_name(entry_name):
            print(f"Error: Invalid executable entry name: {entry_name!r}", file=sys.stderr)
            return 1
        if entry_name in entry_names:
            print(f"Error: Duplicate executable entry name: {entry_name}", file=sys.stderr)
            return 1
        entry_names.add(entry_name)
        executable_artifacts[entry_name] = js_path.read_bytes()

    if not executable_artifacts:
        print("Error: Cannot package without provider.jar, provider.dex, or index.js", file=sys.stderr)
        return 1

    manifest_json_bytes = json.dumps(manifest_data, indent=2, ensure_ascii=False).encode("utf-8")
    settings_name = manifest_data.get("settings", "settings.json")
    icon_name = manifest_data.get("icon", "icon.png")
    package_entries = dict(executable_artifacts)
    for resource_path, entry_name in ((settings_path, settings_name), (icon_path, icon_name)):
        if resource_path and resource_path.exists():
            if not is_safe_entry_name(entry_name) or entry_name in entry_names:
                print(f"Error: Invalid or duplicate package entry name: {entry_name!r}", file=sys.stderr)
                return 1
            entry_names.add(entry_name)
            package_entries[entry_name] = resource_path.read_bytes()
    with zipfile.ZipFile(output_path, "w", zipfile.ZIP_DEFLATED) as zf:
        # 1. Manifest
        zf.writestr("manifest.json", manifest_json_bytes)

        # 2. JAR
        if jar_path and jar_path.exists():
            entry_name = manifest_data.get("entry", {}).get("jvm", "provider.jar")
            zf.writestr(entry_name, executable_artifacts[entry_name])

        # 3. DEX
        if dex_path and dex_path.exists():
            entry_name = manifest_data.get("entry", {}).get("android", "provider.dex")
            zf.writestr(entry_name, executable_artifacts[entry_name])

        # 4. JS (Portable)
        if js_path and js_path.exists():
            entry_name = manifest_data.get("entrypoint") or manifest_data.get("entry", {}).get("js", "index.js")
            zf.writestr(entry_name, executable_artifacts[entry_name])

        # 5. Settings
        if settings_path and settings_path.exists():
            zf.writestr(settings_name, package_entries[settings_name])

        # 5. Icon
        if icon_path and icon_path.exists():
            zf.writestr(icon_name, package_entries[icon_name])

    sha256 = hashlib.sha256(output_path.read_bytes()).hexdigest()
    print(f"Packed {manifest_data.get('id', 'plugin')} -> {output_path}")
    print(f"Size: {output_path.stat().st_size} bytes | SHA-256: {sha256}")
    return 0


def cmd_index(args):
    repo_dir = Path(args.repo_dir)
    if not repo_dir.exists():
        repo_dir.mkdir(parents=True, exist_ok=True)

    icons_dir = repo_dir / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    base_url = args.base_url.rstrip("/") if args.base_url else ""
    zpk_files = sorted(repo_dir.glob("*.zpk"))

    # Copy repo icon if present in project root or current dir
    repo_icon_candidates = [
        Path("icon.png"),
        repo_dir / "icon.png",
        repo_dir.parent.parent / "icon.png",
    ]
    for candidate in repo_icon_candidates:
        if candidate.exists() and candidate != (repo_dir / "icon.png"):
            shutil.copy2(candidate, repo_dir / "icon.png")
            break

    entries = []
    for zpk_path in zpk_files:
        try:
            with zipfile.ZipFile(zpk_path, "r") as zf:
                if "manifest.json" not in zf.namelist():
                    print(f"Warning: Skipping {zpk_path.name} (missing manifest.json)")
                    continue
                manifest_data = json.loads(zf.read("manifest.json").decode("utf-8"))
                verification_error = verify_archive_structure(zf, manifest_data)
                if verification_error:
                    print(f"Warning: Skipping {zpk_path.name} ({verification_error})")
                    continue
                available_platforms = provider_artifact_platforms(manifest_data, zf.namelist())

                icon_name = manifest_data.get("icon") or "icon.png"
                provider_id = manifest_data.get("id")
                entry_icon_url = None
                if icon_name in zf.namelist() and provider_id:
                    icon_target = icons_dir / f"{provider_id}.png"
                    icon_target.write_bytes(zf.read(icon_name))
                    entry_icon_url = f"{base_url}/icons/{provider_id}.png" if base_url else f"icons/{provider_id}.png"
        except Exception as e:
            print(f"Warning: Failed to read {zpk_path.name}: {e}")
            continue

        zpk_bytes = zpk_path.read_bytes()
        sha256 = hashlib.sha256(zpk_bytes).hexdigest()
        artifact_url = f"{base_url}/{zpk_path.name}" if base_url else zpk_path.name

        artifact = {
            "url": artifact_url,
            "sha256": sha256
        }

        entry = {
            "id": manifest_data.get("id"),
            "name": manifest_data.get("name", ""),
            "version": manifest_data.get("version", "0.1.0"),
            "author": manifest_data.get("author"),
            "supportedModes": manifest_data.get("supportedModes", []),
            "capabilities": manifest_data.get("capabilities", []),
            "entryClass": manifest_data.get("entryClass", ""),
            "icon": entry_icon_url or manifest_data.get("icon"),
            "homepage": manifest_data.get("homepage"),
            "description": manifest_data.get("description", ""),
            "pros": manifest_data.get("pros", []),
            "cons": manifest_data.get("cons", []),
            "highlights": manifest_data.get("highlights", []),
            "badges": manifest_data.get("badges", []),
            "contentTypes": manifest_data.get("contentTypes", []),
            "targetLanguages": manifest_data.get("targetLanguages", []),
            "isNsfw": manifest_data.get("isNsfw", False),
            "i18n": manifest_data.get("i18n", {}),
            "localizedNames": manifest_data.get("localizedNames", {}),
            "localizedDescriptions": manifest_data.get("localizedDescriptions", {}),
        }
        if "android" in available_platforms:
            entry["androidArtifact"] = artifact
        if "jvm" in available_platforms:
            entry["desktopArtifact"] = artifact
        entries.append(entry)

    catalog = {
        "version": 1,
        "name": getattr(args, "repo_name", None) or "Zenith Community Repository",
        "description": getattr(args, "repo_desc", None) or "Официальный репозиторий плагинов сообщества Zenith",
        "icon": getattr(args, "repo_icon", None) or (f"{base_url}/icon.png" if base_url else "icon.png"),
        "providers": entries
    }

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, indent=2, ensure_ascii=False)

    companion_name = "catalog.json" if output_path.name == "index.json" else ("index.json" if output_path.name == "catalog.json" else None)
    if companion_name:
        companion_path = output_path.parent / companion_name
        with open(companion_path, "w", encoding="utf-8") as f:
            json.dump(catalog, f, indent=2, ensure_ascii=False)

    print(f"Generated index catalog with {len(entries)} provider(s) -> {output_path}")
    return 0


def cmd_verify(args):
    zpk_path = Path(args.package)
    if not zpk_path.exists():
        print(f"Error: Package not found: {zpk_path}", file=sys.stderr)
        return 1

    with zipfile.ZipFile(zpk_path, "r") as zf:
        names = zf.namelist()
        if "manifest.json" not in names:
            print("Error: Missing manifest.json", file=sys.stderr)
            return 1

        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        print(f"Plugin: {manifest.get('name')} ({manifest.get('id')}) v{manifest.get('version')}")
        verification_error = verify_archive_structure(zf, manifest)
        if verification_error:
            print(f"Package structure: INVALID ({verification_error})", file=sys.stderr)
            return 1
        print("Security: unsigned executable code; install only from sources you trust")

    print("Package integrity: OK")
    return 0


def provider_artifact_platforms(manifest, archive_names):
    if not isinstance(manifest, dict):
        return set()
    names = set(archive_names)
    platforms = set()

    entry = manifest.get("entry") if isinstance(manifest.get("entry"), dict) else {}

    # Portable .zpk (QuickJS runtime)
    is_js = manifest.get("packageFormat") == "zpk" or bool(manifest.get("entrypoint")) or bool(entry.get("js"))
    if is_js:
        entrypoint = manifest.get("entrypoint") or entry.get("js") or "index.js"
        if entrypoint in names and is_safe_entry_name(entrypoint):
            platforms.add("jvm")
            platforms.add("android")
            platforms.add("js")

    jvm_name = entry.get("jvm") or "provider.jar"
    android_name = entry.get("android") or "provider.dex"
    if isinstance(jvm_name, str) and is_safe_entry_name(jvm_name):
        if jvm_name in names and jvm_name.lower().endswith(".jar"):
            platforms.add("jvm")
    if isinstance(android_name, str) and is_safe_entry_name(android_name):
        if android_name in names and android_name.lower().endswith((".dex", ".apk")):
            platforms.add("android")
    return platforms


def verify_archive_structure(zf, manifest):
    names = zf.namelist()
    if len(names) != len(set(names)):
        return "duplicate ZIP entries are not allowed"
    if len(names) > MAX_ENTRY_COUNT:
        return f"archive entry count {len(names)} exceeds maximum limit of {MAX_ENTRY_COUNT}"
    if any("\\" in name for name in names):
        return "package entries must use forward slashes"
    if any(not is_safe_entry_name(name) for name in names):
        return "archive contains unsafe entry name"
    if "manifest.json" not in names:
        return "missing manifest.json"

    infos = {info.filename: info for info in zf.infolist()}
    total_uncompressed = sum(info.file_size for info in infos.values())
    if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES:
        return f"total uncompressed bytes {total_uncompressed} exceeds limit of {MAX_TOTAL_UNCOMPRESSED_BYTES}"

    manifest_info = infos.get("manifest.json")
    if manifest_info and manifest_info.file_size > MAX_MANIFEST_BYTES:
        return f"manifest.json size {manifest_info.file_size} exceeds limit of {MAX_MANIFEST_BYTES}"

    entry = manifest.get("entry") if isinstance(manifest.get("entry"), dict) else {}
    is_js = isinstance(manifest, dict) and (
        manifest.get("packageFormat") == "zpk" or bool(manifest.get("entrypoint")) or bool(entry.get("js"))
    )
    if is_js:
        entrypoint = manifest.get("entrypoint") or entry.get("js") or "index.js"
        if entrypoint not in names:
            return f"package missing portable entrypoint: {entrypoint}"
        entrypoint_info = infos.get(entrypoint)
        if entrypoint_info and entrypoint_info.file_size > MAX_ENTRYPOINT_BYTES:
            return f"entrypoint '{entrypoint}' size {entrypoint_info.file_size} exceeds limit of {MAX_ENTRYPOINT_BYTES}"

        settings_name = manifest.get("settings") or "settings.json"
        if settings_name in infos and infos[settings_name].file_size > MAX_SETTINGS_BYTES:
            return f"settings entry '{settings_name}' size {infos[settings_name].file_size} exceeds limit of {MAX_SETTINGS_BYTES}"

        icon_name = manifest.get("icon") or "icon.png"
        if icon_name in infos and infos[icon_name].file_size > MAX_ICON_BYTES:
            return f"icon entry '{icon_name}' size {infos[icon_name].file_size} exceeds limit of {MAX_ICON_BYTES}"

        forbidden_extensions = (".jar", ".dex", ".class", ".so", ".dll", ".dylib", ".exe", ".apk")
        for name in names:
            if name.lower().endswith(forbidden_extensions):
                return f"forbidden executable binary in portable package: {name}"
        return None

    if not provider_artifact_platforms(manifest, names):
        return "package contains no executable declared for JVM or Android"
    return None


def is_safe_entry_name(name):
    if not name or not name.strip():
        return False
    if name.startswith("/") or name.startswith("\\"):
        return False
    if "\\" in name or "\x00" in name or ".." in name or "//" in name:
        return False
    parts = name.split("/")
    return all(part and part not in (".", "..") for part in parts)


def main():
    parser = argparse.ArgumentParser(description="Zenith Package (.zpk) Tool")
    subparsers = parser.add_subparsers(dest="command", required=True)

    # pack
    p_pack = subparsers.add_parser("pack", help="Assemble .zpk package")
    p_pack.add_argument("--manifest", required=True, help="Path to manifest.json")
    p_pack.add_argument("--jar", help="Path to provider.jar")
    p_pack.add_argument("--dex", help="Path to provider.dex")
    p_pack.add_argument("--js", help="Path to bundled index.js")
    p_pack.add_argument("--settings", help="Path to settings.json")
    p_pack.add_argument("--icon", help="Path to icon.png")
    p_pack.add_argument("--output", required=True, help="Output .zpk file path")

    # index
    p_index = subparsers.add_parser("index", help="Generate repository index.json")
    p_index.add_argument("--repo-dir", required=True, help="Directory containing .zpk files")
    p_index.add_argument("--output", required=True, help="Output index.json path")
    p_index.add_argument("--base-url", default="", help="Base URL prefix for downloadable artifacts")
    p_index.add_argument("--repo-name", help="Human-readable name of the repository")
    p_index.add_argument("--repo-desc", help="Description of the repository")
    p_index.add_argument("--repo-icon", help="Icon URL for the repository")

    # verify
    p_verify = subparsers.add_parser("verify", help="Verify .zpk package")
    p_verify.add_argument("package", help="Path to .zpk package")

    args = parser.parse_args()
    if args.command == "pack":
        return cmd_pack(args)
    elif args.command == "index":
        return cmd_index(args)
    elif args.command == "verify":
        return cmd_verify(args)
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
