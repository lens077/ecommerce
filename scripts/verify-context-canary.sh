#!/usr/bin/env bash
# verify-context-canary.sh — verify-context.sh 的元评测（门禁的门禁）。
#
# 为什么需要这个脚本：
# 本仓已有两次同构事故——commitlint 钩子九个月静默失效、verify-freeze.sh 恒绿十七天
# （见 self-refinement.md「教训存档」）。判据早已定型：**门禁的存在性 ≠ 有效性，
# 要验的是「它红过吗」**。但 verify-context.sh 的注错验证只在 2026-08-18 建立时
# 手工跑过一遍，之后脚本改过两次（gitignore 检测、TODO 预算），红路径没有再被考过。
# 对照腾讯《Agent 自进化飞轮》(2026)「元评测集」方法论固化为本脚本：
# 每类检查注入一个已知违规样本，断言门禁真的变红且违规 tag 正确。
#
# 做法：把门禁的扫描对象复制进临时 git 仓（context/ 与 AGENTS.md/TODO.md 用真身，
# 仓外链接目标只放桩文件——门禁只查存在性），逐一注错后在沙箱里跑真门禁。
# 探针 0 验证干净沙箱必须绿（防「恒红」与沙箱腐化）；其余每类检查各一个红探针。
#
# 用法: scripts/verify-context-canary.sh
#   改动 scripts/verify-context.sh 后必跑；CI（context-gate 两侧）每次 push 都跑。
set -euo pipefail

root=$(git rev-parse --show-toplevel) || { echo "canary: 不在 git 仓库内" >&2; exit 2; }
cd "$root"

workdir=$(mktemp -d "${TMPDIR:-/tmp}/ctx-canary.XXXXXX")
trap 'rm -rf "$workdir"' EXIT
fails=0
probes=0
probe_tags=""   # 已被探针覆盖的 tag；供末尾「每个启用 tag 至少一个探针」元断言比对

