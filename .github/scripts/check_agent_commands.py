#!/usr/bin/env python3
"""Report plugins that ship Claude Code-only commands instead of portable skills.

Reject a plugin-root commands/ directory or symlink, and a top-level commands
key in plugin.json or any marketplace entry. Uses only the standard library.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

MAX_JSON_BYTES = 1024 * 1024


def repo_root() -> Path:
    """Repository root, derived from this script's location (.github/scripts/)."""
    return Path(__file__).resolve().parents[2]


def read_json(path: Path) -> tuple[object, str | None]:
    """Read a bounded JSON file, reporting malformed or unreadable input."""
    try:
        if path.stat().st_size > MAX_JSON_BYTES:
            return None, f"{path}: exceeds the {MAX_JSON_BYTES}-byte limit"
        return json.loads(path.read_text(encoding="utf-8")), None
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as exc:
        return None, str(exc)


def check_plugin(plugin_dir: Path) -> list[str]:
    errors: list[str] = []
    rel = f"plugins/{plugin_dir.name}"
    commands = plugin_dir / "commands"
    if commands.is_symlink() or commands.is_dir():
        errors.append(f"{rel}/commands/: replace Claude Code-only commands with a SKILL.md skill")

    manifest = plugin_dir / ".claude-plugin" / "plugin.json"
    if manifest.is_file():
        data, error = read_json(manifest)
        if error:
            errors.append(f"{rel}/.claude-plugin/plugin.json: cannot be read ({error})")
        elif isinstance(data, dict) and "commands" in data:
            errors.append(f"{rel}/.claude-plugin/plugin.json: replace 'commands' with portable skills")
    return errors


def check_marketplace(data: object) -> list[str]:
    """Check all entries, independent of whether their sources resolve locally."""
    if not isinstance(data, dict) or not isinstance(data.get("plugins", []), list):
        return []  # Schema validation owns field types.
    errors: list[str] = []
    for index, entry in enumerate(data.get("plugins", [])):
        if isinstance(entry, dict) and "commands" in entry:
            errors.append(
                f"marketplace entry {index} ({entry.get('name')!r}): "
                "replace 'commands' with portable skills"
            )
    return errors


def main() -> int:
    root = repo_root()
    plugins = root / "plugins"
    if not plugins.is_dir():
        print("error: plugins/ directory not found", file=sys.stderr)
        return 1

    # Do not follow a plugin symlink to arbitrary paths outside the repository.
    plugin_dirs = sorted(p for p in plugins.iterdir() if p.is_dir() and not p.is_symlink())
    errors = [error for plugin in plugin_dirs for error in check_plugin(plugin)]
    marketplace = root / ".claude-plugin" / "marketplace.json"
    if marketplace.is_file():
        data, error = read_json(marketplace)
        if error:
            errors.append(f".claude-plugin/marketplace.json: cannot be read ({error})")
        else:
            errors.extend(check_marketplace(data))

    if errors:
        # stderr prevents user-controlled names from becoming workflow commands.
        print(f"Agent-commands check FAILED ({len(errors)} violation(s)):", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 1

    print(f"Agent-commands check passed ({len(plugin_dirs)} plugin(s)).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
