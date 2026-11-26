#!/usr/bin/env python3
"""Structural validator for commerce-ai-plugins.

Enforces the repository's directory-layout and naming conventions that no
general-purpose tool can check. Content-level
validation of manifests is handled separately by check-jsonschema.

Checks, per plugin under ``plugins/``:
  1. Required files exist: ``.claude-plugin/plugin.json``, ``README.md``, ``skills/``.
  2. Plugin folder name matches ``^[a-z0-9]+(?:-[a-z0-9]+)+$`` (product-abbrev-scope).
  3. Every skill folder name matches the agentskills.io name rule
     ``^[a-z0-9]+(?:-[a-z0-9]+)*$`` (so it can equal the frontmatter ``name``).
  4. Every ``skills/*/SKILL.md`` frontmatter conforms to the agentskills.io open
     standard: a present, terminated, valid-YAML mapping with required
     ``name`` (charset/hyphen rules, ≤64 chars, matches the folder) and
     ``description`` (non-empty, ≤1024); and, when present, a well-typed
     ``license`` (string), ``compatibility`` (string, 1-500), ``metadata``
     (map of string→string), and ``allowed-tools`` (space-separated string).
  5. The plugin has a matching entry in the root ``CODEOWNERS`` file.
  6. Every path in the marketplace or plugin manifest's ``skills[]`` array resolves to an
     existing skill directory (schema checks the path format; this checks it exists).

Exits 0 when clean, 1 when any error is found. Uses the standard library plus
PyYAML for spec-accurate frontmatter parsing.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

try:
    import yaml
except ModuleNotFoundError:
    sys.exit(
        "validate_plugins.py requires PyYAML. Install it with: pip install pyyaml"
    )

PLUGIN_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)+$")

# agentskills.io name rule: lowercase alphanumerics joined by single hyphens,
# with no leading, trailing, or consecutive hyphens. See
# https://agentskills.io/specification. The skill folder name is held to this
# same rule so it can equal the frontmatter ``name`` (rule 4 enforces equality).
AGENTSKILLS_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
AGENTSKILLS_NAME_MAX = 64
AGENTSKILLS_DESCRIPTION_MAX = 1024
AGENTSKILLS_COMPATIBILITY_MAX = 500


def repo_root() -> Path:
    """Repository root, derived from this script's location (.github/scripts/)."""
    return Path(__file__).resolve().parents[2]


def load_frontmatter(text: str) -> tuple[dict | None, str | None]:
    """Extract and parse the leading YAML frontmatter block of a SKILL.md.

    Returns ``(mapping, None)`` on success, or ``(None, reason)`` when the
    frontmatter is missing, unterminated, not valid YAML, or not a mapping.
    """
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None, "missing YAML frontmatter (file must start with '---')"

    block: list[str] = []
    closed = False
    for line in lines[1:]:
        if line.strip() == "---":
            closed = True
            break
        block.append(line)
    if not closed:
        return None, "frontmatter block is not terminated with a closing '---'"

    try:
        data = yaml.safe_load("\n".join(block))
    except yaml.YAMLError as exc:
        detail = str(exc).splitlines()[0] if str(exc) else "parse error"
        return None, f"frontmatter is not valid YAML ({detail})"

    if data is None:
        data = {}
    if not isinstance(data, dict):
        return None, "frontmatter must be a YAML mapping of fields"
    return data, None


def _check_name(md_rel: str, dir_name: str, name: object) -> list[str]:
    """Validate the required ``name`` field (agentskills.io)."""
    if name is None:
        return [f"{md_rel}: missing required 'name' frontmatter field"]
    if not isinstance(name, str):
        return [f"{md_rel}: 'name' must be a string"]

    errors: list[str] = []
    if not AGENTSKILLS_NAME_RE.match(name):
        errors.append(
            f"{md_rel}: 'name' must be lowercase alphanumerics joined by single "
            f"hyphens, with no leading, trailing, or consecutive hyphens (agentskills.io)"
        )
    if len(name) > AGENTSKILLS_NAME_MAX:
        errors.append(
            f"{md_rel}: 'name' exceeds the {AGENTSKILLS_NAME_MAX}-character limit "
            f"(agentskills.io)"
        )
    if name != dir_name:
        errors.append(
            f"{md_rel}: 'name' ({name!r}) must match the skill folder name "
            f"({dir_name!r}) (agentskills.io)"
        )
    return errors


def _check_description(md_rel: str, description: object) -> list[str]:
    """Validate the required ``description`` field (agentskills.io)."""
    if description is None:
        return [f"{md_rel}: missing required 'description' frontmatter field"]
    if not isinstance(description, str):
        return [f"{md_rel}: 'description' must be a string"]
    if not description.strip():
        return [f"{md_rel}: 'description' must be non-empty (agentskills.io)"]
    if len(description) > AGENTSKILLS_DESCRIPTION_MAX:
        return [
            f"{md_rel}: 'description' exceeds the {AGENTSKILLS_DESCRIPTION_MAX}-character "
            f"limit (agentskills.io)"
        ]
    return []


