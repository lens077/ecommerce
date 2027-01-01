#!/usr/bin/env python3
"""Publish a fully verified pre release manifest candidate to a normal PR.

Run in the release CI checkout of main, only after promote-release.py and parity
succeeded. This never merges a PR, pushes main, force-pushes or writes GitLab.
"""
import argparse
import importlib.util
import json
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "lens077/ecommerce"
SHA = re.compile(r"[a-f0-9]{40}\Z")
SPEC = importlib.util.spec_from_file_location("promote", ROOT / "scripts/promote-release.py")
promote = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(promote)


def require(cond, message):
    if not cond:
        raise ValueError(message)


def git(*args, data=None):
    return subprocess.check_output(["git", *args], cwd=ROOT, input=data).decode().strip()


def blob(rev, path):
    return subprocess.check_output(["git", "show", f"{rev}:{path}"], cwd=ROOT).decode()


def ancestor(a, b):
    return subprocess.run(["git", "merge-base", "--is-ancestor", a, b], cwd=ROOT,
                          capture_output=True).returncode == 0


def validate_github_origin():
    allowed = {"https://github.com/lens077/ecommerce", "https://github.com/lens077/ecommerce.git",
               "git@github.com:lens077/ecommerce.git", "ssh://git@github.com/lens077/ecommerce.git"}
    fetch_urls = git("remote", "get-url", "--all", "origin").splitlines()
    push_urls = git("remote", "get-url", "--push", "--all", "origin").splitlines()
    require(len(fetch_urls) == len(push_urls) == 1 and fetch_urls[0] in allowed and push_urls[0] in allowed,
            "origin must be the single canonical GitHub repository; no GitLab or unknown remote")


def remote_sha(ref):
    rows = git("ls-remote", "origin", ref).splitlines()
    if not rows:
        return None
    require(len(rows) == 1 and rows[0].split()[1] == ref, "ambiguous remote ref")
    sha = rows[0].split()[0]
    require(SHA.fullmatch(sha), "invalid remote ref SHA")
    return sha


def release_tag_sha(version):
    ref = f"refs/tags/{version}"
    rows = git("ls-remote", "origin", ref, ref + "^{}").splitlines()
    refs = {name: sha for sha, name in (r.split() for r in rows)}
    return refs.get(ref + "^{}", refs.get(ref))


def paths_for(services):
    return sorted(["helm/values.yaml",
                   *[f"backend/services/{s}/deploy/base/deployment.yaml" for s in services],
                   "frontend/apps/consumer/deploy/pre/rollout.yaml",
                   "frontend/apps/consumer-next/deploy/base/consumer-next.yaml"])


def verify_receipt(receipt, version):
    services = promote.inventory()
    require(receipt["environment"] == "pre" and receipt["version"] == version,
            "receipt must be for this pre release")
    require(receipt["services"] == services, "service inventory changed since artifact verification")
    digests = receipt["digests"]
    require(set(digests) == set(services) | {"frontend", "consumer-next", "dbmigrate"},
            "incomplete release digest set")
    require(all(re.fullmatch(r"sha256:[a-f0-9]{64}", d) for d in digests.values()),
            "invalid release digest")
    return services, digests


def verify_no_downgrade(base_values, version, services):
    """Old tag retry must not silently undo a newer pre release."""
    target = tuple(map(int, version.split(".")))
    for chart in [*services, "frontend", "consumer-next", "dbmigrate"]:
        repo = "ecommerce-frontend" if chart == "frontend" else chart
        m = re.search(rf'^\s+repository: "ccr\.ccs\.tencentyun\.com/sumery/{re.escape(repo)}",\n\s+tag: "([^"]+)",$',
                      base_values, re.MULTILINE)
        require(m is not None, f"existing image pin missing: {chart}")
        prior = m[1].split("@", 1)[0]
        if promote.SEMVER.fullmatch(prior):
            require(tuple(map(int, prior.split("."))) <= target, f"old release would downgrade {chart}: {prior}")


def planned_at(commit, services, digests, version):
    """Rebuild the exact promotion from immutable Git blobs, not candidate scripts."""
    with tempfile.TemporaryDirectory(prefix="release-manifest-") as folder:
        root = Path(folder)
        for name in paths_for(services):
            p = root / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(blob(commit, name))
        return {str(p.relative_to(root)): text for p, text in
                promote.plan_changes(root, services, "pre", version, digests).items()}


def changed_paths(a, b=None):
    args = ["diff", "--name-only", "--no-renames", "-z", a]
    if b:
        args.append(b)
    return set(subprocess.check_output(["git", *args], cwd=ROOT).decode().split("\0")) - {""}


def prior_candidate_is_generated(base, previous, services, digests, version):
    """Reject human edits/history outside this generated manifest-only branch."""
    common = git("merge-base", base, previous)
    expected = planned_at(common, services, digests, version)
    allowed = set(expected)
    require(changed_paths(common, previous) <= allowed, "existing candidate contains unrelated files")
    for commit in git("rev-list", f"{base}..{previous}").splitlines():
        first_parent = git("rev-parse", commit + "^1")
        require(changed_paths(first_parent, commit) <= allowed,
                "existing candidate history contains unrelated changes")
    require(all(blob(previous, path) == value for path, value in expected.items()),
            "existing candidate does not exactly match verified release pins; preserve it for review")