# 剥掉围栏代码块（与门禁同款：按围栏长度配对，```` 不能被 ``` 关闭）
_strip_fences() {
  awk '
    {
      if (match($0, /^[ \t]*`+/)) {
        s = substr($0, RSTART, RLENGTH); gsub(/[ \t]/, "", s); n = length(s)
        if (n >= 3) {
          if (fence == 0)      { fence = n; next }
          else if (n >= fence) { fence = 0; next }
        }
      }
      if (fence == 0) print
    }' "$1"
}

# 搭模板沙箱：真身文件 + 仓外链接目标的桩（只建一次,探针各自克隆）
build_template() { # build_template <dir>
  sb="$1"
  mkdir -p "$sb/scripts"
  cp AGENTS.md TODO.md README.md STACK.md "$sb/"
  # 根表冻结后，沙箱也必须独立复制新入口，否则预算探针误测旧表。
  mkdir -p "$sb/plan"
  cp plan/{TODO.md,README.md,legacy-id-map.tsv} "$sb/plan/"
  cp -R context "$sb/context"
  cp -R docs "$sb/docs"   # 2026-08-31 死链门禁两轮扩围后覆盖 docs 全树,沙箱整树同步
  cp scripts/verify-context.sh "$sb/scripts/"
  # 门禁实现来自 harness-kit（通用判定）+ scripts/context-adapters（本仓专属判定）。
  # 两者与仓库根配置必须整体进沙箱，否则沙箱跑的是另一套门禁，探针结论无效。
  cp -R harness-kit "$sb/harness-kit"
  cp harness.config.sh "$sb/"
  cp -R scripts/context-adapters "$sb/scripts/context-adapters"
  # [EMBED]:门禁调 scripts/doc-embed.py,它又要读指令指向的源文件(backend/…sql 等,
  # 不在沙箱树里)。源清单动态从指令里提取,不手抄——新指令自动带进沙箱,漏了探针 0 当场红。
  cp scripts/doc-embed.py "$sb/scripts/"
  grep -rhoE '<!-- embed: *[^ ]+' docs context AGENTS.md README.md STACK.md TODO.md 2>/dev/null \
    | sed -E 's/<!-- embed: *//' | sort -u | while IFS= read -r src; do
      [ -f "$src" ] || continue
      mkdir -p "$sb/$(dirname "$src")"
      cp "$src" "$sb/$src"
    done
  # [AFFECTS]:frontmatter affects: 指向的代码路径(backend/… helm/…)不在沙箱树里,按真身
  # 存在性放桩(目录→mkdir、文件→空文件);真身也不存在的不补,让沙箱如实报 AFFECTS。
  # 动态提取不手抄——新登记的路径自动获得桩,漏了探针 0 当场红。
  find context docs/design -name "*.md" ! -name "INDEX.md" -type f 2>/dev/null | while IFS= read -r f; do
    [ "$(head -1 "$f")" = "---" ] || continue
    awk 'NR==1{next} /^---$/{exit} {print}' "$f" | awk '
      /^affects:[[:space:]]*$/ { on=1; next }
      on && /^[[:space:]]+-[[:space:]]+/ { sub(/^[[:space:]]+-[[:space:]]+/, ""); gsub(/[[:space:]]+$/, ""); print; next }
      on { on=0 }' | while IFS= read -r p; do
        [ -z "$p" ] && continue
        [ -e "$sb/$p" ] && continue
        if [ -d "$p" ]; then mkdir -p "$sb/$p"
        elif [ -e "$p" ]; then mkdir -p "$sb/$(dirname "$p")"; : > "$sb/$p"
        fi
      done
  done
  # [PATH-REF]:判定只认「仓库根下真实存在的顶层目录」开头的路径,并用 .gitignore 放行本机文件。
  # 所以沙箱要有同名顶层目录(否则基线条目在沙箱里「不再违规」,探针 0 假红)、
  # 各层 .gitignore(backend/.gitignore 管着 configs/dev.yml 这类)、以及被引用且真实存在的
  # 路径的桩。候选清单由 path-refs.py list 动态给出,不手抄。
  cp scripts/path-refs.py "$sb/scripts/"
  for d in */ .github/; do [ -d "$d" ] && mkdir -p "$sb/$d"; done
  git ls-files '*.gitignore' | while IFS= read -r gi; do
    mkdir -p "$sb/$(dirname "$gi")"; cp "$gi" "$sb/$gi"
  done
  python3 scripts/path-refs.py list | while IFS= read -r p; do
    [ -e "$sb/$p" ] && continue
    if [ -d "$p" ]; then mkdir -p "$sb/$p"
    elif [ -e "$p" ]; then mkdir -p "$sb/$(dirname "$p")"; : > "$sb/$p"
    fi
  done
  [ -f scripts/context-pathref-baseline.txt ] && cp scripts/context-pathref-baseline.txt "$sb/scripts/"
  # [SELFCHECK]:只带门禁扫描的 .scratch/*/issues/*.md(.scratch 里有 645KB 的 html、go module
  # 和带 embed 指令的 demo,整目录复制会把 [EMBED] 的源文件依赖也拖进来)
  find .scratch -path '*/issues/*.md' -type f 2>/dev/null | while IFS= read -r f; do
    mkdir -p "$sb/$(dirname "$f")"; cp "$f" "$sb/$f"
  done
  [ -f scripts/context-format-baseline.txt ] && cp scripts/context-format-baseline.txt "$sb/scripts/"
  # [PROGRESS-SRC] 的基线与它登记的文件必须同时进沙箱,否则 pristine-green 会假红,
  # 且 progress-grow 会在一个不存在的文件上「误报成功」——2026-08-29 首跑实测到这两种。
  [ -f scripts/context-progress-baseline.txt ] && cp scripts/context-progress-baseline.txt "$sb/scripts/"
  [ -f .gitignore ] && cp .gitignore "$sb/"
  # [ENV-CONTRACT] 读取真实工具要求；不能用 affects 的空桩冒充内容。
  # 2026-09-26：只核对源码投影，canary 不调用任何 live 环境查询。
  mkdir -p "$sb/backend" "$sb/frontend"
  cp scripts/env-check.py "$sb/scripts/"
  # [GENERATED] 只校验已提交文档的正文摘要,纯标准库,不需要同级 kubernetes 仓。
  cp scripts/generate-alerting-catalog.py "$sb/scripts/"
  cp backend/go.mod "$sb/backend/"
  cp frontend/package.json "$sb/frontend/"
  # 仓外链接目标放桩：门禁只查 [ -e ] 与 gitignore,不读内容。
  # 动态提取而非手抄清单——新增链接自动获得桩,漏了会被探针 0 当场暴露。
  while IFS= read -r file; do
    dir=$(dirname "$file")
    while IFS= read -r target; do
      [ -z "$target" ] && continue
      case "$target" in
        http://*|https://*|mailto:*|\#*|*://*) continue ;;
      esac
      path="${target%%#*}"
      [ -z "$path" ] && continue
      real="$dir/$path"
      stub="$sb/$dir/$path"
      [ -e "$stub" ] && continue
      if [ -d "$real" ]; then
        mkdir -p "$stub"
      elif [ -e "$real" ]; then
        mkdir -p "$(dirname "$stub")"
        : > "$stub"
      fi   # 真身里也不存在的目标不补桩——让沙箱里的门禁如实报 DEAD-LINK
    done < <(_strip_fences "$file" | grep -oE '\]\([^)]+\)' | sed 's/^](//; s/)$//' || true)
  done < <(find AGENTS.md README.md STACK.md TODO.md context docs -name "*.md" -type f)
}

# 跑一个探针：克隆模板成新沙箱,执行注错函数,断言门禁退出码与违规 tag
probe() { # probe <名称> <期望rc:0|1> <期望tag(rc=1时)> <注错函数(空=不注错)>
  name="$1"; want_rc="$2"; want_tag="$3"; mutate="${4:-}"
  probes=$((probes + 1))
  [ -n "$want_tag" ] && probe_tags="${probe_tags}${want_tag}"$'\n'
  sb="$workdir/$name"
  cp -R "$workdir/template" "$sb"
  git -C "$sb" init -q
  [ -n "$mutate" ] && "$mutate" "$sb"
  rc=0
  out=$(cd "$sb" && bash scripts/verify-context.sh 2>&1) || rc=$?
  if [ "$rc" != "$want_rc" ]; then
    printf '  ✗ %s: 期望 rc=%s,实得 rc=%s\n%s\n' "$name" "$want_rc" "$rc" "$out"
    fails=$((fails + 1))
  elif [ "$want_rc" = 1 ] && ! printf '%s' "$out" | grep -qF "[$want_tag]"; then
    printf '  ✗ %s: rc=1 但输出缺 [%s] tag\n%s\n' "$name" "$want_tag" "$out"
    fails=$((fails + 1))
  else
    printf '  ✓ %s\n' "$name"
  fi
}

# ── 注错函数（每类检查一个已知坏样本）────────────────────────
mut_dead_link() {
  printf '\n[canary 坏链](tmp-canary-missing.md)\n' >> "$1/context/team/local-env.md"
}
mut_dead_link_ignored() { # 目标存在但被 gitignore ——CI 真实抓到过的形态
  : > "$1/docs/tmp-canary-ignored.md"
  printf 'docs/tmp-canary-ignored.md\n' >> "$1/.gitignore"
  printf '\n[canary 被忽略](../../docs/tmp-canary-ignored.md)\n' >> "$1/context/team/local-env.md"
}
mut_dead_link_design() { # 设计文档死链——2026-08-26 门禁扩围后的新红探针
  printf '\n[canary 设计死链](no-such-design.md)\n' >> "$1/docs/design/README.md"
}
mut_dead_link_docs() { # docs 顶层死链——2026-08-31 晚二次扩围探针(TECH/DEVOPS 一类此前是盲区)
  printf '# canary\n\n[canary docs 死链](no-such-docs-target.md)\n' \
    > "$1/docs/tmp-canary-docs.md"
}
mut_dead_link_todo() { # TODO.md 死链——唯一进度真相源的分类索引链接断裂必须被拦
  printf '\n[canary TODO 死链](no-such-todo-target.md)\n' >> "$1/plan/TODO.md"
}
mut_orphan() { # 合规 frontmatter 但没登记进层 INDEX
  cat > "$1/context/team/tmp-canary-orphan.md" <<'EOF'
---
name: tmp-canary-orphan
layer: team
description: canary 注错样本——未登记进 INDEX 的孤儿文件
---
# canary
EOF
}
mut_frontmatter() { # name 与文件名不一致
  f="$1/context/team/local-env.md"
  awk '{ sub(/^name: local-env$/, "name: wrong-canary"); print }' "$f" > "$f.new" && mv "$f.new" "$f"
}
mut_format() { # 新 experience 缺「关键陷阱」段(已登记、frontmatter 合规,只违反 FORMAT)
  cat > "$1/context/project/ecommerce/gateway/experience/tmp-canary-trapless.md" <<'EOF'
---
name: tmp-canary-trapless
module: gateway
description: canary 注错样本——缺「关键陷阱」段的 experience
---
# canary

**症状**：只有症状没有陷阱。
EOF
  printf -- '- [tmp-canary-trapless.md](experience/tmp-canary-trapless.md)\n' \
    >> "$1/context/project/ecommerce/gateway/INDEX.md"
}
_evidence_doc() { # _evidence_doc <sandbox> <slug> <证据段正文>:四段齐全、已登记,只有证据段可变
  cat > "$1/context/project/ecommerce/gateway/experience/$2.md" <<EOF
---
name: $2
module: gateway
description: canary 样本——证据段格式
---
# canary

**症状**：告警响了。

**关键陷阱**：看起来像 A,其实是 B。

**证据**

$3

**根因**：B。
EOF
  printf -- '- [%s.md](experience/%s.md)\n' "$2" "$2" >> "$1/context/project/ecommerce/gateway/INDEX.md"
}
mut_evidence_untagged() { # 证据段里一条没带来源标签
  _evidence_doc "$1" tmp-canary-evidence "- [metric] \`up\` → 0
- 查了日志发现连接被拒"
}
mut_evidence_ok() { # 假阳性守卫:标签齐全;围栏内的 "- " 行与证据段之后的列表都不该被当成证据条目
  _evidence_doc "$1" tmp-canary-evidence-ok "- [log] \`service.name:=\"x\"\` → 3 条
- [kubectl] \`kubectl get pod\` → CrashLoopBackOff

\`\`\`text
- 围栏里的普通列表
\`\`\`"
  printf -- '\n- 根因之后的普通列表\n' >> "$1/context/project/ecommerce/gateway/experience/tmp-canary-evidence-ok.md"
}
mut_baseline() { # 已合规文件塞回基线 → 反向棘轮必须报删行
  printf 'context/project/ecommerce/gateway/experience/jwt-nbf-clock-skew-loop.md\n' \
    >> "$1/scripts/context-format-baseline.txt"
}
mut_decision_no_alternatives() { # 已登记、frontmatter 合规,只缺「考虑过的替代方案」的条目
  cat > "$1/context/decisions/implemented/2026-09-03-tmp-canary-noalt.md" <<'EOF'
---
name: 2026-09-03-tmp-canary-noalt
layer: decisions
status: implemented
description: canary 注错样本——没有替代方案的决策
---
# 决策：canary

## 问题
x

## 决策
x

## 考虑过的替代方案

## 后果
x
EOF
  printf '\n| [2026-09-03-tmp-canary-noalt.md](implemented/2026-09-03-tmp-canary-noalt.md) | canary |\n' >> "$1/context/decisions/INDEX.md"
}
mut_decision_status_mismatch() { # 真身文件的 status 与目录不一致(路径是状态的唯一真相)
  f="$1/context/decisions/implemented/2026-09-03-pre-push-verify-quick.md"
  awk '{ sub(/^status: implemented$/, "status: proposed"); print }' "$f" > "$f.new" && mv "$f.new" "$f"
}
mut_decision_spec_speak() { # implemented 里残留提案期标题
  printf '\n## 验收标准\n\n- 门禁应当变红\n' >> "$1/context/decisions/implemented/2026-09-03-pre-push-verify-quick.md"
}
mut_decision_stray() { # 决策文件没落在生命周期目录里
  cat > "$1/context/decisions/2026-09-03-tmp-canary-stray.md" <<'EOF'
---
name: 2026-09-03-tmp-canary-stray
layer: decisions
status: implemented
description: canary 注错样本——放错目录的决策
---
# 决策：canary
EOF
  printf '\n| [2026-09-03-tmp-canary-stray.md](2026-09-03-tmp-canary-stray.md) | canary |\n' >> "$1/context/decisions/INDEX.md"
}
mut_decision_marker_too_new() { # 立规之后的新决策不得用标记逃避替代方案
  cat > "$1/context/decisions/implemented/2026-09-03-tmp-canary-marker.md" <<'EOF'
---
name: 2026-09-03-tmp-canary-marker
layer: decisions
status: implemented
description: canary 注错样本——新决策用标记代替替代方案
---
# 决策：canary

## 问题
x

## 决策
x

<!-- decision-format: alternatives-not-recorded -->

## 后果
x
EOF
  printf '\n| [2026-09-03-tmp-canary-marker.md](implemented/2026-09-03-tmp-canary-marker.md) | canary |\n' >> "$1/context/decisions/INDEX.md"
}
mut_decision_legacy_marker_ok() { # 假阳性守卫:立规之前迁入、原文没记替代方案的旧决策,用标记放行
  cat > "$1/context/decisions/implemented/2026-08-01-tmp-canary-legacy.md" <<'EOF'
---
name: 2026-08-01-tmp-canary-legacy
layer: decisions
status: implemented
description: canary 放行样本——迁自日志、用 alternatives-not-recorded 标记的旧决策
---
# 决策：canary

## 问题
x

## 决策
x

<!-- decision-format: alternatives-not-recorded -->

## 后果
x
EOF
  printf '\n| [2026-08-01-tmp-canary-legacy.md](implemented/2026-08-01-tmp-canary-legacy.md) | canary |\n' >> "$1/context/decisions/INDEX.md"
}
mut_budget_agents() {
  head -c 4000 /dev/zero | tr '\0' 'x' >> "$1/AGENTS.md"
}
mut_budget_todo() { # 精确推过门槛。阈值从 harness.config.sh 读,别写死——
                    # 2026-09-17 写死的 96001 在阈值调到 160000 后让本探针静默失效(canary 抓到)。
  budget=$(bash -c '. ./harness.config.sh; for e in $HARNESS_BUDGETS; do case "$e" in plan/TODO.md:*) echo "${e#plan/TODO.md:}";; esac; done' | head -1)
  : "${budget:=160000}"
  current=$(wc -c < "$1/plan/TODO.md" | tr -d ' ')
  grow=$((budget + 1 - current))
  [ "$grow" -gt 0 ] || grow=1
  head -c "$grow" /dev/zero | tr '\0' 'x' >> "$1/plan/TODO.md"
}
mut_index_root_long() { # 根 INDEX 的「一句话」长成一段话 → 第一跳变内容层(链接指向真实文件,避免误触 DEAD-LINK)
  printf '\n| [runbook.md](team/runbook.md) | %s |\n' "$(printf '长%.0s' $(seq 1 130))" >> "$1/context/INDEX.md"
}
mut_index_layer_ok() { # 各层 INDEX 允许到 200 字(第二跳可列举陷阱),150 字必须放行(假阳性守卫)
  printf '\n| [runbook.md](runbook.md) | %s | 后果 |\n' "$(printf '长%.0s' $(seq 1 150))" >> "$1/context/team/INDEX.md"
}
mut_skill_ref_missing() { # 入口文件要求跑一个登记为不可用的 skill → 指向不存在的程序记忆
  # 必须插进「## Skills」表内:判据只扫那一张表(首版扫全文,把 CLI 表里的 gitleaks 当成了 skill)
  awk '/^\| `archify`/ { print "| `canary-skill` | 缺失 | canary 注错样本 |" } { print }' \
    "$1/docs/agents/skills.md" > "$1/docs/agents/skills.md.new" && mv "$1/docs/agents/skills.md.new" "$1/docs/agents/skills.md"
  printf '\n核心改动前跑 `/canary-skill`。\n' >> "$1/context/team/runbook.md"
}
mut_skill_ref_cli_ok() { # 假阳性守卫:「开发与验证 CLI」表里标缺失的工具名不是 skill,提到它不该红
  printf '\n装不上 `gitleaks` 时先看 `/gitleaks` 的安装说明。\n' >> "$1/context/team/runbook.md"
}
mut_embed_stale() { # 受管代码块被手改(或源改了没重跑 doc-embed)→ 投影与源不一致
  sed -i.bak 's/^    -- 订单状态枚举$/    -- 订单状态枚举（canary 手改）/' "$1/docs/design/order/schema.md"
  rm -f "$1/docs/design/order/schema.md.bak"
  grep -q 'canary 手改' "$1/docs/design/order/schema.md" || { echo "mut_embed_stale: 注错没落到文件上" >&2; exit 2; }
}
mut_embed_missing_symbol() { # 指令指向源里已不存在的符号(表被改名/删除)→ 必须红而不是静默留旧块
  sed -i.bak 's/sql:table orders.order_log/sql:table orders.no_such_table/' "$1/docs/design/order/schema.md"
  rm -f "$1/docs/design/order/schema.md.bak"
}
mut_progress_src() { # 未登记基线的文件长出复选框 → 新的并行进度源
  cat > "$1/docs/tmp-canary-progress.md" <<'EOF'
# canary 注错样本——TODO.md 之外的第二套进度视图

- [ ] 未完成项
- [x] 已完成项
EOF
}
mut_progress_grow() { # 已登记基线的文件继续增长 → 只许减不许增
  printf '\n- [ ] canary 新增的并行进度项\n' >> "$1/docs/DEVOPS.md"
}
mut_progress_ratchet() { # 基线文件已清零却没删行 → 反向棘轮
  f="$1/docs/design/platform/capacity-balancing.md"
  grep -v '^[[:space:]]*- \[[ x]\]' "$f" > "$f.new" && mv "$f.new" "$f"
}
mut_retired() { # 提到已退役组件却不说明它已退役 → 读者会照着死链路操作
  printf '\n排查时查 Loki:`{service_name="behavior-service"}`,再对照 Jaeger 的调用链。\n' \
    >> "$1/context/team/go-testing.md"
}
mut_retired_banner_ok() { # 带横幅的历史陈述**不得**误报(假阳性守卫)
  printf '\n2026-08-24 那轮 helm uninstall 之后,Loki 与 Jaeger 均已退役,相关 HTTPRoute 是孤儿。\n' \
    >> "$1/context/team/go-testing.md"
}
mut_progress_fenced_ok() { # 围栏内的复选框是模板占位符,**不得**误报(假阳性守卫)
  # 用 ````markdown 包一层,内部再嵌 ``` —— 正是 SCAFFOLD.md 的写法,
  # 简单的 f=!f 翻转会在这里把后半段误判成正文。
  cat > "$1/docs/tmp-canary-fenced.md" <<'EOF'
# canary：围栏内复选框不应触发 PROGRESS-SRC

````markdown
## 给新项目用的模板

- [ ] 模板占位项
- [x] 模板已完成项

```bash
echo "嵌套围栏"
```

- [ ] 嵌套围栏之后仍在外层围栏内
````
EOF
}

mut_affects_dead() { # affects: 指向已删路径 → 反向索引失真
  f="$1/context/team/proto-design.md"
  awk '{ sub(/^  - backend\/api$/, "  - backend/api-renamed-canary"); print }' "$f" > "$f.new" && mv "$f.new" "$f"
  grep -q 'api-renamed-canary' "$f" || { echo "mut_affects_dead: 注错没落到文件上" >&2; exit 2; }
}
mut_affects_glob() { # affects: 写了 glob → 存在性没法判定,直接拒
  f="$1/context/team/proto-design.md"
  awk '{ sub(/^  - backend\/api$/, "  - backend/api/**/*.proto"); print }' "$f" > "$f.new" && mv "$f.new" "$f"
}
mut_selfcheck_missing() { # 实现单标 done 却没有完成自检
  mkdir -p "$1/.scratch/canary-feature/issues"
  printf '# canary 单\n\nStatus: done\n\n## 验收标准\n\n1. 略\n' > "$1/.scratch/canary-feature/issues/01-canary.md"
}
mut_selfcheck_no_evidence() { # 有小节但条目没带 —— 证据
  mkdir -p "$1/.scratch/canary-feature/issues"
  printf '# canary 单\n\nStatus: done\n\n## 完成自检\n\n- [x] 验收标准全部通过\n' > "$1/.scratch/canary-feature/issues/01-canary.md"
}
mut_selfcheck_ok() { # 合规的完成自检**不得**误报(假阳性守卫):未勾选项带原因也放行
  mkdir -p "$1/.scratch/canary-feature/issues"
  cat > "$1/.scratch/canary-feature/issues/01-canary.md" <<'EOF'
# canary 单

Status: done

## 完成自检

- [x] 验收标准 1–3 逐条通过 —— `go test -short ./services/order/...` rc=0
- [ ] 索引命中未验证 —— 本地无 5000 条样本,线上 EXPLAIN 待人工
EOF
}

mut_path_ref() { # 正文反引号里写了不存在的仓库路径 —— 2026-09-22 Repowise 扫出的 47 条就是这种
  printf '\n排查时改 `scripts/no-such-canary-script.sh` 的超时。\n' >> "$1/context/team/local-env.md"
}
mut_path_ref_history_ok() { # 假阳性守卫:同一行写明已删除的历史陈述必须放行
  printf '\n`scripts/no-such-canary-script.sh` 已于 2026-09-24 删除。\n' >> "$1/context/team/local-env.md"
}
mut_path_ref_ignored_ok() { # 假阳性守卫:gitignore 覆盖的本机文件在 fresh clone 里本就不存在,提到它必须放行
  printf '\n本地产物在 `frontend/test-results/canary.json`。\n' >> "$1/context/team/local-env.md"
}
mut_path_ref_baseline() { # 基线里登记一条根本不违规的行 → 反向棘轮必须报删行
  printf 'context/team/local-env.md\tscripts/verify-context.sh\n' >> "$1/scripts/context-pathref-baseline.txt"
}
# 2026-09-27 双审：「尚未创建」类放行词曾整行豁免,同行另一个不存在的路径被连带放过。
mut_path_ref_future_scope() {
  printf '\n目标 `tools/no-such-canary-future`（尚未创建）,排查时改 `scripts/no-such-canary-script.sh` 的超时。\n' >> "$1/context/team/local-env.md"
}
mut_path_ref_future_ok() { # 假阳性守卫:放行词直接修饰的目标路径必须放行
  printf '\n共享基建放 `tools/no-such-canary-future`（目标位置,尚未创建）。\n' >> "$1/context/team/local-env.md"
}

# 2026-09-26：不能只 grep [EMBED] 文案，生成器异常退出也必须阻断。
mut_embed_crash() {
  printf 'raise RuntimeError("canary: generator crashed")\n' > "$1/scripts/doc-embed.py"
}
# 2026-09-27 双审:alerting-rules.md 自称自动生成,手改却没有任何门禁能发现。
mut_generated_hand_edit() {
  printf '\n手工补充:这条说明不该出现在生成物里。\n' >> "$1/docs/observability/alerting-rules.md"
}
mut_generated_crash() { # 同 embed-crash:校验器崩溃也必须阻断,不能被当成「没报错」
  printf 'raise RuntimeError("canary: catalog verifier crashed")\n' > "$1/scripts/generate-alerting-catalog.py"
}
mut_env_contract() {
  sed -i.bak 's/"go": "/"go": "stale-/' "$1/context/team/local-env.md"
  rm -f "$1/context/team/local-env.md.bak"
}

# ── 执行 ─────────────────────────────────────────────────────
# ${workdir} 必须带花括号:后面紧跟全角「）」时,bash 3.2 在 UTF-8 locale 下会把
# 多字节字符的首字节并进变量名,报 workdir? unbound(2026-08-26 实测:LC_ALL=C 绿、
# en_US.UTF-8 红,间歇性取决于调用方环境)。变量紧邻非 ASCII 字符一律加花括号。
echo "verify-context-canary: 元评测开始（沙箱: ${workdir}）"
build_template "$workdir/template"
probe pristine-green      0 ""            ""
probe dead-link           1 "DEAD-LINK"   mut_dead_link
probe dead-link-ignored   1 "DEAD-LINK"   mut_dead_link_ignored
probe dead-link-design    1 "DEAD-LINK"   mut_dead_link_design
probe dead-link-docs      1 "DEAD-LINK"   mut_dead_link_docs
probe dead-link-todo      1 "DEAD-LINK"   mut_dead_link_todo
probe orphan              1 "ORPHAN"      mut_orphan
probe frontmatter         1 "FRONTMATTER" mut_frontmatter
probe format              1 "FORMAT"      mut_format
probe evidence-untagged   1 "EVIDENCE"    mut_evidence_untagged
# 假阳性守卫:标签齐全、围栏内与段外的普通列表必须放行
probe evidence-ok         0 ""            mut_evidence_ok
probe baseline-ratchet    1 "BASELINE"    mut_baseline
probe decision-no-alternatives   1 "DECISION" mut_decision_no_alternatives
probe decision-status-mismatch   1 "DECISION" mut_decision_status_mismatch
probe decision-spec-speak        1 "DECISION" mut_decision_spec_speak
probe decision-stray             1 "DECISION" mut_decision_stray
probe decision-marker-too-new    1 "DECISION" mut_decision_marker_too_new
# 假阳性守卫:立规之前迁入的旧决策允许用 alternatives-not-recorded 标记,否则旧条目只能编造替代方案
probe decision-legacy-marker-ok  0 ""         mut_decision_legacy_marker_ok
probe budget-agents       1 "BUDGET"      mut_budget_agents
probe budget-todo         1 "BUDGET"      mut_budget_todo
probe index-root-long     1 "INDEX-LINE"  mut_index_root_long
# 假阳性守卫:各层 INDEX 的 200 字阈值下 150 字必须放行
probe index-layer-ok      0 ""            mut_index_layer_ok
probe skill-ref-missing   1 "SKILL-REF"   mut_skill_ref_missing
# 假阳性守卫:入口文件提到的工具名不是 skill（CLI 表已不再记「缺失」）,提到它不该红
probe skill-ref-cli-ok    0 ""            mut_skill_ref_cli_ok
probe progress-src        1 "PROGRESS-SRC" mut_progress_src
probe progress-grow       1 "PROGRESS-SRC" mut_progress_grow
probe progress-ratchet    1 "BASELINE"     mut_progress_ratchet
# 假阳性守卫:围栏内的模板占位符必须**不**触发,否则 SCAFFOLD.md 这类文件会被误杀
probe progress-fenced-ok  0 ""             mut_progress_fenced_ok
probe retired             1 "RETIRED"      mut_retired
# 假阳性守卫:带横幅的历史陈述必须放行,否则会逼人删掉真实的踩坑记录
probe retired-banner-ok   0 ""             mut_retired_banner_ok
probe embed-stale         1 "EMBED"        mut_embed_stale
probe embed-missing-symbol 1 "EMBED"       mut_embed_missing_symbol
probe embed-crash         1 "EMBED"        mut_embed_crash
probe env-contract        1 "ENV-CONTRACT" mut_env_contract
probe generated-hand-edit 1 "GENERATED"   mut_generated_hand_edit
probe generated-crash     1 "GENERATED"   mut_generated_crash
probe affects-dead        1 "AFFECTS"     mut_affects_dead
probe affects-glob        1 "AFFECTS"     mut_affects_glob
probe selfcheck-missing   1 "SELFCHECK"   mut_selfcheck_missing
probe selfcheck-no-evidence 1 "SELFCHECK" mut_selfcheck_no_evidence
# 假阳性守卫:合规自检(含带原因的未勾选项)必须放行,否则没人敢如实写「未验证」
probe selfcheck-ok        0 ""            mut_selfcheck_ok
probe path-ref            1 "PATH-REF"    mut_path_ref
# 假阳性守卫:历史陈述与 gitignore 的本机文件必须放行,否则会逼人删掉真实记录
probe path-ref-history-ok 0 ""            mut_path_ref_history_ok
probe path-ref-ignored-ok 0 ""            mut_path_ref_ignored_ok
probe path-ref-baseline   1 "BASELINE"    mut_path_ref_baseline
probe path-ref-future-scope 1 "PATH-REF"  mut_path_ref_future_scope
probe path-ref-future-ok  0 ""            mut_path_ref_future_ok

# ── 元断言:每个启用的 tag 都必须有探针（2026-11-12）─────────────
# 只防「有脚本、没探针」:新增检查忘了补探针时 canary 仍会全绿,
# 于是新检查从未被证明有效。启用 tag 从门禁实现里算：kit 核心检查 + 本仓适配层，
# 按 HARNESS_CHECKS / HARNESS_DISABLED_CHECKS 过滤（关闭的检查不需要探针）。
declared_tags=$(
  export HARNESS_REPO_ROOT="$root" HARNESS_CONFIG="$root/harness.config.sh"
  . "$root/harness-kit/lib/config.sh"
  . "$root/harness-kit/lib/util.sh"
  . "$root/harness-kit/lib/runner.sh"
  h_detect_roots
  h_load_config
  for dir in "$KIT_ROOT/checks" "$REPO_ROOT/${HARNESS_EXTRA_CHECKS_DIR:-none}"; do
    for f in "$dir"/*.sh; do
      [ -f "$f" ] || continue
      id=$(h_check_meta "$f" id)
      tag=$(h_check_meta "$f" tag)
      if h_check_enabled "$id" "$tag"; then echo "$tag"; fi
    done
  done | sort -u
)
uncovered=$(comm -23 <(printf '%s\n' "$declared_tags") \
                    <(printf '%s' "$probe_tags" | sort -u))
if [ -n "$uncovered" ]; then
  printf '  ✗ 以下 tag 已启用但没有探针（从未被证明会拦）:\n%s\n' \
    "$(printf '%s\n' "$uncovered" | sed 's/^/      /')"
  fails=$((fails + 1))
else
  printf '  ✓ tag 覆盖:%s 个启用 tag 均有探针\n' "$(printf '%s\n' "$declared_tags" | grep -c .)"
fi

if [ "$fails" -gt 0 ]; then
  echo "verify-context-canary: $fails 个探针失败——门禁可能已静默失效,先修门禁再改内容"
  exit 1
fi
echo "verify-context-canary: OK（${probes} 探针全过:干净沙箱绿 + 各类注错被拦且 tag 正确 + 假阳性守卫放行）"
