---
name: tech
description: 生产级架构目标、技术选型与验收边界；不是当前运行环境清单
doc-sync: required
affects:
  - .service-matrix.yaml
  - backend/go.mod
  - backend/api
  - backend/services/user/internal
  - backend/services/search/internal
  - backend/services/product/internal
  - backend/services/order/internal
  - backend/services/inventory/internal
  - backend/services/cart/internal
  - backend/services/merchant/internal
  - backend/services/payment/internal
  - backend/services/address/internal
  - backend/services/behavior/internal
  - backend/pkg
  - frontend/package.json
  - frontend/apps/consumer-next/app
  - helm/templates
  - .github/workflows
  - .gitlab-ci.yml
---
# 电商平台：生产级架构蓝图与实施纲领

> **产品裁决更新（2026-12-30）**：目标已改为平台自营 B2C，见 [自营迁移入口](design/platform/self-operated-b2c.md)；此文件下方原 B2B2C 的多商家/店铺/成员关系、按商户拆单与结算、Merchant API 或授权方案均是待退役历史设计，不再作为新增功能依据。通用工程约束继续有效。未改变架构源码、部署或数据库。状态以 [任务中心](../plan/TODO.md) 为准。

> **阅读边界**：本文中的架构、不变量和红线是目标契约，不代表代码已全部实现或线上已验收。仓库事实查源码、清单与 `.service-matrix.yaml`（应用服务拓扑；基础设施与网络拓扑另查 `.network-topology.yaml`）；剩余缺口只在 [TODO.md](../TODO.md) 维护；当前环境按 [local-env.md](../context/team/local-env.md) 查询，不从旧日期或「已部署」字样推断可用。
> 例如订单持久化、库存释放仍有未完成实现；default-deny、恢复能力和业务 GitOps 也须分别验收。不要把这些差距通过改写目标为现状来消除。
> 文档责任由 `doc-sync: required` + `affects:` 映射检查；它不证明自然语言语义一致，边界见 [live-facts.md](../context/team/live-facts.md)。
> Go 命令的用法（`go test` 参数、pprof/PGO、`go fix`、质量工具分层）见 [GO-TOOLCHAIN.md](GO-TOOLCHAIN.md)；本文只定选型与验收边界，不重复命令细节。

## 技术选型总览与研究中项目

### A. 已确定的核心技术选型（非基础设施类）

| 类别 | 技术选型 | 用途说明 |
|------|----------|----------|
| 编程语言 | Go（版本要求由 `backend/go.mod` 定义） | 所有后端微服务的实现语言；不以「最新稳定版」代替仓库工具链契约 |
| 微服务框架 | ConnectRPC（Buf） | 同步 RPC 通信；支持 gRPC、gRPC-Web、Connect 协议 |
| 依赖注入 | Fx（Uber） | 服务内部依赖管理、生命周期管理 |
| 数据库访问 | pgx + sqlc + goose | pgx 作为 PostgreSQL 驱动；sqlc 生成类型安全的查询代码；goose 做数据库迁移 |
| API 定义与代码生成 | Protobuf 3 + Buf CLI + Protovalidate + protoc-gen-connect-openapi | 定义 API 契约；Buf 管理 proto 文件与兼容性；Protovalidate 做请求参数校验。接口文档：由 `protoc-gen-connect-openapi`（当前 `v0.31.0`，模块 `connectrpc.com/protoc-gen-connect-openapi`；升级会改变 protovalidate 到 schema 的映射；**版本未强制**——该号只写在 `backend/buf.gen.openapi.yaml` 的安装示例注释里，`make api-openapi` 不校验生成器版本，换机器装不同版本产物会变，只能靠产物 diff 评审，无自动校验）按 Connect 协议生成 **OpenAPI 3.1**，经 `make api` / `make api-openapi` 随 proto 改动一并刷新，产物落在 `backend/api/<svc>/v1/*.openapi.json` 并随代码提交。**渲染器用 Scalar 而非 Swagger UI**：后者只接受 `swagger 2.0` 与 `openapi 3.0.n`，喂 3.1 时页面只剩一句 `No API definition provided`（2026-10-18 实测，理由写在 `backend/openapi/index.html` 头注释）。选 connect-openapi 而非 grpc-gateway 的原因：本仓 proto 未写 `google.api.http` 注解，网关实际路由就是 Connect 原生路径 `/<package>.<Service>/<Method>`，而该插件额外把 protovalidate 约束映射进 request schema |
| 前端框架 | React + TanStack Router + TanStack Query | SPA 开发；路由与状态管理 |
| 前端 API 通信 | Connect Query ES + Connect Web + Protobuf-ES | 类型安全的 RPC 客户端；与网关交互 |
| 前端构建 | vite-plus（`vp`） | 开发与构建工具（一体化 dev/build/test/lint/fmt/git 钩子） |
| 桌面端 | Tauri | 桌面客户端壳 |
| 测试 | k6（负载/容量）、Playwright（E2E）、property-based testing（如 gopter）、状态机测试 | 验证容量基线、关键业务旅程、领域不变量。**k6 仓内无落点**（无脚本、无 CI job），属目标契约；Playwright 有实际用例（`frontend/e2e/`、`frontend/apps/consumer/e2e/`） |
| 安全 | Casdoor（IAM）、OpenFGA（关系授权）、Bugsink（错误监控） | 身份认证、对象级授权、前端异常监控。**OpenFGA 仓内无落点**：不在 `backend/go.mod`，同级 control-tower 的 Go 依赖里也未见，属目标契约 |
| 凭据管理 | External Secrets Operator + OpenBao（+ SOPS 应急） | 凭据真相源与分发。**定稿 [TECH-RADAR §4.9](TECH-RADAR.md)，2026-09-11 复审维持**：OpenBao 是 Vault 的 MPL-2.0 分叉（Linux Foundation 治理），API/引擎与 Vault 相同，本项目用到的 KV v2 + token auth 两边无差别，选型差别只在许可（Vault 为 BUSL-1.1、IBM 单厂商）。现网：集群内 `openbao`（kubernetes 仓 `components/openbao`），路径 `k8s/<集群>/<组件>`，ESO 物化为 K8s Secret；VPS 上早期接的 HashiCorp Vault 已退为「可选集群外副本」（无 AppRole 凭据时不建接线，死接线已于 09-11 删除）。**已知取舍**：OpenBao 在集群内、数据随集群亡，重装后由同级 kubernetes 仓的 OpenBao seed 工具从现网反向重建（集群内组件密码会换一次，消费方由 harvest 自动跟上）；这同时触发了 TECH-RADAR §10.3 Velero 条款③，集群外副本待做。凭据进入业务服务的路径不是 K8s Secret 而是 Config Center，组件契约与自动填充见 kubernetes 仓 `tools/config-center/README.md` |
| 可观测性 SDK | OpenTelemetry Go SDK + Protobuf-ES 内置追踪 | 日志、指标、链路埋点 |
| 消息序列化 | Protobuf | RPC 与领域事件的统一序列化格式 |
| 构建与 CI | Docker Buildx、GitHub Actions（发布）、GitLab CI（门禁）、Renovate | 多架构镜像构建、自动化流水线、依赖更新。**两远端职责切分（2026-09-02 定稿）**：GitLab（origin）跑每次 push / MR 的代码门禁（`context-gate` + `backend-gate` + `frontend-gate`，即本地锚点搬进 CI；**2026-11-22 门禁执行环境变更**：node5 上 type-aware lint/类型检查稳定 SIGABRT 且 vite-plus 1.7.0 tsrs 实测不解决，`frontend-gate` 改 `.frontend-gate` 隐藏 job 并由 GitHub Actions `frontend-gate.yml` 接替；node5 runner 同日下线（systemd 停用 + runner paused）后 GitLab 门禁 job 无 runner 执行——门禁整体迁往 GitHub Actions：文档/凭据门禁由 `context-gate.yml` 覆盖，frontend 门禁由 `frontend-gate.yml`（fmt/lint/test/build/knip）覆盖，backend 门禁由 `backend-gate.yml`（go mod verify / go mod tidy -diff / gofmt -l 空输出 / build / vet / -short test / revive+staticcheck+deadcode 棘轮）覆盖，均于 push main / PR 按路径触发（PR 自 2026-12-30 采用保守原生 path filter：已知纯文档不触发额外 Go/Web 门禁，独立后端/前端仅触发对应端；共享 `backend/api/`、`frontend/packages/api/`、CI/安全配置及其他未知路径两端均纳入；必需 `verify-context` 和凭据检查仍独立运行，main push、手动和发布触发保持不变；GitHub 原生变更文件过滤窗口有边界，不宣称全量 fail-closed；Go/Node/pnpm 门禁的 setup action 使用官方发布标签解析的完整提交 SHA，版本注释仅供识别；供应链棘轮不因固定引用扩大基线；发布前校验十个服务与 dbmigrate 的 Go 构建镜像版本严格匹配 go.mod 的 go/toolchain 要求，避免测试通过但容器 GOTOOLCHAIN=local 构建失败；2026-12-31 镜像 Trivy 报告发现标准库 1.27.4 与 x/net 0.63.0 可修复高危漏洞，Go 全部构建/本地镜像同步 1.27.5、x/net 升 0.64.0；OTLP exporter 同步 HTTP log 0.24.0、metric/trace 1.48.0 采用报告指定修复版本（新制品仍需通过同一镜像门禁））（两者首跑已于 2026-11-22 push `02bfe5ce` 实跑验收：backend 1m54s 全绿、frontend 1m6s 全绿且 vp lint 未触发 SIGABRT fallback——type-aware lint 在 GH 环境直接可用）；恢复 GitLab job 的路径见 TODO.md「恢复 vp lint」条目）；GitHub 除门禁外仍由发布 tag 触发构建、签名、发布链；同一 tag 只允许一边写镜像仓。规范见 [`context/team/git-commit.md`](../context/team/git-commit.md)「两个远端的 CI 职责切分」，对照 deepseek-harness 流水线的取舍、过时点清单与门禁首跑证据见 CI 复盘报告。**crane（参考项，2026-09-09）**：无 daemon 的镜像仓库操作工具，不替代 Buildx 构建（最终层含 `RUN`），定位为发布链仓库侧的 tag 存在性断言、清点断言、跨仓复制与同 digest 晋级；适用边界与命令见 crane 参考 |

