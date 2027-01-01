#!/usr/bin/env python3
"""Fail-closed delivery classification for Hernes local hook and CI audit.

A verified GitHub merge receipt is read-only server evidence; local pre-push
does not trust a commit message, author, PR number, or caller-supplied bypass.
"""
import argparse
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ZERO = "0" * 40
CANONICAL_GITHUB = "lens077/ecommerce"
CANONICAL_GITLAB_URLS = {
    "git@gitlab.com:sumery/ecommerce.git",
    "ssh://git@gitlab.com/sumery/ecommerce.git",
    "https://gitlab.com/sumery/ecommerce.git",
    "https://gitlab.com/sumery/ecommerce",
}


class GateError(Exception):
    pass


def git(*args):
    result = subprocess.run(["git", *args], capture_output=True)
    if result.returncode:
        raise GateError("Git failed: " + " ".join(args[:2]))
    return result.stdout


def resolve(ref):
    return git("rev-parse", "--verify", ref + "^{commit}").decode().strip()


def metadata(body):
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if "\0" in text or re.search(r"(?im)<!--[^>]*(?:generated|do not edit|自动生成)|^\s*>\s*(?:自动生成|generated\b|do not edit\b)", text[:4096]):
        return None
    if text.startswith("---\n"):
        end = text.find("\n---\n", 4)
        if end < 0:
            return None
        return text[:end + 5]
    return ""


def pure_document(path, old, new):
    p = PurePosixPath(path)
    # Only designated human documentation; harness instructions, manifests,
    # generated site source and domain/design contracts remain PR-reviewed.
    allowed = path in {"README.md", "README.zh-CN.md", "README.en.md", "README.ja.md"}
    allowed |= (len(p.parts) > 1 and p.parts[0] == "docs" and p.suffix == ".md"
                and p.parts[1] not in {"agents", "design", "architecture"}
                and not any(part in {"AGENTS.md", "SKILL.md"} for part in p.parts)
                and p.name not in {"README.md", "SECURITY-HARDENED.md", "SECURITY-HARDENING.md",
                                   "PRODUCTION-RELEASE.md", "DEVOPS.md", "INFRASTRUCTURE-OPERATIONS.md"})
    if not allowed or path == "docs/observability/alerting-rules.md":
        return False
    before, after = metadata(old), metadata(new)
    return before is not None and before == after


def go_comments(old, new):
    try:
        with tempfile.TemporaryDirectory(prefix="hernes-delivery-") as tmp:
            a, b = Path(tmp, "old.go"), Path(tmp, "new.go")
            a.write_bytes(old)
            b.write_bytes(new)
            env = dict(os.environ, GO111MODULE="off", GOTOOLCHAIN="local")
            proc = subprocess.run(["go", "run", str(ROOT / "scripts/classify-go-comments.go"), "--", str(a), str(b)],
                                  cwd=tmp, env=env, capture_output=True, timeout=60)
            return proc.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def direct_commit(commit):
    parents = git("rev-list", "--parents", "-n", "1", commit).decode().split()[1:]
    if len(parents) != 1:
        return False, "merge/root commit requires PR proof"
    parent = parents[0]
    fields = git("diff-tree", "--no-commit-id", "--raw", "-r", "-z", "--no-renames", parent, commit).split(b"\0")
    if fields[-1] != b"":
        raise GateError("unparseable Git diff")
    fields.pop()
    if len(fields) % 2:
        raise GateError("unparseable Git diff record")
    if not fields:
        return False, "empty commit"
    pairs = iter(fields)
    for header, path_bytes in zip(pairs, pairs):
        fields_ = header.decode("ascii").split()
        if len(fields_) != 5:
            raise GateError("unparseable Git change")
        old_mode, new_mode, old_oid, new_oid, status = fields_
        path = path_bytes.decode("utf-8", errors="strict")
        # Disallow symlinks, executable permission changes, renames, deletes,
        # binary assets, submodules. Additions are permitted only for docs.
        if status not in ("A", "M") or new_mode != "100644" or old_mode not in (":100644", ":000000"):
            return False, path + ": non-ordinary file mutation"
        if status == "M" and old_mode != ":100644":
            return False, path + ": mode change"
        old = b"" if status == "A" else git("cat-file", "blob", old_oid)
        new = git("cat-file", "blob", new_oid)
        if pure_document(path, old, new):
            continue
        if status == "M" and path.startswith("backend/") and path.endswith(".go") and not path.endswith("_test.go") and go_comments(old, new):
            continue
        return False, path + ": behavior, policy, generated or unverified change"
    return True, "pure document / proven simple Go comment replacement"