def _check_compatibility(md_rel: str, compatibility: object) -> list[str]:
    """Validate the optional ``compatibility`` field (agentskills.io)."""
    if compatibility is None:
        return []
    if not isinstance(compatibility, str):
        return [f"{md_rel}: 'compatibility' must be a string"]
    if not compatibility.strip():
        return [
            f"{md_rel}: 'compatibility' must be 1-{AGENTSKILLS_COMPATIBILITY_MAX} "
            f"characters when present (agentskills.io)"
        ]
    if len(compatibility) > AGENTSKILLS_COMPATIBILITY_MAX:
        return [
            f"{md_rel}: 'compatibility' exceeds the {AGENTSKILLS_COMPATIBILITY_MAX}-character "
            f"limit (agentskills.io)"
        ]
    return []


def _check_license(md_rel: str, license_value: object) -> list[str]:
    """Validate the optional ``license`` field (agentskills.io)."""
    if license_value is not None and not isinstance(license_value, str):
        return [f"{md_rel}: 'license' must be a string"]
    return []


def _check_metadata(md_rel: str, metadata: object) -> list[str]:
    """Validate the optional ``metadata`` map of string→string (agentskills.io)."""
    if metadata is None:
        return []
    if not isinstance(metadata, dict):
        return [
            f"{md_rel}: 'metadata' must be a mapping of string keys to string values "
            f"(agentskills.io)"
        ]
    bad = [
        str(key)
        for key, value in metadata.items()
        if not isinstance(key, str) or not isinstance(value, str)
    ]
    if bad:
        return [
            f"{md_rel}: 'metadata' keys and values must all be strings; quote these "
            f"entries: {', '.join(sorted(bad))} (agentskills.io)"
        ]
    return []


def _check_allowed_tools(md_rel: str, allowed_tools: object) -> list[str]:
    """Validate the optional, experimental ``allowed-tools`` field (agentskills.io)."""
    if allowed_tools is not None and not isinstance(allowed_tools, str):
        return [
            f"{md_rel}: 'allowed-tools' must be a space-separated string, not a list "
            f"(agentskills.io)"
        ]
    return []


def check_skill_frontmatter(md_rel: str, dir_name: str, text: str) -> list[str]:
    """Validate SKILL.md frontmatter against the agentskills.io open standard.

    Parses the YAML frontmatter and enforces every field the standard defines:
    required ``name``/``description`` plus the optional ``license``,
    ``compatibility``, ``metadata``, and (experimental) ``allowed-tools``.
    See https://agentskills.io/specification.
    """
    data, error = load_frontmatter(text)
    if error is not None:
        return [f"{md_rel}: {error}"]

    errors: list[str] = []
    errors.extend(_check_name(md_rel, dir_name, data.get("name")))
    errors.extend(_check_description(md_rel, data.get("description")))
    errors.extend(_check_compatibility(md_rel, data.get("compatibility")))
    errors.extend(_check_license(md_rel, data.get("license")))
    errors.extend(_check_metadata(md_rel, data.get("metadata")))
    errors.extend(_check_allowed_tools(md_rel, data.get("allowed-tools")))
    return errors


