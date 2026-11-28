# AGENTS.md — AI 协作入口

> 所有 AI 编码工具（Claude Code / Codex / Cursor …）的**共同行为基线**。规范本体在 `context/`，
> 本文件只做索引和硬规则——改规范请改 `context/`，不要改这里的副本。
> 这里只写**结构事实与规则**；缺口看 `TODO.md`，运行态按 `context/team/local-env.md` 现查（旧状态表曾把非空命名空间写成空，2026-09-26 复核）。

## 硬规则（不可跳过）

1. **以真相源为准**：规范看 `context/`（入口 `context/INDEX.md`），服务拓扑看 `.service-matrix.yaml`。
   现搜、推测、记忆与之冲突时以真相源为准；**找不到对应知识 ≠ 没有约束**，先读 `docs/design/`（入口 `docs/design/README.md`）与 `TODO.md`，结论沉淀回 `context/`。
2. **写/改 proto 前必须先读设计文档**，并为每个字段推断出校验约束。见 `context/team/proto-design.md`。
3. **提交前先问：这次改动涉及哪个 TODO 项？** 涉及就先更新 `TODO.md`（完成/部分完成/改目标/删除），不涉及就不动它——
   它只记 TODO 项与状态；已完成项的过程记录直接删掉，不另设归档目录。提交信息走 Conventional Commits
   `<type>(<scope>): [:emoji:] <subject>`，commitlint 钩子强制校验（type 限十一类，emoji 须与 type 相符，subject 末尾不加标点）。见 `context/team/git-commit.md`。
4. **不要把凭据写进仓库**。密码/密钥只存在 Config Center 和本地环境（K8s 里经 Secret 挂载），仓库里只写主机名和端口。
   Consul KV 已退役不再存配置，Consul 只做注册发现（见 `context/project/ecommerce/config/experience/consul-kv-retired.md`）。
5. **踩到坑要沉淀**：区分「模式性教训」与「一次性 diff」，前者写进 `context/`。见 `context/harness-framework/self-refinement.md`。
   改动 harness 本身（本文件的硬规则、门禁脚本、structcheck 检查项、CI 门禁）时，**在改动处写清触发它的具体事故**——
   规则能从代码读出来，理由不能，没理由的规则半年后会被凭直觉改回去。
6. **不可逆动作需要用户授权——但授权一旦给出就直接执行，不要二次确认**。只拦不放工具没法用，只放不拦误伤线上，两半缺一都错。
   - **哪些算**：`git commit`、`git push`、分支/MR 合入、deploy（`kubectl apply/delete`、`helm` 装卸）、发布制品（`docker push`）、workspace 之外的写入与删除。
   - **什么算授权 → 算了就动手**：用户这轮明确要求做这件事（「提交」「推上去」「部署到 dev」「执行它」），或明确放宽后续同类动作（「以后不用问」「直接提交」）。
     **此时直接做**，不要复述风险再问「确认吗」——重复确认拖慢工作，还让用户对提示麻木，削弱真正该拦的那次。做完如实报结果。
   - **什么不算**：「帮我实现 X」「修好这个 bug」「看看能不能跑通」都不构成授权；授权也**不跨范围升级**——apply 到 dev ≠ apply 到 prod，commit ≠ push。
   - **仍需先说明再做的例外**：用户没要求、且会丢数据或影响线上的动作（删 PV/namespace、`git push --force`、改 prod 的鉴权与网络策略、轮换/撤销凭据）。说清影响再做——**这类才值得打断**。
   - subagent 永久不得执行其中任何一项：它拿不到用户的授权上下文。
7. **全自动模式不询问权限，但仍询问实质性选择**：环境或会话标记为 `Full Auto` /「全自动」时，用已有能力和审批机制直接执行，不拿权限确认打断用户。
   - 若被硬性安全边界或不可用能力阻止，不得绕过，也不得把权限请求伪装成业务选择；直接报告阻塞。
   - 多个都合理、会实质改变结果的互斥选项仍用交互式选择对话框；只用于决策，不用于权限确认。
8. **解决问题优先，不要为了堆工作量去写测试**。唯一正当理由是「能验证这次改动」或「能挡住这个 bug 复现」。
   - **该写的照写**：修 bug 补一条能复现它的回归测试；改核心逻辑或边界条件补断言。
   - **不要写的**：覆盖率凑数、断言 getter/setter 或框架行为、照抄实现的镜像测试、只换无关字段的表驱动样例；也**不要顺手扩张**——要求修 A 就别给 B、C 补测试。
   - **优先跑既有验证**；交付时如实说明测了什么、没测什么，不用测试数量替代「问题是否解决」。

