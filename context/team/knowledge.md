---
name: knowledge
layer: team
description: 按问题定位有证据的工程经验，区分历史事故、现行约束与运行事实
---

# 工程经验

从症状出发，按需看对应材料。这些经验用于缩小排查范围，不能替代[当前约束](rules.md)或现场查询。

| 遇到的现象 | 先核对什么 | 证据入口 |
|---|---|---|
| 页面显示成功，业务查询没有结果 | 分开验证 RPC 返回、事务提交、重新查询和 UI 展示。不要让模拟服务替真实数据库证明写入 | [测试方法](../../docs/TESTING.md)、[结算设计](../../docs/design/order/checkout.md) |
| 网关路由与业务代码对不上 | 网关和配置中心在同级 control-tower 仓；镜像、历史命名空间标签和实际代码归属可能不同 | [网关迁移经验](../project/ecommerce/gateway/INDEX.md) |
| 找不到 Consul KV 配置 | 本仓已退役 KV 配置，Consul 的发现职责与 Config Center 分离 | [退役记录](../project/ecommerce/config/experience/consul-kv-retired.md) |
| 搜索结果与商品事实不同 | 比对投影变化、连接器任务、位点和消费延迟；单看 connector 外层状态不足以说明同步正常 | [CDC 恢复经验](../project/ecommerce/events/experience/debezium-offset-behind-slot-after-broker-roll.md) |
| 部署清单一致但能力不生效 | 等价检查只能证明两条路径一致，还要核对共同开关和实际运行对象 | [部署等价性](deploy-parity.md)、[现场查法](local-env.md) |
| DSH 待办数量比工程任务多 | 确认扫描文件范围；旧表、普通列表和编号也可能被识别为 open。扫描结果不能代替五态判断 | [任务中心契约](../../plan/README.md) |

更多专题按[项目模块](../project/ecommerce/INDEX.md)查找。复用知识前先看证据条件和适用版本。新经验先判断是否可以由现有测试长期保护；一次性 diff 留在 Git，避免再次复制整份复盘。详见[自修正机制](../harness-framework/self-refinement.md)。
