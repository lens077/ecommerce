# STACK.md — 技术栈与工程约束真相源

> 本文件回答两个问题：**这个项目用了什么**、**在这个项目里干活必须遵守什么**。
>
> 分工：
> - **技术架构、技术选型与基础设施的定稿 → [`docs/TECH.md`](docs/TECH.md)**（2026-08-28 起为最高真相源，与本文件冲突处以它为准）
> - 版本锁定、分层规则、编码约束与「现状边界」→ **本文件**
> - 服务拓扑事实（注册名/前缀/依赖/Config Center 键/端口）→ [`.service-matrix.yaml`](.service-matrix.yaml)
> - 基础设施/网络拓扑事实（节点、Gateway API、Pangolin·Newt、公网云、环境隔离）→ [`.network-topology.yaml`](.network-topology.yaml)
> - 业务架构与「为什么」→ [`docs/design/`](docs/design/README.md)；网关/配置面设计 → 同级仓 `../control-tower/docs/design/`
> - 实现进度 → [`TODO.md`](TODO.md)
> - AI 协作行为基线 → [`AGENTS.md`](AGENTS.md) + [`context/`](context/INDEX.md)
>
> ⚠️ 同一条事实只写一处。本文件不复制上述文件的内容，只做引用。
> 想按这套栈起一个新项目，见 [`docs/SCAFFOLD.md`](docs/SCAFFOLD.md)。
> 百万/千万级生产化目标与证据门禁见 [`docs/design/platform/production-scale-goal.md`](docs/design/platform/production-scale-goal.md)；目标态不得冒充当前能力。

---

## 一、项目定位、业务边界与仓库形态

这是一个**正在从多商家旧架构转向平台自营 B2C 的电商工程学习项目**，不是已验收的全功能商城。目标以 [PRODUCT.md](PRODUCT.md) 与 [自营迁移入口](docs/design/platform/self-operated-b2c.md) 为准；商家专属 Web/桌面与后台入口已从候选源码撤下；后端与网关仍保留旧 merchant 拓扑和兼容字段。业务代码以本仓为主，网关与配置控制面位于同级仓 `control-tower`，因此仓库形态是「业务单仓 + 平台控制面外置」的 hybrid，而不是纯 single-repo。

### 1.1 当前终端与领域边界

| 终端或领域 | 当前事实 | 不应宣称的能力 |
|---|---|---|
| 消费者端 `consumer` | React 应用已存在，商品、购物车、地址等路径部分接线 | 下单、库存、支付链路仍有阻断项，尚不是可上线交易闭环 |
| 管理端 `admin` | React 应用与通用登录能力已存在 | 完整平台运营、审核、仲裁和审计后台 |
| 桌面端 `desktop` | Tauri 壳，复用 consumer 页面 | 独立业务前端 |
| 物流履约 | 存量由 order 域的 `OrderReadyForFulfillment` 触发；目标按 [`docs/TECH.md`](docs/TECH.md) §5.8 建独立 Fulfillment 限界上下文（`FulfillmentProvider` 抽象外部物流） | 已建成的独立履约服务或物流端 |
| 库存 | 有 inventory 服务，但核心 RPC 当前不可用 | WMS、仓库作业端、多仓调拨和库内流程 |

实际后端为 10 个业务服务：`user / search / behavior / product / cart / address / order / inventory / merchant / payment`。目标限界上下文按 [`docs/TECH.md`](docs/TECH.md) §5 为 **Identity / Catalog / Cart / Order / Payment / Inventory / Fulfillment / Notification**（另有 search-projection、analytics 等编舞消费者）；存量 10 服务是迁移起点（user+merchant→Identity、product→Catalog 等映射）。当前尚不存在独立的 fulfillment、notification、settlement、marketing 或 analytics 服务；在 TECH.md 已定边界之外新增服务，仍须先用 ADR 证明独立伸缩或故障域的必要性。

### 1.2 容量结论

**当前不能宣称「已承受百万到千万级数据量」或「支持 100 万 DAU / 5 万 QPS」。** PostgreSQL 能保存多少行，不等于整条交易链已经完成容量验证；原性能目标已因没有绑定压测环境而删除。

恢复规模承诺前，至少要同时给出以下证据：

1. **数据口径**：用户、SPU/SKU、订单、库存流水、行为事件分别是总量、日增量还是保留期内总量。
2. **流量模型**：读写比、峰值 QPS/TPS、并发连接、热点 SKU、请求体大小和大促放大系数。
3. **存储方案**：大表分区与归档、索引膨胀、备份/PITR、Elasticsearch 索引容量与全量重建策略（运行时已切流，仍需真实数据容量与灾备验收），以及 Kafka topic/partition/保留/回放策略。
4. **可复现压测**：以 k6 脚本、固定数据集、固定资源配额和 P50/P95/P99/错误率/资源曲线为准，不以组件宣传值推断。
5. **可靠性目标**：按核心链路定义 SLO、错误预算、RTO/RPO，并完成节点故障、依赖故障、恢复与积压重放演练。

### 1.3 完整 B2B2C 仍缺少的能力

下列是**业务能力清单，不是微服务清单**。归属按 [`docs/TECH.md`](docs/TECH.md) §5 的限界上下文规划（其中 Fulfillment 与 Notification 已定为独立目标域）；清单内其余能力优先放入对应领域模块，只有独立伸缩、团队边界或故障域成立时才拆服务。

| 能力组 | 主要缺口 |
|---|---|
| 交易正确性 | 统一报价 token、订单组、库存全组原子预占/确认/释放、支付 capture/refund 双轴、幂等、对账与补偿 |
| 自营商品运营 | 类目、商品、定价、库存和售后；不包含第三方店铺或商家结算 |
| 平台运营 | 类目治理、用户/订单支持、风控、操作审计、平台配置与数据级管理员授权 |
| 物流与仓储集成 | 承运商 adapter、电子面单、轨迹、退货物流；WMS 的库位、波次、拣配、盘点、调拨属于外部/后续边界，当前 inventory 不具备 |
| 营销与内容 | 优惠券、满减、秒杀、会员/积分、评价/UGC、富文本消毒；是否独立成域取决于真实需求 |
| 财务与合规 | 发票/税务、退款对账、审计留痕、隐私删除/导出、数据保留策略 |
| 通知与客服 | 邮件/短信/站内信/企业 IM adapter、模板、重试、退订、客服工单；当前无统一通知中心 |
| 数据与分析 | 事件 schema 治理、数仓/BI、经营指标、数据质量与回溯；当前 behavior/Gorse 不是通用分析平台 |
| 安全与韧性 | 默认拒绝网络策略、workload identity、对象级授权、防滥用、供应链签名、备份/PITR、灾备与容量演练 |

### 1.4 仓库布局

