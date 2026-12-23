# context/team/ — 团队级规范

**范围**：所有项目、所有模块、所有 AI 会话都必须遵循。这一层最稳定，改动频率最低。
一条规范能进这一层的判据：**换个模块、换个服务，它依然成立**。

| 文件 | 约束什么 | 违反的后果 |
|---|---|---|
| [rules.md](rules.md) | 按改动定位硬约束与门禁 | 将设计目标误作已验证事实 |
| [workflow.md](workflow.md) | 任务选择、导师模式、执行与验收 | 重复认领或越过授权 |
| [knowledge.md](knowledge.md) | 按症状查证据与经验 | 将历史事故误作现状 |
| [runbook.md](runbook.md) | 提交前必跑的命令与验收锚点、改动前必读的限制（规则的命令化汇总，供 Codex 直读） | 靠模型自报放行、跳过 build/test/structcheck |
| [capability-seams.md](capability-seams.md) | 新增或评审可替换能力边界时，核对定义方、至少两个真实提供方、消费方和 vendor-neutral 签名 | 给具体实现套壳后误称已解耦 / 更换 provider 时接口与消费方一起返工 |
| [infra-duplication.md](infra-duplication.md) | 治理跨服务的基础设施副本，或评估一道同构门禁是否真的在收敛 | 只在业务仓去重而不改生成模板，新服务把副本原样带回来 |
| [git-commit.md](git-commit.md) | 提交信息格式、分支策略、提交前先判断改动是否涉及 TODO 项 | 文档与实现脱节 |
| [proto-design.md](proto-design.md) | proto 字段的设计依据与校验约束 | 脏数据穿透到 biz 层 / 契约破坏炸前后端 |
| [local-env.md](local-env.md) | 工具链要求、remote-dev/LAN/Pod 连接规则与按需只读环境查询 | 把历史端点、同名旧 CA 或单次 Ready 当作当前可用性 |
| [node-graceful-shutdown.md](node-graceful-shutdown.md) | Kubernetes 节点关机/重启的 90/30 秒优雅退出、systemd inhibitor、终态 Pod 与清理边界 | 把正常的 90 秒等待误判成卡死而强断电 / 把终态历史误判成运行副本 / 只改 kubelet 不改 logind 导致提前关机 |
| [shell-scripting.md](shell-scripting.md) | 仓库脚本对 macOS Bash 3.2 的兼容边界 | `set -u` 下空数组展开导致入口在第一条命令前退出 |
| [go-redis.md](go-redis.md) | go-redis v9 的客户端生命周期、cache-aside、连接池、Key/TTL、Pipeline、重试、锁与消息边界 | 抓到已 Close 的旧客户端 / 缓存一致性失控 / 连接池饱和 / 非幂等命令被重复执行 |
| [cron-jobs.md](cron-jobs.md) | 定时任务的执行边界：重叠、panic、超时、时区、优雅停止、多实例与「错过不补」 | 扩副本后同一任务跑 N 次 / 对账悄悄漏掉一天 / 首次触发盲窗 |
| [pangolin-tunnel.md](pangolin-tunnel.md) | 公网暴露基础设施：拓扑事实、面板 API 模式、k8s HTTPRoute 暴露两步法与 `sectionName: https` 坑 | target 走 80 得 envoy 404 白排查 / 证书只续一处 / 新资源忘了默认带登录保护 |
| [tls-enablement.md](tls-enablement.md) | 给已在跑的服务补 TLS 的固定检查清单：先判 ICP 拦截、健康检查静默失效、证书挂载遮蔽、IP SAN 缺失、多处续期同步、验收含故意错输入 | 未备案云主机上配域名证书白做一轮（纯 IP 通、带域名 403/reset）/ 健康检查硬编码 http 静默失效 / 整卷挂证书遮蔽原目录 / 公共 CA 不签 IP SAN / 换镜像后 `HOME` 漂移致 TLS 静默降级 / 自签证书经隧道换域名后 SAN 对不上（`verify-ca` 会掩盖） |
| [go-testing.md](go-testing.md) | 测试分层判定与硬约束（操作手册在 `docs/TESTING.md`） | 用 mock 测 SQL 等于没测 / go-sqlmock 接不上 pgx / 用 build tag 让测试脱离静态检查 / 只验一个方向不知道 `-short` 开关有没有生效 |
| [db-migrations.md](db-migrations.md) | 结构变更/种子数据的唯一路径（goose 迁移+幂等种子+baseline 接管），与 sqlc 生成物同 PR 的纪律 | 迁移里写 `SET search_path` 让版本表解析失败 / DO 块包 CREATE TYPE 令 sqlc 枚举退化 / 种子不幂等重跑翻倍 / 生成物落后 schema 整张表 |
| [live-facts.md](live-facts.md) | 目标/实现/观测的归属；生成区精确校验与 Git 文档责任门禁 | 改日期充数、无关文档代过、把未知或故障态写成长期事实 |
| [tech-selection.md](tech-selection.md) | 选型/盘点中「上游已死」类结论的必查三件套：镜像谱系、namespace 现状、社区延续分叉；查到分叉 ≠ 采用 | 论据建立在过期前提上、漏掉零成本止血选项（MinIO/Silo 实付学费：自己跑的 `pgsty/minio` 就是分叉前身，三轮评审没人发现） |
| [deploy-parity.md](deploy-parity.md) | 部署清单两份真相源(helm/ 与裸 manifest)必须渲染同一套对象,`scripts/verify-deploy-parity.sh` 强制;共享 SA/CNP/ExternalSecret 只在 `helm/files/`;ESO 占位符走 `.Files.Get`;镜像 tag 两边同写 | 只改一边 → 门禁红 / CI 回写只到 helm、集群 apply 裸 manifest → 发版 tag 到不了集群(2026-09-06 实付学费)/ ESO 占位符被 Helm 吃成空串 → OTLP 全 401 静默丢 |
| [repowise.md](repowise.md) | Repowise 按需审计（死代码、健康、调用图）：固定版本、无 LLM/遥测/editor 副作用，不在 CI 里跑 | 把「不可达」当定论删掉还在用的文件 / 裸 `init` 写入 agent 配置或 hook / 把索引误当运行态真相 |
| [kyaml-manifests.md](kyaml-manifests.md) | K8s 部署清单一律写 KYAML(结构靠 `{}` `[]` 而非缩进、值一律双引号),`scripts/verify-kyaml.sh` 阻断;`helm/files/zero-trust.yaml` 永久豁免;`frontend/` 下的清单要排除出 `vp fmt` | 隐式类型转换静默改语义(`defaultMode: 0400` 两个解析器两个值、`updateMode: Off` 变布尔让 VPA 真去改 Pod,两笔都已实付)/ 转换经 `tpl` 的文件 → 引号被转义,helm 渲染直接失败 / 两个 formatter 互相推翻,一次 `pnpm ready` 坏掉 9 个清单 |
| [okteto-inner-loop.md](okteto-inner-loop.md) | 内环开发判定与硬约束（操作手册在 `docs/OKTETO.md`）：`dev:` key 必须等于集群 Deployment 名 `ecommerce-<svc>-deploy`，且 `okteto up` 前后必须开关 ArgoCD 自动同步 | key 写成 `cart` 而非 `ecommerce-cart-deploy` → `up` 找不到目标 / 忘关 ArgoCD 自动同步 → 开发容器被无声干掉 / 忘了恢复 → GitOps 静默失效 |
| [alerting-signal-hygiene.md](alerting-signal-hygiene.md) | 告警的价值 = 它承载的新信息量：不允许「已知但不打算修」的 firing 告警；降噪顺序「修根因 > 调 `repeat_interval` > 改阈值」；探针探「功能有没有推进」 | 慢性红把急性事故淹掉（实测一场 9 小时事故无人发现）/ 调阈值让数字好看，真问题永久藏起来 / 探针只探进程存活，组件不干活也全绿 |
| [host-watchdog.md](host-watchdog.md) | 黑盒探针探不到的三层（容器进程 / systemd 单元 / 隧道站点与磁盘）由主机侧巡检补齐；巡检对象用显式白名单；告警通道跑通故障路径才算验收 | 容器崩溃循环两个月零告警（实测 18238 次）/ restart policy 是 `no`，退出后永不拉起也无人知 / 全量扫描把停用容器变成常驻误报 / 只跑正常路径就宣称告警已接好 |
| [cilium-datapath-ops.md](cilium-datapath-ops.md) | Cilium 数据面三条只能实测的事实：ipcache 身份失配让放行规则静默失效；CES 在 Pod 换 IP 后不跟新（批量重启前先对账）；`bpf-map-dynamic-size-ratio` 缩容后旧 map 成孤儿 | 控制面全绿却查不出丢包，照应急建议删 default-deny 掩盖真因 / 以为 `kubectl top` 里 cilium 内存是进程占用 / 改完 ratio 以为省下了，旧 map 被 reparent 到节点后从 Pod 指标消失 |
| [image-supply-chain.md](image-supply-chain.md) | 镜像搬运与验签两条边界：Mac(arm64)→TCR→amd64 节点每条命令都带 `--platform linux/amd64`；cosign 3.x 默认 sigstore bundle 格式，Kyverno `verifyImages` 必须 `type: SigstoreBundle`；验签验收必须正反向 | 推上去的是 arm64 层，五个控制器 `exec format error` CrashLoop（2026-09-22 实付）/ 已签名镜像也报 `no signatures found`，Audit 报表全 fail 变噪音，Enforce 会拒掉所有合法发布 |
| [cfs-quota-throttling.md](cfs-quota-throttling.md) | 「CPU 不高但延迟高」的第一判据是 cgroup `cpu.stat` 的 `nr_throttled`/`throttled_usec`：`limits.cpu` 是每 100ms 的预算，烧完即冻结；容器里 `nproc` 返回宿主机核数，`GOMAXPROCS` 下限为 2 | 拿「CPU 才 15%」否定 CPU 不足，方向一开始就反 / 只看均值和 p99 漏掉整周期冻结 / 只数限流次数不看 `throttled_usec`（实测 23 次累计冻结 1591ms）/ 按 `nproc` 开线程烧 0.3 核配额，每次冻得更久 |

## 不属于这一层的

- 某个服务特有的坑 → `context/project/ecommerce/{module}/experience/`
- AI 协作机制本身的规则 → `context/harness-framework/`
- 架构设计 → `docs/design/`（按微服务分目录，那是设计真相源，本层不复制）
