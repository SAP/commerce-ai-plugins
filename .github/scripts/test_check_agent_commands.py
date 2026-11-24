"""Regression tests for the portable-skills command check."""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import check_agent_commands as checker


class AgentCommandsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.plugin = self.root / "plugins" / "test-plugin"
        self.plugin.mkdir(parents=True)
        self.manifest = self.plugin / ".claude-plugin" / "plugin.json"
        self.manifest.parent.mkdir()
        self.manifest.write_text('{"name": "test-plugin"}', encoding="utf-8")
        self.marketplace = self.root / ".claude-plugin" / "marketplace.json"
        self.marketplace.parent.mkdir()
        self.marketplace.write_text('{"plugins": []}', encoding="utf-8")

    def run_check(self):
        with patch.object(checker, "repo_root", return_value=self.root):
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                return checker.main()

    def test_portable_skills_pass(self):
        (self.plugin / "skills" / "test-skill").mkdir(parents=True)
        self.assertEqual(self.run_check(), 0)

    def test_commands_directory_is_rejected(self):
        (self.plugin / "commands").mkdir()
        self.assertEqual(self.run_check(), 1)

    def test_dangling_commands_symlink_is_rejected(self):
        (self.plugin / "commands").symlink_to(self.root / "missing")
        self.assertEqual(self.run_check(), 1)

    def test_plugin_commands_key_is_rejected_even_when_empty(self):
        for value in ([], None, "./commands"):
            with self.subTest(value=value):
                self.manifest.write_text(json.dumps({"commands": value}), encoding="utf-8")
                self.assertEqual(self.run_check(), 1)

    def test_marketplace_commands_are_checked_without_a_source(self):
        self.marketplace.write_text(json.dumps({"plugins": [{"commands": []}]}), encoding="utf-8")
        self.assertEqual(self.run_check(), 1)

    def test_unreadable_json_is_rejected(self):
        for path in (self.manifest, self.marketplace):
            for contents in (b"{invalid", b"\xff"):
                with self.subTest(path=path, contents=contents):
                    original = path.read_bytes()
                    path.write_bytes(contents)
                    self.assertEqual(self.run_check(), 1)
                    path.write_bytes(original)

    def test_oversized_json_is_rejected(self):
        with patch.object(checker, "MAX_JSON_BYTES", 1):
            self.assertEqual(self.run_check(), 1)

    def test_plugin_symlink_is_not_followed(self):
        outside = self.root / "outside"
        (outside / "commands").mkdir(parents=True)
        (self.root / "plugins" / "linked-plugin").symlink_to(outside, target_is_directory=True)
        self.assertEqual(self.run_check(), 0)

    def test_missing_plugins_directory_is_rejected(self):
        with patch.object(checker, "repo_root", return_value=self.root / "missing"):
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(checker.main(), 1)


if __name__ == "__main__":
    unittest.main()