```text
ecommerce/
├── AGENTS.md                  # AI 协作入口（硬规则 + 索引）
├── STACK.md                   # 技术栈、边界与工程工具真相源
├── .service-matrix.yaml       # 服务拓扑事实表
├── TODO.md                    # 实现进度真相源
├── context/                   # 团队、框架、项目知识库
├── docs/design/               # 业务与平台设计
├── backend/
│   ├── api/{service}/v1/*.proto     # API 契约，生成 Go 与 TypeScript
│   ├── pkg/ · constants/ · tools/  # 共享库、常量与保留的 migration/运维工具；relay/indexer 已删除
│   ├── services/{service}/          # 10 个独立 fx 应用
│   └── go.mod                       # 10 个服务共享一个 Go module
├── frontend/                  # pnpm workspace：4 app + 9 package
├── helm/                      # 待重建的部署描述；当前不是集群真相源
└── .github/workflows/         # tag 驱动的 CI 与镜像发布

../control-tower/              # 单 Go module：gateway + config + config web
../kubernetes/                 # Cilium/Gateway API 等集群安装与组件清单
```

**关键结构决策**

| 决策 | 取舍 |
|---|---|
| 后端 10 个服务共用一个 `go.mod` | 统一依赖版本；靠目录与 `internal/` 约束边界 |
| API proto 与业务实现同仓 | 一次变更可检查 Go/TypeScript 全链路；必须用 Buf breaking 守兼容性 |
| gateway/config 迁入 `control-tower` | 平台能力独立发布；本仓必须同步其 SDK 与路由模板版本 |
| 前端 4 个 app 共用 pnpm workspace | 共享 transport、错误模型、UI、i18n、埋点与性能采集；catalog 统一版本 |
| 当前部署以裸 manifest 为准 | `helm/` 不能冒充运行时真相源；ArgoCD 业务 Application/ApplicationSet 归属按 local-env 现查，Ready workload 不证明已接管 |

---

## 二、技术栈（含实际锁定版本）

> **选型真相源（2026-08-28 起）**：技术架构、技术选型与基础设施以 [`docs/TECH.md`](docs/TECH.md) 为准；
> 2026-08-20 三轮对抗评审的定稿记录见 [`docs/TECH-RADAR.md`](docs/TECH-RADAR.md)；
> 过程稿已删除，不再作为并行知识源。其中与 TECH.md 冲突的历史结论（搜索、链路存储、
> 对象存储迁移方向、Casbin、Kafka 部署形态等）均已由 TECH.md 覆盖。
> 版本以当前 manifest 与 lockfile 为准；运行状态以 [`TODO.md`](TODO.md) 和
> [`.service-matrix.yaml`](.service-matrix.yaml) 为准。下文统一使用「在用」「部分落地」
> 「已选型」三种状态；**已选型不等于已部署，集群里存在对象也不等于业务已接线**。

### 2.1 后端（Go）

| 类别 | 选型 | 锁定版本或状态 |
|---|---|---|
| 语言 | Go | 以 `backend/go.mod` 的 `go` 指令为准（backend 与 control-tower 同版）。版本号不再复制进本表——2026-08-30 `bab09e2` 起以机器可读文件为单一真相源 |
| 构建镜像 | `golang:<ver>-alpine<ver>` | 以各服务 `Makefile` 的 `GOIMAGE`（= Dockerfile `ARG GO_IMAGE` 默认值）为准，与 `go.mod` 同步升级；CI 不传 `GO_IMAGE` build-arg，Dockerfile 默认值就是发布镜像的真实编译工具链 |
| 运行基底 | Alpine（+ `libc6-compat`，非 root `appuser` uid/gid 1000） | **`alpine:3.25.1`**，10 个 Dockerfile 全部一致。⚠️ 2026-08-29 前是 `alpine:3.22`、比构建镜像落后两个小版本且**无人记录**；因签名前已接入 Trivy 门禁（只阻断**可修复** CVE），旧基底会直接抬高发版被拦的概率，故对齐并纳入本表 |
| RPC 框架 | `connectrpc.com/connect/v2` | 版本以 `backend/go.mod` 为准；保留必要的 v1 传递依赖 |
| 传输 | Connect、gRPC、gRPC-Web 兼容；服务间与网关-后端统一 ConnectRPC over HTTP/2（H2C） | 按 [`docs/TECH.md`](docs/TECH.md) 红线**严禁降级 HTTP/1.1**；存量 h2c 端仍能受理 HTTP/1.1，仅限本地调试，不得作为服务间通道 |
| IDL | Protobuf 3 + Buf CLI | `google.golang.org/protobuf` v1.36.12 |
| 参数校验 | Protovalidate + `connectrpc.com/validate` 拦截器 | 以 `backend/go.mod` 为准 |
| 依赖注入 | `go.uber.org/fx` | v1.24.0 |
| 日志 | `go-connect-kit/log` + `go.uber.org/zap` | 以 `backend/go.mod` 为准；OTel bridge 由 kit 封装 |
| DB 驱动 | `jackc/pgx/v5` + `exaring/otelpgx` | 以 `backend/go.mod` 为准 |
| SQL 与迁移 | sqlc + goose | pgx/v5 driver / goose（版本以 `backend/go.mod` 为准） |
| Redis 协议客户端 | `redis/go-redis/v9` + `go-connect-kit/otel` | 版本以 `backend/go.mod` 为准；redisotel 初始化由 kit 封装 |
| 搜索客户端 | `go-elasticsearch/v9` + `elastic-transport-go/v8` | 版本以 `backend/go.mod` 为准；search 服务经单 provider 的 `SearchCatalog` 深度模块边界返回项目 DTO，`backend/go.mod` 已无 Meilisearch 客户端；2026-09-03 已完成运行时切流 |
| 消息客户端 | 领域事件客户端尚未接入 | `backend/go.mod` 已无 `nats.go`。领域事件主干定稿为外部 Kafka，未来消费者使用 `franz-go`；搜索行投影由 Kafka Connect 搬运，不进入业务服务进程 |
| 注册发现 | Kubernetes Service + CoreDNS（目标与业务当前路径） | `backend/pkg/registryconfig` 仍保留 Consul adapter；业务运行时由 `CONSUL_ENABLED=false` 关闭，Consul 只作为迁移/管理遗留组件，不能当作当前 Bootstrap 来源 |
| 配置 | `go-connect-kit/config` + `control-tower/sdk/configsource` | 版本以 `backend/go.mod` 为准；服务只保留 Bootstrap adapter |
| 支付 | `smartwalle/alipay/v3` | v3.2.29 |
| 金额 | `shopspring/decimal` | v1.4.0；新 proto 优先 `int64` 分或 decimal 字符串 |
| 配置解析 | `go-connect-kit/config` | kit 内封装 Viper + mapstructure；默认拒绝未知字段并执行 Protovalidate |
| 可观测性 | `go-connect-kit/otel`，trace/metric/log 走 OTLP-HTTP | Kit、OTel API/SDK、log exporter 版本以 `backend/go.mod` 为准；资源语义 Schema 与已选 SDK 必须匹配，发布前验证真实服务启动 |
| 测试 | `stretchr/testify` | v1.12.1 |
| CORS | `rs/cors` + `connectrpc.com/cors` | v1.11.1 / v0.1.0 |
| 推荐引擎 | Gorse，自写 `backend/pkg/gorse` client | 外部服务，非进程内库 |
| 进程内事件 | `Protocol-Lattice/GoEventBus` | v0.2.5；仅 order 存量路径，不是跨服务消息总线 |

