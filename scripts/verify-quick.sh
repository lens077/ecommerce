#!/usr/bin/env bash
# verify-quick.sh — 提交前验收锚点的一键并行版。
#
# 动机(2026-08-21,对照腾讯《Multi-Agent 工作流降本》复盘):
#   ① 后端链(go build/vet/test -short)与前端 pnpm ready 无数据依赖,串行跑
#      白白多等一侧;② 全量输出在 AI 修复循环里反复进上下文——绿的部分是纯噪音。
# 因此:两侧并行跑;每侧绿了只打一行摘要,红了只打该侧日志尾部(默认 60 行)。
# 完整日志始终落在临时文件里,路径在摘要中给出,需要时自己看。
#
# 用法:
#   scripts/verify-quick.sh            # 前后端都跑
#   scripts/verify-quick.sh backend    # 只跑后端
#   scripts/verify-quick.sh frontend   # 只跑前端
#
# 注意:这是「最便宜的适用验证」入口,不替代按需锚点——
#   改了 .service-matrix.yaml 或 .network-topology.yaml 仍要跑 backend/structcheck(已含在 -short 全量里),
#   改了 context/ 或 AGENTS.md 要跑 scripts/verify-context.sh。
# 部署清单 parity(helm/ 与裸 manifest 渲染同一套对象)与晋级脚本回归也在这里并行跑:缺 helm/yq 直接红,不跳过。
# 敏感数据扫描与前后端并行执行，只打印 path:line:kind，不把疑似值带进日志。
set -uo pipefail

root=$(git rev-parse --show-toplevel) || { echo "verify-quick: 不在 git 仓库内" >&2; exit 2; }
cd "$root" || exit 2

want=${1:-all}
case "$want" in all|backend|frontend) ;; *) echo "用法: $0 [backend|frontend]" >&2; exit 2 ;; esac

tail_lines=${VERIFY_QUICK_TAIL:-60}
logdir=$(mktemp -d "${TMPDIR:-/tmp}/verify-quick.XXXXXX")

run_backend() {
  cd backend || return 1

  # 2026-11-26 实测：本机模块缓存里 go-connect-kit v1.1.0 的 ziphash 被替换成与 go.sum
  # 不同的值（liEXvJ… vs go.sum 的 +WKd…），`go build ./...` 直接丢 SECURITY ERROR，
  # 而 build/vet/test 的报错只指向第一个 import 它的包，看不出根因在缓存。go mod verify
  # 是整条链里唯一在编译前指认「这份缓存已不可信」的一步；删条目重下后它立刻转绿。
  go mod verify || return 1

  # go.mod/go.sum 与 import 的漂移此前没有任何门禁，只能靠评审。`-diff` 有差异就打印
  # 差异并以非零退出、无差异静默 0，正好可以当门禁；不带 -diff 的 tidy 会静默改文件，
  # 在验证链里反而制造「跑完验证工作树多出改动」的噪音。
  go mod tidy -diff || return 1

  # 本仓的 lint 棘轮只覆盖 go vet / revive / 前端，格式从来不在门禁里，靠编辑器的 gopls
  # 保存时格式化——没装 gopls 或没用编辑器改的文件就漏过去了。gofmt -l 递归整棵树，
  # 只列文件名不改文件，适合当只读门禁。
  unformatted=$(gofmt -l .)
  if [ -n "$unformatted" ]; then
    echo "❌ gofmt 未格式化（改完跑 gofmt -w）："
    printf '%s\n' "$unformatted"
    return 1
  fi

  go build ./... \
    && go vet ./... \
    && go test -short ./...
}

run_frontend() {
  # 2026-09-24：consumer 协议快照仍发送已 reserved 的 user_id，类型检查没有识别漂移。
  # 2026-10-20：CI_LOW_MEMORY=1 打开各 app vite.config.ts 里的低内存开关
  # （maxWorkers:1 + fileParallelism:false，与 GitLab 2CPU/1Gi 同款配置）。门禁里
  # 后端/密钥扫描/parity 与前端并行跑，vitest 默认会按核数拉满 11 个 forks worker，
  # 互相抢不到 CPU 便判「Timeout waiting for worker to respond」，11 个文件起不来
  # 而单跑全过——是争抢不是代码问题。workspace 级串行留在 CI 侧
  # （frontend-gate 的 `vp run -r --concurrency-limit 1`），本脚本只压应用内并发。
  scripts/sync-ts-gen.sh --check \
    && python3 scripts/test-sync-ts-gen.py \
    && cd frontend && CI_LOW_MEMORY=1 pnpm ready
}

