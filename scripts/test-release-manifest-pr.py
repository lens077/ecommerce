#!/usr/bin/env python3
"""Exercise release PR publication against disposable local Git + mocked GitHub API."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("release", Path(__file__).with_name("release-manifest-pr.py"))
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class CandidateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="release-pr-fixture-")
        self.root = Path(self.temp.name, "repo")
        self.remote = Path(self.temp.name, "remote.git")
        self.root.mkdir()
        self.real_check = subprocess.check_output
        self.real_run = subprocess.run
        self.root_patch = patch.object(release, "ROOT", self.root)
        self.root_patch.start()
        self.services = ["product"]
        self.inventory_patch = patch.object(release.promote, "inventory", return_value=self.services)
        self.inventory_patch.start()
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.real_check(["git", "init", "--bare", "-q", str(self.remote)])
        self.git("remote", "add", "origin", str(self.remote))
        self.version = "1.9.0"
        self.charts = ["product", "frontend", "consumer-next", "dbmigrate"]
        self.digests = {chart:"sha256:"+str(i)*64 for i,chart in enumerate(self.charts,1)}
        values = "\n".join('    repository: "ccr.ccs.tencentyun.com/sumery/'+("ecommerce-frontend" if chart=="frontend" else chart)+'",\n    tag: "1.8.8@sha256:'+"0"*64+'",' for chart in self.charts)+"\n"
        self.write("helm/values.yaml",values)
        for p,c in zip(["backend/services/product/deploy/base/deployment.yaml",
                        "frontend/apps/consumer/deploy/pre/rollout.yaml",
                        "frontend/apps/consumer-next/deploy/base/consumer-next.yaml"],
                       ["product","ecommerce-frontend","consumer-next"]):
            self.write(p, '    image: "ccr.ccs.tencentyun.com/sumery/'+c+':1.8.8@sha256:'+"0"*64+'",\n')
        self.write("README.md","initial\n")
        self.base=self.commit()
        self.git("update-ref","refs/heads/main",self.base)
        self.git("tag",self.version,self.base)
        self.git("push","-q","origin","main",f"refs/tags/{self.version}")
        self.tag_sha=self.base
        self.receipt=Path(self.temp.name,"receipt.json")
        self.receipt.write_text(json.dumps({"environment":"pre","version":self.version,
                                            "services":self.services,"digests":self.digests}))
        self.pr=None
        self.created=0
        self.branch="release/manifests-v"+self.version

    def tearDown(self):
        self.inventory_patch.stop()
        self.root_patch.stop()
        self.temp.cleanup()

    def git(self,*args,data=None):
        return self.real_check(["git",*args],cwd=self.root,input=data).decode().strip()

    def write(self,name,text):
        p=self.root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)

    def commit(self,parent=None):
        self.git("add","-A")
        args=["commit-tree",self.git("write-tree")]
        if parent:args+=["-p",parent]
        return self.git(*args,data=b"fixture only\n")

    def apply_plan(self):
        for p,text in release.promote.plan_changes(self.root,self.services,"pre",self.version,self.digests).items():
            p.write_text(text)

    def gh_check(self,cmd,*args,**kwargs):
        if cmd[:4]==["gh","api","-X","GET"]:
            if self.pr:
                self.pr["head"]["sha"]=release.remote_sha("refs/heads/"+self.branch)
            return json.dumps([] if not self.pr else [self.pr]).encode()
        return self.real_check(cmd,*args,**kwargs)

    def gh_run(self,cmd,*args,**kwargs):
        if cmd[:4]==["gh","api","-X","POST"]:
            self.created+=1
            self.pr={"state":"open","html_url":"https://fixture.invalid/pr/1",
                     "head":{"repo":{"full_name":release.REPO},"ref":self.branch,
                             "sha":release.remote_sha("refs/heads/"+self.branch)},
                     "base":{"repo":{"full_name":release.REPO},"ref":"main"}}
            return subprocess.CompletedProcess(cmd,0)
        return self.real_run(cmd,*args,**kwargs)

    def execute(self):
        argv=["release-manifest-pr.py","--version",self.version,"--source-sha",self.tag_sha,
              "--run-id","123","--receipt",str(self.receipt)]
        with patch.object(sys,"argv",argv),patch.object(subprocess,"check_output",self.gh_check),patch.object(subprocess,"run",self.gh_run),patch.object(release,"validate_github_origin"):
            release.main()

    def head(self):
        return release.remote_sha("refs/heads/"+self.branch)

    def test_publish_and_idempotent_retry(self):
        self.apply_plan();self.execute();a=self.head()
        self.assertTrue(release.ancestor(self.base,a))
        self.assertEqual(self.created,1)
        self.assertEqual(release.remote_sha("refs/heads/main"),self.base)
        self.execute()
        self.assertEqual(self.created,1);self.assertEqual(self.head(),a)

    def test_update_after_main_advances_nonforce(self):
        self.apply_plan();self.execute();old=self.head()
        self.git("reset","--hard",self.base)
        self.write("README.md","new unrelated prose\n")
        newbase=self.commit(self.base)
        self.git("update-ref","refs/heads/main",newbase)
        self.git("push","-q","origin","main")
        self.apply_plan();self.execute();new=self.head()
        self.assertNotEqual(old,new)
        self.assertTrue(release.ancestor(old,new))
        self.assertTrue(release.ancestor(newbase,new))
        self.assertEqual(release.changed_paths(newbase,new),set(release.paths_for(self.services)))
        self.assertEqual(self.created,1)
        self.assertEqual(release.remote_sha("refs/heads/main"),newbase)

    def test_existing_candidate_human_edit_refused(self):
        self.apply_plan();self.execute();old=self.head()
        self.git("fetch","-q","origin",f"refs/heads/{self.branch}")
        self.git("reset","--hard",old)
        self.write("README.md","human edit\n")
        altered=self.commit(old)
        self.git("push","-q","origin",f"{altered}:refs/heads/{self.branch}")
        self.git("reset","--hard",self.base);self.apply_plan()
        with self.assertRaisesRegex(ValueError,"unrelated"):
            self.execute()
        self.assertEqual(self.head(),altered)

    def test_unexpected_config_refused(self):
        self.apply_plan();self.write("README.md","unrelated")
        with self.assertRaisesRegex(ValueError,"unexpected changed"):
            self.execute()
        self.assertIsNone(self.head())

    def test_wrong_digest_refused(self):
        self.apply_plan();p=self.root/"helm/values.yaml"
        p.write_text(p.read_text().replace("sha256:"+"1"*64,"sha256:"+"9"*64))
        with self.assertRaisesRegex(ValueError,"does not match"):
            self.execute()
        self.assertIsNone(self.head())

    def test_old_release_downgrade_refused(self):
        values=(self.root/"helm/values.yaml").read_text().replace("1.8.8@","2.0.0@")
        with self.assertRaisesRegex(ValueError,"downgrade"):
            release.verify_no_downgrade(values,self.version,self.services)

    def test_incomplete_receipt_refused(self):
        r=json.loads(self.receipt.read_text());del r["digests"]["dbmigrate"]
        with self.assertRaisesRegex(ValueError,"incomplete"):
            release.verify_receipt(r,self.version)

    def test_wrong_remote_refused(self):
        with self.assertRaisesRegex(ValueError,"canonical GitHub"):
            release.validate_github_origin()
        # A legitimate fetch remote but a different pushurl must also fail.
        self.git("remote","set-url","origin","https://github.com/lens077/ecommerce.git")
        self.git("remote","set-url","--push","origin",str(self.remote))
        with self.assertRaisesRegex(ValueError,"canonical GitHub"):
            release.validate_github_origin()

    def test_workflow_has_no_direct_main_or_gitlab_write(self):
        text=(Path(__file__).resolve().parent.parent/".github/workflows/backend.yml").read_text()
        block=text.split("  update-manifests:",1)[1]
        self.assertIn("release-manifest-pr.py",block)
        self.assertNotIn("git push",block)
        self.assertNotIn("[skip ci]",block)
        self.assertNotIn("GITLAB_PUSH_TOKEN",block)
        self.assertIn("verify-deploy-parity.sh",block)


if __name__ == "__main__":
    unittest.main()