### 2.2 边缘网关与配置控制面（control-tower）

同级仓 `../control-tower` 是单 Go module、三个独立部署单元：

| 部署单元 | 角色 | 当前状态 |
|---|---|---|
| `services/gateway` | Connect 原生反向代理、BFF 会话、认证、路由与授权 | 源码在 sibling `control-tower`；live workload 与发布版本按 `context/team/local-env.md` 现查，不能从本仓部署清单推断已部署 |
| `services/config` | 配置 API、Watch、审计与 selector 鉴权 | 源码在 sibling `control-tower`；集群对象可能保留 `config-center` 旧名称，live 状态按环境查询 |
| `web` | 配置中心管理界面 | 由 sibling 仓管理，部署状态按 live 查询 |

集群入口的主链路如下：

```text
Client
→ [公网暴露时可先经过 Pangolin / Traefik / newt]
→ Cilium Gateway API（TLS listener）
→ control-tower gateway（HTTP/1.1 + h2c）
→ recover → otelhttp → access log → CORS
→ 剥离所有入站 x-md-global-* 身份头
→ 路由与匿名清单
→ BFF session 或迁移期 legacy bearer JWT
→ Casbin（roles × Connect procedure）
→ 注入可信身份头 + 路由级总超时
→ direct Kubernetes Service target + 健康过滤
→ h2c Transport（按 control-tower 当前实现核对）
→ 后端 Connect 服务
```

上图保留了迁移期概念，不能当作当前部署证明。当前业务服务的注册发现开关为 `CONSUL_ENABLED=false`，网关路由模板使用 direct Service 目标；legacy bearer JWT、Casbin 和 H2C/HTTP 边界仍按 `docs/TECH.md` 与 TODO 的迁移项验收，不把目标态写成已完成。

鉴权主路径已经从「浏览器持有 JWT」演进为 **BFF + 服务端 session**（与 TECH.md 的 Casdoor 有状态 Session 模型一致）：浏览器使用 httpOnly cookie，Tauri 使用 session header，token 与角色只保存在 gateway 侧 Dragonfly；legacy bearer JWT 兼容轨是迁移残留，按 TECH.md 红线属须移除项。后端只接收网关注入的 `x-md-global-*` 身份，不解析浏览器凭据。

网关从 Config Center Watch 路由、JWT 公钥、Casbin model/policy、撤销名单等键，采用原子替换、last-known-good 和指数退避。业务服务从各自 `<service>/<env>/bootstrap.yaml` 拉取完整 Bootstrap；Consul KV 已退役且无回退。

**当前明确没有的能力**：旧 go-kratos fork 的 BBR 限流、熔断、HTTP/3、协议转码和重写中间件均已删除；默认不重试、也不缓存请求体。当前可称为「治理」的只有认证授权、路由、超时、健康节点选择和可观测性。若要加限流、熔断、灰度或重试，必须先定义失败语义、幂等边界和压测验收，不能写成现有能力。

### 2.3 前端

| 类别 | 选型 | 版本 |
|---|---|---|
| 包管理 | pnpm workspace + **catalog**（版本集中管理） | pnpm **12.3.4** |
| Node | — | **^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0** |
| 工具链 | **vite-plus (`vp`)** — 一体化 fmt / lint(oxlint) / test / build / dev | 0.3.0（配套 Vitest 4.1.11） |
| UI 框架 | React | 19.3.0 |
| 语言 | TypeScript | 7.1.0-dev.20260904.1（本仓 A/B 峰值 RSS 降低 17%～20%，精确锁定） |
| 组件库 | MUI + emotion | @mui/material 9.4.0 |
| 路由 | TanStack Router（文件路由 + autoCodeSplitting） | 1.170.32 |
| 服务端状态 | TanStack Query | 5.102.8 |
| 客户端状态 | **Zustand**（现用） | 本地 UI 状态定稿 Zustand；2026-08-28 完成 valtio→zustand 全量迁移（3 个 store 改为 vanilla store + 模块级 action，valtio 依赖已移除）。见 [`docs/TECH.md`](docs/TECH.md) §11.1 |
| RPC 客户端 | `@connectrpc/connect` + `connect-web` | 2.1.2 |
| 代码生成 | `@bufbuild/buf` + `protoc-gen-es` → `src/gen` | 1.72.0 / 2.14.1（protobuf runtime 同版） |
| 环境变量 | `@t3-oss/env-core` + **zod 4** 运行时校验 | @t3-oss/env-core 0.13.11 / zod 4.5.4 |
| 登录 | control-tower BFF：Web 用 httpOnly cookie，Tauri 用 session header，`/auth/me` 为登录态真相源；浏览器侧 Casdoor SDK 残留已删除 | — |
| 桌面壳 | Tauri + Rust（edition 2021）+ opener/http/store/notification plugins | Tauri 2 |
| 测试 | vitest（vite-plus test）+ Playwright browser mode + testing-library | — |
| 其他 | lucide-react · @fontsource/roboto · web-vitals · jsonc-parser · yaml · smol-toml | — |

SSR：`consumer-next` 使用 Next.js 16.4.0-canary.18（本仓 A/B 后精确锁定）；Merchant/Admin 保持 Vite SPA，两者共享 API 契约。

**Apps**：`consumer:3000` · `consumer-next:3004` · `admin:3003` · `desktop`（消费者 Tauri 壳）
**Packages**（9 个）：`api`（拦截器 + 统一错误模型）· `configs` · `constants` · `i18n` · `perf`（Web Vitals 上报）· `tauri` · `tracker`（埋点 SDK）· `ui` · `utils`

### 2.4 数据、搜索、对象存储与事件流