run_parity() {
  # 先查格式再查语义:KYAML 门禁能指出「哪个文件写法不对」,parity 只会说「哪个字段不一样」。
  # 格式坏掉时两者都会红,先报格式那条更接近病根(2026-09-18:一次 `pnpm ready` 把 9 个
  # frontend 清单重排掉,parity 仍绿而 promote 回写正则全数失配,只有 KYAML 门禁指得准)。
  # 三项都跑完；只取末项退出码会把前两项的失败报成通过。
  local rc=0
  scripts/verify-kyaml.sh || rc=1
  scripts/verify-deploy-parity.sh || rc=1
  # 晋级脚本对真实清单跑一遍 plan(不写文件):parity 绿不代表 CI 回写能过——1.7.6 因清单里
  # 同镜像出现两处而在 detect 阶段红,本地 parity 全绿,唯一能拦住它的就是这个 2s 的回归。
  python3 scripts/test-promote-release.py || rc=1
  return "$rc"
}

run_secrets() {
  # 工作树与历史分别扫描凭据和公网 IP 字面量；历史扫描防止只改 HEAD 留下旧值。
  # gitleaks 缺失直接红——2026-09-02 事故后不再允许「没装就跳过」的假门禁。
  python3 scripts/verify-secrets.py || return 1
  python3 scripts/verify-public-ips.py || return 1
  python3 scripts/verify-public-ips.py --history || return 1
  command -v gitleaks >/dev/null 2>&1 || { echo "verify-quick: 缺少 gitleaks(brew install gitleaks)" >&2; return 1; }
  gitleaks git . -c .gitleaks.toml --no-banner --redact=80
}

be_pid="" fe_pid="" secrets_pid="" notices_pid="" parity_pid=""
start=$SECONDS
if [ "$want" != "frontend" ]; then
  run_backend >"$logdir/backend.log" 2>&1 &
  be_pid=$!
fi
if [ "$want" != "backend" ]; then
  run_frontend >"$logdir/frontend.log" 2>&1 &
  fe_pid=$!
fi
run_secrets >"$logdir/secrets.log" 2>&1 &
secrets_pid=$!
run_parity >"$logdir/parity.log" 2>&1 &
parity_pid=$!
# 许可声明新鲜度:pre-commit 会在依赖变更时自动重生成,这里只兜住绕过钩子的提交。
scripts/gen-third-party-notices.sh --check >"$logdir/notices.log" 2>&1 &
notices_pid=$!

report() { # report <名字> <rc> <log>
  local name=$1 rc=$2 log=$3
  if [ "$rc" = 0 ]; then
    echo "✅ $name 绿($(( SECONDS - start ))s)——输出已省略,完整日志: $log"
  else
    echo "❌ $name 红(rc=$rc)——日志尾部 ${tail_lines} 行(完整日志: $log):"
    tail -n "$tail_lines" "$log" | sed 's/^/  | /'
  fi
}

overall=0
if [ -n "$be_pid" ]; then
  be_rc=0; wait "$be_pid" || be_rc=$?
  report "backend(go build+vet+test -short)" "$be_rc" "$logdir/backend.log"
  [ "$be_rc" = 0 ] || overall=1
fi
if [ -n "$fe_pid" ]; then
  fe_rc=0; wait "$fe_pid" || fe_rc=$?
  report "frontend(pnpm ready)" "$fe_rc" "$logdir/frontend.log"
  [ "$fe_rc" = 0 ] || overall=1
fi
secrets_rc=0; wait "$secrets_pid" || secrets_rc=$?
report "sensitive-data(worktree + history)" "$secrets_rc" "$logdir/secrets.log"
[ "$secrets_rc" = 0 ] || overall=1
notices_rc=0; wait "$notices_pid" || notices_rc=$?
report "notices(THIRD_PARTY_NOTICES.md 新鲜度)" "$notices_rc" "$logdir/notices.log"
[ "$notices_rc" = 0 ] || overall=1
parity_rc=0; wait "$parity_pid" || parity_rc=$?
report "deploy-manifests(KYAML + helm ≡ 裸 manifest + promote 回归)" "$parity_rc" "$logdir/parity.log"
[ "$parity_rc" = 0 ] || overall=1

exit "$overall"
