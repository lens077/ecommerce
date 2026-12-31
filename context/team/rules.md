---
name: rules
layer: team
description: 工程约束的适用范围、事实来源与验证入口
---

# 工程约束

授权与停止条件只看 [全局入口](../../AGENTS.md)。先按改动类型查 [runbook §0.1](runbook.md)，再读命中主题。以下给出必须成立的条件，命令和例外由专项规范维护。

| 改动 | 必须满足 | 规范和检查 |
|---|---|---|
| 任务 | 只在[工程任务中心](../../plan/TODO.md)写状态；状态与勾选同步，旧表和旧工单只读 | [任务契约](../../plan/README.md)；不得将 DSH 的 open 当作可立即执行 |
| 服务与配置 | 只按[服务矩阵](../../.service-matrix.yaml)认定注册名、前缀、外部依赖和配置键。`depends_on_planned` 不是接线 | 后端 `go test -count=1 ./structcheck/...`；改仓外网关路由模板，同 PR 更新本仓 control-tower 依赖，否则测试可能仍然通过 |
| 网络和环境 | [网络表](../../.network-topology.yaml)的主机身份与证据分级不可降级。云 node3 不是集群 k3；Pangolin/Newt 和 Cilium Gateway API 不得自行合并 | [环境查询](local-env.md)；`okteto up` 前查 ArgoCD 归属，受管时按[接管手册](okteto-inner-loop.md)处理，不能自行修改同步策略 |
| 接口 | 修改 proto 前先读对应[领域设计](../../docs/design/README.md)，逐字段推导校验条件，核对兼容及消费端 | [Proto 规范](proto-design.md) |
| 数据与身份 | 客户端参数不能证明资源归属。交易变更需验证失败无副作用、重复处理和并发边界 | [工程验证](../../docs/TESTING.md)；真实资金和生产资源操作须单独授权 |
| 部署 | Helm 的 pre/prod 和裸 manifest 必须逐字段等价；两边使用 KYAML，既有 `helm/files/zero-trust.yaml` 例外不扩大 | [部署契约](deploy-parity.md)、[格式契约](kyaml-manifests.md)；运行 `scripts/verify-kyaml.sh` 与 `scripts/verify-deploy-parity.sh` |
| 事实与文档 | 区分目标、实现、历史观测和现场事实；变更登记范围时更新归属文档，或提供有具体理由的影响说明 | [运行事实与生成区](live-facts.md)；机器生成区改源再生成 |
| 提交和发布 | 仅提交本人本次范围，遵循 Conventional Commits 和类型/emoji 约束。push/MR 检查与裸 semver tag 发布是不同动作 | [Git 规范](git-commit.md)；本地脚本存在不能证明托管平台已启用分支保护 |

发现文档与实现冲突，先说明证据和适用范围。不要用改测试、改基线、吞掉错误或扩大豁免来制造通过结果。