| 组件 | 当前用途 | 状态与边界 |
|---|---|---|
| PostgreSQL / CNPG | 10 个服务的核心数据，每服务一个 schema | 集群内 CloudNativePG（2026-09-22 起）：Operator 在 `cnpg-system`（`cnpg-cloudnative-pg-*` + webhook Service），数据面 `Cluster/pg-main` 在 `postgresql`，业务连 `pg-main-rw.postgresql.svc:5432`，外部经 `pg-passthrough-gateway` 的 TLSRoute（SNI 路由，拿 IP 连会被拒）；核实用 `kubectl get cluster -A`。UUIDv7 为默认主键。旧外部 Pigsty 已退役；HA/PITR 与部署拓扑见 [`docs/TECH.md`](docs/TECH.md) §7.1，当前运行对象按 local-env 现查 |
| Dragonfly | 业务可丢缓存；control-tower BFF session | Redis 协议、TLS-only。业务域不得把库存真相、锁、幂等键或唯一正确性状态放进去；BFF session 是已接受的例外，丢失时 fail-closed 并要求重新登录。按 [`docs/TECH.md`](docs/TECH.md) 目标分实例强制隔离：Session 实例 `noeviction`+持久化 / 业务 Cache 实例 `allkeys-lru` / 限流实例独立，严禁混用 |
| Meilisearch | 已退役搜索组件 | v1.53；2026-09-04 已删除 Helm release、运行资源、Secret、路由、PVC/PV 与 namespace，仅在 `.service-matrix.yaml` 保留退役记录 |
| S3 兼容对象存储 | cart 的商品图等对象 | 当前指向 Silo 的 MinIO-compatible API；不是「集群内 MinIO」。按 [`docs/TECH.md`](docs/TECH.md) 定稿对象存储即 Silo（基于 MinIO，开启 Versioning 与 Lifecycle，前端上传统一走后端签发的预签名 URL）；此前的 SeaweedFS 迁移方向已撤销 |
| NATS JetStream | 已退役 | 2026-09-03 已删除 namespace、relay/indexer Deployment 和代码。当前操作与恢复流程不得再使用 JetStream ACK/NACK/`MaxDeliver` 语义 |
| Apache Kafka | 行投影在用；领域事件主干定稿（[`docs/TECH.md`](docs/TECH.md)） | 部署于非 K8s 独立集群。`products.search_catalog` 已由 Debezium → Kafka → Elasticsearch Sink 搬运；领域事件目标链使用 Debezium Outbox Event Router + Inbox + DLQ，当前业务 producer/consumer 仍为零 |
| PostgreSQL outbox | 领域事件的事务发布意图 | 业务写与 outbox insert 同 transaction；Debezium Outbox Event Router 从 WAL 搬运，不回写 `published`。consumer 必须使用 Inbox 与业务幂等规则 |
| 分析 CDC | 需求触发的独立数据链 | 当前未接线；只在真实 ClickHouse/报表需求成立后评估逻辑复制/connector，不能替代领域事件 |
| Consul | 服务注册发现（存量迁移期） | KV 配置已退役；当前业务服务关闭 Consul 注册，网关模板使用 direct Service 目标。按 [`docs/TECH.md`](docs/TECH.md) §10.2 收敛到 K8s Service + CoreDNS，开发环境走 Docker Compose 服务名 |
| Casdoor | OAuth2/OIDC 身份提供方 | control-tower 以机密客户端完成 code 交换；浏览器不再持有 token |
| Gorse | 推荐引擎 | behavior/product 的外部依赖，使用独立 PostgreSQL/Redis；API key 配置仍有待办 |
| Elasticsearch | 当前搜索存储（[`docs/TECH.md`](docs/TECH.md)） | 集群内运行并由 search 通过 `SearchCatalog` 读取稳定 alias；`products.search_catalog` 经 Debezium/Kafka/Sink 写入。mapping、版本化重建、alias 切换/回退与灾备手顺由 pipeline 仓维护，端点按 service matrix/local-env 现查 |

具体端点见 [`.service-matrix.yaml`](.service-matrix.yaml) 的 `externals` 段。凭据只进入 Config Center、OpenBao 与 Kubernetes Secret，**不进入仓库**。

### 2.5 边缘网络与安全边界

| 层 | 在用能力 | 仍缺少或不能过度宣称的能力 |
|---|---|---|
| Cilium | CNI、kube-proxy replacement、LoadBalancer/IPAM、Gateway API 数据面 | 本仓没有覆盖 10 个业务服务的 CiliumNetworkPolicy；只有少量工具 workload 的标准 NetworkPolicy，不能宣称已完成默认拒绝 |
| Gateway API | Cilium `Gateway`、`HTTPRoute`/`TLSRoute`，部分 listener 终止 TLS | 公网资源可能先经过 Pangolin/Traefik/newt；仍有 HTTP 路由迁移项，所以「所有 TLS 都只在 Cilium 终止」不准确 |
| 证书 | cert-manager 签发服务证书；CA 分发逐步使用 trust-manager | 覆盖面仍需按 workload 验收，不能只看 Certificate Ready |
| Secret | Config Center selector Secret；ESO 从**集群内 OpenBao**（`k8s/<集群>/<组件>`）物化组件凭据；业务服务依赖配置由 kubernetes 仓 harvest 按组件契约写进 Config Center | OpenBao 数据随集群亡，重装后从现网反向重建；集群外副本与 SOPS 应急路径仍待验收；具体外部依赖端点按 service matrix/local-env 现查 |
| 业务服务身份 | 网关剥离伪造头后注入 `x-md-global-*`，后端据此识别用户 | 后端不验 session/JWT，也没有完整 east-west mTLS/workload identity；网络隔离不完整时「只信任网关」只是设计假设 |
| 授权 | gateway Casbin 做 RPC 粒度 RBAC（存量） | 商家数据级 `merchant_id` 隔离、子账号和对象级权限未完成。按 [`docs/TECH.md`](docs/TECH.md) §8 定稿：OpenFGA 关系授权（网关 Check API，merchant/store/order 关系模型），Casbin 为待替换存量 |
| 服务网格 | 不使用 | 限流、熔断、重试和灰度没有由网格兜底，必须在 gateway、应用或 K8s 层显式设计 |

### 2.6 构建、制品与部署

