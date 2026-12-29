# Ecommerce 工程文档

第一次了解项目，先读 [产品范围](../PRODUCT.md)，再读 [自营 B2C 迁移入口](design/platform/self-operated-b2c.md) 和 [技术路线](TECH.md)。当前工作只查 [任务中心](../plan/TODO.md)，不从设计目标推断已经交付。纯商家文档已从当前源码撤下，历史内容通过 Git 追溯，不作为开发入口。

| 目的 | 从这里开始 | 什么时候继续读 |
|---|---|---|
| 理解产品与界面 | [产品定义](../PRODUCT.md) · [视觉与交互](../DESIGN.md) | 核对 [隐私政策](PRIVACY.md)；旧入驻协议不适用于自营 |
| 理解架构 | [领域设计地图](design/README.md) · [术语](GLOSSARY.md) | 做交易改动先看[结算设计](design/order/checkout.md)，涉及容量再看[规模与验收模型](design/platform/production-scale-goal.md) |
| 核对技术选型 | [技术体系](TECH.md) · [技术雷达](TECH-RADAR.md) | 需要解释选择依据时查[决策](../context/decisions/INDEX.md)，候选技术不等于生产依赖 |
| 开发和验证 | [Go 工具链](GO-TOOLCHAIN.md) · [前端工作区](../frontend/README.md) · [测试](TESTING.md) | 本地接管看 [Okteto](OKTETO.md)，提交异常看 [Git 钩子](GIT-HOOKS-WORKTREE-RUNBOOK.md) |
| 发布和运维 | [环境查法](../context/team/local-env.md) · [发布手册](PRODUCTION-RELEASE.md) | 按需阅读 [DevOps](DEVOPS.md)、[基础设施](INFRASTRUCTURE-OPERATIONS.md)、[可观测性](observability/OBSERVABILITY.md) |
| 数据与访问边界 | [安全基线](SECURITY-HARDENING.md) · [文件访问](SECURITY-FILE-ACCESS.md) | 结合[工程规则](../context/team/rules.md)定位具体控制与测试 |
| 系统学习 | [源码课程](learning/README.md) | 从一条请求开始，预测、手写、测试、复述。历史课程中的实现描述先跟当前源码核对 |

服务依赖查[服务矩阵](../.service-matrix.yaml)，节点和入口查[网络拓扑](../.network-topology.yaml)。操作手册不授予环境变更权限。协作方式与任务选择见 [Context](../context/INDEX.md)。