def load_manifest(path: Path) -> dict:
    """Read a manifest mapping; schema validation owns malformed input diagnostics."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError, UnicodeDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def marketplace_skills_by_source(root: Path) -> dict[str, list[str]]:
    """Map normalized local plugin sources to all declared ``skills[]`` paths.

    Returns an empty map if ``marketplace.json`` is missing or unparseable — the
    schema validator (check-jsonschema) owns manifest well-formedness; this
    structural pass only resolves the declared paths it can read.
    """
    data = load_manifest(root / ".claude-plugin" / "marketplace.json")
    entries = data.get("plugins", [])
    if not isinstance(entries, list):
        return {}
    result: dict[str, list[str]] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        source = entry.get("source")
        skills = entry.get("skills")
        if isinstance(source, str) and source.startswith("./") and isinstance(skills, list):
            try:
                relative = (root / source).resolve().relative_to(root.resolve())
            except (ValueError, OSError, RuntimeError):
                source_key = source  # Preserve invalid local sources for main() to reject.
            else:
                source_key = f"./{relative.as_posix()}"
            result.setdefault(source_key, []).extend(s for s in skills if isinstance(s, str))
    return result


def codeowners_patterns(root: Path) -> list[str]:
    """Return the leading path pattern of every non-comment CODEOWNERS entry
    that also assigns at least one owner."""
    codeowners = root / "CODEOWNERS"
    if not codeowners.is_file():
        return []
    patterns: list[str] = []
    for raw in codeowners.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 2:  # a pattern with no owner assigned does not count
            continue
        patterns.append(parts[0].strip("/"))
    return patterns


def has_codeowners_entry(plugin_name: str, patterns: list[str]) -> bool:
    """True if any CODEOWNERS pattern covers ``plugins/<plugin_name>/``."""
    target = f"plugins/{plugin_name}"
    for pattern in patterns:
        normalized = pattern.rstrip("*").rstrip("/")
        if normalized in (target, "plugins", ""):
            return True
        if target.startswith(normalized + "/"):
            return True
    return False


def validate_plugin(
    plugin_dir: Path, patterns: list[str], declared_skills: list[str]
) -> list[str]:
    """Validate a single plugin directory; return a list of human-readable errors."""
    errors: list[str] = []
    name = plugin_dir.name
    rel = f"plugins/{name}"

    # 1. Required files.
    if not (plugin_dir / ".claude-plugin" / "plugin.json").is_file():
        errors.append(f"{rel}: missing .claude-plugin/plugin.json")
    if not (plugin_dir / "README.md").is_file():
        errors.append(f"{rel}: missing README.md")
    skills_dir = plugin_dir / "skills"
    if not skills_dir.is_dir():
        errors.append(f"{rel}: missing skills/ directory")

    # 2. Plugin naming convention.
    if not PLUGIN_NAME_RE.match(name):
        errors.append(
            f"{rel}: plugin folder name does not match {PLUGIN_NAME_RE.pattern!r}"
        )

    # 3 & 4. Skill folder names and SKILL.md frontmatter.
    if skills_dir.is_dir():
        for skill_dir in sorted(p for p in skills_dir.iterdir() if p.is_dir()):
            skill_rel = f"{rel}/skills/{skill_dir.name}"
            if not AGENTSKILLS_NAME_RE.match(skill_dir.name):
                errors.append(
                    f"{skill_rel}: skill folder name does not match "
                    f"{AGENTSKILLS_NAME_RE.pattern!r}"
                )
            skill_md = skill_dir / "SKILL.md"
            if not skill_md.is_file():
                errors.append(f"{skill_rel}: missing SKILL.md")
                continue
            errors.extend(
                check_skill_frontmatter(
                    f"{skill_rel}/SKILL.md",
                    skill_dir.name,
                    skill_md.read_text(encoding="utf-8"),
                )
            )

    # 5. CODEOWNERS entry.
    if not has_codeowners_entry(name, patterns):
        errors.append(f"{rel}: no matching entry in CODEOWNERS")

    # 6. Declared marketplace and plugin-manifest skills resolve to existing directories.
    manifest = load_manifest(plugin_dir / ".claude-plugin" / "plugin.json")
    manifest_skills = manifest.get("skills", [])
    if not isinstance(manifest_skills, list):
        manifest_skills = []
    for label, skill_paths in (("marketplace", declared_skills), ("plugin manifest", manifest_skills)):
        for skill_path in skill_paths:
            if not isinstance(skill_path, str):
                continue  # The schema validator owns field types.
            try:
                resolved = (plugin_dir / skill_path).resolve()
            except (OSError, RuntimeError):
                errors.append(f"{rel}: {label} skills[] path {skill_path!r} cannot be resolved")
                continue
            if plugin_dir.resolve() not in resolved.parents or not resolved.is_dir():
                errors.append(
                    f"{rel}: {label} skills[] path {skill_path!r} does not resolve to a "
                    f"skill directory under the plugin"
                )

    return errors


def main() -> int:
    root = repo_root()
    plugins_root = root / "plugins"
    if not plugins_root.is_dir():
        print("error: plugins/ directory not found", file=sys.stderr)
        return 1

    patterns = codeowners_patterns(root)
    skills_by_source = marketplace_skills_by_source(root)
    errors: list[str] = []
    plugin_dirs = sorted(p for p in plugins_root.iterdir() if p.is_dir())
    source_keys = {f"./plugins/{plugin_dir.name}" for plugin_dir in plugin_dirs}
    for source in skills_by_source:
        if source not in source_keys:
            errors.append(f"marketplace source {source!r} does not resolve to a plugin directory")
    for plugin_dir in plugin_dirs:
        source_key = f"./plugins/{plugin_dir.name}"
        declared_skills = skills_by_source.get(source_key, [])
        errors.extend(validate_plugin(plugin_dir, patterns, declared_skills))

    if errors:
        print(f"Plugin structural validation FAILED ({len(errors)} issue(s)):\n")
        for error in errors:
            print(f"  - {error}")
        return 1

    print(f"Plugin structural validation passed ({len(plugin_dirs)} plugin(s)).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