| 环节 | 工具 | 当前事实 |
|---|---|---|
| 容器构建 | Docker 多阶段构建 + BuildKit cache | Go 服务 `CGO_ENABLED=0`，非 root 运行 |
| 多架构 | Docker Buildx + QEMU | 发布 `linux/amd64,linux/arm64` |
| 制品仓库 | TCR（主，镜像）+ Harbor（Helm 制品）+ GHCR（可选双存） | 按 [`docs/TECH.md`](docs/TECH.md) §7.1：TCR 为主镜像仓库（集群同区直连拉取），Harbor 存储 Helm 制品（OCI），GHCR 可同时存镜像与 Helm 制品、是否推送由 CI 按网络情况决定；现状 GitHub Actions 双推 TCR/GHCR，`X.Y.Z` 与 `sha-<7>` 双 tag，禁用 `latest`，与定稿一致 |
| Helm Chart OCI | Helm + Harbor | Helm 可登录并推送 `oci://harbor.apikv.com/sumery`；Harbor 即定稿的 Helm 制品仓库，纳入 CI 发布链待办 |
| Kubernetes 清单 | `backend/services/*/deploy/` + `application-vpa.yml` | 当前运行部署路径；根清单已覆盖 15 个 ecommerce VPA，全部为 `Off`/`RequestsOnly` recommendation-only |
| Helm | umbrella chart + service/library chart | 描述不完整且版本落后，缺 control-tower gateway；已退役的 outbox relay/search indexer 不得补回，不是现网真相源 |
| ArgoCD | GitOps 控制器 | 控制器在运行；当前只读查询观察到 `ecommerce-kyverno` Application，业务 Application/ApplicationSet 归属仍以 local-env 现查，不能从 Ready workload 推断 |
| 弹性与发布策略 | VPA recommender `1.7.1` + KEDA/Argo Rollouts 控制器 | VPA 已发布但仍在至少 7 天观测和 k6 校准期；无 live ScaledObject 或 canary。剩余验收与下一步以 TODO.md 对应条目为准 |
| CI | GitHub Actions + GitLab context gate | 质量门禁按 PR/push 运行；镜像发布由裸 semver tag `X.Y.Z` 触发，push main 不构建发布制品 |

### 2.7 可观测性与告警

观测组件的位置和链路会随集群重建与迁移变化，不在 STACK.md 维护 node/VIP 快照；按 `context/team/local-env.md` 查询当前目标。当前契约仍是 Go OTel SDK、Vector/轻量采集、VictoriaLogs/VictoriaMetrics/VictoriaTraces、Grafana、vmalert 与 Alertmanager，实际接线和缺口以 `docs/TECH.md` 与 TODO.md 为准。

- Go 服务以 OTel SDK 输出 trace、metric、log；前端 `@ecommerce/perf` 与 `tracker` 上报 Web Vitals、长任务、接口耗时和行为事件。
- Vector 是当前容器日志采集器；fluent-bit、Loki、集群内 Jaeger/VM/Grafana/OTel Collector 已删除或退役。
- Grafana、vmalert 与 Alertmanager 在用，但 Alertmanager 当前 receiver 仍未形成可靠的飞书/企业微信/ntfy 外部闭环；Gatus/Healthchecks 也不能替代告警通知验收。
- 指标标签禁止用户、订单、SKU 等高基数字段；这些信息进入结构化日志并通过 trace id 关联。

### 2.8 围绕技术栈的工程工具

| 目的 | 工具与入口 | 状态 |
|---|---|---|
| Workspace 与前端任务 | pnpm workspace/catalog + vite-plus（`vp`） | 在用；`vp` 统一 dev/build/test/lint/fmt/staged，不使用 Husky/Biome/ESLint/Prettier |
| API 契约与代码生成 | Protobuf 3、Buf CLI、`protoc-gen-go`、`protoc-gen-connect-go`、Protobuf-ES | 在用；同一 proto 生成 Go 与 TypeScript，`buf breaking` 已进 CI |
| 事件工程 | PostgreSQL outbox、Debezium Outbox Event Router、Apache Kafka（定稿主干，[`docs/TECH.md`](docs/TECH.md)）、Protobuf/Buf、CloudEvents、Toxiproxy | 搜索行投影已使用 Kafka/Connect；领域事件业务接线为零。Product/Order 事务内 producer、consumer Inbox、DLQ、重放审计、积压 SLO 和故障演练仍未闭环 |
| 输入校验 | buf.validate + Protovalidate | 在用；API 字段约束、Bootstrap 解码校验与未知字段拒绝均已接线 |
| 数据访问 | sqlc + pgx | 在用；手写 SQL，生成类型安全模型与查询 |
| Schema 迁移 | goose + `backend/tools/dbmigrate` | 在用；按服务 schema 管理版本，不由服务启动时偷偷迁移 |
| 后端质量 | `go build`、`go vet`、`go test -short`、race、testify、fx.ValidateApp | 在用；测试分层规则见 `docs/TESTING.md` 与 `context/team/go-testing.md` |
| 集成测试辅助 | 受控 PostgreSQL 测试库、miniredis、mockery 生成物 | 数据层验证必须运行真实 PostgreSQL 语义；当前各服务覆盖不完整，禁止用 pgxmock/go-sqlmock 冒充真实数据层验证 |
| 前端质量 | oxlint、oxfmt、Vitest、Playwright browser mode、Testing Library | 在用程度不一；统一入口 `cd frontend && pnpm ready`，端到端覆盖仍不完整 |
| Git 门禁 | vite-plus hooks + commitlint | 在用；仓库级 `core.hooksPath` 指向 `frontend/.vite-hooks/_` |
| 结构门禁 | `backend/structcheck` | 在用；核对服务矩阵、目录、部署清单、网关路由和 Config Center 契约 |
| 文档门禁 | `scripts/verify-context.sh` + canary | 在用；校验链接、索引、格式、文档预算与门禁自测 |
| 快速验收 | `scripts/verify-quick.sh` | 在用；并行后端 build/vet 与前端 ready，成功只输出摘要 |
| 本地/集群开发 | Make、mirrord（mirror）、Okteto、Docker Compose | 在用；日常默认 `make dev`。当前 Mac 不在机房 LAN 时使用 Config Center `dev` + Pangolin `remote-dev`（Pangolin resource → newt → K8s Gateway/node service）；机房 LAN 开发机才使用 `gateway` 策略。需要本地注册发现时显式运行服务目录的 `make dev-consul`，默认 `make dev` 不注册共享 Consul。**观察用 mirrord mirror**（集群 DNS/出站/入站镜像，steal 在本集群不可用不启用）；**接管用 Okteto**；Docker Compose 定位为 pre 半生产环境测试。多人按请求接管为待触发评估（Telepresence personal intercept / mirrord Teams，见 TECH.md B 表）。证据：现行分工见 `docs/TECH.md` B 表与 `context/team/okteto-inner-loop.md`。 |
| 容量与故障验证 | k6、故障演练脚本 | 目标工具；当前没有可复现的百万/千万级容量验收报告 |
| 供应链加固 | Trivy、Cosign/Syft、Gitleaks、Kyverno | 规划或局部评估，不能写成已完成发布门禁 |

---

## 三、后端分层架构（必须遵守）

Kratos template 的四层，**用 fx 装配，不是 wire**：