## 知识索引

规范本体在 `context/`，**四层分别是什么、何时进哪层**见 [context/INDEX.md](context/INDEX.md)（它是路由，逐篇清单在各层自己的 `INDEX.md` 里）。
改硬规则 / 门禁 / 真相源归属之前，先读 `context/decisions/`。

**查服务拓扑不要现搜**：服务注册名、网关前缀、依赖关系、外部依赖、Config Center 键一律查
**[.service-matrix.yaml](.service-matrix.yaml)**；其中 `depends_on` 是已接线，`depends_on_planned` 是设计要求但未接线，别混。

**查基础设施与网络拓扑**（节点/入口/Pangolin·Newt/公网云/环境隔离）查
**[.network-topology.yaml](.network-topology.yaml)**，纪律、证据等级与禁设规则在文件头。两条最容易错：
`cloud node3` 是 Pangolin 宿主机、**不是** K8s 节点 `k3`；Pangolin/Newt 与 Cilium Gateway API 是两层，无明确确认不得合并。

## 反直觉约定（读代码不易发现的）

- 工程化：前端用 vite-plus（`vp`）一个包覆盖 dev/build/test/lint/fmt/任务运行/git 钩子，没有 husky/biome/eslint/prettier；commitlint 也由 frontend workspace 承载（根目录无 Node workspace）
- 进度真相源：`TODO.md`（**唯一**，理由见 `context/decisions/`）；架构真相源：`docs/design/`（按微服务分目录，入口 `docs/design/README.md`）
- **环境按需查询，文档只留契约与查法**：目标、代码、运行观测分开；故障证据不能当稳态基线。原日期门禁已删除，生成区与 Git 文档责任如何强制见 [context/team/live-facts.md](context/team/live-facts.md)
- **网关和配置中心都不在本仓**：由同级仓 **control-tower**（`services/gateway` + `services/config`）承载，设计在 `../control-tower/docs/design/`；集群里 `config-center` ns/Deployment 名是遗留标签，镜像实为 `control-tower-config`。`backend/structcheck` import `github.com/lens077/control-tower/routes` 核对路由，**改路由模板必须同 PR 升级本仓对 control-tower 的依赖版本**（无自动校验，靠评审：structcheck 只比对已安装的 routes 模板，版本没升它也绿）。迁移历史见 [gateway/INDEX.md](context/project/ecommerce/gateway/INDEX.md)
- **区分门禁与发布**：push/MR 有轻量/代码门禁，发布镜像才由裸 semver tag `X.Y.Z` 推到 `github` 触发；旧「全部 CI 只由 tag 触发」说法已漂移。职责与手顺见 [context/team/git-commit.md](context/team/git-commit.md)
- **部署清单两份真相源必须逐字段等价**：`helm/`（`values.yaml`=pre 基线 + `values-prod.yaml`）与 kustomize 裸 manifest（`backend/services/*/deploy/{base,overlays/prod}` 与 `frontend/apps/*/deploy/`）渲染同一套对象，`scripts/verify-deploy-parity.sh` 强制；改一边必改另一边。见 [deploy-parity.md](context/team/deploy-parity.md)。两份都写 **KYAML**（值一律双引号、结构靠 `{}` `[]` 不靠缩进），`scripts/verify-kyaml.sh` 阻断，`helm/files/zero-trust.yaml` 永久豁免——见 [kyaml-manifests.md](context/team/kyaml-manifests.md)
- **`okteto up` 前现查 ArgoCD 归属**：纳管时先关自动同步，否则开发容器被干掉；按 [local-env.md](context/team/local-env.md) 的 GitOps 分区查询，再走 [okteto-inner-loop.md](context/team/okteto-inner-loop.md)。TODO 只记接管缺口，不替代操作前验证。

## 中文文案约定

写中文文档/界面文案/注释走 `tech-doc-style-chinese` skill（保持上游默认）。本项目固化两条（**无自动校验，靠评审**）：
直角引号 `「」`；**允许第二人称「你」**（skill 默认不称呼读者；读者是你和 agent）。

## Agent skills

