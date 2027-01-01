#!/usr/bin/env python3
"""Verify a complete multiarch release and update both deployment representations.

This only edits repository files: it never pushes Git or changes a cluster.
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEMVER = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\Z")


def replace_once(text, pattern, replacement):
    result, count = re.subn(pattern, lambda m: replacement(m), text, flags=re.MULTILINE)
    if count != 1:
        raise ValueError(f"expected one match, got {count}: {pattern}")
    return result


def replace_all_at_least_once(text, pattern, replacement):
    """Same image may legitimately appear more than once in one manifest (e.g. an init container
    that seeds a volume from the app image, consumer-next since 2026-09-15); every occurrence
    must move to the same version@digest together."""
    result, count = re.subn(pattern, lambda m: replacement(m), text, flags=re.MULTILINE)
    if count < 1:
        raise ValueError(f"expected at least one match, got 0: {pattern}")
    return result


def require_platforms(index):
    platforms = {(m.get('platform', {}).get('os'), m.get('platform', {}).get('architecture'))
                 for m in index.get('manifests', [])}
    if not {('linux', 'amd64'), ('linux', 'arm64')} <= platforms:
        raise ValueError('release index must include linux/amd64 and linux/arm64')


def inventory():
    # 排除 out_of_repo 服务（shop/qqbot 等）：它们只是网关拓扑占位，本仓没有镜像块
    # 和 backend/services/<s>/deploy，plan_changes 的正则会找不到锚点。
    # 事故：2026-11-11 push 被 verify-quick 的 promote 回归拦下——6be73825 把 shop/qqbot
    # 写进 .service-matrix.yaml 后未同步这里，4 个测试 ValueError/FileNotFoundError。
    return json.loads(subprocess.check_output(
        ['yq', '-o=json',
         '.services | to_entries | map(select(.value.out_of_repo != true) | .key)',
         str(ROOT / '.service-matrix.yaml')]))


def plan_changes(root, services, environment, version, digests):
    """Plan all changes before writing, preserving hand-written KYAML formatting.

    两份部署真相源都是 KYAML(scripts/verify-kyaml.sh 强制),所以下面每条正则都锚定
    `键: "值",` 这个形状——值一律双引号、行尾一律逗号。块式 YAML 时代的裸值锚点
    (`tag: 1.7.7` / `newTag: 1.7.7`)在 KYAML 下一个都不匹配,改格式必须同步改这里。
    KYAML 顺带消掉了一处分支:prod 的 10 个服务与两个前端此前形状不同(单行 flow vs 多行块),
    要两套正则;现在统一成 `<chart>: { image: { tag: "…", }, },`,一套就够。
    """
    changes = {}
    values_path = root / 'helm' / ('values.yaml' if environment == 'pre' else 'values-prod.yaml')
    values = values_path.read_text()
    for chart in [*services, 'frontend', 'consumer-next']:
        repo = 'ecommerce-frontend' if chart == 'frontend' else chart
        image = f'ccr.ccs.tencentyun.com/sumery/{repo}'
        pin = version + '@' + digests[chart]
        if environment == 'pre':
            # repository 与 tag 是相邻两行,用 repository 锚定这是哪个服务。
            values = replace_once(
                values, rf'(^\s+repository: "{re.escape(image)}",\n\s+tag: ")[^"]+(",)$',
                lambda m: m[1] + pin + m[2])
        else:
            # frontend 在 image 前还有 rollouts/replicaCount；其余 chart 的 image 紧邻服务键。
            # 以当前服务块到下一个同级服务键为边界，不能跨块误改另一个 tag。
            block = rf'(^  {re.escape(chart)}: \{{\n(?s:(?:(?!^  [a-z][a-z-]*: \{{).)*?)^    image: \{{\n^      tag: ")[^"]+(",)$'
            values = replace_once(values, block, lambda m: m[1] + pin + m[2])
        if environment == 'prod':
            if chart in services:
                path = root / f'backend/services/{chart}/deploy/overlays/prod/kustomization.yaml'
            else:
                app = 'consumer' if chart == 'frontend' else 'consumer-next'
                path = root / f'frontend/apps/{app}/deploy/overlays/prod/kustomization.yaml'
            text = path.read_text()
            text = replace_once(text, r'^(    newTag: )"[^"]*",$',
                                lambda m: m[1] + json.dumps(version) + ',')
            if re.search(r'^    digest:', text, flags=re.MULTILINE):
                text = replace_once(text, r'^(    digest: )"[^"]*",$',
                                    lambda m: m[1] + json.dumps(digests[chart]) + ',')
            else:
                text = replace_once(text, r'^(    newTag: "[^"]*",)$',
                                    lambda m: m[1] + '\n    digest: ' + json.dumps(digests[chart]) + ',')
        else:
            if chart in services:
                path = root / f'backend/services/{chart}/deploy/base/deployment.yaml'
            elif chart == 'frontend':
                # 2026-09-24 起 pre 的 frontend 是 Argo Rollout（Blue-Green），Deployment 只在 overlays/prod。
                path = root / 'frontend/apps/consumer/deploy/pre/rollout.yaml'
            else:
                path = root / 'frontend/apps/consumer-next/deploy/base/consumer-next.yaml'
            text = replace_all_at_least_once(
                path.read_text(), rf'^(\s+image: "){re.escape(image)}:[^"]+(",)$',
                lambda m: m[1] + image + ':' + pin + m[2])
        changes[path] = text
    # The migration image is a release artifact, not a running business service.
    pin = version + '@' + digests['dbmigrate']
    if environment == 'pre':
        values = replace_once(values, r'(^\s+repository: "ccr\.ccs\.tencentyun\.com/sumery/dbmigrate",\n\s+tag: ")[^"]+(",)$',
                              lambda m: m[1] + pin + m[2])
    else:
        values = replace_once(values, r'(^    migrations: \{\n      image: \{\n        tag: ")[^"]+(",)$',
                              lambda m: m[1] + pin + m[2])
    changes[values_path] = values
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--environment', choices=['pre', 'prod'], required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--check', action='store_true', help='verify registry and edit plan without writing')
    parser.add_argument('--receipt', type=Path, help='write verified digest receipt after successful parity (CI temporary file)')
    args = parser.parse_args()
    if args.check and args.receipt:
        parser.error('--receipt requires successful write and parity, not --check')
    if not SEMVER.fullmatch(args.version):
        parser.error('version must be canonical X.Y.Z; sha/emergency tags cannot be promoted')
    services = inventory()
    digests = {}
    for chart in [*services, 'frontend', 'consumer-next', 'dbmigrate']:
        repo = 'ecommerce-frontend' if chart == 'frontend' else chart
        ref = f'ccr.ccs.tencentyun.com/sumery/{repo}:{args.version}'
        # Resolve once, then inspect by digest so the pin matches the checked content.
        descriptor = json.loads(subprocess.check_output([
            'docker', 'buildx', 'imagetools', 'inspect', ref, '--format', '{{json .Manifest}}']))
        digest = descriptor['digest']
        if not re.fullmatch(r'sha256:[0-9a-f]{64}', digest):
            raise ValueError(f'invalid registry digest for {ref}')
        raw = subprocess.check_output(['docker', 'buildx', 'imagetools', 'inspect',
                                       ref.split(':')[0] + '@' + digest, '--raw'])
        require_platforms(json.loads(raw))
        digests[chart] = digest
        print(f'verified {ref}@{digest}')
    changes = plan_changes(ROOT, services, args.environment, args.version, digests)
    if args.check:
        print(f'check passed: {len(changes)} files would change; nothing written')
        return
    # All registry lookups and replacement assertions have succeeded before the first write.
    originals = {p: p.read_text() for p in changes}
    try:
        for path, text in changes.items():
            path.write_text(text)
        subprocess.run(['bash', str(ROOT / 'scripts/verify-deploy-parity.sh')], check=True, cwd=ROOT)
    except BaseException:
        for path, text in originals.items():
            path.write_text(text)
        raise
    if args.receipt:
        args.receipt.write_text(json.dumps({'environment': args.environment, 'version': args.version,
                                            'services': services, 'digests': digests}, sort_keys=True) + '\n')
    print('Both manifests updated and parity verified; review the diff before commit/deploy.')


if __name__ == '__main__':
    main()