```
cmd/server/main.go          fx.App 组装 + 生命周期 + 优雅关闭
internal/
├── conf/v1/conf.proto      配置 schema（proto 定义，不是 Go struct）→ conf.pb.go
├── server/                 HTTP server、拦截器链、健康检查、CORS
├── service/                proto ⇄ biz 转换 + 错误码映射（唯一接触 proto 的层）
├── biz/                    领域模型（纯 struct）+ Repo 接口 + UseCase
├── data/                   实现 Repo：pgx / cache / search / event / object / 第三方
│   ├── schema/*.sql        建表 DDL（sqlc 输入）
│   ├── queries/*.sql       业务 SQL（sqlc 输入）
│   └── models/             sqlc 生成物（禁止手改）
└── pkg/                    薄适配与领域工具：config · log · otel · registry（委托 kit）· money 等
constants/                  服务级常量（环境变量键等）
```

`env`、`meta`、`dbutil` 直接导入 `github.com/lens077/go-connect-kit`；服务内不保留转发包或实现副本。

### 依赖方向铁律

```
server → service → biz ← data
```

**biz 定义接口，data 实现。biz 不导入 data / service / server，也不导入 `api/*/v1` 契约、connect、存储驱动与第三方 SDK。**
`api/*/v1` 只允许 `service`（proto ⇄ biz 转换）与 `server`（注册 `*v1connect` handler）导入；
`service` 不越层直连 data；`data` 不导入 connect 与 `api/*/v1`，返回领域错误由 service 映射 RPC 码。
`conf/v1` 是配置 schema 而非对外契约，biz 可以直接接收。
门禁：`backend/structcheck/layer_imports_test.go`（存量违规以棘轮清单登记，只许删不许加）。

### fx 装配模式

每层导出一个 `Module`：

```go
// internal/biz/biz.go
var Module = fx.Module("biz", fx.Provide(NewCartUseCase))
```

`main.go` 的固定装配顺序：

```
logger.Module → config.Module → logger.FxLogger() → otel.Module
→ registry.Module → data.Module → biz.Module → service.Module
→ server.MiddlewareModule → server.Module
→ fx.Supply(appInfo) → fx.Invoke(启动钩子)
```

**四条要点**

1. `appOptions()` 必须单独拆出函数 —— 为了能用 `fx.ValidateApp` **静态校验整张依赖图**。装配错误（少 provide 了一个类型）只在 `Start` 时才炸，那时已经要连数据库了。
2. `OnStart` 里先跑 `d.CheckDatabase(ctx)` / `d.CheckCache(ctx)`，通过后才 `ListenAndServe`。
3. `OnStop` 超时 **7 秒**，按 Fx 钩子逆序执行：先 `srv.Shutdown` 和业务资源清理，再注销 Consul，最后 **OTel flush**（否则会丢未导出的 span 或日志）。
4. 启动日志必须打印**本次实际生效的配置数据源**（`config.SourceName()`）—— 否则"改了配置没生效"只能靠猜。

### 拦截器链

服务端 `[]connect.HandlerOption` 组装顺序：

1. `otelconnect`（**仅当** `observability.enable == true`）
2. 自写 `LoggingInterceptor` —— 打 `rpc.procedure` / `rpc.code` / `trace_id` / `error`
3. `validate.NewInterceptor()`（protovalidate，在 `server.go` 里 append）

外层包装：`cors.Handler` → `h2c.NewHandler`（同时吃 HTTP/1.1 与明文 HTTP/2）。

健康检查：`GET /healthz` 聚合 DB/Cache 状态，不健康返回 503。

### 三层错误处理规范

biz 定义领域错误（`[模块]` 前缀）→ data 用 `%w` 双包装保证 `errors.Is` 可穿透 → service
`switch errors.Is` 映射 connect 错误码。**代码样例与逐层规范见
[`docs/design/platform/error-handling.md`](docs/design/platform/error-handling.md)（全服务通用规范，此前本节整段抄录已删）**；
PG 错误码映射由 `github.com/lens077/go-connect-kit/dbutil` 提供，调用示例见各服务的 `internal/data/data.go`。

**网关侧还有一层**：404 / 405 / 无可用节点 / 超时等**非业务错误也按 Connect 规范**返回 `{code, message, details[]}` + `X-Error-Reason` 头 + `Access-Control-Expose-Headers`（跨域下前端才读得到该头）。实现在 `../control-tower/internal/gwerrors/`。

---

## 四、契约层规则（proto）— 团队级铁律

> 规范本体：[`context/team/proto-design.md`](context/team/proto-design.md)（含约束表、反例、
> 值来源优先级）。此前本章 60% 复述其内容，已压缩——只留三条最高频踩的：

1. **写 proto 前先读设计文档**（`docs/design/<service>/` → `platform/` → `TODO.md`），设计没写清的字段问，不要猜。
2. **每个字段都要有 buf.validate 约束**；**金额禁用 `double`/`float`**，统一使用 `int64` 分或 decimal 字符串。
3. **兼容性四红线**：不删字段（`reserved` 占号）、不复用字段号、不改类型、不改语义。

buf.validate 只管结构性约束；业务不变量在 biz 层，入口角色权限在 gateway，数据归属在领域/Repository 层——**别因为加了 validate 或 RBAC 就省掉 owner 校验**。
buf 的 lint/breaking/生成配置**直读 `backend/buf.yaml` 与 `buf.gen*.yaml`**（此前粘贴的副本已删，唯一要记的非显然项：`buf.gen.ts.yaml` 的 `exclude_paths: [internal/conf/v1]`——配置 schema 不给前端）。

## 五、数据层规则（sqlc + PostgreSQL）

### sqlc 与建表约定

`backend/sqlc.yaml` 直读即可，值得记的只有三个**非显然**选项的为什么：
`emit_pointers_for_null_types: true`（可空列 → `*string` 而非 `sql.NullString`）、
`emit_sql_as_comment: true`（生成代码带原 SQL，排查不用翻两个文件）、
`query_parameter_limit: 1`（强制命名参数结构体）。`database.uri: ${DB_URI}`，凭据走环境变量。

建表走版本化迁移：`internal/data/migrations/*.sql`（goose 注解，2026-08-21 起；
在 `backend/` 执行 `make migrate-up` 应用迁移，或执行
`make migrate-create MIGRATE_SVC=cart NAME=add_coupon_column` 创建指定服务的迁移；
工具与 baseline 流程见 `backend/tools/dbmigrate/README.md`）。
四条硬约定（完整样例看任一服务的 `internal/data/migrations/00001_*.sql`，如 cart）：

1. **每服务一个 schema** 物理隔离（`CREATE SCHEMA cart;` 且对象显式限定；
   **迁移里禁写 `SET search_path`**——goose 版本表按非限定名解析会被它带偏）
2. **金额用 `DECIMAL`**，跨服务身份一律 UUID，商品信息存**快照字段**不做跨库 JOIN
3. 索引显式命名 `idx_*`；upsert 依赖显式 `UNIQUE` 约束
4. **表和关键列必须有 `COMMENT`**