> 配置全部在 `docs/agents/`，改那里，不改这里的索引。
> **本项目采用哪些 skill、怎么查是否就绪**见 [docs/agents/skills.md](docs/agents/skills.md)（唯一位置）。
> 供 mattpocock 系列 skill（`/to-tickets` `/triage` `/to-spec` `/wayfinder` 等）读取的三份：
> [issue-tracker.md](docs/agents/issue-tracker.md)（issue/spec 存 `.scratch/<feature-slug>/`，入库，不走 GitHub/GitLab）、
> [triage-labels.md](docs/agents/triage-labels.md)（五个标准角色由 issue 的 `Status:` 行承载）、
> [domain.md](docs/agents/domain.md)（multi-context，**不新建 `CONTEXT-MAP.md` / `CONTEXT.md` / `docs/adr/`**，复用 `context/` 与 `.service-matrix.yaml`）。

## 执行策略：E3（先估计 → 最小执行 → 失败才扩张）

动手前先估计任务规模并说出来，最多一次廉价探测（查一次 `.service-matrix.yaml` 或一条 grep）：

- **L1** 单文件局部修改 · **L2** 少数文件跨文件修改 · **L3** 仓库级重构（警惕 re-export/别名/网关接线/Config Center 键这类 grep 看不到的间接引用点）
- 按估计走最小路径：只读预计要改的文件，不为局部修改通读代码库；改完立即跑下面锚点里**最便宜的适用验证**
- 只有验证变红才扩大范围，一次扩一级（再 grep → 追依赖 → 读下一个最相关文件），复用已有发现，不推倒重来
- 措辞像局部但探测命中多处时，降置信、按高一级处理
- 规模驱动开销：L1/L2 不开 plan mode、不派子代理、低 reasoning effort；L3 才值得。正确性是硬约束：便宜失败不算效率，没有可信验证器时初始估计保守一级
- E3 **不豁免**硬规则：runbook §0.1 必读路由、proto 前读设计文档属于最小路径；也**不要**反向加码写「先通读代码库 / be thorough」——实测又慢又更易失败

## 消费边界：用户给的是目标，不是空白支票

执行授权 ≠ 消费授权。几十 token 的输入可以在后台变成几百次付费决策，用户看不见也拦不住（5 分钟 1000 元的事故见 e3-execution.md）。E3 管「读多少」，本节管「花多少」：

- **事前**：派 subagent 前先说出数量和理由；单轮超过 3 个或子代理再派子代理，先问用户
- **过程**：每次扩张（新 subagent、检索由目录扩到全仓、切更贵模型、第 2 次重试）回复里说一句，不静默
- **告警**：以下任一出现即停下报告，不自行继续：请求数超同类经验上限（只读调研 >20 次仍未汇总）、能看到 usage 时连续两轮 `cacheReadTokens=0` 而输入有大段稳定前缀、同一检索重复执行、上下文整份重复携带
- **可控**：用户说停就停，包括已派出的 subagent；停后不为「收尾」再起新调用
- **小票**：任务结束按 usage 报请求数、总/缓存 token、subagent 数、超预期原因、完成与未完成

E3 出处（arXiv:2607.13034）、路由表、护栏 hook 验证方法与消费边界六环节的完整说明见 [context/harness-framework/e3-execution.md](context/harness-framework/e3-execution.md)。

## 命令与验收锚点（动手前最后核对）

> **[context/team/runbook.md](context/team/runbook.md)** §0.1 是**按改动类型的必读路由**；下列是提交前必跑锚点，
> 工具用法见 [`docs/GO-TOOLCHAIN.md`](docs/GO-TOOLCHAIN.md)。

```bash
scripts/verify-quick.sh                          # 默认入口:后端链+前端并行,绿只打一行、红只打失败段
cd backend && go build ./... && go vet ./...    # ↑ 的分解动作:编译 + 静态检查
cd backend && go test -count=1 ./structcheck/... # 改 .service-matrix.yaml/加删服务后必跑
scripts/verify-kyaml.sh && scripts/verify-deploy-parity.sh  # 改部署清单后必跑:格式 + 两份等价
cd backend && go test -short ./...               # 后端测试(CI 用 -short)
cd frontend && pnpm ready                        # 前端 lint+fmt+类型+test
scripts/verify-context.sh                        # 改 context/、docs/design、README/STACK 或本文件后必跑
scripts/verify-context-canary.sh                 # 改 ↑ 门禁脚本本身后必跑:注错断言门禁还会红
```

`verify-context.sh` 在 GitHub `context-gate` 与 GitLab 同名 job 里都跑。它是否被平台设为「main 必需检查」属分支保护设置，**本地不可读、需在平台侧确认**；不要从本文推断。

放行以「命令真绿」为准,不以模型自报为准。核心改动 push 前做异构双审（两个只读 subagent 分走不同模型族审 diff，runbook §5）。
