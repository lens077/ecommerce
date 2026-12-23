# AGENTS.md — Ecommerce 全局协作入口

所有 Agent 从这里开始。工程状态只写[任务中心](plan/TODO.md)，任务格式、依赖例外和退出规则见[任务契约](plan/README.md)。根 `TODO.md` 冻结，旧工单只读；历史列表曾被重复识别为活动任务。复杂方案按 ID 关联，不维护第二套进度。

## 开始工作

1. 先说明规模：L1 单文件，L2 少量跨文件，L3 仓库级或跨边界。估计前最多一次廉价探测。L1/L2 不开计划模式、不派子代理。按[工作流](context/team/workflow.md)选择只读审查、导师辅导或授权实施。学习与本人保留的核心功能不代写，支付由用户本人实现。
2. 用户指定任务优先。否则核对前置和优先级；未满足的依赖、待审引用不得自动放行。涉及任务的变更同步更新 STATUS、勾选和下一步，不涉及不改表。完成前检查真实行为和证据，不把计划、空成功、panic 或模拟服务当成交付。
3. 检查当前工作区、暂存区、未跟踪文件与局部指令。不得覆盖用户或其他 Agent 的工作；遇到并发修改、关键假设失效、无法可靠恢复或超出授权时停止并报告。
4. 改动前按 [runbook §0.1](context/team/runbook.md) 选择必读材料，查[工程规则](context/team/rules.md)命中行。其他资料按 [Context](context/INDEX.md) 或[文档地图](docs/README.md)路由，只读相关章节和直接依赖。先跑最小有效验证；失败再逐级扩大，不为局部问题通读全仓。

## 不可跳过的边界

- 不把凭据写入仓库、日志或报告。凭据只在 Config Center 和本地环境管理，K8s 通过 Secret 挂载。Consul KV 不再存配置。
- 服务接线只查[服务矩阵](.service-matrix.yaml)，计划依赖不是已接线；网络只查[网络拓扑](.network-topology.yaml)。云 node3 不等于 k3，Pangolin/Newt 和 Cilium Gateway API 是两层。运行态按[环境手册](context/team/local-env.md)现查，旧快照不能当现状。
- proto 修改前先读[领域设计](docs/design/README.md)并逐字段推导校验条件，遵守 [Proto 规范](context/team/proto-design.md)。涉及路由、部署、身份和数据时核对[专项硬约束](context/team/rules.md)。
- 修改硬规则、门禁或事实归属前读[决策](context/decisions/INDEX.md)。改 Harness 时在改动处说明具体事故和防止复发的理由，不用豁免、跳过测试或降低断言换取通过。可复用教训写回[相应知识主题](context/team/knowledge.md)，一次性过程不另建档案。
- 中文文档、界面、注释使用 `tech-doc-style-chinese`，直角引号「」，允许称呼「你」。Skill 采用和就绪检查见[注册表](docs/agents/skills.md)，任务工具见[工单约定](docs/agents/issue-tracker.md)、[分流](docs/agents/triage-labels.md)、[领域](docs/agents/domain.md)。

## 授权与停止

提交、推送、合入、部署（含 kubectl apply/delete 和 Helm 装卸）、发布制品及工作区外写入或删除需要明确授权。用户明确要求或已明确放宽同类操作时直接执行，不重复确认。普通实现、验证不授权提交；提交不等于推送；dev 不等于 prod。未要求但可能丢数据或影响线上时先说明影响并取得许可。子代理不得执行这些操作。遵守 [Git 规范](context/team/git-commit.md)及 Conventional Commits 钩子。

Full Auto 使用已有权限和审批机制，不把权限请求伪装成业务决策。互斥且实质影响结果的选择通过交互式选项请用户决定。硬限制不可绕过。用户叫停立即停止全部工作，包括已派出的子代理，不为收尾继续调用。

执行授权不是无限消费授权。曾发生短请求触发数百次付费决策，遵守 [E3](context/harness-framework/e3-execution.md)：派发前说明数量和理由；单轮超过 3 个或子代理再派先问。每次增加代理、扩大到全仓、切更贵模型或第二次重试前说明。只读调研超过 20 次仍未汇总、稳定大输入连续两轮可见缓存读取为零、同一检索重复执行或整份上下文重复携带时停下报告。结束按可见 usage 报请求、总/缓存 token、子代理数、超预期原因及未完成项；不可见不猜测。

## 验证与交付

修复缺陷补可复现的回归断言，核心逻辑验证边界和失败路径；不堆无关测试。完整命令和提交前要求见 [runbook](context/team/runbook.md)，工具链见 [Go 手册](docs/GO-TOOLCHAIN.md)。

| 范围 | 验证入口 |
|---|---|
| 默认代码变更 | `scripts/verify-quick.sh`；后端按需 `cd backend && go test -short ./...`，前端 `cd frontend && pnpm ready` |
| 服务矩阵或增删服务 | `cd backend && go test -count=1 ./structcheck/...` |
| 部署清单 | `scripts/verify-kyaml.sh && scripts/verify-deploy-parity.sh` |
| Context、设计、README、STACK、任务路由、本文件 | `scripts/verify-context.sh` |
| 门禁本身 | 另跑 `scripts/verify-context-canary.sh`，确认错误样本被拒绝 |

核心改动 push 前按 runbook §5 做两个不同模型族的只读审查。以命令实际结果放行；本地脚本不能证明平台分支保护。交付说明变更、验证、风险、遗留和下一步，区分已实施与已验收。