### 其余约定

- **跨服务只存 ID + 快照字段**，不做跨库 JOIN、不建跨 schema 外键
- 查询用命名参数 `@user_id`，配合 `-- name: XxxYyy :one|:many|:exec`
- Upsert 走 `ON CONFLICT ... DO UPDATE`（配合上面的 UNIQUE 约束）
- PG 错误码映射交给 `go-connect-kit/dbutil.Handler`（`23505` 唯一冲突、`23503` 外键）
- 领域枚举在 `backend/constants/` 定义为 Go string 常量，与 PG enum 字面量**一一对应**
- 列表分页用**游标（keyset）**，不用 `OFFSET` + `COUNT`：省 count，且翻页期间不会重复/漏项（见 `docs/design/product/listing.md`）

---

## 六、配置体系（本项目最有特色的部分）

### 6.1 配置 schema 用 proto 定义

`internal/conf/v1/conf.proto` 定义 `message Bootstrap`。10 个业务服务的通用块：

```
server · data · observability · discovery · log
```

按实际消费者追加：user / search / behavior / address / merchant → `auth`；address / search →
`search`；cart → `store`（S3 兼容对象存储）；behavior / product → `recommend`（Gorse）；
payment → `pay`（支付宝）。

字段同样带 `buf.validate` 约束：`log.level` 用 `string.in: [debug,info,...]`，`ssl_mode` 用 `in: [disable,...,verify-full]`，超时 `duration.gte = {seconds:1}`。

### 6.2 Config Center 是唯一 Bootstrap 来源

```
CONFIG_SOURCE_FILE=/path/to/source.yaml
  → SDK selector(type=config_center)
  → Config Center: {service}/{dev|pre}/bootstrap.yaml
```

selector 只保存 Config Center 地址、namespace/environment/key 与机器 token；本地文件必须
gitignore，集群通过 `ecommerce-config-source-<env>` Secret 挂载。Consul 只负责服务注册发现。

**selector 缺失、token 无效、key 不存在或 selector 不是 `config_center` 都直接启动失败。**
不存在 Consul KV 回退；`CONFIG_SOURCE=file` 仅保留给显式本地测试。

### 6.3 热更新链路（配置中心路径）

```
PutKey / DeleteKey / Rollback ── 在写入事务内 ──> pg_notify('config_changed', ns/env/key/version)
        │  （回滚不会误发；payload 只带定位信息，值由订阅方回查
        │    —— 顺带避开 8000 字节上限，也不把密钥塞进通知）
        ▼
独立 pgx 连接 LISTEN（不占连接池槽位）
  + 进程内扇出（每订阅者 cap 16 的 channel，满了丢事件不阻塞监听协程）
  + 断线重连前先 Fail() 掉全部订阅者（宁可让客户端重连重取快照，
    也不留一条"还连着但永远收不到事件"的死流）
        ▼
WatchKeys server-stream RPC（先订阅再发快照，反过来会漏掉两步之间的变更；30s 心跳）
        ▼
客户端指数退避 1s → 30s 重连
```

**读取路径必须同步改造**（只推不改等于没改 —— 原先所有消费者都在构造期拿走了 `*Bootstrap` 快照）：

- `config.Live` = `atomic.Pointer[Bootstrap]` + 订阅
- go-connect-kit `pgpool.Live` 实现 `models.DBTX` 与 `otelpgx.PoolStats` 的**壳** —— 指标注册在壳上，换池后一直有效，`Queries` 与全部调用点零改动
- go-connect-kit `redisclient.Live` 同理；`pkg/log` 改用 `zap.AtomicLevel`

换池策略：**Ping 通过才换池** → 旧池**延迟 30s 关闭**（立刻 Close 会掐断 in-flight 查询）→ 建池失败记 ERROR 并保留旧池。

**有意不热生效的三段**（变更时打 WARN 明确告知需重启，绝不让人以为改了就生效）：

| 段 | 原因 |
|---|---|
| `server` | 重新绑端口会切断 in-flight 连接 |
| `discovery` | 需摘节点重注册，滚动重启更可控 |
| `observability` | 重建 tracer provider 会丢未导出的 span |

**踩过的坑**：流式 RPC 会被 `http.Server.WriteTimeout`(5s) 在第一个心跳上打断 —— 表面看客户端每 30s 重连一切正常，实则一直在抖。需要 `withoutWriteTimeout` 只对流式路由清写截止时间。

---

## 七、认证、会话与授权边界

### 7.1 当前凭据模型

```text
Web 浏览器 ── httpOnly cookie ─┐
Tauri ─────── session header ───┼─> control-tower gateway
legacy client ─ bearer JWT ─────┘        │
                                         ├─ session 查 Dragonfly / JWT 验签
Casdoor <── code exchange/refresh ───────┤
                                         ├─ Casbin：roles × procedure
                                         └─ 注入 x-md-global-* → backend
```

- Web 与 Tauri 的主路径是 **BFF + 服务端 session**（即 [`docs/TECH.md`](docs/TECH.md) §8 的 Casdoor 有状态 Session 模型）。Casdoor access/refresh token、身份和角色保存在 gateway 侧，客户端只持不透明 session id。
- legacy bearer JWT 兼容轨是迁移残留；按 TECH.md「单一身份真相」红线，绝不允许 JWT 兼容逻辑或双重鉴权路径长期并存，须尽快移除。存量验签包含 issuer、audience、token type、subject、`iat`、`exp` 与 60 秒时钟偏移容忍。
- 删除 session 即时撤权；Dragonfly 不可达时会话鉴权 fail-closed。`/readyz` 必须把 session store 可达性纳入条件。
- cookie 使用 Secure、HttpOnly、SameSite；跨域写请求还受 Origin allowlist、CORS 与 Connect 协议头约束。

### 7.2 信任边界

1. gateway 在匿名判断前无条件删除客户端传入的全部 `x-md-global-*`，完成认证后再注入可信身份。
2. Casbin（存量）只负责 RPC 级角色授权，默认拒绝；策略与路由由 Config Center 下发并 Watch。按 [`docs/TECH.md`](docs/TECH.md) §8，对象级授权定稿为 OpenFGA 关系模型（网关 Check），Casbin 待替换。
3. service 层从可信 header 读取 user/merchant 身份，绝不信任请求体里的 `user_id` 或 `merchant_id`。
4. RBAC 不能替代数据归属校验。每条用户/商家查询仍须在 SQL 或领域层带 owner 条件，防止 IDOR。
5. 业务服务不重复解析 JWT/session，但这不等于「后端无需安全」。只有完成默认拒绝网络策略、移除直连入口和 east-west 身份后，「只信任网关」才是可强制执行的不变式。
6. 服务到服务调用不能冒用前端角色；应使用独立工作负载身份或明确的内部 procedure 策略。当前这部分仍是缺口。