2027-01-01 交付路线更新：GitHub tag 流水线产出和验证十三个完整发布制品，`promote-release.py` 同时生成 pre Helm/裸清单、运行 parity 后才发布普通候选 PR（同版幂等、不自动降级、不直写 main/GitLab）。实际 PR CI 与独立准入是合并前置；context-gate 对 main push 的精确已合并回执审计仅为补充，不等同远端强制。独立检查 App 不具备代码写入与保护规则绕过权限，正式部署与回读另行验证。源同步仅在获授权的精确合并 SHA 上做非强制快进，详见 [生产发布手册](PRODUCTION-RELEASE.md#合并后精确版本同步)。

提交前，`scripts/verify-quick.sh` 会依次执行 KYAML 格式检查、Helm 与裸清单等价检查、晋级脚本回归。三项都会跑完，任一失败，部署清单检查即失败。`Deploy consistency` 在版本标签或手动触发时，用八种成败组合验证这条规则。

发布镜像构建前与部署一致性工作流使用同一组四类离线回归：镜像晋级、前端发布、生产显式 context 与 dry-run、数据库迁移失败阻断。部署测试固定 SSH 库存别名的文档地址，不读取个人 SSH 配置或访问真实集群。

Web 公开产物门禁接在 GitHub 前端建置与 Pages 发布工作流，并用于前端镜像。GitLab 定义独立的 `web-public-artifacts`，在前端变更的 push/MR 上构建 consumer 与 consumer-next 并检查对浏览器公开的目录。托管工作流的实际执行与生产证据按 [运行事实](../context/team/live-facts.md) 核验。
| 开发内环 | mirrord（mirror）+ Okteto（2026-08-28 PoC 定稿分工） | **观察用 mirrord mirror**（本地 `go run` 按需获得集群 DNS/出站、镜像入站真实流量，只读零影响）；**接管用 Okteto**（`okteto up` 替换工作负载，本地代码真实接请求、复现 Pod 身份）。steal 在本集群不可用不启用（Cilium KPR/BPF host routing 绕过 netfilter）；日常默认仍是本地 `make dev`。当前 Mac 不在机房 LAN 时，配置中心 `dev` 使用 `remote-dev`：Mac → Pangolin resource → newt → K8s Gateway/node service；机房 LAN 开发机才使用 `gateway`（`.dev.test`）。本地 Consul 注册不随 `make dev` 默认开启，需要时运行服务目录的 `make dev-consul`。证据与使用约定：现行分工见 `context/team/okteto-inner-loop.md`；原 POC 报告已从本仓移除。 |

### B. 正在研究和考虑中的技术栈与工具

| 领域 | 技术/工具 | 状态 | 说明 |
|------|-----------|------|------|
| 前端 SSR | Next.js | 已确定：局部迁（2026-08-28 POC 判 go 并转正） | 公开可收录页归 `consumer-next`（App Router，匿名 transport + ISR `revalidate=60`，2 副本 + PDB，`/zh` `/en` `/_next` 前缀分流）；登录后交易页与 Merchant/Admin/Tauri 留 vite-plus SPA。架构规则：公开 ISR 页服务端取数必须匿名，per-request Cookie transport 只用于显式 dynamic 路由。证据：Next.js POC |
| 前端本地状态 | Zustand | 已确定（2026-08-28 迁移完成） | valtio→zustand 全量迁移收口：3 个 store 重写为 vanilla store + 模块级 action，valtio 依赖移除，顺带修复 `AppBar` 直读 proxy 不订阅的刷新 bug；服务端状态仍归 TanStack Query |
| 前端编译优化 | React Compiler（Oxc 原生） | 已评估：搁置（2026-08-28 试点） | consumer 单应用试点通过（构建/测试/冒烟绿，Zustand 组件零诊断），但原生实现仍实验性、生产构建 2 处显式 bailout、全量 JS gzip +7.97%，运行时收益未证实可抵消体积增长。保持默认关闭，环境变量可复跑同一试点。证据：试点报告 |
| 按请求接管（多人个人金丝雀） | Telepresence personal intercept / mirrord Teams | 待触发 | 「多人同时对同一服务做按请求接管」（filter 式个人金丝雀）是 steal 真正不可替代、当前给不了的能力——Okteto 接管是排他的整体替换。触发信号（任一）：出现第二个长期后端贡献者共享 dev 联调；发生「一人的 okteto up/调试会话打断另一人联调」的真实冲突；前端/QA 需同时验证两个未合入后端分支；每人独立环境的资源账算不过来。触发后先验 Telepresence personal intercept（开源，但须复测本集群 Cilium KPR 兼容——mirrord steal 的教训），对照 mirrord Teams（约 $50/人/月）；两者都不行才考虑「基线+泳道」自建染色路由。此前不为此花任何成本。开发内环现行分工见 A 表；mirror 推广门禁：cart 及一个下游完成 K8s DNS 调用 |
| 东西向身份 | SPIFFE/SPIRE | 暂不引入（2026-08-28 调研收口） | 先做低成本高确定性动作：CiliumNetworkPolicy default-deny 补全、每服务独立 ServiceAccount + 最小 RBAC、关闭无用 token automount、审计 projected SA token 与「只信任网关头」边界。需要 workload 级身份时首选评估 Istio Ambient，不单独引入 SPIRE（`csi-driver-spiffe` v0.15.0 活跃，但须禁用 cert-manager 默认 approver 以防审批竞速绕过策略）。证据：技术调研 §6 |
| 传输层安全 | mTLS | 分阶段：先节点级加密（2026-08-28 调研收口） | 优先级排序：①**Cilium WireGuard 节点间透明加密**（零应用改造，非 workload 级）——首选，先评估节点级加密，再决定是否全集群启用；②真需要 workload mTLS + 授权时首选评估 Istio Ambient；③**Cilium Mutual Authentication 1.20.1 仍 Beta 且官方自述安全模型不完整，不得当作 workload mTLS**；④Linkerd OSS 自 2024 起不再发 semver stable 工件，不选。ConnectRPC 从 H2C 切 mTLS 的代码改动相对集中，真实成本在身份注册、授权矩阵、证书轮换与探针——这正是它留在 P2 的原因。证据：技术调研 §6 |
| 运行时安全 | Tetragon | 观察与告警闭环已部署；enforcement 仍待独立评估 | 仅导出 `ecommerce` 的 `PROCESS_EXEC/EXIT/KPROBE`，开启 credential/namespace 上下文；策略 `ecommerce-service-account-token-access` 保持 namespaced audit-only，不阻断。部署资产在 Kubernetes 仓，策略真相源在 `infrastructure/tetragon/` |
| 混沌工程 | Chaos Mesh | P1 条件触发（2026-08-28 由「必引入」改判） | v2.8.4，CNCF Incubating，官方构建链含 arm64。最小形态：**仅 staging**、不装 Dashboard、只启用 `PodChaos`/`NetworkChaos`，禁 StressChaos 与内核/IO/DNS 类。前置门槛（全满足才引入）：staging 副本/PDB/告警与生产一致、手工演练 ≥2 轮、每类实验有稳态指标与中止条件、承诺每季度至少跑一次（否则撤掉控制面）。常驻预算约 0.2–0.35 CPU / 448–640Mi。对照 Litmus：月更更快但 ChaosCenter+MongoDB 控制面更重，单集群场景无收益。证据：技术调研 §8 |
| 供应链安全 | Cosign、Syft、Kyverno、Trivy、Grype、Gitleaks、zizmor | PR、Syft、GHCR keyless 与签名前 Trivy image 已全绿；TCR 单服务兼容验证通过 | PR 三件套已红测并全绿；`1.5.2` 完成 10 服务双架构 SPDX，`1.5.3` 完成 GHCR index keyless 签名与平台 attestation，`1.5.4` 在 TCR `user` 实际 digest 上成功写入并回读同类 Cosign 工件；签名前 Trivy image 已接线并经 `1.6.2`/`1.6.3` 真实发布验证（2026-08-30：构建后按不可变 digest 扫描、可修复 HIGH/CRITICAL 在签名前阻断、SARIF 归 main 生成可见 alert）。当前最大缺口是 Kyverno `verifyImages` 准入（已装但零生效策略）与 TCR 全服务扩展。进度、边界与剩余路线见 供应链安全演变全景，命令与验收证据见 详细验证报告 |
| 成本治理 | OpenCost | P1 条件评估（2026-08-28 由「P1 引入」改判） | v1.121.1，CNCF Incubating。三项前置未完成前不常驻：①节点小时成本模型达成共识（Helm `customPricing`：硬件摊销+电力+存储+网络 ÷730h；仅异构节点才用 CSVProvider）②VictoriaMetrics 兼容性（Prometheus API 足以起步，但无官方认证矩阵，依赖查询窗口设计）③10 服务统一成本标签。**「每订单成本」不是 OpenCost 的原生模型**——它只给资源成本，业务分摊需自建（资源成本 ÷ 可归因订单数），且**禁止给 `order_id` 打 metric label**（基数爆炸）。预算 100–250m CPU / 256–512Mi（官方默认 request 10m/55Mi 是调度值非容量）。证据：技术调研 §8 |
| 长流程编排 | Temporal | 待触发（P2，2026-08-28 触发信号已量化） | v1.31.0。**强信号（任一即评估）**：跨服务 >24h 的 durable workflow ≥3 条；单流程 ≥8 个持久步骤或 ≥4 个补偿分支；人工恢复每月 >4 次或 >8 工时；≥2 个服务各自实现 Saga/定时器/重试框架。**弱信号（三项连续两个迭代成立）**：PG 活跃未来任务 >10 万、到期定时器峰值 >1 万/分钟、单流程状态机迁移 >15 条边等。PG 任务表若要通用化，**下一步先看 River**（Go + PG 事务型队列，无新增控制面）而非直接上 Temporal。自托管可用 PostgreSQL（12+ 兼 Advanced Visibility，不必 ES）；生产 HA 需 3–6 CPU / 6–12Gi + DB，超出现集群承载，若触发应落外置基础设施。证据：技术调研 §8 |
| 消息流式处理 | Kafka Streams / ksqlDB | 不引入（2026-08-28 调研收口） | 维持 **franz-go 自写消费者**（Inbox 幂等 + 状态写 PG + 投影可重建）：通知、对账、销量累计全是无窗口幂等 sink 或副作用工作流（搜索投影已归行投影线，由 Kafka Connect Sink 承载，见 §4.5），不需要通用流引擎。Kafka Streams 是嵌入 JVM 应用的库，纯 Go 团队引入 = 长期维护 Java 服务孤岛（JDK/GC/RocksDB 状态/rebalance 全套）；ksqlDB 仍发版但 license 为 Confluent Community License（非 OSI），且 Confluent 新增战略投入已明显转向 Flink。触发（任两项：生产窗口聚合/流 join ≥3 条、≥2 个消费者重复实现 watermark/迟到修正/状态 TTL、报表新鲜度要求 P95 <30s、PG Cron 聚合开始影响 OLTP）后**先 POC RisingWave**（Apache-2.0、PG wire protocol、单机起点约 2c/8Gi）；只有乱序/watermark/多流 temporal join/大状态 checkpoint 成为业务正确性的一部分才评估 Flink。证据：技术调研 §4 |
| 嵌入式分析（OLAP 跑批） | DuckDB（v1.5.5，MIT） | 采纳（试点**已排期未开工**，2026-08-28 采纳 / 2026-09 补排 D0–D3 见 [待办](../TODO.md#数据一致性与事件驱动)） | 定位=**零常驻批分析/报表/对账引擎**：支付渠道账单对账、`behaviors.events` 增量导出 Parquet 落 Silo 后的分析卸载、经营报表 ad-hoc 维度。集成形态：**CLI 子进程跑批优先**——业务服务 `CGO_ENABLED=0` 一字不改（duckdb-go 预编译静态库仍需 cgo）；复杂化后建独立 analytics-runner 镜像（显式 CGO 例外）；不嵌业务服务、不做常驻任意 SQL 服务、不用 Quack（Beta）。红线：不替代 PG（OLTP 真相源）/搜索投影/Kafka/VictoriaMetrics/流处理（<30s 新鲜度归流处理触发项）。升级路径：多写者/快照/模式演进需求出现后启用 DuckLake 1.0（catalog 存 CNPG PG + Parquet 落 Silo）。与 ClickHouse 关系：承接其触发条款①②的第一响应，CH 触发条件升级为服务化信号。**⚠️ v2.0 预览版「Cyanoptera」使两条前提待复核（2026-09 记，正式版计划 2026 秋）**：①quack 协议转正为原生 client/server，「不用 Quack」的理由从「Beta」降级为需重新论证的架构选择——但 daemon 形态与本行「零常驻」的采纳理由直接冲突，**不因转正而默认采用**；②版本化 C API + 稳定 ABI 可能改变 cgo 的成本账。**正式版发布前选型不变，预览版不进任何跑批产物**；复核判据见待办 D2。证据：原 DuckDB 评估报告已从本仓移除；触发条件与边界见本表及 `TODO.md`。 |
| 持续性能分析 | Pyroscope / Parca | 待触发（2026-08-28 调研收口） | 先用 Go 原生 `pprof`/trace/基准测试 + PGO，不常驻任何分析平台。触发（至少两项）：30 天内 ≥2 次靠指标/trace/一次性 pprof 定位不了的性能故障；需要跨版本连续对比 profile；CPU 常态 >60% 可分配容量。触发后**优先 Pyroscope Go SDK push**（v2.3.0，与现有 Grafana 契合；预算 250–500m / 512Mi–1Gi + 10–20Gi 存储，SDK 端约 <1% CPU）；**Parca 暂不选**——官方 issue 明确其新 eBPF profiler 对 arm64 支持尚不完整，且 Grafana 的 Parca datasource 已弃用（2027-01 结束支持）。注意 eBPF 全局采集不替代 Go heap/mutex/goroutine profile。证据：技术调研 §8 |
| 服务网格 | Cilium Service Mesh | 暂不引入（2026-08-28 调研收口） | 维持 Cilium CNI + NetworkPolicy + Gateway API 覆盖。理由：Mutual Authentication 在 1.20.1 仍是 Beta 且官方自述安全模型不完整；官方也没有可直接套用于 3 节点 arm64 小集群的每节点 Envoy 内存基准（旧版大规模 agent 测试数据不可外推）。将来确需 workload mTLS + L7 授权时，评估对象是 Istio Ambient 而非本项。证据：技术调研 §6 |
| 前端错误监控 | Bugsink | 已确定 | 兼容 Sentry SDK 错误事件；平台部署与前端 SDK 接入分开验收，不能把部署视为前端错误链路已完成。GlitchTip 改为条件采纳：出现 transaction/span 聚合、错误频率告警或统一 uptime/logs 需求时再评估迁移。接入手册见 §11.3 |
| 应用层 WAF | CaddyGuard / coraza-caddy | 不引入（2026-09-01 选型收口） | **前端 Caddy 上加 WAF 是空转**：`frontend/apps/consumer` 的 Caddy 只发静态资源，业务请求由浏览器直连 `gateway.apikv.com`（`.env.production` 的 `VITE_GATEWAY_URL`），镜像里那条 `/api` 反代是未启用的备用路径——SQLi/XSS/越权/CC 全部不经过它。**候选本身也不合格**：`qist/caddyguard` 建仓于 2026-08-12，0 star / 0 fork / 单人贡献、自研规则引擎非 CRS，无外部审计与 CVE 响应通道；同名的 `Z3NTL3/caddyguard` 是依赖外部 InternetDB 的 IP 信誉插件，不是 WAF，且给公网入口引入同步外部依赖。WAF 要解析全部不可信输入，其自身解析缺陷即 RCE 入口，选型门槛必须高于普通依赖。**位置也与既定架构冲突**：§2.1 与 [production-scale-goal](design/platform/production-scale-goal.md) §5.7 已定「WAF、Bot 与大流量 DDoS 清洗放在云边缘，不由自研 Go gateway 承担」；且 WAF 必须缓冲请求体，与 §10.1「ConnectRPC over H2C、禁止降级 HTTP/1.1」的流式假设相斥，CRS v4 全量规则的内存开销不符合当前小型集群的资源约束。**真要自建时评估对象是 `corazawaf/coraza-caddy`**（OWASP 项目、兼容 CRS v4），但官方状态标注为 "stable, needs a maintainer"，且应挂在 node1 Pangolin 的 Traefik v3.7（唯一同时覆盖 `shop` 与 `gateway` 两个域名的位置），不是集群内的静态站 Caddy。**触发重估**（任一）：云边缘 WAF 因成本或合规不可用；出现 WAF 能拦而 §5.7 逐 procedure 限流拦不住的真实攻击。**优先级更高的替代动作**：按用户/租户的限流归 control-tower（§5.7，只有那里拿得到 Casdoor session 与 OpenFGA 身份，Caddy 仅能按 IP 限、对 NAT 后攻击近乎无效），以及 `.service-matrix.yaml` 标记的 `postgres_gorse` 明文弱口令 + `0.0.0.0/0` 收敛——那条路径上 WAF 完全不在场 |
| 可观测一体化平台 | SigNoz | 观察项（2026-08-31 调研收口，未采纳） | 定位=OTel 原生一体机：trace/metric/log/异常/告警/看板收进单应用 + 单 ClickHouse 存储；GitLab O11y（Experiment）即其 fork。属于对现行「Victoria 家族 + Grafana + vmalert 组装栈」（§9）的**整体替换**候选，不是增补组件。当前不换：组装栈已调顺（三盘口径修正、告警链、PII 脱敏与 OTLP 鉴权均已有设计记录），且一体机常驻 ClickHouse 的内存底座（其 fork 官方建议 8–16GiB）不符合小型集群的资源约束。作用场景、逐项栈比对、切换成本与触发重估条件见 SigNoz 评估 |
| 凭据变更传播 | Reloader（stakater） | 条件采纳：部署资产就位、默认关（2026-09-11） | 定位=ESO 链路的第三段：Secret 变了自动滚动**带注解**的工作负载，把「Vault 改值后 Secret 变了、进程还是旧密码」这一环自动化。**它管不到本项目最要紧的第四段**：10 个业务服务的凭据在 Config Center 里、不是 K8s Secret，Dragonfly 密码变了 Reloader 能滚 Dragonfly，不知道 cart/order 在 Config Center 里还记着旧值——那段归 同级 kubernetes 仓的 Config Center harvest 工具。只装它不跑 harvest 等于把「密码不一致」从提供方挪到消费方。**触发打开**（任一）：凭据后端配了脚本之外的自动轮换；多人操作凭据后端；harvest 已能被 Secret 变更事件触发。纪律：只用点名注解不开 `autoReloadAll`（证书续期不该滚业务 Pod）、`ignoreJobs/CronJobs`、控制面 ns 排除、`annotations` 策略。部署资产在 `~/lens077/kubernetes/components/reloader/`（`ADDON_RELOADER`）。四段链路、边界与验证见 Reloader 参考 |

---


## 1. 架构定位与核心原则

### 1.1 项目定位

本项目是一个面向中大型生产环境的 B2B2C 电商平台，服务消费者、商家、平台运营与内部管理。系统设计目标是在百万至千万级数据量下，保证**交易正确性、数据一致性、故障可隔离性、容量可预测性**与**变更可回滚性**。它不是一个组件堆砌的 Demo，而是一个有容量模型、有不变量、有故障预算、有恢复证据的工程系统。

### 1.2 核心架构原则

- **正确性优先于性能**：交易、库存、资金流转必须通过数据库不变量和状态机严格约束，禁止“假成功”路径。
- **单一事实源**：PostgreSQL 是 OLTP 唯一真相源。搜索、缓存、分析、事件投影都是可重建的派生数据。
- **深度模块化（Deep Module）**：将复杂性隐藏在小的接口后面。例如 `PaymentPort`、`ObjectStore`、`SearchCatalog`。调用方不应感知 Elasticsearch、Kafka 或 Silo 的细节。
- **显式边界，默认拒绝**：网络、权限、服务间调用均采用白名单模型。后端服务不暴露公网，仅信任网关，且该信任由网络策略强制。
- **容量是可复现的指标**：通过固定数据集、k6 压测脚本和基线报告来证明，而非声称“支持千万级”。
- **可观测性是设计的一部分**：指标、日志、链路必须结构化，且能回答“某个订单为什么失败”这样的业务问题。


## 2. 总体架构与流量拓扑

### 2.1 全局流量路径

体素微缩工地沙盘将本节请求链路映射为可交互的离线 WebGL 演示；场景、性能预算、碰撞约束和 Cilium→control-tower→Go 微服务治理边界见 [`docs/design/platform/voxel-construction-site.md`](design/platform/voxel-construction-site.md)。

```text
客户端 (Web / Next.js / Tauri / Mobile)
        │
        │  QUIC (HTTP/3) · Protobuf-ES
        ▼
[CDN / WAF / Cloud边缘]  ← 大流量清洗、Static ETag/stale-while-revalidate、AVIF/WebP
        │
        │  公网回源
        ▼
[Pangolin 公网入口]  ← 端口转发/安全反向代理 (不叠加 WireGuard/IPsec 隧道)
        │
        │  内网明文转发 (K8s 网络隔离)
        ▼
[Cilium Gateway API]  ← TLS 终止、L7 路由、eBPF 负载均衡 (KPR 严格模式)
        │
        │  CiliumNetworkPolicy: 仅放行 Gateway → control-tower
        ▼
[control-tower 网关]  ← Session 校验 / OpenFGA 鉴权 / 租户路由 / ConnectRPC over H2C
        │
        ▼
[业务微服务 Cell] ──(Outbox 事务)──► [Debezium Outbox Event Router] ──► [Kafka 领域事件总线]   ← 领域事实线
   ├── PostgreSQL (CNPG pg-main)                                            ├── Notification / Analytics
   ├── Dragonfly (故障域隔离)                                                └── Reconciliation
   └── Inbox (幂等消费)
[PostgreSQL 投影表 products.search_catalog] ──(Debezium CDC)──► [Kafka] ──► [Elasticsearch Sink]   ← 行投影线（搜索投影在此）
```

两条数据线的分线判据与边界见 [§4.5](#45-两条数据线行投影走-cdc领域事实走-outbox)。

### 2.2 关键流量节点契约

| 节点层级 | 核心技术选型 | 策略约束与职责 |
|---|---|---|
| 边缘层 | CDN / Cloud WAF | 承接 DDoS/Bot 防御，商品图片与静态资源应用 stale-while-revalidate 缓存 |
| 入口层 | Pangolin Ingress | 负责公网穿透与入口路由，避免公网暴露内部 Service；不引入额外隧道开销 |
| 网关层 | Cilium Gateway API | 终止 TLS；开启 eBPF Kube-proxy Replacement (KPR) 严格模式，绕过 iptables/IPVS |
| 应用网关 | control-tower | 执行 Casdoor Stateful Session 校验与 OpenFGA 关系鉴权；对内透传 HTTP/2 (H2C) |
| 微服务层 | ConnectRPC (Go) | 服务间仅信任网关注入的 X-User-ID / X-Merchant-ID 头部；强制通过 DB 状态机保障业务约束 |


## 3. 协同模型：中心化编排与去中心化编舞的灵活组合

### 3.1 设计决策

系统不采用单一的中心化编排引擎，也不完全依赖去中心化编舞。**根据场景特点灵活组合两种模式，甚至可以在同一个业务流程中混合使用**。这种混合协同模型兼顾了强一致性与系统伸缩性。

**不做全局强制**：各微服务/限界上下文按自身场景自行选择编排、编舞或组合模式（下文 Order 的 Saga 编排是该域的选择，不是全系统模板）；但无论选哪种，都必须符合对应模式的最佳实践——幂等消费、超时与逆向补偿、状态机合法迁移、Outbox/Inbox 契约与全链路可观测。

```text
                               ┌─────────────────────────────────────────┐
                               │   中心化编排器 (Order Process Manager)   │
                               └────────────────────┬────────────────────┘
                                                    │
                                     同步 / 显式状态 Saga 驱动 (强一致性)
                                                    │
         ┌──────────────────────────────────────────┼──────────────────────────────────────────┐
         ▼                                          ▼                                          ▼
┌─────────────────┐                        ┌─────────────────┐                        ┌─────────────────┐
│ Catalog Service │                        │Inventory Service│                        │ Payment Service │
└─────────────────┘                        └─────────────────┘                        └─────────────────┘
         │                                          │                                          │
         └──────────────────────────────────────────┼──────────────────────────────────────────┘
                                                    │
                                   写入 Outbox 事务，发布 Protobuf 领域事件
                                                    │
                                                    ▼
                                     ┌─────────────────────────────┐
                                     │  Kafka 领域事件总线 (编舞)   │
                                     └──────────────┬──────────────┘
                                                    │
                                     异步订阅 / 最终一致性解耦 (副作用/派生数据)
                                                    │
         ┌──────────────────────────────────────────┼──────────────────────────────────────────┐
         ▼                                          ▼                                          ▼
┌─────────────────┐                        ┌─────────────────┐                        ┌─────────────────┐
│ Reconciliation  │                        │ Notification Svc│                        │ Analytics Svc   │
└─────────────────┘                        └─────────────────┘                        └─────────────────┘
```

搜索投影不在这张图里：它是 PG 行的派生物，走行投影线（CDC → Elasticsearch Sink），不订阅领域事件，见 §4.5。

### 3.2 两种协同模式的分工与组合

| 模式 | 适用场景 | 驱动机制 | 一致性要求 |
|------|----------|----------|------------|
| **中心化编排（Orchestration）** | 核心交易链路：Checkout → 价格快照 → 库存预占 → 支付意图创建 | Order Service 内置 Saga Process Manager 显式调度，管理状态迁移、超时定时器与逆向补偿路径 | 强一致性 |
| **去中心化编舞（Choreography）** | 副作用链路：通知、分析、对账 | 主流程在数据库事务中达成阶段性终态时，通过 Transactional Outbox 向 Kafka 投递领域事件，下游自行订阅消费 | 最终一致性 |
| **行投影（CDC，非事件）** | 派生读模型：搜索投影 | PG 投影表由 trigger 维护，Debezium 捕获行变更经 Kafka Connect Sink 写入 Elasticsearch；不经 Outbox、不需要 Inbox | 最终一致性（可全量重建） |

**组合机制**：
- 编排流程的每一个关键阶段动作均可触发编舞事件（如库存预占成功 → `StockReserved`）。
- 外部编舞事件（如第三方支付异步回调发出的 `PaymentCaptured`）也可作为输入信号驱动编排流程状态机向前演进。
- 同一业务用例中，**同步编排用于强一致的核心步骤，异步编舞用于可延迟的副作用**，两者不是二选一，而是各司其职。


## 4. 数据一致性与事件驱动体系

### 4.1 Transactional Outbox + Debezium Outbox Event Router

**实现状态（2026-11-26）**：order 已落地**生产端**——`SaveOrder()` 在同一事务里更新
`orders.order_main` 并写 `orders.outbox`（CE 列 + EventRouter 默认列名，UUIDv7 id、`traceparent` 走 headers），
进程内事件总线已删除；publication/connector SMT/保留任务/消费者仍未接线，故生产流量不开放，
清单见 [`backend/services/order/outbox.md`](../backend/services/order/outbox.md)。决策记录见
[`context/decisions/implemented/2026-11-26-order-events-outbox.md`](../context/decisions/implemented/2026-11-26-order-events-outbox.md)。
其余服务仍是设计态。

业务写操作与事件投递通过 Transactional Outbox 绑定在同一 PostgreSQL 本地事务中；搬运层是 Kafka Connect 上的 Debezium Outbox Event Router（读 WAL），**不再自写 relay**（2026-09-03 定稿，原轮询 relay 已退役且不重写成 Kafka 版，理由见 [§4.5](#45-两条数据线行投影走-cdc领域事实走-outbox)）：

```text
[ 业务操作请求 ]
       │
       ▼
┌────────────────────────────────────────────────────────┐
│ PostgreSQL 事务 (ACID 唯一真相源)                         │
│  ├── 1. 业务数据变更 (UPDATE inventory / ORDER status)  │
│  └── 2. 写入 Outbox 表 (Protobuf Payload + Trace Header)│
└────────────────────────────────────────────────────────┘
       │
       │ (逻辑复制槽读取 WAL，按提交序)
       ▼
[ Debezium Outbox Event Router ] ──( At-Least-Once 投递 )──► [ Kafka Topic (K8s 内 Strimzi 集群) ]
                                                                    │
                                                                    ▼
┌────────────────────────────────────────────────────────┐
│ 消费者服务 (如 notification / payment-service)          │
│  ├── 1. 以 (consumer_group, event_id) 检查 Inbox 唯一键     │
│  ├── 2. 领域更新与 Inbox 写入在同一本地事务提交              │
│  └── 3. 本地事务成功后再提交 Kafka Offset                   │
└────────────────────────────────────────────────────────┘
```

### 4.2 事件可靠性契约

| 机制 | 约束 |
|------|------|
| **Outbox 保证** | 搬运层只在收到 Kafka Broker 的 `acks=all` 响应后才推进复制槽位点（`confirmed_flush_lsn`）；WAL 位点即游标，outbox 表不维护 `published_at` / `attempts` 簿记，按提交序投递。告警必须盯复制槽位点差、connector task 状态与 consumer lag（见 [`debezium-idle-slot-wal-retention.md`](../context/project/ecommerce/events/experience/debezium-idle-slot-wal-retention.md)） |
| **Inbox 幂等消费** | 消费端统一维护 `inbox_events` 记录表，主键为 `(consumer_group, event_id)`。重试导致重复消费时，利用唯一键冲突直接忽略 |
| **DLQ 处置机制** | 消费者必须区分可重试与永久失败，并按业务恢复目标显式定义退避、重试上限和 DLQ Topic；停滞与死信触发 Alertmanager。Kafka 线不沿用 JetStream `MaxDeliver` 的全局次数语义 |
| **Kafka Topic 规划** | 按限界上下文划分。以 `aggregate_id` 作为 Partition Key 保证同一聚合根的事件有序 |
| **事件 Schema** | 使用 Protobuf 定义事件，通过 Buf Schema Registry 管理兼容性。事件 envelope 包含 `event_id`、`aggregate_id`、`tenant_id`、`trace_id`、`schema_version`、`occurred_at` |

### 4.3 防超卖与状态机不变量

**绝对防超卖**：不依赖先查询后更新的竞态条件，而是通过数据库层面的原子更新与条件检查强制保证。库存扣减操作必须在单条语句中完成“检查余额足够”和“扣减”两个动作，任何情况下可用库存不得小于零。

**状态机约束**：订单状态、履约状态等关键状态机必须定义明确的合法迁移边，禁止非法逆向跃迁（如 CANCELLED 状态绝不可迁移至 PAID）。状态迁移由服务内领域逻辑强制执行，不依赖外部消息的投递顺序。

### 4.4 KEDA 与 Kafka 的自动扩缩容

**结论：KEDA 完全兼容 Kafka，无需替换。** KEDA 内置的 Kafka Scaler 直接根据 Consumer Group 的 Lag 自动扩缩容消费者 Deployment：

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: notification-scaler
spec:
  scaleTargetRef:
    name: notification
  triggers:
    - type: kafka
      metadata:
        bootstrapServers: kafka-cluster:9092
        consumerGroup: notification-group
        topic: order.events
        lagThreshold: "50"
        activationLagThreshold: "10"
        offsetResetPolicy: latest
```

**HPA 与 KEDA 分工**：HPA 负责在线请求服务（根据 CPU/内存/RPC QPS 伸缩），KEDA 负责 Kafka 消费者（根据 lag 伸缩）。两者不会控制同一资源。KEDA 只管领域事实线的 franz-go 消费者；行投影线的 Elasticsearch Sink 是 Kafka Connect 任务，由 Connect 自身管理，不在 KEDA 范围。

**本项目当前状态与接入边界（2026-09-23）**：kubernetes 仓已安装 KEDA 2.20.2，并用隔离的 Cron `ScaledObject` 验收了 `Deployment 0→2` 与 HPA 生成；这证明控制器能力已就绪，不等于业务已经启用 KEDA。当前 ecommerce namespace 没有生产 `ScaledObject`，因为尚未有经过确认的业务 Kafka consumer Deployment、consumer group、topic 分区容量、PDB 与 lag 阈值。第一个真实消费者出现后，优先按「领域事实线」创建 `ScaledObject`：`minReplicaCount`、`maxReplicaCount`、`lagThreshold`、失败/死信处理、缩容安全性和容量预算必须一起验收。不要把 KEDA 直接用于 Debezium source 或 Kafka Connect Elasticsearch sink；它们是 Connect task，由 Connect 自己管理。KEDA 的可复跑验证、当前未接业务的原因和触发条件见 kubernetes 仓 `components/keda/examples/cron-demo.yaml` 与该仓组件文档（同级仓路径不写成 Markdown 链接：CI 只检出本仓，链接必判为死链）。

### 4.5 两条数据线：行投影走 CDC，领域事实走 Outbox

2026-09-03 定稿（决策经过见 [`row-projection-vs-domain-event.md`](../context/project/ecommerce/events/experience/row-projection-vs-domain-event.md)）。给一条数据流分线只问一个问题：**没有这个事件，业务语义会不会丢失？**

| 答案 | 归属 | 需要的拼图 | 搬运层 | 例子 |
|---|---|---|---|---|
| 会（行变更表达不了这个业务事实） | **领域事实线（Outbox）** | 原子性 Outbox + 搬运 + 传输 + 信封四块全要，消费端 Inbox 幂等 | Debezium Outbox Event Router → Kafka → franz-go + Inbox 消费者 | `OrderPaid`、`OrderReadyForFulfillment` |
| 不会（PG 行的派生物，随时可重建） | **行投影线（CDC）** | 只要搬运与传输 | Debezium 普通表捕获 → Kafka → Kafka Connect Sink | 搜索投影 `products.search_catalog` → Elasticsearch |

边界：

- 搜索投影是 `spus` / `skus` / `sale_detail` 三表的纯函数，归行投影线；跨表聚合不是选 Outbox 线的理由——把聚合物化成 PG 侧 trigger 维护的投影表，CDC 线即可搬运。投影表与索引契约见 [`docs/design/search/search.md`](design/search/search.md)。
- 两条线在 Debezium 侧互不混用：行投影表不进 Outbox Router connector，outbox 表不进 CDC 线的 publication（施工与验收清单见 [`TODO.md#数据一致性与事件驱动`](../TODO.md#数据一致性与事件驱动)「线 B」）。
- 领域事实线当前零生产者、零消费者，刻意不预建；出现第一个需要跨服务副作用的业务写时再开工。
- 「自写 X 替代 Y 因为零新组件」这类定稿必须写明前提「栈里没有 Y」；Kafka Connect 成为生产组件后，自写 relay 反而是多出来的组件，故退役。


## 5. 微服务设计纲领

### 5.1 服务命名与 DDD 边界

微服务命名**不是按数据库表/实体名词来拆分**，而是按 **DDD 限界上下文（Bounded Context）和业务能力** 来命名。边界划分遵循以下原则：

1. **一致性边界**：需要强一致的数据放在同一个服务内（如订单和订单行；库存流水和余额）。跨服务通过最终一致性（事件）协作。
2. **变化率隔离**：商品目录变化慢，购物车变化快，订单和支付变化频率适中但安全性要求高。分开部署和扩展。
3. **团队拥有**：每个服务可以由一个小组独立开发和演进，接口稳定，内部可替换。
4. **语言边界**：每个服务内部使用统一的领域语言，不同服务的术语不混用。

### 5.2 Identity Service（身份与组织域）

**核心职责**：管理认证主体的业务身份、商家/店铺的组织结构、成员关系，以及对象级授权的业务上下文。它不负责认证本身（认证由 Casdoor 处理），而是负责认证通过后的业务身份和关系维护。

**边界澄清**：
- Casdoor 负责：用户登录、密码、OAuth、MFA、Session 管理、粗粒度角色（admin/merchant/customer）。
- identity-service 负责：用户档案（昵称、头像、联系方式）、商家入驻信息、店铺信息、成员关系（谁属于哪个商家/店铺、什么角色）、业务层面的身份聚合。

**领域模型**：
- `UserProfile`：用户的业务资料（关联 Casdoor user_id）。
- `Merchant`：入驻商家（法律主体、经营信息、结算账户）。
- `Store`：商家经营的店铺（一个商家可有多个店铺）。
- `MerchantMember`：用户在某商家/店铺中的成员关系和职务（如店长、员工、管理员）。
- `Customer`：消费者业务身份（关联 UserProfile，但可能有额外字段如收货地址偏好）。

**关键不变量**：
- 一个用户可以是多个商家的成员，但在同一商家内只能有一个角色（可扩展为多个）。
- 商家只能访问归属于自身的店铺和成员数据。
- 删除成员关系立即生效，不影响历史订单（订单中冗余店铺和用户快照）。

**对外接口（ConnectRPC）**：
- `GetUserProfile` / `UpdateUserProfile`
- `CreateMerchant` / `GetMerchant` / `UpdateMerchant`
- `CreateStore` / `GetStore` / `ListStoresByMerchant`
- `AddMerchantMember` / `RemoveMerchantMember` / `ListMerchantMembers`
- `GetMemberRoles`（供网关查询用户在某店铺的角色）
- `CheckMerchantOwnership`（供其他服务验证商家/店铺归属）

**交互方式**：
- **同步 RPC**：网关在授权时调用 `GetMemberRoles` 获取角色上下文；其他服务需要验证商家/店铺归属时调用 `CheckMerchantOwnership`。
- **异步事件**：发布 `MerchantCreated`、`StoreCreated`、`MemberAdded` 等事件，供通知、审计消费。

### 5.3 Catalog Service（商品目录域）

**已实现的自营商品浏览契约**：Product 服务通过 `ListCatalogCategories`、`ListCatalogProducts` 和 `GetCatalogProduct` 提供已发布目录。分类响应带版本，列表和详情可携带该版本；目录切换后，旧版本请求返回 `FailedPrecondition`，客户端须刷新。目录未发布返回 `Unavailable`，不是空目录。商品沿用源 listing UUID 和整数积分，不从积分推算人民币价格，也不以商家、店铺或 SKU 作为浏览前提。以下领域蓝图中的多商家售卖模型不是这三个只读接口的依赖。

**核心职责**：管理商品本体、SKU、价格、上架状态，并提供搜索投影的源头数据。商品目录是相对稳定的读多写少域。

**边界澄清**：
- 商品本体与售卖信息分离：`Product` 是商品本体（名称、描述、属性），`Listing` 是商家在某店铺的售卖信息（价格、库存引用、上下架状态）。一个 Product 可以有多个 Listing（不同商家卖同一商品）。
- 库存不属于 Catalog：库存由 `inventory-service` 管理，Catalog 只存储 SKU 的标识和展示信息。
- 搜索投影不经领域事件：`products.search_catalog` 投影表由 PG trigger 在 `spus` / `skus` / `sale_detail` 变更时重算，经 Debezium CDC → Kafka → Elasticsearch Sink 搬运到 Elasticsearch（行投影线，见 §4.5）。Catalog 领域事件只服务通知、推荐、分析等副作用消费者。

**领域模型**：
- `Product`：商品本体（SPU 级别）。
- `SKU`：具体可售单元（颜色、尺寸等规格）。
- `Listing`：商家在某店铺的售卖信息（关联 Merchant、Store、SKU、价格）。
- `PriceBook`：价格策略（可扩展，初期可简化）。
- `Category`：类目树。

**关键不变量**：
- SKU 必须属于某个 Product。
- Listing 必须属于某个 Store，且 Store 必须属于某个 Merchant。
- 价格变更需要保留历史版本（用于订单快照）。

**对外接口（ConnectRPC）**：
- `CreateProduct` / `UpdateProduct` / `GetProduct`
- `CreateListing` / `UpdateListing` / `GetListing` / `ListListingsByStore`
- `GetListingForCheckout`（供 Order Service 获取强一致的价格快照）
- 搜索查询不在 Catalog：由 search 服务经 `SearchCatalog` 深度模块读取 Elasticsearch 投影，Catalog 不提供搜索 RPC

**交互方式**：
- **同步 RPC**：Cart、Order 创建时需要获取 Listing 的价格快照（`GetListingForCheckout`）。
- **异步事件**：`ListingPriceChanged`、`ProductUpdated` 等，供推荐、分析等副作用消费（搜索投影走行投影线，不订阅这些事件）。

### 5.4 Cart Service（购物车域）

**核心职责**：管理用户的购物车状态，提供结算前的暂存与校验。购物车是高并发读写的短暂状态，最终会转化为订单。

**边界澄清**：
- 购物车是用户会话级的聚合，不属于交易核心，允许最终一致。
- 购物车中的商品条目是快照（商品 ID、SKU、单价、数量），不实时同步价格变化，而是在结算时重新校验。
- 购物车不处理优惠计算，优惠在 Checkout 阶段由 Order Service 或专门的 Pricing 模块处理。

**领域模型**：
- `Cart`：用户购物车聚合根。
- `CartItem`：购物车条目（SKU、数量、加入时价格快照、选中状态）。

**关键不变量**：
- 购物车属于用户或匿名会话，不允许跨用户访问。
- 条目数量必须 > 0，且有上限（如 100 件）。

**对外接口（ConnectRPC）**：
- `GetCart` / `AddItemToCart` / `RemoveItemFromCart` / `UpdateItemQuantity`
- `CreateCheckoutSession`（将购物车转化为结算会话，返回结算 token）

**交互方式**：
- **同步 RPC**：`CreateCheckoutSession` 调用 Catalog 获取最新价格、调用 Inventory 查询可售库存（不预占），返回校验结果。
- **异步事件**：购物车通常不发布领域事件，但可在结算时生成 `CheckoutStarted` 事件供分析。

### 5.5 Order Service（订单域）

**核心职责**：管理订单状态机、平台订单与商家子订单、订单行、价格快照、优惠快照，是整个交易流程的枢纽。同时，它充当 **Saga 编排器**，协调跨服务的强一致核心流程。

**边界澄清**：
- 订单服务不直接操作库存和支付，而是通过**同步编排**与库存、支付协作（核心链路），同时通过**异步事件**驱动下游副作用。
- 订单创建时，从 Catalog 获取价格快照，向 Inventory 发起预占请求（同步预占以保证强一致），向 Payment 发起支付意图创建。
- 订单服务发布领域事件，供下游消费。

**领域模型**：
- `OrderGroup`：用户一次下单的聚合根，包含多个 `MerchantOrder`。
- `MerchantOrder`：按商家拆分的子订单（关联 Merchant、Store）。
- `OrderLine`：子订单中的具体商品行（SKU、数量、单价、总价）。
- `OrderStateMachine`：状态枚举（`PENDING_PAYMENT`、`PAID`、`FULFILLING`、`COMPLETED`、`CANCELLED`、`REFUNDED` 等）。

**关键不变量**：
- 订单总价 = 所有订单行价格之和（快照不可变）。
- 订单状态只能按状态机允许的边迁移（例如不能从 `CANCELLED` 回到 `PAID`）。
- 同一幂等键（如 `idempotency_key`）只能创建一个订单。
- 订单中的店铺必须存在且属于商家。

**对外接口（ConnectRPC）**：
- `CreateOrder`（从 CheckoutSession 创建，幂等）
- `GetOrder` / `ListOrdersByUser` / `ListOrdersByMerchant`
- `CancelOrder` / `ConfirmPayment`（由支付服务回调触发）
- `UpdateFulfillmentStatus`（由履约服务回调）

**交互方式**：
- **中心化编排（同步 RPC）**：创建订单时，按序调用：
  1. Catalog Service：`GetListingForCheckout` 获取价格快照。
  2. Inventory Service：`ReserveStock` 预占库存。
  3. Payment Service：`CreatePaymentIntent` 创建支付意图。
  若任何步骤失败，编排器自动触发逆向补偿（如调用 Inventory `ReleaseStock`）。
- **异步编舞**：通过 Outbox 发布 `OrderCreated`、`OrderPaid`、`OrderCancelled`、`OrderFulfilled` 等事件。
- **事件订阅**：订阅 `PaymentCaptured`（更新支付状态）、`InventoryReserved`（确认预占成功）、`InventoryReleaseFailed`（触发取消流程）。

### 5.6 Payment Service（支付域）

**核心职责**：管理支付意图、授权、捕获、退款，与外部支付网关（支付宝、微信等）集成。它是资金流转的守卫。

**边界澄清**：
- 支付服务不管理订单金额，订单金额由 Order Service 提供，支付服务只负责执行支付操作并记录结果。
- 支付服务通过 `PaymentPort` 接口抽象外部网关，内部定义 `PaymentIntent`、`PaymentAttempt`、`Authorization`、`Capture`、`Refund` 等实体。
- 支付服务不直接操作账户余额（那是财务域的事，初期可简化）。

**领域模型**：
- `PaymentIntent`：支付意图（关联订单，金额、币种、状态）。
- `PaymentAttempt`：一次支付尝试（网关、交易号、状态、时间）。
- `Authorization`：授权（预授权金额）。
- `Capture`：捕获（实际扣款）。
- `Refund`：退款。

**关键不变量**：
- `Capture` 总额 ≤ `Authorization` 总额。
- `Refund` 总额 ≤ 已 `Capture` 金额。
- 同一支付意图的幂等操作（如重复回调）只处理一次。

**对外接口（ConnectRPC）**：
- `CreatePaymentIntent`（由 Order Service 调用）
- `HandlePaymentCallback`（网关回调，验证签名后处理）
- `Refund`（由 Order Service 或客服触发）
- `GetPaymentStatus`

**交互方式**：
- **同步 RPC**：Order Service 调用 `CreatePaymentIntent`；网关回调调用 `HandlePaymentCallback`。
- **异步事件**：发布 `PaymentAuthorized`、`PaymentCaptured`、`PaymentRefunded` 等，Order Service 订阅更新状态，Notification Service 订阅发送通知。

### 5.7 Inventory Service（库存域）

**核心职责**：管理可售库存、预占、释放、库存流水，是库存正确性的唯一真相源。

**边界澄清**：
- 库存余额是投影，流水才是真相。每次变动都追加 `StockLedger` 记录，余额从流水聚合或通过数据库约束维护。
- 库存服务的核心不变量：可用库存永不小于零，通过数据库约束或事务内检查保证。
- 库存服务不关心价格和商品描述，只关心 SKU 和数量。

**领域模型**：
- `StockItem`：某 SKU 在某店铺/仓库的库存聚合（`available`、`reserved`、`on_hand`）。
- `StockLedger`：库存流水（SKU、变动类型、数量、关联订单号、时间戳）。
- `Reservation`：预占记录（订单、SKU、数量、过期时间）。

**关键不变量**：
- 任何时刻，`available >= 0`。
- 预占和释放必须成对出现，且总量平衡。
- 预占过期后自动释放（通过后台任务或延迟消息）。

**对外接口（ConnectRPC）**：
- `ReserveStock`（同步，供 Order Service 调用）
- `ReleaseStock`（供 Order 取消时调用）
- `ConfirmStock`（支付成功后确认扣减）
- `GetStock` / `ListStockByStore`

**交互方式**：
- **同步 RPC**：Order Service 创建订单时调用 `ReserveStock`，取消时调用 `ReleaseStock`。
- **异步事件**：发布 `StockReserved`、`StockReleased`、`StockShortage`，Order Service 订阅处理（如预占失败则取消订单）。

### 5.8 Fulfillment Service（履约域）

**核心职责**：管理订单履约、发货、物流事件，与外部物流供应商（快递公司、WMS）集成。当前项目没有独立的物流端/仓储端，履约能力内聚于此。

**边界澄清**：
- 履约服务只处理已支付订单的履约流程。
- 通过 `FulfillmentProvider` 接口抽象外部物流，内部管理 `FulfillmentOrder`、`Shipment`、`Package`。
- 仓储管理（WMS）未来可作为独立模块或外部系统集成。

**领域模型**：
- `FulfillmentOrder`：履约单（关联订单、仓库、状态）。
- `Shipment`：一次发货（物流单号、承运商、状态）。
- `Package`：包裹（包含商品行、数量）。
- `TrackingEvent`：物流跟踪事件（从供应商回调或主动查询）。

**关键不变量**：
- 发货数量不得超过订单中该 SKU 的数量。
- 履约状态迁移遵循状态机（`PENDING → PICKING → SHIPPED → DELIVERED → RETURNED`）。

**对外接口（ConnectRPC）**：
- `CreateFulfillmentOrder`（由 Order Service 在支付成功后触发）
- `UpdateTrackingEvent`（物流回调）
- `GetFulfillmentStatus`

**交互方式**：
- **同步 RPC**：Order Service 调用 `CreateFulfillmentOrder`；客服查询履约详情。
- **异步事件**：发布 `ShipmentCreated`、`OrderDelivered` 等，Order Service 更新状态，Notification Service 通知用户。

### 5.9 Notification Service（通知域）

**核心职责**：管理邮件、短信、站内信、推送的发送，是事件驱动架构的典型消费者。

**边界澄清**：
- 通知服务不包含业务逻辑，只负责消息模板渲染和发送。
- 通过 `NotificationPort` 接口抽象发送渠道（SMTP、SMS 网关、WebPush 等）。

**领域模型**：
- `Notification`：通知记录（用户、类型、渠道、状态、内容）。
- `Template`：消息模板（支持变量替换）。

**关键不变量**：
- 同一业务事件（如 `OrderPaid`）对同一用户只发送一次（通过 Inbox 幂等表保证）。

**对外接口（ConnectRPC）**：
- `SendNotification`（内部调用，供其他服务直接发通知，但更推荐事件驱动）
- `ListNotificationsByUser`

**交互方式**：
- **纯事件驱动**：订阅 `OrderCreated`、`OrderPaid`、`OrderShipped`、`PaymentFailed` 等事件，渲染模板并发送。
- **失败重试机制**：Kafka 消费失败进入 DLQ，人工介入。


## 6. 统一领域术语映射表

为了消除团队跨服务沟通和代码实现中的语义歧义，全系统必须统一遵循以下名词定义：

| 领域分类 | 标准术语 | 含义与边界说明 | 关联服务 |
|---|---|---|---|
| 身份组织 | UserProfile | 用户的通用业务属性（头像、昵称），独立于 IAM 账号认证信息 | Identity Service |
| | Merchant | 签署入驻协议的法律主体（商家） | Identity Service |
| | Store | 商家开设的实体/线上店铺，一个 Merchant 可拥有多个 Store | Identity Service |
| | MerchantMember | 用户在某商家/店铺中的成员关系和职务 | Identity Service |
| 商品目录 | Product (SPU) | 标准商品单元，定义商品通用属性（如：iPhone 15） | Catalog Service |
| | SKU | 最小存货单元，定义具体可售规格组合（如：iPhone 15 256G 黑色） | Catalog Service |
| | Listing | 店铺上架项，绑定 Store 与 SKU，包含特定店铺的售价与上下架状态 | Catalog Service |
| 交易订单 | OrderGroup | 用户一次 Checkout 产生的总订单，包含一个或多个商家子订单 | Order Service |
| | MerchantOrder | 归属于单一商家的子订单，作为履约和结算的基本单元 | Order Service |
| | OrderLine | 订单明细行，固化下单时刻的 SKU 信息、快照单价与分摊优惠 | Order Service |
| | Saga Manager | Order Service 内置的分布式事务编排器，显式调度主流程与补偿动作 | Order Service |
| 支付解耦 | PaymentIntent | 支付意图，代表一次交易支付的声明，跟踪整个支付生命周期 | Payment Service |
| | PaymentAttempt | 针对某个意图发起的具体一次支付尝试（可能因通道失败而发起多次尝试） | Payment Service |
| | Authorization | 授权（预授权金额） | Payment Service |
| | Capture | 捕获（实际扣款） | Payment Service |
| | Refund | 退款 | Payment Service |
| 库存管控 | StockItem | 某 SKU 在特定仓库/店铺的实时库存汇总记录 | Inventory Service |
| | StockLedger | 库存变动流水，记录每一次预占、扣减、释放的明细，为绝对真相源 | Inventory Service |
| | Reservation | 库存预占记录，关联订单与 SKU，包含预占数量与到期时间戳 | Inventory Service |
| 履约通知 | FulfillmentOrder | 履约单，对应一个已支付的 MerchantOrder 的发货任务 | Fulfillment Service |
| | Shipment | 物流发货单，包含快递单号、承运商及发货包裹明细 | Fulfillment Service |
| | TrackingEvent | 物流跟踪事件 | Fulfillment Service |
| 基础设施 | Inbox / Outbox | 基于数据库事务的消息收发记录表，用于保证事件投递与消费的 At-Least-Once 与幂等性 | 全服务 |


## 7. 基础设施与部署模型

### 7.1 核心中间件部署拓扑

**目标拓扑**：业务与观测存储分离故障域；OLTP 选型为 CloudNativePG。下图是目标，不是实时部署图。
当前组件位置用 `python3 scripts/env-check.py --section observability` 等命令核验；观测存储位于业务集群时，不得声称已实现集群级解耦。
CNPG Barman 备份与 PITR 演练是恢复验收要求，不是已有兜底能力的保证；完成状态只看 [恢复待办](../TODO.md#基础设施与部署模型)（依据 [TECH-RADAR §10.3](TECH-RADAR.md)）。

```text
[ K8s 业务计算集群 ]                    [ 集群外观测基础设施 ]
├── Control-Tower 网关                   ├── VictoriaMetrics / VictoriaLogs 栈
├── 微服务 Pod Cells                     └── 其他外部依赖
├── PostgreSQL (CNPG pg-main)
├── Dragonfly (分实例部署)
├── Strimzi Kafka + Kafka Connect
├── Elasticsearch
└── Vector / OTel Collector 采集与转发
```

| 组件 | 技术选型 | 部署与故障隔离策略 |
|---|---|---|
| OLTP 数据库 | PostgreSQL (CloudNativePG) | Operator 在 `cnpg-system`（`cnpg-webhook-service` 是 webhook 不是库入口），`Cluster/pg-main` 在 `postgresql`：业务连 `pg-main-rw.postgresql.svc:5432`，只读走 `-r`/`-ro`，集群外经 `pg-passthrough-gateway` 的 TLSRoute（SNI 路由，拿 IP 连会被拒）；HA 靠 CNPG 实例副本与自动切主，PITR 靠 Barman；PgBouncer 不再是独立组件，连接池由客户端 pgxpool 承担（CNPG Pooler 未部署，查 `kubectl get pooler -A`）；UUIDv7 为默认主键。核实：`kubectl get cluster -A` |
| 分布式缓存 | Dragonfly | 严禁混用实例：Session 实例启用 `noeviction` + 持久化；业务 Cache 实例启用 `allkeys-lru`；限流实例独立 |
| 事件总线 | Apache Kafka | 当前部署于 K8s 内的 Strimzi 集群，Kafka Connect 承载搜索 CDC；领域事件 Topic 按限界上下文规划，以 `aggregate_id` 作为 Partition Key 保证顺序，业务 producer/consumer 尚未接线 |
| 搜索存储 | Elasticsearch | 当前部署于 K8s 内，仅作为只读 Projection，隐藏于 `SearchCatalog` 接口后；支持从 PG 全量重建索引 |
| 对象存储 | Silo (基于 MinIO) | S3 兼容，开启 Versioning 与 Lifecycle。前端上传统一使用 Backend 签发的预签名 URL |
| 制品仓库 | TCR（主）+ Harbor（Helm）+ GHCR（可选） | TCR 为主仓库，主要存储业务镜像（集群同区直连拉取）；Harbor 存储 Helm 制品（OCI）；GHCR 可选，可同时存储镜像与 Helm 制品，因网络差异是否推送由 CI 决定 |

### 7.2 K8s 网络策略与 Pod 高可用隔离

**生产目标**：所有 Namespace 启用 **default-deny**，仅允许配置指定的流量矩阵通路。仓库 `helm/values-prod.yaml` 的 `global.networkPolicy.enabled` 仍为 `false`，不能将本节当作生产策略已生效的声明。启用前核对依赖与回滚，实施状态见 TODO。

```text
Cilium Gateway API ──► control-tower 网关 ──► 业务服务 Pod Cells
                                                    │
                     ┌──────────────────────────────┼──────────────────────────────┐
                     ▼                              ▼                              ▼
           PostgreSQL (CNPG)                Dragonfly (Cache)                Kafka Brokers
```

**Cilium 启用的核心特性**：

| 特性 | 在本项目中的具体用途 |
|------|----------------------|
| CNI 网络 | 所有 Pod 的基础网络层 |
| kube-proxy Replacement | 用 eBPF 完全替代 kube-proxy，Service 负载均衡下沉到内核 |
| KPR 严格模式 | 完全绕过 iptables/IPVS，所有 Service 流量经 eBPF |
| 内置 LB | 为 Cilium Gateway API 提供 L4 负载均衡 |
| Gateway API | 实现 L7 路由、TLS 终止、流量拆分 |
| CiliumNetworkPolicy | 实现 namespace 级 default-deny、白名单流量、FQDN 策略 |
| Hubble | 观测真实流量，验证 NetworkPolicy，排查连通性问题 |

**高可用调度三要素**：

| 机制 | 作用 | 本项目配置 |
|------|------|------------|
| **Pod 反亲和与拓扑分布** | 同时控制整套应用的节点 skew 和同一服务的故障域 | 业务 Pod 以共同 `part-of` 标签进入 suite-wide hostname spread，`maxSkew: 1`、`DoNotSchedule`；反亲和强度按清单与容量验证，不能把 required 作为所有服务的既成配置 |
| **中断预算 (PDB)** | 声明服务可容忍的最小可用副本数 | 副本和 PDB 查对应清单与 live 对象，不手抄总数；单副本不能保证无损 eviction，多副本 + PDB + 容量验证是自动重平衡/灰度的前置条件 |
| **容量冗余 (N+1)** | 集群总容量 = 峰值需求 + 1 个节点冗余 | 当前尚未完成可信 requests 与单节点故障容量验证；「任意 1 台 Node 宕机不引发级联 Pending」是待验收目标，不是 live 既成事实 |

### 7.3 Pod 容量调度与资源校准

容量治理必须区分三个层次：

| 层次 | 回答的问题 | 工程规则 |
|---|---|---|
| Pod 数量均衡 | 各节点承载多少个业务 Pod | suite-wide `topologySpreadConstraints` 使用 `DoNotSchedule` 和 `maxSkew: 1`；这是硬约束，不是调度偏好 |
| 调度容量均衡 | scheduler 认为各节点还剩多少 CPU/内存 | 所有容器必须提供经过验证的 `resources.requests`；缺失或虚高都会让调度评分失真 |
| 实际利用率均衡 | 节点和容器真实消耗是否接近 | 结合长期指标、VPA 推荐、k6 容量窗口和节点宿主机开销判断，不能用 Pod 数或一次 `kubectl top` 代替 |

VPA 只以 recommendation 模式进入容量流程：业务 VPA 使用 `updateMode: Off` 和 `controlledValues: RequestsOnly`，不得自动改写工作负载资源。

**仓库接线与 live 分开**：`helm/values.yaml` 的 frontend pre 已声明 Blue-Green Rollout，prod 覆盖层关闭它、继续用 Deployment。存在清单不证明集群已应用。KEDA 示例验收不等于业务消费者启用扩缩容；业务 GitOps 归属、HPA/ScaledObject/Rollout 实况应在操作前查询，剩余接线与验收见 TODO。

目标状态：在可信指标、多副本、PDB、容量窗口和回滚演练完成后，再分别接入 HPA/KEDA 和 Argo Rollouts；KEDA 的第一个正式接入对象应是独立的 Kafka 领域事实消费者，而不是 Debezium 或 Kafka Connect sink。完成 live diff、资源归属与回滚核对后，才为业务 Application 启用自动同步。

节点重启不保证全局重平衡。Pod 对象仍绑定原节点时，容器通常在原节点恢复；只有 Pod 被终止或驱逐后，新副本才会重新经过 scheduler。原节点恢复不会让已经迁走的 Pod 自动搬回，需要通过告警发现持续 skew，再执行受控 rollout。

**当前定稿不安装 Descheduler**：先通过可信 requests、硬性拓扑分布、skew 告警和受控 rollout 管理调度；只有节点变化或 placement drift 反复出现，并且多副本、PDB、N+1 和告警均已验证时，才重新评估 `RemovePodsViolatingTopologySpreadConstraint`。`LowNodeUtilization` 还需证明容量漂移无法由 requests 校准和正常 rollout 收敛。

容量校准、故障注入与持续告警契约见 [capacity-balancing.md](design/platform/capacity-balancing.md)；VPA 与 N+1 的未完成验收见 TODO，不再引用已移除的运行报告。

### 7.4 静态站点交付（文档站 / 落地页）

面向文档站、落地页这类纯静态产物，除自建 Nginx + 反向代理外，GitHub Pages
是零运维的备选通道，且对公开仓库不消耗 Actions 额度，适合做镜像入口。

全流程命令行配置（`gh api` 启用 + Actions 部署工作流）、子路径 base 前缀这一
最常见的翻车点、以及 action 版本与 Node 运行时的核对方法，以上述命令与当前工作流为准；
不再依赖已删除的历史报告。

## 8. 零信任鉴权与统一 Session 架构

### 8.1 架构概览

目标架构废弃 JWT 兼容轨，采用 **Casdoor 为 IAM 相位点 + Dragonfly 持久化 Session Store + OpenFGA 关系授权** 的零信任体系。当前 BFF/Session 已有实现，OpenFGA 已部署但业务授权尚未接线，网关仍保留 Casbin 存量路径：

```text
客户端 ──(Session Token)──► control-tower ──(验证)──► Dragonfly Session Store
                                │
                                ├──( Check API )──► OpenFGA (鉴权真相源)
                                │
                                └──(透传 X-User-ID / X-Merchant-ID)──► 后端服务
```

### 8.2 OpenFGA 领域关系模型

```python
model
  schema 1.1

type user

type merchant
  relations
    define admin: [user]
    define staff: [user]

type store
  relations
    define parent: [merchant]
    define manager: [user]
    define member: [user]
    define can_view: manager or member or admin from parent
    define can_edit: manager or admin from parent

type order
  relations
    define parent: [store]
    define customer: [user]
    define can_view: customer or manager from parent or admin from parent
    define can_cancel: customer or manager from parent
```

### 8.3 鉴权评估与异常处理矩阵

| 访问场景 | 校验路径 | 决策结果 |
|---|---|---|
| 商家 Admin 跨店铺查看订单 | OpenFGA Check(user:alice, can_view, order:1001) → 解析 order:1001 属于 store:1 属于 merchant:a | ALLOW |
| 商家 Staff 企图跨租户越权 | OpenFGA Check(user:bob, can_view, order:1001) → bob 仅属于 merchant:b | DENY (403) |
| Session 登出/注销 | 直接删除 Dragonfly 中该 Session Key | 即刻失效 (0s 延迟) |
| 第三方 API 对接 | 网关校验 HMAC 签名与 API Key → 映射为对应 Merchant 身份 | ALLOW (注入标头) |

### 8.4 匿名（访客）身份边界

消费者侧 RPC 按「匿名能不能做」分三级：**A 完全匿名**（搜索/商品详情/推荐，已在 `.service-matrix.yaml` 的 `anonymous_paths`）、**B 访客身份**（购物车五个 RPC，当前缺失）、**C 必须登录**（下单/支付/地址簿）。访客身份由**网关签发签名 cookie**（不进 Casdoor、不进 OpenFGA），注入 `x-md-global-user-id` 的同时注入 `x-md-global-anonymous=true`——下游服务判定 C 级请求时必须看这个标记，不能靠 UUID 形状猜。边界铁律：**访客只拥有购物车这一种资源**，下单一律升级为登录态。登录时经 `MergeGuestCart` 合并（同 SKU 数量累加，受 `UNIQUE (user_id, merchant_id, sku_id)` 约束）并清除访客 cookie。

分级全表、三种身份方案的取舍、IAM 过滤规则、合并语义与六步落地顺序见 [`docs/design/platform/anonymous-shopping.md`](design/platform/anonymous-shopping.md)。**设计草案，未落地**——触发它的真实缺陷（匿名逛首页被强制拉去登录）已在前端侧止血，但匿名加购路径仍不存在。

### 8.5 服务端访问控制准则

8.1–8.4 定义了鉴权**在哪里做、由谁做**；本节定义每个接口**必须做到什么**。这些准则是硬约束，新增或修改任何 RPC 前逐条核对。

**原则一：默认拒绝，而不是默认开放。** 路由表未显式登记为 A 级（匿名）或 B 级（访客）的 procedure，一律按 C 级（必须登录）处理；网关和服务的缺省分支都是拒绝。前端没有入口不等于接口不可达——任何能被网络到达的接口，都按「攻击者直接构造请求」来设计。响应约定：未认证 `401`，已认证但无权 `403`，资源不存在或无权访问可统一 `404` 以避免泄露存在性。

**原则二：关键函数必须做资源归属检查，不是只查存在性。** 以下写法是越权漏洞的标准形态，禁止出现：

```go
// ❌ 只回答了「订单存在吗」，没回答「当前用户能删它吗」
order, err := orders.Get(ctx, req.Msg.OrderId)
if err != nil { return notFound() }
return orders.Delete(ctx, order.ID)
```

必须同时覆盖主体、动作、资源归属、状态四项，主体来自服务端会话而非请求体：

```go
subject, err := identity.RequireUser(ctx.Header())     // C 级：显式拒绝访客
if err != nil { return unauthenticated() }
order, err := orders.Get(ctx, req.Msg.OrderId)
if err != nil { return notFound() }
if !fga.Check(subject, "can_cancel", "order:"+order.ID) { return forbidden() }  // 8.2 的关系模型
if !order.CanCancel() { return failedPrecondition() }
return orders.Cancel(ctx, order.ID)
```

**原则三：每个暴露的方法独立授权，权限绑在动作上而不是 HTTP 方法上。** `GET`/`POST`/`PATCH`/`PUT`/`DELETE`（Connect 下即每个 procedure）分别检查，读接口做过归属检查不代表同一资源的删接口也安全。目标权限模型按「动作 + 范围」使用 OpenFGA 关系（`can_view`、`can_cancel`、`can_edit`），当前存量由网关 Casbin 和 handler 内角色校验共同承担。正式接入 OpenFGA 前，不能把关系授权描述为已生效。「按请求方法绕过访问控制」的病因是授权层按 `(path, method)` 判、执行层却不看 method——攻击者把 `POST` 换成 `GET`/`HEAD`/`PUT` 或加 `X-HTTP-Method-Override`，授权层没匹配到规则，handler 照样执行。本栈的分工：**HTTP 方法只由协议层校验**（Connect 生成代码对非 `POST` 返 405，业务代码里不写 `if r.Method == ...`），**网关 Casbin 的 act 列只认字面 `POST`**（control-tower `authz.validatePolicyRow`，通配整表拒载、保留 last-known-good），**handler 内判「主体能不能做这个动作」**（当前为 `identity.RequireRole`，目标为 OpenFGA Check），三层各管一件事。唯一能让 GET 到达 handler 的是 proto 的 `NO_SIDE_EFFECTS`，它同时解除网关的 CSRF 校验，评审规则与门禁见 [`context/team/proto-design.md`](../context/team/proto-design.md)「方法与副作用」。

**原则四：任何客户端传来的数据都不参与权限决策。** Cookie、Authorization、自定义头、URL、请求体、隐藏字段、前端算出的 `isAdmin`/`role`/`owner_id`/`tenant_id`/`confirmed`/`step`，全部不可信。请求里的对象 ID 只用于**定位候选资源**，不能证明「它属于当前用户」；归属关系必须由服务端从会话主体与数据库记录重新建立。网关在鉴权前无条件剥离 `x-md-*` 入站头，是这条原则在边缘的落实（control-tower `identity.Strip`）。**文件路径是同一原则最典型的实例**：文件名、模板名、日志名一律不由客户端提供，用 ID 由服务端查路径；必须接受路径时用 `os.Root` 关进基目录——攻击变体、`filepath.Join` 为何不够、Nginx `alias` 陷阱与新增接口自查清单见 [`docs/SECURITY-FILE-ACCESS.md`](SECURITY-FILE-ACCESS.md)。

**原则五：多步骤操作两件事都要做。** 预览→确认、确认→删除、上传→确认、创建订单→支付、登录→OAuth 回调，第 2 步都是可被独立到达的接口。（a）第 2 步独立认证授权，不因第 1 步通过而免检；（b）第 1 步的结果存服务端并签发一次性状态（绑定主体、动作、目标资源摘要、过期、nonce、单次消费），第 2 步只消费状态、不重新接受客户端提交的关键语义。只做 (a) 会留下「第 1 步确认订单 A、第 2 步改成订单 B」的口子。

**原则六：集中 IAM，但网关不是唯一防线。** 外部请求全部经 control-tower：验证会话、剥离伪造头、按路由表做粗粒度放行、注入可信身份。但订单、支付、地址、配置、用户数据服务仍在自己边界内做资源级 OpenFGA Check——后端可能被内部调用、被任务队列调用、因误配被绕过网关到达。网络策略（7.2 的 CNP）解决「谁能到达」，本节解决「到达后能做什么」，互不替代。

**原则七：最小权限覆盖四个维度。** 主体（消费者/商家 staff/商家 admin/平台运营/服务账号分开）、动作（读/建/改/删/导出/回滚分开）、资源（限定到 user/store/merchant/环境）、时间（高危权限短时授予，机器令牌带有效期、可撤销、记最后使用时间）。默认没有权限；拒绝也记日志（主体、资源、动作、来源、原因），但日志不落完整 token 或敏感业务数据。

**验收标准**：每个受保护 procedure 至少用管理员、用户 A、用户 B、游客四种身份各测一遍；第 2 步接口额外测「不带第 1 步状态直调」「换对象 ID」「重放已消费令牌」；拒绝请求后核对数据库、文件、队列、支付状态**没有副作用**。每个历史越权漏洞留一条能复现它的回归测试。


## 9. 统一可观测性体系

### 9.1 部署模式：采集与存储解耦（外置 OTel Collector 中继处理）

采集、处理与存储是三个独立边界。目标是由 OTel Collector 完成尾部采样、PII 脱敏、噪声清洗和指标重标记，再写入 Victoria 后端；不能因组件存在就声称这些处理已生效。运行位置按 local-env 的观测查询核验，本文不维护组件安装表。

```text
目标：
[ K8s Pods / SDK ] ──► 采集器 ──► OTel Collector Pipeline
                                  ├── PII 脱敏
                                  ├── 噪声过滤
                                  ├── Tail-based Trace 采样
                                  └── 批处理与指标重标记
                                          ├──► VictoriaLogs
                                          ├──► VictoriaMetrics
                                          └──► VictoriaTraces
```

| 层 | 验收问题 | 目标 |
|----|----------|------|
| 日志采集 | stdout/Vector 与 SDK OTLP 是否存在旁路 | 统一进入处理管道 |
| 指标与节点信号 | 实际采集器、label 与资源信号是否完整 | 统一标签，覆盖资源与 CFS 指标 |
| OTLP 处理 | 合成敏感样本与错误链路是否按预期处理 | 尾采样、PII 脱敏、噪声清洗与批处理 |
| 存储 | 数据落点和故障域是否符合设计 | VictoriaLogs / VictoriaMetrics / VictoriaTraces；物理隔离按 §7 验收 |

**目标 OTel Collector Pipeline 的核心逻辑**：

| 功能 | 描述 |
|------|------|
| **Tail-based Sampling** | 100% 保留包含 Error 或高延迟的调用链，正常请求按 1%~5% 概率采样 |
| **PII 敏感数据脱敏** | 动态正则过滤用户手机号、身份证、支付 Token 等敏感信息 |
| **静态噪声清洗** | 过滤 `/healthz`、`/metrics` 等高频探针日志与链路 |
| **动态批处理与指标重打标** | 按租户/服务维度重新打标，统一指标命名规范 |

### 9.2 Kafka 异步链路追踪上下文传递

针对跨 Kafka 的异步事件，使用 W3C Trace Context 格式将 `traceparent` 注入 Kafka Header，确保分布式链路断点续连：

```text
[ Gateway / HTTP Request ]
       │  (span_id: 01)
       ▼
[ order-service ] ──(写 DB Outbox, 存储 traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01)
       │
       ▼
[ Debezium Outbox Event Router ] ──(读取 outbox 行，`traceparent` 列映射为 Kafka Header)──► [ K8s 内 Strimzi Kafka Topic ]
                                                                                               │
                                                                                               ▼
[ notification-service ] ◄──(从 Header 提取 traceparent，开辟子 Span)──────────────────────────┘
```

行投影线（Debezium 普通表捕获 → Elasticsearch Sink）没有业务 span 可续接，链路观测只到 connector 与 sink lag 指标。


### 9.3 告警与通知链路

告警统一**通知行为**，不强制统一二进制、Docker 与 K8s 的部署方式。当前指标链在集群内运行：`vmalert → Alertmanager → alert-bridge → ntfy`；六台宿主 watchdog 与集群 Gatus 保留独立发布路径，证书任务复用宿主通知状态机但使用独立状态。旧 node3 Pigsty 告警栈不是当前入口。

策略基准（2026-09-26）：短时重启在 10 分钟内恢复健康不独立通知；原 critical 分类保留，分 core/page、ticket、test 三个 topic。priority 分别为 4、2、1，恢复为 2；page 重复间隔 1/2/4/8/24h，ticket 为 4/8/16/24h。AM 的 `group_wait=1m`、`group_interval=5m`、`repeat_interval=5m` 是向持久 bridge 的刷新节奏，**不是手机每 5 分钟通知**。Gatus 使用 custom JSON 直推、连续失败/恢复窗口，不发重复提醒。

新身份 `infra-alerts-reader` / `infra-alerts-publisher` 分别对三个准确 topic 只读/只写，ACL 已验证；组件凭据迁移状态以手册为准。密码、token、真实 topic 不入仓。Healthchecks 当前无 ntfy integration，Bugsink 无 workload，不能将兼容代码当成已接通链路；独立外部 dead-man 仍缺失。

配置、六主机白名单、22 项黑盒探针边界、持久去重、账号运维和回退见 [告警与通知手册](observability/alerting-notification.md)。45 条规则的完整 expr/for/keep_firing_for/severity/annotations 与探针 URL/conditions 见 [源码生成目录](observability/alerting-rules.md)，变更时必须再生成并检查 hash，不手抄第二套规则。宿主实现见 [`infrastructure/host-watchdog/`](../infrastructure/host-watchdog/)。

**信号卫生不变**：规则必须有持续时间（Watchdog 心跳除外），先修慢性问题，再按证据调整阈值。ntfy 服务接受发布不等于手机送达，短窗口验证不等于 24 小时稳定性验收。

## 10. 服务间通信与服务发现

### 10.1 同步通信：ConnectRPC over HTTP/2

- **协议**：所有服务间同步调用使用 **ConnectRPC over HTTP/2**（gRPC over H2C 或 Connect protocol over H2）。网关与后端之间同样使用 HTTP/2。
- **严禁降级 HTTP/1.1**。HTTP/2 提供多路复用、头部压缩、流式传输、更好的超时和取消语义。
- **Go 实现**：ConnectRPC 的 Go 服务端支持 HTTP/2；本仓 2026-11-26 起由 `http.Server.Protocols`（`SetUnencryptedHTTP2(true)`，Go 1.24+）直接承载 H2C，不再引入 `golang.org/x/net/http2` 及其已废弃的 `h2c` 包装（后者相比 Protocols 只多支持 HTTP/1.1 `Upgrade: h2c` 路径，本仓客户端均走 prior-knowledge）。在 K8s 内网中使用 H2C（HTTP/2 Cleartext，不带 TLS）避免 TLS 开销。

### 10.2 服务发现方案

| 环境 | 方案 |
|------|------|
| **生产（K8s）** | Kubernetes Service + CoreDNS，DNS 名格式 `<service>.<namespace>.svc.cluster.local` |
| **pre 半生产测试** | 仓库部署基线同样是 K8s（`helm/values.yaml`）；Docker Compose 是无 K8s 时的备用编排路径，不能把 `pre` 一概解释成 Compose |
| **Mac 开发内环** | 日常默认本地 `make dev`；按网络可达性选择 `remote-dev` 或 `gateway`，规则与查法只在 [local-env.md](../context/team/local-env.md) 维护。需要本地注册才运行 `make dev-consul`；观察用 mirrord mirror，接管用 Okteto。 |

**目标抽象示意，非当前 API**：业务代码应隔离具体发现机制。下面的 `ServiceRegistry` / `GetServiceAddr` 只是契约示意，不可照名字直接调用；真实接线查 `.service-matrix.yaml` 与实现：

```go
// 开发环境
cfg.GetServiceAddr("inventory-service") // 从环境变量 INVENTORY_SERVICE_ADDR 读取

// 生产环境
cfg.GetServiceAddr("inventory-service") // 从 K8s DNS 解析
```


## 11. 前端技术栈与工程化

### 11.1 当前技术栈（保留）

`consumer-next` 中英文首页静态生成页面骨架；R01 统一目录通过同源 `/[lang]/unified-catalog-api/{meta,page,detail}` 合并 Product 发布记录和构建内的 `library.json`，只以「物品/帕鲁 + 原始 game_code」精确匹配。价格与唯一 listing ID 仍来自原发布记录，资料独有条目明确标为仅资料；各类未归类项归入「其他」，保留特殊帕鲁原始形态与名称。新 BFF 用活动发布 revision 与资料文件内容 SHA256 组成版本，按原生 RPC 100 条分页完整核对并缓存索引，再全局过滤、排序和分页。浏览器按 24 条滚动追加；切换版本（409）丢弃旧结果重新读取，不以过时价格或静态店铺 JSON 兜底。原 `/[lang]/catalog-api/{categories,products,product}` 契约保留，Go/Proto/数据库无改动；目录不接入兑换、支付、身份绑定或发货。详见 [自营积分目录](design/platform/published-catalog.md)。

图像在构建时生成 160/320 两档等比缩略图，内容哈希路径使用一年 immutable 缓存，旧非哈希路径可重新校验；列表 lazy decode、固定图像区域、content-visibility 减少重排，未找到源图使用占位。普通 CI 单测运行 `pnpm test`（统一目录纯模型）；`pnpm verify:catalog-icons` 验证图像生成内容，真实生产形态的 Next/Go 与浏览器验收见运行手册。

目录 API 的匿名 unary JSON 上游调用使用 Node fetch-based Connect transport，由运行时按实际字节生成 `Content-Length`。网关请求边界守门拒绝 chunked/不确定长度请求；不伪造长度、不放宽策略，并保持匿名 scope、5 秒超时、原错误映射。原商品详情 SSR transport 独立保留。 2027-01-01 用户批准一次性 Consumer Next 独立热修复：以已通过 PR #18 的提交 `630dd198fa917c3af0f62d8c64ad0992cebcb150` 构建双架构不可变 `sha-630dd19` 镜像并钉定 OCI index digest。仅替换该部署与 Helm/裸清单引用，后端仍为 1.8.8；不改变日常完整语义版本发布门禁。回归命令：在 `frontend/apps/consumer-next` 执行 `pnpm verify:catalog-boundary`；已构建 standalone 后可用 `CATALOG_BOUNDARY_STANDALONE=1 pnpm verify:catalog-boundary` 在本机严格网关替身上验证三 RPC、UTF-8 搜索/分页、详情、错误和超时。

2027-01-01 用户批准 R01 正式发布，以合并提交 `32f30718549ccf08e1598320828b86cfabe8325a` 的精确前端源码构建 `sha-32f3071@sha256:7182e682e7b81b6a2a9cd42083e771492195c0bb0412ccfe7d4e2e191a866ea5` 双架构镜像（amd64/arm64，OCI index 仅两个可执行平台，网页产物安全门禁通过）。仅回写 Consumer Next 的 Helm 与裸清单镜像钉定，后端 1.8.8、数据库、网关均不变；正式切换按同镜像隔离预览和双副本 Deployment 滚动，并在两副本均为新镜像后进行公网验收。失败按旧 `sha-630dd19@sha256:64824f87743adc41aadccbfc573d8443ed8922148eab8273d174605c2b790a8a` 回退，日常完整语义版本发布门禁不变。

- **构建**：vite-plus（`vp`）
- **API 通信**：Connect Query ES + Connect Web
- **API 契约**：Protobuf-ES 生成的类型安全客户端
- **状态管理**：TanStack Query 管服务端状态；本地 UI 状态定稿 **Zustand**（2026-08-28 完成 valtio→zustand 全量迁移：3 个 store，vanilla store + 模块级 action）

### 11.2 Next.js 评估

| 维度 | vite-plus + SPA | Next.js |
|------|---------------|---------|
| 首屏速度 | 依赖客户端渲染 | SSR/SSG 显著提升 LCP |
| SEO | 差 | 原生支持 SSR/SSG/ISR |
| ConnectRPC 集成 | Connect Query ES 原生支持 | 需配置 SSR 场景下的数据获取 |
| 适用场景 | Merchant/Admin 后台 | Consumer 端 |

**结论**（2026-08-28 定稿并转正）：Consumer 端**局部迁**——公开可收录页（商品详情起步）归 `consumer-next`（App Router + Connect Query 注水 + ISR 短 TTL `revalidate=60` 缓解多 Pod 缓存不一致），登录后交易页与 Merchant/Admin/Tauri 留 vite-plus SPA，两者共享 API 契约。POC 判定与架构规则（公开 ISR 页匿名取数 / Cookie transport 仅 dynamic 路由）以源码和对应 TODO 验收条目为准，不再依赖已删除的历史报告。

### 11.3 错误监控

**维持 Bugsink**：兼容 Sentry SDK 的错误事件，不承担 traces/metrics；链路追踪由 OTel 与 VictoriaTraces 负责。Bugsink 平台部署、前端 SDK、Source Map 和告警通知分别验收，当前不得把平台存在描述为前端错误监控已闭环。GlitchTip 转为条件采纳：确需 Sentry SDK 的 transaction/span 端点聚合、错误频率阈值告警或统一 uptime/logs 入口时再评估。**接入手册**见 [`docs/observability/error-monitoring.md`](observability/error-monitoring.md)。

### 11.4 无障碍性（a11y）

目标标准 **WCAG 2.2 AA**（国内合规锚点 GB/T 37668-2019 与工信部适老化及无障碍改造要求）。路线：组件层依托 MUI 内置的无障碍实现，业务侧职责是不破坏它（图标按钮 `aria-label` 走 i18n、装饰图 `aria-hidden`、不用裸 `div` 造可点元素）；静态检查开 oxlint 的 jsx-a11y 规则集（vp lint 承载，随 `vp check --fix` 进 pre-commit）；自动化验证走 vitest（jsdom 环境）的 axe 断言 + Lighthouse 审计基线分。SPA 特有风险点是 TanStack Router 换页后的焦点管理。自动化只能覆盖约三分之一到一半的问题，键盘走查与 VoiceOver 读屏检查不可省、但只盯关键旅程。实施原则、工具接入点、分层验证与带红测验收的落地顺序见接入手册 [`docs/frontend/accessibility.md`](frontend/accessibility.md)。

### 11.5 语义化 HTML 与导航预测

与 §11.4 分工：a11y 管读屏与键盘可达，本节管**文档结构语义与机器可读性**（标题层级、地标、结构化数据、SEO）。代码约束包括：避免用 `div onClick` 代替语义元素，明确标题层级，使用 MUI 时分离 `variant`（视觉）与 `component`（语义），并为表单控件提供关联 label。consumer-next 商品详情页输出 `schema.org/Product` JSON-LD，服务端从同一份 query 生成内联首屏 HTML；展示价格与 `offers.price` 同源于 `lib/money.ts`。JSON-LD 只放 SSR 页，字段宁缺毋滥，不编造 proto 没有的 `description`/`brand`。

**SEO/TDK 与 SSR 收录边界**：公开首页、商品、分类和列表以 `consumer-next` 的服务端渲染为主，可配合 SSG/ISR；交易页与自营管理端保留 SPA。中英文文案、商品 metadata 生成、错误索引策略、验证结果与限制统一见 [灯市全站 TDK 优化总结](frontend/seo-tdk.md)。[SSR 与规范 URL 对齐目标](frontend/seo-tdk.md#五ssr-对齐方向与后续依赖)按设计采用中文商品裸路径、英文 `/en` 前缀；这是迁移目标，不表示当前旧 SPA 商品路由已替换。实现进度只维护在 [TODO.md](../TODO.md#前端技术栈与工程化)。

**`<script type="speculationrules">` 暂不引入**。consumer 是 TanStack Router SPA，优先用 Router `preload` + Query `prefetchQuery`；consumer-next 已有首页与商品详情，不能沿用「只有一页、零站内链接」的旧评估前提。待真实商品列表与详情导航链路、缓存策略和收益测量到位后重评；须防止 prerender 提前发出个性化请求及重复统计 PV。判据见 [semantic-html.md](frontend/semantic-html.md)，不以旧页面计数替代当前源码核对。

针对公开页的内容相关性、主题聚焦、技术 SEO 与内部链接，另有一份基于哥飞 X 原帖和当前代码证据的映射报告：Google 搜索排名因素：原帖摘要与本项目映射。


### 11.6 首页性能与 SSR 迁移

首页 `/` 已从 consumer SPA 迁到 consumer-next 整页静态渲染（`/zh`、`/en` 构建期预渲染，`/` 经 rewrite 落到 `/zh`；HTTPRoute 以 `/` Exact 抢过 frontend 的 PathPrefix）。首页字体使用按渲染槽位裁剪的子集，避免加载整套字体与图标资源；`.next/server/app` 通过 init 容器拷贝到可写卷。首页保持静态渲染，待 `ListProducts` 接通后再按需要引入 `revalidate`。根因表、路线取舍、实现要点与 SPA 页待办见 [`docs/frontend/web-performance.md`](frontend/web-performance.md)。

### 11.7 前端托管与部署通路

两个公开前端的托管通路并存、按需选择，互不覆盖：consumer 是 Vite SPA 静态产物，consumer-next 是 Next.js SSR，须保留 standalone 运行时。这些通路只负责把产物送到托管平台，与 §12 的后端镜像发布、GitOps 清单是不同链路——站点部署成功不等于交易链可用。

| 通路 | consumer（静态 SPA） | consumer-next（SSR） | 入口（`frontend/` 下） |
|---|---|---|---|
| EdgeOne Pages | 静态直传（`edgeone makers deploy`） | 不支持：直传型项目不识别 SSR 运行时 | `make deploy-edgeone` / `deploy-edgeone-dist` |
| EdgeOne Git 集成 | 不用 | 控制台 Git 集成云端构建，项目根目录须指向应用目录，否则框架识别失败、全站 404 | push `main` 自动构建；`make deploy-edgeone-next` 仅构建校验 + 打印上线指引 |

统一约束：① consumer-next 不得走任何静态直传通路，SSR 运行时是硬边界；② 运行期 `CONSUMER_NEXT_GATEWAY_URL` 在托管平台侧配置，凭据与网关地址不进仓库。2026-12-31 按用户决策退役 Trae 托管，不再提供部署脚本或命令。EdgeOne 两条通路的真实上线验收（域名、缓存、SSR 响应头、网关连通）不在本节登记，进度归 [任务中心](../plan/TODO.md)。

## 12. 实施路线图

> **本节只声明「哪件事属于哪个阶段」，不承载完成状态。**
> 进度与待办的唯一真相源是 [`TODO.md`](../TODO.md)，分类明细在 [「四、分类明细」](../TODO.md#四分类明细)。
> 2026-08-29 起本节刻意去掉复选框：目标文档一旦长出第二套勾选视图，必然与 `TODO.md` 漂移
> （进度状态统一维护在 `TODO.md`，本文件不复制勾选状态）。

**P0 阶段 · 生产发布基线**

核心交易闭环（Cart → Checkout → Order → Payment → Inventory）；
PostgreSQL HA（CNPG 多实例）与 PITR 恢复演练（Barman）；
Dragonfly 分实例拆分（Session / Cache / Ratelimit）；
Cilium Gateway API + Namespace default-deny 网络隔离；
Outbox + Debezium Outbox Event Router + Kafka（外部集群）+ Inbox 幂等保障；行投影线（CDC → Elasticsearch Sink）已切流；
Casdoor Stateful Session；OpenFGA 已部署，业务授权接线与 Casbin 迁移待完成；
Vector + VMAgent + OTel → 外部 OTel Collector → VictoriaStack 链路贯通；
固定数据集、k6 基线、容量文档；核心服务 SLO、Runbook、手动故障演练。

**P1 阶段 · 业务扩展与自动化**

Next.js SSR（Consumer 端公开可收录页）；HPA / KEDA 自动伸缩 + Argo Rollouts 灰度发布；
前端接入 Bugsink 错误监控（SDK + Source Map 验收）；
供应链安全扫描流水线（Gitleaks + Trivy + Syft + Cosign + Kyverno）；
Chaos Mesh 自动化故障演练（仅 staging，条件触发）；
商家子账号、履约、售后、结算、双重记账；
数据分区、冷热归档、成本治理（OpenCost，条件评估）。

**P2 阶段 · 极高负载演进（待需求触发）**

SPIFFE/SPIRE 东西向微服务身份标识（当前判定暂不引入，见 B 表）；
Tetragon 运行时安全 enforcement（audit-only 已落地，enforcement 待独立评估）；
多 Region Active-Passive 容灾。


## 13. 绝对工程红线

- **状态绝对收敛**：绝对禁止将业务正确性建立在 Redis/Dragonfly 缓存或 Kafka 投递语义上。所有关键不变量（库存、账目、状态机）必须由数据库本地事务或领域逻辑兜底。
- **链路协议对齐**：网关与后端服务之间、服务与服务之间，必须统一采用 HTTP/2 (H2C) 传输 ConnectRPC，严禁降级到 HTTP/1.1。
- **入口故障隔离**：生产网络入口必须走 Pangolin 或云厂商 LB，内网 Service 通信完全依赖 Cilium 策略隔离，禁止内网服务连通性依赖任何临时公网隧道。
- **单一身份真相**：严格遵循 Casdoor 有状态 Session 模型，绝不允许同时维护 JWT 兼容逻辑或双重鉴权代码路径。
- **严禁虚拟容量**：严禁在未经压测基线 (k6) 验证和恢复演练的前提下声称平台支持千万级容量。
- **禁止复制粘贴**：配置、日志、OTel 初始化代码必须提取共享库，禁止复制到多个服务。
- **禁止将 ArgoCD 作为摆设**：GitOps 断线等于没有部署真相源。断线的完整复盘（六层堆栈落位、断因链、重接前置）见 GitOps 演变全景。

# 架构文档规范出处对照表

以下按架构文档中各技术决策和模式的出处，逐一列出对应的官方规范、标准或权威文档。


## 1. 通信协议与 API 契约

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **QUIC / HTTP/3** | [RFC 9000 (QUIC)](https://www.rfc-editor.org/rfc/rfc9000)、[RFC 9114 (HTTP/3)](https://www.rfc-editor.org/rfc/rfc9114) | IETF 标准，QUIC 传输协议与 HTTP/3 语义 |
| **HTTP/2** | [RFC 9113](https://www.rfc-editor.org/rfc/rfc9113) | 多路复用、头部压缩（HPACK，RFC 7541）、流式传输 |
| **Protobuf 3** | [Protocol Buffers Language Specification](https://protobuf.dev/reference/protobuf/proto3-spec/) | Google 官方 proto3 语言规范 |
| **ConnectRPC** | [Connect Protocol Specification](https://connectrpc.com/docs/protocol/) | Buf 官方 Connect 协议文档，定义 gRPC/gRPC-Web/Connect 三种协议的语义 |
| **gRPC over HTTP/2** | [gRPC over HTTP/2 (gRFC A2)](https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md) | gRPC 官方 HTTP/2 映射规范 |
| **Buf Schema Registry** | [Buf BSR Documentation](https://buf.build/docs/concepts/modules-workspaces/) | Buf 官方文档：模块、兼容性检查、breaking change 检测 |
| **Protovalidate** | [Protovalidate Documentation](https://github.com/bufbuild/protovalidate) | Buf 官方验证框架，基于 Common Expression Language (CEL) |
| **W3C Trace Context** | [W3C Trace Context Recommendation](https://www.w3.org/TR/trace-context/) | `traceparent` header 标准格式，用于 Kafka 异步链路追踪 |
| **CloudEvents** | [CloudEvents Specification (CNCF)](https://cloudevents.io/) | 事件 envelope 标准（可选采用） |


## 2. Kubernetes 与云原生基础设施

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **Kubernetes Gateway API** | [Gateway API Specification](https://gateway-api.sigs.k8s.io/) | K8s SIG-Network 官方规范，L7 路由、TLS 终止、流量拆分 |
| **Cilium CNI** | [Cilium Documentation](https://docs.cilium.io/) | Cilium 官方文档：CNI、KPR、NetworkPolicy、Hubble |
| **CiliumNetworkPolicy** | [CiliumNetworkPolicy Reference](https://docs.cilium.io/en/stable/security/policy/) | Cilium 官方网络策略 CRD 文档 |
| **Kube-proxy Replacement (KPR)** | [Cilium KPR Documentation](https://docs.cilium.io/en/stable/network/kubernetes/kubeproxy-free/) | Cilium 官方：eBPF 替代 kube-proxy 的说明 |
| **Hubble** | [Hubble Documentation](https://docs.cilium.io/en/stable/observability/hubble/) | Cilium 官方：网络可观测性 |
| **KEDA Kafka Scaler** | [KEDA Kafka Scaler Specification](https://keda.sh/docs/2.16/scalers/apache-kafka/) | KEDA 官方文档：Kafka lag 驱动自动扩缩容 |
| **HPA** | [Kubernetes HPA Documentation](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/) | K8s 官方：基于 CPU/内存/自定义指标的自动伸缩 |
| **Pod Disruption Budget (PDB)** | [Kubernetes PDB Documentation](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/) | K8s 官方：自愿中断预算 |
| **Topology Spread Constraints** | [Kubernetes Topology Spread Documentation](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/) | K8s 官方：跨节点/可用区均匀分布 |
| **Pod Anti-Affinity** | [Kubernetes Affinity/Anti-Affinity](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/) | K8s 官方：调度约束 |
| **ArgoCD** | [ArgoCD Documentation](https://argo-cd.readthedocs.io/) | GitOps 声明式交付标准工具 |
| **Argo Rollouts** | [Argo Rollouts Documentation](https://argoproj.github.io/rollouts/) | Canary/Blue-Green 发布策略 |
| **Reloader** | [stakater/Reloader](https://github.com/stakater/Reloader) | Secret/ConfigMap 变更后按注解滚动工作负载；条件采纳、默认关，边界与验证见 Reloader 参考 |


## 3. 数据一致性与事件驱动

| 模式/技术 | 规范/标准出处 | 说明 |
|---|---|---|
| **Transactional Outbox Pattern** | [Microservices.io: Transactional Outbox](https://microservices.io/patterns/data/transactional-outbox.html) | Chris Richardson 的微服务模式权威文档 |
| **Saga Pattern** | [Microservices.io: Saga](https://microservices.io/patterns/data/saga.html) | 分布式事务补偿模式 |
| **Choreography vs Orchestration** | [Microservices.io: Choreography](https://microservices.io/patterns/data/saga.html#solution-using-choreography) | 编舞与编排的对比与适用场景 |
| **Inbox Idempotency** | [Microservices.io: Idempotent Consumer](https://microservices.io/patterns/communication-style/idempotent-consumer.html) | 消费端幂等模式 |
| **Apache Kafka** | [Kafka Documentation](https://kafka.apache.org/documentation/) | 官方文档：Topic、Partition、Consumer Group、acks 语义 |
| **Kafka Exactly-Once / At-Least-Once** | [Kafka Semantics](https://kafka.apache.org/documentation/#semantics) | Kafka 官方：投递语义定义 |
| **Domain-Driven Design (DDD)** | [Domain-Driven Design: Tackling Complexity in the Heart of Software (Eric Evans)](https://www.domainlanguage.com/ddd/) | DDD 原始著作，限界上下文、聚合根、领域语言 |
| **Saga Choreography & Orchestration (NServiceBus)** | [NServiceBus Sagas](https://docs.particular.net/nservicebus/sagas/) | 微软生态中 Saga 模式的详细实践 |


## 4. 身份认证与授权

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **Casdoor** | [Casdoor Documentation](https://casdoor.org/docs/overview) | 开源 IAM 平台官方文档 |
| **OpenFGA** | [OpenFGA Documentation](https://openfga.dev/docs) | 关系型访问控制官方文档 |
| **OpenFGA Modeling Language (DSL)** | [OpenFGA DSL Specification](https://openfga.dev/docs/modeling/building-blocks) | 关系模型 type definitions 语法 |
| **Relationship-Based Access Control (ReBAC)** | [Google Zanzibar Paper](https://research.google/pubs/pub48190/) | Google Zanzibar 原始论文，OpenFGA 的理论基础 |
| **OAuth 2.0** | [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749) | Casdoor 支持的 OAuth 标准 |
| **OIDC** | [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) | Casdoor 支持的 OIDC 标准 |
| **Stateful Session** | [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) | OWASP：有状态 Session 的安全实践 |


## 5. 可观测性

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **OpenTelemetry** | [OTel Specification](https://opentelemetry.io/docs/specs/otel/) | CNCF 标准：Trace、Metrics、Logs 三大信号 |
| **OTLP Protocol** | [OTLP Specification](https://opentelemetry.io/docs/specs/otlp/) | OTel 数据导出协议 |
| **Tail-based Sampling** | [OTel Sampling Documentation](https://opentelemetry.io/docs/concepts/sampling/) | 尾部采样策略 |
| **VictoriaMetrics** | [VictoriaMetrics Documentation](https://docs.victoriametrics.com/) | 官方文档：Metrics 存储与查询 |
| **VictoriaLogs** | [VictoriaLogs Documentation](https://docs.victoriametrics.com/victorialogs/) | 官方文档：日志存储 |
| **VictoriaTraces** | [VictoriaTraces Documentation](https://docs.victoriametrics.com/victoriatraces/) | 官方文档：Trace 存储 |
| **Vector** | [Vector Documentation](https://vector.dev/docs/) | 日志采集器官方文档 |
| **VMAgent** | [VMAgent Documentation](https://docs.victoriametrics.com/vmagent/) | Metrics 抓取与转发 |
| **Grafana** | [Grafana Documentation](https://grafana.com/docs/) | 可视化平台 |
| **Alertmanager** | [Alertmanager Documentation](https://prometheus.io/docs/alerting/latest/alertmanager/) | 告警路由与通知 |
| **SLO / Error Budget** | [Google SRE Book](https://sre.google/sre-book/service-level-objectives/) | Google SRE：SLO 定义与错误预算 |


## 6. 数据库与存储

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **PostgreSQL** | [PostgreSQL Documentation](https://www.postgresql.org/docs/) | 官方文档：事务、约束、索引、分区 |
| **CloudNativePG** | [CloudNativePG Documentation](https://cloudnative-pg.io/documentation/) | K8s 内 PostgreSQL Operator：实例副本、自动切主、Barman 备份/PITR、Pooler |
| **pgx** | [pgx Documentation](https://github.com/jackc/pgx) | Go PostgreSQL 驱动 |
| **sqlc** | [sqlc Documentation](https://docs.sqlc.dev/) | 类型安全 SQL 代码生成 |
| **goose** | [goose Documentation](https://pressly.github.io/goose/) | 数据库迁移 |
| **Dragonfly** | [Dragonfly Documentation](https://www.dragonflydb.io/docs) | Redis 协议兼容缓存 |
| **Elasticsearch** | [Elasticsearch Documentation](https://www.elastic.co/docs) | 搜索引擎 |
| **Silo (MinIO)** | [MinIO Documentation](https://min.io/docs/) | S3 兼容对象存储 |


## 7. 供应链安全

PR 阶段已经落地 Gitleaks、zizmor、Trivy fs/config 三件套，并采用「Gitleaks 扫提交范围，zizmor/Trivy 只阻断基线外新增项」的棘轮门禁。tag `1.5.2` 已验收 10 服务双架构 SPDX；`1.5.3` 已验收 GHCR Cosign 3.1.3 keyless index 签名与平台 SBOM attestation；`1.5.4` 已在 TCR `user` 实际 digest 上完成同类工件写入和回读。TCR 结论是有边界的兼容验证，不是腾讯云官方承诺。签名前 Trivy image 已接线并经 `1.6.2`/`1.6.3` 真实发布验证（2026-08-30：构建后按不可变 digest 扫描，可修复 HIGH/CRITICAL 在签名前阻断，SARIF 归档到 main ref 以生成可见 alert）。当前最大缺口为 Kyverno `verifyImages` 准入策略；TCR 全服务扩展和 Harbor Helm 签名尚未完成。目标、演变、已做/未做、遗漏与剩余路线见 供应链安全演变全景，详细命令与验收证据见 供应链验证报告。

| 技术/标准 | 规范/标准出处 | 说明 |
|---|---|---|
| **SLSA** | [SLSA Specification](https://slsa.dev/) | 软件供应链安全等级框架 |
| **SBOM** | [SPDX Specification](https://spdx.dev/specifications/)、[CycloneDX](https://cyclonedx.org/specification/overview/) | 软件物料清单标准 |
| **Syft** | [Syft Documentation](https://github.com/anchore/syft) | SBOM 生成工具 |
| **Cosign** | [Cosign Documentation](https://docs.sigstore.dev/cosign/overview/) | Sigstore 镜像签名 |
| **Kyverno** | [Kyverno Documentation](https://kyverno.io/docs/) | K8s 策略引擎 |
| **Trivy** | [Trivy Documentation](https://aquasecurity.github.io/trivy/) | 镜像漏洞扫描 |
| **Gitleaks** | [Gitleaks Documentation](https://github.com/gitleaks/gitleaks) | 密钥泄露检测 |
| **zizmor** | [zizmor Documentation](https://woodruffw.github.io/zizmor/) | CI/CD 安全检查 |
| **Renovate** | [Renovate Documentation](https://docs.renovatebot.com/) | 依赖自动更新 |
| **crane** | [go-containerregistry](https://github.com/google/go-containerregistry/blob/main/cmd/crane/doc/crane.md) | 无 daemon 的镜像仓库操作（digest 断言、跨仓复制、按 digest 打 tag）；参考项，见 crane 参考 |


## 8. 前端与客户端

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **React** | [React Documentation](https://react.dev/) | 官方文档 |
| **TanStack Router** | [TanStack Router Documentation](https://tanstack.com/router/latest) | 类型安全路由 |
| **TanStack Query** | [TanStack Query Documentation](https://tanstack.com/query/latest) | 服务端状态管理 |
| **Connect Query ES** | [Connect Query Documentation](https://connectrpc.com/docs/web/query/) | ConnectRPC 的 TanStack Query 集成 |
| **Protobuf-ES** | [Protobuf-ES Documentation](https://github.com/bufbuild/protobuf-es) | Buf 官方前端 Protobuf 运行时 |
| **Vite** | [Vite Documentation](https://vite.dev/) | 构建工具 |
| **Tauri** | [Tauri Documentation](https://tauri.app/) | 桌面客户端框架 |
| **Next.js** | [Next.js Documentation](https://nextjs.org/docs) | SSR/SSG 框架（已定局部迁：Consumer 公开页） |
| **Playwright** | [Playwright Documentation](https://playwright.dev/) | E2E 测试 |
| **k6** | [k6 Documentation](https://grafana.com/docs/k6/latest/) | 负载测试 |
| **Lighthouse CI** | [Lighthouse CI Documentation](https://github.com/GoogleChrome/lighthouse-ci) | Web 性能指标（LCP/INP/CLS） |


## 9. 安全与网络策略

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **Cilium Network Policy** | [Cilium Network Policy Docs](https://docs.cilium.io/en/stable/security/policy/) | L3/L4/L7 网络策略 |
| **HTTP 请求走私防护** | [HTTP 请求边界审计与实现记录](security/http-request-smuggling.md) | 网关拒绝 HTTP/1.1 `Transfer-Encoding`、链路差分验收与当前证据边界；外层 Pangolin/Traefik 尚待预生产核验 |
| **Kubernetes NetworkPolicy** | [K8s NetworkPolicy Documentation](https://kubernetes.io/docs/concepts/services-networking/network-policies/) | K8s 原生网络策略 |
| **Zero Trust Architecture** | [NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final) | 零信任架构标准 |
| **External Secrets Operator** | [ESO Documentation](https://external-secrets.io/) | 凭据后端 → K8s Secret 的搬运工；`ClusterSecretStore` + `ExternalSecret`/`PushSecret` |
| **OpenBao** | [OpenBao Documentation](https://openbao.org/docs/) | 凭据真相源（Vault 的 MPL-2.0 分叉，LF 治理）；定稿见 [TECH-RADAR §4.9](TECH-RADAR.md) |
| **HMAC API 认证** | [RFC 2104 (HMAC)](https://www.rfc-editor.org/rfc/rfc2104) | 第三方 API 签名认证 |
| **mTLS** | [RFC 8446 (TLS 1.3)](https://www.rfc-editor.org/rfc/rfc8446) | 双向 TLS 认证（分阶段：先 WireGuard 节点级） |
| **SPIFFE/SPIRE** | [SPIFFE Specification](https://spiffe.io/docs/latest/spiffe-about/overview/) | 工作负载身份标准（暂不引入） |
| **fail2ban（边缘主机）** | [fail2ban Manual](https://github.com/fail2ban/fail2ban/wiki) | 集群外两台边缘主机的 SSH 暴力破解防护；配置与验证记录见 [边缘主机加固](SECURITY-HARDENING.md) |
| **不可信反序列化防护** | [Python pickle 安全警告](https://docs.python.org/3/library/pickle.html) | 外部或可被篡改的数据不得交给 pickle；优先 JSON／Protobuf 并做 Schema 与资源限制。原理、间接入口、本仓静态检查与防御边界见 [pickle 反序列化防护](SECURITY-HARDENING.md#pickle-deserialization) |
| **Santa File Access Authorization** | [Santa FAA 配置指南](security/macos-santa-protect-developer-credentials.md) | macOS 开发机上的进程级凭证访问控制；保护 SSH、Docker、Kubernetes、Claude、Codex 与 GitHub CLI 文件，按审计后阻断上线 |

> 上表是**集群内**的网络与身份策略。承载 postgres/kafka/gorse/MinIO/Harbor 等外部端点的
> **两台边缘主机**（node1、node2，非 K8s 节点）属于另一条攻击面，见
> [边缘主机加固：SSH 暴力破解与公网暴露面](SECURITY-HARDENING.md)——
> 其中记录了 `postgres_gorse` 与 `redis_gorse` 两个仍对 `0.0.0.0/0` 开放的 P0 项。


## 10. 故障演练与混沌工程

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **Chaos Mesh** | [Chaos Mesh Documentation](https://chaos-mesh.org/docs/) | K8s 混沌工程平台（P1 条件触发，仅 staging） |
| **Chaos Engineering Principles** | [Principles of Chaos Engineering](https://principlesofchaos.org/) | 混沌工程核心原则 |
| **Toxiproxy** | [Toxiproxy Documentation](https://github.com/Shopify/toxiproxy) | 网络故障注入工具 |


## 11. 测试与质量保证

| 技术/模式 | 规范/标准出处 | 说明 |
|---|---|---|
| **Property-Based Testing** | [gopter Documentation](https://github.com/leanovate/gopter) | Go 属性测试库；不变量验证 |
| **State Machine Testing** | [State Machine Testing Pattern](https://www.infoq.com/articles/state-machine-testing/) | 状态机合法性验证 |
| **pgbench** | [pgbench Documentation](https://www.postgresql.org/docs/current/pgbench.html) | PostgreSQL 基准测试 |


## 12. 总结：规范优先级

在实施过程中，当存在多个规范来源时，按以下优先级排序：

1. **IETF RFC / W3C Recommendation**：作为协议级标准，最高优先级（如 HTTP/2、QUIC、Trace Context）。
2. **CNCF 官方规范**：作为云原生生态标准（如 Gateway API、OTel、CloudEvents）。
3. **K8s 官方文档**：作为平台行为标准（如 PDB、HPA、NetworkPolicy）。
4. **组件官方文档**：作为具体实现的行为规范（如 Cilium、KEDA、OpenFGA、Casdoor）。
5. **行业公认模式文档**：作为设计模式参考（如 Microservices.io、Google SRE Book、NIST）。

以上所有链接均为各技术或模式的**官方规范、标准文档或权威来源**，可直接作为实施依据和团队培训材料。