def candidate_parents(base, previous):
    if not previous or ancestor(previous, base):
        return [base]
    # Fresh candidate tree comes only from current main + verified pin edit.
    # Retain prior generated head as second parent, so update is fast-forward.
    return [base, previous]


def pr_lookup(branch):
    out = subprocess.check_output(["gh", "api", "-X", "GET", f"repos/{REPO}/pulls",
                                   "-f", "state=all", "-f", "base=main",
                                   "-f", f"head=lens077:{branch}", "-f", "per_page=100"], cwd=ROOT)
    prs = json.loads(out)
    require(len(prs) < 100, "too many release PR matches")
    require(all(p["head"]["repo"] and p["head"]["repo"]["full_name"] == REPO
                and p["head"]["ref"] == branch and p["base"]["repo"]["full_name"] == REPO
                and p["base"]["ref"] == "main" for p in prs), "unexpected release PR identity")
    require(len(prs) <= 1, "ambiguous release history")
    return prs[0] if prs else None


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--version", required=True)
    p.add_argument("--source-sha", required=True)
    p.add_argument("--run-id", required=True)
    p.add_argument("--receipt", type=Path, required=True)
    args = p.parse_args()
    require(promote.SEMVER.fullmatch(args.version) and SHA.fullmatch(args.source_sha)
            and re.fullmatch(r"[1-9][0-9]*", args.run_id), "invalid release identity")
    validate_github_origin()
    base = git("rev-parse", "HEAD")
    require(remote_sha("refs/heads/main") == base, "main advanced after parity; retry release candidate")
    require(release_tag_sha(args.version) == args.source_sha, "release tag no longer matches build source SHA")
    services, digests = verify_receipt(json.loads(args.receipt.read_text()), args.version)
    verify_no_downgrade(blob(base, "helm/values.yaml"), args.version, services)
    expected = planned_at(base, services, digests, args.version)
    changes = changed_paths(base)
    require(changes <= set(expected), "unexpected changed paths, refusing candidate")
    require(not git("ls-files", "--others", "--exclude-standard"), "unexpected untracked files")
    require(all((ROOT / path).read_text() == value for path, value in expected.items()),
            "candidate does not match verified plan")
    branch = "release/manifests-v" + args.version
    pr = pr_lookup(branch)
    if not changes:
        print(f"Release {args.version} already pinned on main; no candidate or deployment created.")
        return
    require(not pr or pr["state"] == "open", "release PR already closed/merged; use a separate reviewed rollback/new release")
    previous = remote_sha("refs/heads/" + branch)
    if pr:
        require(previous == pr["head"]["sha"], "release PR/branch changed during observation")
    if previous:
        git("fetch", "--quiet", "--no-tags", "origin", f"refs/heads/{branch}")
        require(git("rev-parse", "FETCH_HEAD") == previous, "candidate branch advanced during fetch")
        prior_candidate_is_generated(base, previous, services, digests, args.version)
    # Only stage the generated file set; never stage unrelated checkout contents.
    git("add", "--", *sorted(changes))
    tree = git("write-tree")
    if previous and ancestor(base, previous) and git("rev-parse", previous + "^{tree}") == tree:
        head = previous
    else:
        parents = candidate_parents(base, previous)
        parent_args = [part for sha in parents for part in ("-p", sha)]
        message = (f"ci: promote pre release {args.version} manifests\n\n"
                   f"Release source: {args.source_sha}\nActions run: {args.run_id}\n")
        head = git("-c", "user.name=github-actions[bot]", "-c",
                   "user.email=github-actions[bot]@users.noreply.github.com",
                   "commit-tree", tree, *parent_args, data=message.encode())
        require(SHA.fullmatch(head), "invalid candidate commit")
        require(remote_sha("refs/heads/main") == base, "main advanced before candidate push")
        require(remote_sha("refs/heads/" + branch) == previous, "candidate branch advanced before push")
        git("push", "origin", f"{head}:refs/heads/{branch}")
    require(remote_sha("refs/heads/" + branch) == head, "published candidate SHA mismatch")
    if not pr:
        body = (f"Release tag: `{args.version}`\nSource SHA: `{args.source_sha}`\n"
                f"Build/registry verification + Helm/raw parity: https://github.com/{REPO}/actions/runs/{args.run_id}\n\n"
                "Only pre manifest pins. Existing PR CI and independent admission must pass. "
                "No production deploy or GitLab main synchronization is performed by this workflow.")
        subprocess.run(["gh", "api", "-X", "POST", f"repos/{REPO}/pulls",
                        "-f", "base=main", "-f", f"head={branch}",
                        "-f", f"title=ci: promote pre release {args.version} manifests", "-f", f"body={body}"],
                       cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    observed = pr_lookup(branch)
    require(observed and observed["state"] == "open" and observed["head"]["sha"] == head,
            "release PR not verified on candidate SHA")
    print(f"Release manifest candidate {observed['html_url']} head={head} base={base}; await PR CI + admission; no main/cluster write.")


if __name__ == "__main__":
    main()