现行设计与配置位置：`../control-tower/docs/design/adr-0002-bff-session.md`、
`../control-tower/docs/design/auth.md`、`../control-tower/routes/{dev,pre}.yaml`。本仓只记录业务所依赖的不变式，不复制实时策略内容。

---

## 八、前端规则

### 每个 app 的目录约定

见 [`frontend/README.md`](frontend/README.md)「app 内部的四层」（此前抄录的目录树已删）。

### 硬约定

- **版本统一走 pnpm `catalog:`**，各包 `package.json` 只写 `"catalog:"`，禁止写死版本号；内部包用 `workspace:*`
- 别名 `@` → `./src`
- transport 统一构造：

  ```ts
  const transport = createConnectTransport({
    baseUrl: env.VITE_GATEWAY_URL ?? "http://localhost:8080",
    interceptors: [authInterceptor, loggerInterceptor, errorInterceptor],
  })
  ```

- 拦截器与统一错误模型收敛在 `@ecommerce/api`：`toAppError(e) → { code, codeName, reason, message, metadata, raw }`
  - **message 保证非空** —— 空 message 会让 connect-web 整个错误体退化成"未知错误"
  - 区分 `AUTH_REASONS`（退登）与 `PERMISSION_REASONS`（仅提示，不退登）—— 无差别退登会把"无权限"误判成"未登录"
- **生成的 proto 类型不直接进 store**，`api/` 层做 RPC DTO → 领域模型映射
- **MUI 陷阱**：`sx` 的 spacing 数值会 ×8，要用字符串 token（见 [`context/project/ecommerce/consumer/experience/mui-spacing-tokens-8x.md`](context/project/ecommerce/consumer/experience/mui-spacing-tokens-8x.md)）
- 埋点用**手写 Connect unary JSON 线格式**而不是生成的 connect-web 客户端 —— `navigator.sendBeacon` 不允许设自定义头（`Connect-Protocol-Version`），而页面关闭时那一次上报带着最完整的停留时长，只有 beacon 送得出去

### 命令

```bash
pnpm dev            # vp run consumer#dev
pnpm ready          # vp fmt && vp lint && vp run test -r && vp run build -r
```

---

## 九、通用规则与限制（全部是指针，本章不复述）

此前本章抄录过 AGENTS.md 硬规则（且漂移到只剩五条、缺了「不可逆动作授权」这条安全关键规则）、
三层知识库判定、experience 四段式、Git 规范、事实表判据——2026-08-13 全部删除，以下真相源直读：

| 主题 | 真相源 |
|---|---|
| 硬规则（7 条）+ E3 执行策略 + 验收锚点 | [`AGENTS.md`](AGENTS.md) |
| 三层知识库判定 + experience 四段式 | [`AGENTS.md`](AGENTS.md) §知识索引 + [`context/harness-framework/self-refinement.md`](context/harness-framework/self-refinement.md) |
| Git 规范（Conventional Commits 十一类 type、vite-plus 钩子、直接提 main、分组提交） | [`context/team/git-commit.md`](context/team/git-commit.md) |
| 事实表 vs 知识的判据、`depends_on` 与 `depends_on_planned` 的区分 | [`.service-matrix.yaml`](.service-matrix.yaml) 文件头纪律段 |

## 十、设计 ≠ 现实（照抄前必读）

以下是本项目**已知的缺陷或未落地项**。新项目要么补齐，要么明确不做，别不知情地继承。

| 事项 | 现状 |
|---|---|
| **交易闭环** | order 仍有假成功路径，payment 多个 RPC 未实现，inventory 无可用核心 RPC；不能把消费者端称为可上线商城 |
| **终端与领域覆盖** | admin 主要是壳；没有独立物流端、仓储端或 WMS。履约并入 order，但领域动作仍待实现 |
| **服务间调用** | 10 个服务的 `depends_on` 当前全部为空；order→inventory/product/address、payment→order 等只存在于 `depends_on_planned` |
| **领域事件** | NATS、relay 和 search indexer 已退役；Product/Order 事务内 outbox producer、Debezium Outbox Event Router 路由、franz-go consumer 与 Inbox 尚未接线，order/behavior 仍有进程内路径。Kafka 已承载搜索行投影，但这不等于领域事件已经落地 |
| **容量与 HA** | 没有固定数据集与 k6 结果；搜索、Kafka/Connect、PostgreSQL、对象存储和备份路径仍缺完整容量与远端故障注入证据；不能据组件 Ready 或一次低流量观察宣称百万/千万级验收 |
| **安全边界** | gateway 已完成 BFF/JWT/Casbin 与身份头剥离，但业务服务没有统一 workload identity，10 个服务也没有完整默认拒绝 NetworkPolicy；数据级归属校验仍有缺口 |
| **交付** | Helm 与运行实况不一致；业务 ArgoCD Application/ApplicationSet 归属未闭环，自动同步、自愈和回滚不能由 Ready workload 推断 |
| **可观测性告警** | VM/VL/VT/Grafana/vmalert/Alertmanager 在用，但外部通知与 resolved 演练未闭环 |
| **前端质量** | `pnpm ready` 已覆盖 lint/fmt/type/test/build，浏览器与端到端用例仍不足，admin 业务覆盖尤其薄弱 |
| **基础设施边界** | `config/log/otel/registry` 的共享实现已迁入 `go-connect-kit`；10 个服务只保留 protobuf、配置源和部署策略适配层，跨服务修复不再同构回填 |

### 继续补齐的优先顺序

1. 先完成下单、库存、支付、幂等、对账与补偿；正确性以 PostgreSQL 约束和事务为锚点。
2. 收紧直连入口，补默认拒绝 NetworkPolicy、服务工作负载身份和商家/用户数据归属校验。
3. 按 [生产目标与 Kafka 路线](docs/design/platform/production-scale-goal.md) 先完成 Kafka 学习沙箱，再接 Product/Order 事务内 outbox、Debezium Outbox Event Router 与 Inbox consumer；定义 topic、partition key、幂等、retry/DLQ、保留与重放边界。搜索继续走既有 `products.search_catalog` CDC 行投影线，不消费 `ProductChanged`。
4. 以明确数据口径建立容量模型与 k6 基线，再决定 PG 分区、搜索（Elasticsearch）拓扑、Kafka partition/副本和缓存策略。
5. 对齐裸 manifest、Helm 与运行资源后再重建 ArgoCD Application；未对齐前禁止直接开启 selfHeal。
6. 完成备份/PITR、RTO/RPO、外部告警通知及 failure/resolved/依赖故障演练。

---

## 十一、相关文档

文档导航统一看根 [`README.md`](README.md) §文档导航与文件头的分工块，本章不再维护第三份副本。
