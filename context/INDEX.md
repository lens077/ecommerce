# Context · 按任务读取

只打开命中问题的入口和对应章节，不把整个知识库作为默认上下文。根 [AGENTS.md](../AGENTS.md) 定义全局授权和停止边界；目录内的框架指令只补充局部要求。

| 现在需要判断什么 | 入口 |
|---|---|
| 当前做什么、依赖是否满足 | [任务中心](../plan/TODO.md) · [任务契约](../plan/README.md) |
| 哪些约束必须满足 | [工程规则](team/rules.md) · [改动前必读路由](team/runbook.md) |
| 谁来实现、如何执行、验证和交接 | [工作流](team/workflow.md) |
| 类似问题以前如何定位 | [工程经验](team/knowledge.md) |
| 为什么采用或否决一个方案 | [决策记录](decisions/INDEX.md) |
| 产品、架构、运行和学习资料 | [文档地图](../docs/README.md) |

## 专项知识的维护位置

沿用现有专项索引，不在这里复制篇目。团队规则和命令查 [team](team/INDEX.md)，Agent 执行机制查 [harness-framework](harness-framework/INDEX.md)，模块知识查 [project/ecommerce](project/ecommerce/INDEX.md)。决策沿用 proposed / implemented / rejected 生命周期，不能据此推断工程任务完成。

## 证据边界

服务、依赖、配置键查[服务矩阵](../.service-matrix.yaml)，网络与节点身份查[网络拓扑](../.network-topology.yaml)。运行状态按[环境手册](team/local-env.md)现查。设计目标不是当前实现，代码存在不等于运行验收。内部约束冲突先查决策及专项规则，个人记忆和聊天记录不能覆盖仓内约定；找不到材料不等于没有约束。
