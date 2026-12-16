"""Regression tests for public CI reporting and dependency configuration."""

import copy
import json
import re
import tomllib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import yaml

ROOT = Path(__file__).resolve().parents[2]


class CIConfigTests(unittest.TestCase):
    def test_public_plugin_and_skill_metadata_match(self):
        plugin_dir = ROOT / "plugins/opf-configuration"
        manifest = json.loads((plugin_dir / ".claude-plugin/plugin.json").read_text())
        skill = (plugin_dir / "skills/opf-psp-integration/SKILL.md").read_text()
        frontmatter = yaml.safe_load(skill.split("---", 2)[1])
        self.assertEqual(manifest["author"]["name"], "SAP Commerce Cloud")
        self.assertEqual(frontmatter["metadata"]["version"], manifest["version"])

    def test_suppressed_sarif_is_removed_without_double_prefixing(self):
        workflow = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text())
        steps = workflow["jobs"]["skill-vulnerability-scan"]["steps"]
        step = next(step for step in steps if step.get("name") == "Normalize Skillspector SARIF paths")
        script = step["run"].split("python3 - <<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
        result = {
            "locations": [{"physicalLocation": {"artifactLocation": {"uri": "test-plugin/skills/test/SKILL.md"}}}]
        }
        suppressed = dict(copy.deepcopy(result), suppressions=[{"kind": "external"}])
        already_prefixed = copy.deepcopy(result)
        already_prefixed["locations"][0]["physicalLocation"]["artifactLocation"]["uri"] = "plugins/test-plugin/README.md"
        unsuppressed = dict(copy.deepcopy(result), suppressions=[])
        data = {"runs": [{
            "results": [suppressed, result, already_prefixed, unsuppressed],
            "artifacts": [{"location": {"uri": "test-plugin/README.md"}}],
        }, {}]}
        report = Mock()
        report.exists.return_value = True
        report.read_text.return_value = json.dumps(data)
        with patch("pathlib.Path", return_value=report):
            exec(script, {})
        normalized = json.loads(report.write_text.call_args.args[0])
        run = normalized["runs"][0]
        self.assertEqual(len(run["results"]), 3)
        self.assertEqual(run["results"][0]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
                         "plugins/test-plugin/skills/test/SKILL.md")
        self.assertEqual(run["results"][1]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
                         "plugins/test-plugin/README.md")
        self.assertEqual(run["artifacts"][0]["location"]["uri"], "plugins/test-plugin/README.md")
        self.assertEqual(normalized["runs"][1]["results"], [])

    def test_summary_does_not_claim_to_block_merge(self):
        import sarif_summary

        report = Mock()
        report.exists.return_value = True
        report.read_text.return_value = json.dumps({"runs": [{"results": [{"ruleId": "example"}]}]})
        with patch.object(sarif_summary.pathlib, "Path", return_value=report):
            with patch.object(sarif_summary, "write") as write:
                with patch.object(sarif_summary.sys, "argv", ["sarif_summary.py", "report.sarif"]):
                    sarif_summary.main()
        summary = "\n".join(write.call_args.args[0])
        self.assertIn("informational", summary)
        self.assertNotIn("blocks the PR", summary)

    def test_identifier_rule_covers_all_prefixes_and_cases(self):
        config = tomllib.loads((ROOT / ".gitleaks.toml").read_text())
        rule = next(rule for rule in config["rules"] if rule["id"] == "sap-inumber")
        pattern = re.compile(rule["regex"])
        for prefix in "IDCidc":
            with self.subTest(prefix=prefix):
                self.assertIsNotNone(pattern.search(f"/Users/{prefix}654321/project"))
        for value in ("I12345", "D1234567", "someC654321value"):
            self.assertIsNone(pattern.search(value))

    def test_internal_host_rule_matches_without_naming_the_host(self):
        # The internal host name is assembled at runtime so that no tracked file contains it.
        internal_host = ".".join(["github", "tools", "s" + "ap"])
        config_text = (ROOT / ".gitleaks.toml").read_text()
        self.assertNotIn(internal_host, config_text.lower())
        config = tomllib.loads(config_text)
        rule = next(rule for rule in config["rules"] if rule["id"] == "internal-github-host")
        pattern = re.compile(rule["regex"])
        # Sub-tests are labelled by index so that a failure does not print the host in public CI logs.
        for case, url in enumerate((f"https://{internal_host}/org/repo", f"http://www.{internal_host}/x",
                                    f"HTTPS://{internal_host.upper()}/x")):
            with self.subTest(match=case):
                self.assertIsNotNone(pattern.search(url))
        for case, url in enumerate(("https://github.com/SAP/commerce-ai-plugins", f"https://{internal_host}x/org")):
            with self.subTest(no_match=case):
                self.assertIsNone(pattern.search(url))

    def test_codeql_scans_python_and_actions_with_pinned_actions(self):
        workflow = yaml.safe_load((ROOT / ".github/workflows/codeql.yml").read_text())
        job = workflow["jobs"]["analyze"]
        self.assertEqual(set(job["strategy"]["matrix"]["language"]), {"python", "actions", "javascript-typescript"})
        for step in job["steps"]:
            self.assertRegex(step["uses"], r"@[a-f0-9]{40}$")

    def test_renovate_tracks_exact_python_pins_and_baseline_version(self):
        # JSONC comments are whole-line comments in this configuration.
        text = (ROOT / ".github/renovate.jsonc").read_text()
        config = json.loads("\n".join(line for line in text.splitlines() if not line.lstrip().startswith("//")))
        managers = config["customManagers"]
        python = next(manager for manager in managers if manager.get("depNameTemplate") == "python")
        pattern = python["matchStrings"][0].replace("(?<currentValue>", "(?P<currentValue>")
        for version in ("3.15", "3.15.2"):
            self.assertEqual(re.search(pattern, f'python-version: "{version}"')["currentValue"], version)
        baseline_manager = next(manager for manager in managers
                                if manager["managerFilePatterns"] == ["/^\\.skillspector-baseline\\.yaml$/"])
        self.assertEqual(baseline_manager["depNameTemplate"], "NVIDIA/skillspector")
        baseline = yaml.safe_load((ROOT / ".skillspector-baseline.yaml").read_text())
        ci = (ROOT / ".github/workflows/ci.yml").read_text()
        version = re.search(r"skillspector\.git@v([\d.]+)", ci)[1]
        self.assertEqual(str(baseline["scanner_version"]), version)


if __name__ == "__main__":
    unittest.main()
