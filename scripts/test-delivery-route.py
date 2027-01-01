#!/usr/bin/env python3
"""Synthetic Git object canaries. No real repo commits, network, hooks or pushes."""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("route", Path(__file__).with_name("verify-delivery-route.py"))
route = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(route)


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        self.previous = os.getcwd()
        self.temp = tempfile.TemporaryDirectory(prefix="delivery-route-test-")
        os.chdir(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "user.name", "Fixture")
        self.write("README.md", "old document\n")
        self.write("backend/example.go", "package main\nfunc f() {\n // old description\n println(\"// real string\")\n}\n")
        self.write("frontend/example.tsx", "export default () => <div className=\"old\">text</div>\n")
        self.write("docs/agents/route.md", "rule\n")
        self.write(".github/workflows/test.yml", "name: old\n")
        self.base = self.commit()
        os.environ["SKIP_VERIFY"] = "1"

    def tearDown(self):
        os.chdir(self.previous)
        self.temp.cleanup()
        os.environ.pop("SKIP_VERIFY", None)

    def git(self, *args, data=None):
        return subprocess.check_output(["git", *args], input=data).decode().strip()

    def write(self, filename, text):
        p = Path(filename)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)

    def commit(self, parent=None):
        self.git("add", "-A")
        args = ["commit-tree", self.git("write-tree")]
        if parent:
            args += ["-p", parent]
        # Synthetic commits deliberately do not touch any real branch or repo.
        return self.git(*args, data=b"docs: misleading label\n")

    def verify(self, filename, text, expected):
        self.write(filename, text)
        head = self.commit(self.base)
        self.assertEqual(route.direct_commit(head)[0], expected)

    def test_pure_prose(self):
        self.verify("README.md", "new document\n", True)

    def test_new_doc(self):
        self.verify("docs/tutorial.md", "new page\n", True)

    def test_ordinary_go_comment(self):
        self.verify("backend/example.go", "package main\nfunc f() {\n // new explanatory comment\n println(\"// real string\")\n}\n", True)

    def test_string_not_comment(self):
        self.verify("backend/example.go", "package main\nfunc f() {\n // old description\n println(\"// changed behavior\")\n}\n", False)

    def test_go_directive(self):
        self.verify("backend/example.go", "package main\nfunc f() {\n // go:embed new\n println(\"// real string\")\n}\n", False)

    def test_build_tag(self):
        self.verify("backend/example.go", "//go:build linux\n\npackage main\nfunc f() {\n // old description\n println(\"// real string\")\n}\n", False)

    def test_lint_directive(self):
        self.verify("backend/example.go", "package main\nfunc f() {\n // nolint:all\n println(\"// real string\")\n}\n", False)

    def test_cgo(self):
        self.verify("backend/example.go", "package main\n/* comment */\nimport \"C\"\nfunc f() {\n // old description\n println(\"// real string\")\n}\n", False)

    def test_jsx_class(self):
        self.verify("frontend/example.tsx", "export default () => <div className=\"new\">text</div>\n", False)

    def test_css(self):
        self.verify("frontend/example.css", "/* label */ .foo{display:none}", False)

    def test_configuration(self):
        self.verify(".github/workflows/test.yml", "name: new\n", False)

    def test_harness_instructions(self):
        self.verify("docs/agents/route.md", "new policy\n", False)

    def test_doc_frontmatter(self):
        self.verify("README.md", "---\naffects: backend\n---\nnew\n", False)

    def test_generated_doc(self):
        self.verify("README.md", "<!-- Generated; do not edit -->\nnew\n", False)

    def test_symlink(self):
        Path("README.md").unlink()
        Path("README.md").symlink_to("backend/example.go")
        self.assertFalse(route.direct_commit(self.commit(self.base))[0])

    def test_multi_commit_revert_cannot_hide_behavior(self):
        self.write("frontend/example.tsx", "changed behavior\n")
        bad = self.commit(self.base)
        self.write("frontend/example.tsx", "export default () => <div className=\"old\">text</div>\n")
        final = self.commit(bad)
        with self.assertRaises(route.GateError):
            route.check_range(self.base, final)

    def test_real_hook_cannot_skip_route(self):
        self.write("frontend/example.tsx", "changed behavior\n")
        bad = self.commit(self.base)
        # Copy only fixture scripts so the real hook resolves the fixture root.
        import shutil
        Path("scripts").mkdir()
        shutil.copy(route.ROOT / "scripts/verify-delivery-route.py", "scripts/")
        hook = route.ROOT / "frontend/.vite-hooks/pre-push"
        line = f"refs/heads/feature {bad} refs/heads/main {self.base}\n"
        result = subprocess.run(["sh", str(hook), "github", "fixture"], input=line,
                                text=True, capture_output=True, env=dict(os.environ, SKIP_VERIFY="1"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("use a PR", result.stderr)
        self.write("frontend/example.tsx", "export default () => <div className=\"old\">text</div>\n")
        Path("scripts/verify-delivery-route.py").unlink()
        self.write("README.md", "ordinary docs\n")
        good = self.commit(self.base)
        shutil.copy(route.ROOT / "scripts/verify-delivery-route.py", "scripts/")
        line = f"refs/heads/main {good} refs/heads/main {self.base}\n"
        result = subprocess.run(["sh", str(hook), "github", "fixture"], input=line,
                                text=True, capture_output=True, env=dict(os.environ, SKIP_VERIFY="1"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pure document", result.stdout)

    def test_true_merged_pr_receipt(self):
        self.write("frontend/example.tsx", "changed behavior\n")
        head = self.commit(self.base)
        with patch.object(route, "github_pr_receipt", return_value=True):
            route.check_range(self.base, head, repo="fixture/project")
        with patch.object(route, "github_pr_receipt", return_value=False):
            with self.assertRaises(route.GateError):
                route.check_range(self.base, head, repo="fixture/project")

    def test_go_example_output_is_not_prose(self):
        path = "backend/example_test.go"
        self.write(path, 'package main\nfunc Example() {\n println("old")\n // Output: old\n}\n')
        base = self.commit(self.base)
        self.write(path, 'package main\nfunc Example() {\n println("old")\n // Output: new\n}\n')
        self.assertFalse(route.direct_commit(self.commit(base))[0])

    def test_generated_quote_and_known_path(self):
        self.assertFalse(route.pure_document("docs/tutorial.md", b"> Generated; do not edit\n", b"> Generated; do not edit\n\n"))
        self.assertFalse(route.pure_document("docs/observability/alerting-rules.md", b"old", b"new"))

    def test_mirror_requires_canonical_main_and_receipt(self):
        self.write("frontend/example.tsx", "changed behavior\n")
        head = self.commit(self.base)
        url = "git@gitlab.com:sumery/ecommerce.git"
        with patch.object(route, "github_main_sha", return_value=head), patch.object(route, "github_pr_receipt", return_value=True):
            route.pre_push("origin", url, self.base, head)
            with self.assertRaises(route.GateError):
                route.pre_push("github", "git@github.com:lens077/ecommerce.git", self.base, head)
            with self.assertRaises(route.GateError):
                route.pre_push("origin", "https://gitlab.com/other/ecommerce.git", self.base, head)
        with patch.object(route, "github_main_sha", return_value=self.base), patch.object(route, "github_pr_receipt", return_value=True):
            with self.assertRaisesRegex(route.GateError, "current canonical"):
                route.pre_push("origin", url, self.base, head)
        with patch.object(route, "github_main_sha", return_value=head), patch.object(route, "github_pr_receipt", return_value=False):
            with self.assertRaisesRegex(route.GateError, "use a PR"):
                route.pre_push("origin", url, self.base, head)
        with patch.object(route, "github_main_sha", side_effect=[head, self.base]), patch.object(route, "github_pr_receipt", return_value=True):
            with self.assertRaisesRegex(route.GateError, "advanced"):
                route.pre_push("origin", url, self.base, head)

    def test_invalid_receipt(self):
        fake = [[{"merged_at":"now","merge_commit_sha":"not-head","base":{"ref":"main","repo":{"full_name":"fixture/project"}}}]]
        import json
        with patch.object(route.subprocess, "check_output", return_value=json.dumps(fake).encode()):
            self.assertFalse(route.github_pr_receipt("fixture/project","head","main"))


if __name__ == "__main__":
    unittest.main()