def github_pr_receipt(repo, commit, branch):
    """Read the real merge receipt from GitHub, not author-controlled metadata."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise GateError("invalid repository")
    try:
        output = subprocess.check_output(
            ["gh", "api", "--paginate", "--slurp",
             f"repos/{repo}/commits/{commit}/pulls?per_page=100"],
            stderr=subprocess.PIPE, timeout=45)
        pages = json.loads(output)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise GateError("cannot verify GitHub PR receipt") from exc
    for page in pages:
        for pr in page:
            if (pr.get("merged_at") and pr.get("merge_commit_sha") == commit
                    and pr.get("base", {}).get("ref") == branch
                    and pr.get("base", {}).get("repo", {}).get("full_name", "").lower() == repo.lower()):
                return True
    return False


def github_main_sha(repo):
    try:
        result = subprocess.check_output(
            ["gh", "api", f"repos/{repo}/git/ref/heads/main", "--jq", ".object.sha"],
            stderr=subprocess.PIPE, timeout=45).decode().strip()
    except (OSError, subprocess.SubprocessError, UnicodeError) as exc:
        raise GateError("cannot verify canonical GitHub main") from exc
    if not re.fullmatch(r"[a-f0-9]{40}", result):
        raise GateError("invalid canonical GitHub main SHA")
    return result


def check_range(before, after, repo=None, branch="main", mirror=False):
    if before == ZERO or after == ZERO:
        raise GateError("creating or deleting main is not a permitted direct push")
    before, after = resolve(before), resolve(after)
    if subprocess.run(["git", "merge-base", "--is-ancestor", before, after]).returncode:
        raise GateError("non-fast-forward main update")
    commits = git("rev-list", "--first-parent", "--reverse", before + ".." + after).decode().split()
    # before must be on the first-parent chain: don't accept a merge whose
    # unrelated branch swallows the previous main through a secondary parent.
    if commits and git("rev-parse", commits[0] + "^1").decode().strip() != before:
        raise GateError("main first-parent continuity lost")
    mirror_verified = False
    for commit in commits:
        allowed, reason = direct_commit(commit)
        if not allowed:
            if mirror and not mirror_verified:
                if repo != CANONICAL_GITHUB or github_main_sha(repo) != after:
                    raise GateError("GitLab mirror must equal current canonical GitHub main")
                mirror_verified = True
            if repo and github_pr_receipt(repo, commit, branch):
                print(f"delivery {commit[:12]}: verified GitHub merged PR")
                continue
            raise GateError(f"{commit[:12]}: {reason}; use a PR")
        print(f"delivery {commit[:12]}: {reason}")
    if mirror_verified and github_main_sha(repo) != after:
        raise GateError("canonical GitHub main advanced during mirror verification")


def pre_push(remote_name, remote_url, before, after):
    # An exact, already merged GitHub main may be mirrored to the known GitLab
    # origin. Never allow candidate code or a caller-provided PR number instead.
    mirror = remote_name == "origin" and remote_url in CANONICAL_GITLAB_URLS
    check_range(before, after, repo=CANONICAL_GITHUB if mirror else None, mirror=mirror)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    hooks = sub.add_parser("pre-push")
    hooks.add_argument("--remote-name", default="")
    hooks.add_argument("--remote-url", default="")
    ci = sub.add_parser("audit-main")
    ci.add_argument("--before", required=True)
    ci.add_argument("--after", required=True)
    ci.add_argument("--repository", required=True)
    try:
        args = parser.parse_args()
        if args.command == "pre-push":
            for line in sys.stdin:
                local_ref, local_sha, remote_ref, remote_sha = line.split()
                if remote_ref == "refs/heads/main":
                    pre_push(args.remote_name, args.remote_url, remote_sha, local_sha)
        else:
            check_range(args.before, args.after, repo=args.repository)
        return 0
    except (GateError, ValueError, UnicodeError, OSError) as exc:
        print(f"delivery-route: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
