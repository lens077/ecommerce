"""Run the real verify-quick entry point with independently failing parity checks."""
from itertools import product
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ENTRY = Path(__file__).resolve().parents[1] / "verify-quick.sh"


class VerifyQuickParity(unittest.TestCase):
    def test_reports_all_three_checks_and_rejects_any_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("frontend", "scripts", "bin"):
                (root / name).mkdir()
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)

            def stub(path, body="exit 0\n"):
                file = root / path
                file.write_text("#!/bin/sh\n" + body)
                file.chmod(0o755)

            for name in ("bin/pnpm", "bin/gitleaks", "scripts/sync-ts-gen.sh",
                         "scripts/gen-third-party-notices.sh"):
                stub(name)
            for name in ("test-sync-ts-gen.py", "verify-secrets.py", "verify-public-ips.py"):
                (root / "scripts" / name).touch()
            for name, key in (("verify-kyaml.sh", "KYAML"), ("verify-deploy-parity.sh", "PARITY")):
                stub("scripts/" + name, f'echo {key} >> trace\nexit "${key}"\n')
            (root / "scripts/test-promote-release.py").write_text(
                'import os\nwith open("trace", "a") as f: f.write("PROMOTE\\n")\n'
                'raise SystemExit(int(os.environ["PROMOTE"]))\n'
            )

            for rc in product(("0", "1"), repeat=3):
                with self.subTest(rc=rc):
                    (root / "trace").write_text("")
                    env = dict(PATH=f"{root}/bin:{os.environ['PATH']}", HOME=tmp, TMPDIR=tmp,
                               **dict(zip(("KYAML", "PARITY", "PROMOTE"), rc)))
                    result = subprocess.run(["bash", str(ENTRY), "frontend"], cwd=root, env=env,
                                            capture_output=True, text=True, timeout=30)
                    self.assertEqual((root / "trace").read_text().splitlines(),
                                     ["KYAML", "PARITY", "PROMOTE"])
                    self.assertEqual(result.returncode, int("1" in rc), result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
