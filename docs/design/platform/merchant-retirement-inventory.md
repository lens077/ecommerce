# 多商家退役清单（用户审查稿）

调查与文档修订：2026-12-30。基线 `0a0190a6`、独立分支 `feat/ecommerce-self-operated-b2c`。这份附录是首批修改前的基线清单，不是现存文件计数。首批候选已撤下前端独立应用、后台商家路由和桌面配置；本次保留后端服务/API/部署配置、历史数据库迁移及已发布制品。不删除数据库行或集群资源。目标与决策见 [自营迁移入口](self-operated-b2c.md)。本清单是范围审查证据，不是第二份工程状态源。

## 1. 第一批：独立第三方商家功能（前端已退役，后端待审）

| 范围 | 真实文件数 | 处理 |
|---|---:|---|
| `backend/services/merchant/` | 73 | 退役商家微服务（API 实现、入驻审核/激活、schema、容器、配置、测试、生成器）；不是立即删库，先确认运行调用/数据留存与回退 |
| `backend/api/merchant/` | 5 | 退役 7 个 RPC（GetMerchantAgreement、CreateMerchant、SubmitApplication、ApproveApplication、RejectApplication、GetApplication、ActivateMerchant）及 protobuf/Connect/OpenAPI/TS 生成物；先移除调用方与路由 |
| `frontend/apps/merchant/` | 27 | 已退役独立商家 Web（入驻、后台样板、登录、设置、订单/报表） |
| `helm/charts/merchant/` | 5 | 退役 Chart；同步 umbrella 子 chart 引用、VPA、网络策略；部署以前备份及审核，不直接执行 uninstall |
| `backend/constants/merchant.go` | 1 | 确认引用消失才删除商家专有常量 |
| `frontend/apps/admin/src/routes/merchants/index.tsx` | 1 | 已退役第三方商家管理入口；保留平台管理端与其他路由 |
| `frontend/apps/desktop/src-tauri/tauri.merchant.conf.json` | 1 | 已退役商家专属 Tauri 配置与构建脚本；保留 consumer Tauri |

直接目录候选 110 个文件（73+5+27+5）；额外三个独立文件，共 113 个。包含第三方 vendored proto、生成物、测试、部署清单等，因此**不是 113 个独立业务实现**，也不等于要马上物理删除 113 个文件。具体路径附录 A。

## 后端退役：跨仓依赖和发布顺序

Ecommerce 锁定的 Control Tower v0.4.2 内嵌 dev/pre 路由均包含 merchant 包，指向现有 30007 服务。仓内的 `TestGatewayWiringMatchesMatrix` 双向比对外仓模板及服务矩阵；删除矩阵的 merchant 后未变更版本的网关路由会指向不存在的服务，必须保留门禁，不补假 external 条目、不降级为单向校验。

后续顺序（每个阶段另审，仓库合并不是上线）：

1. 只读核查当前网关版本、实际 Config Center 路由和客户端消费；另建 Control Tower PR 精确去除 Ecommerce 专属 merchant 路由及该路由专用规则，保留其他项目和通用权限。隔离验证路由移除、其他路由/权限无变化、旧版本回退。
2. 合入并取得可追溯的依赖版本；Ecommerce 紧邻独立 PR 升级依赖，撤下后端 merchant/API/常量、OpenAPI 注册及同源构建/部署清单，验证双向 structcheck 与 pre/prod Helm/裸清单一致性。保管旧镜像与旧迁移版本；从 Git 基线可追溯原 merchant schema。
3. 独立批准后再处理实际路由配置、运行服务与 GitOps prune，先停流再退役运行对象。现有数据库/schema、缓存、配置和交易历史不是代码 PR 的清理对象，需备份、保留期限和独立裁决。
4. 目录阶段先验证数据兼容及差异。不要为了快速展示商品而先改 Cart/Inventory/Order/Payment 或造假商家 ID。

## 2. 通用业务中的多商家耦合（须替换，不能整目录删）

| 当前对象 | 要去掉的语义 | 必须保留及核验 |
|---|---|---|
| Product `backend/api/product/v1/product.proto`、`services/product/internal/{biz,service,data}` | SKU `merchant_id` 必填；`products.spus/skus/sale_detail/search_catalog` 的商家字段与索引/投影 | 统一商品模型、价格/分类、商品/销售项身份、历史数据、搜索触发器；不伪造平台商家ID；用新迁移演进，不改写已应用旧文件 |
| Cart `backend/api/cart/v1/cart.proto`、`services/cart/internal/{biz,data,service}` | `merchant_id`、`merchant_ids`、店铺名、商家三元组、`UNIQUE(user_id,merchant_id,sku_id)` 和分组 | 自营购物车按用户和实际销售项唯一；用户授权、访客合并、并发加减、数量及金额正确性；迁移前检查重复项 |
| Inventory `backend/api/inventory/v1/inventory.proto`、`services/inventory/internal/{biz,service,data}` | `merchant_id` 请求和 `inventory.stock/change_log` 数据隔离字段 | 仓库/交付节点仍可能多个；保留预占、释放、库存流水、原子扣减、权限；区分库存语义与游戏目录，避免假装有实际库存 |
| Order `services/order/internal/biz/domain/entity.go`、`application/order.go`、`data` | `ErrMerchantMismatch`、`GetOrdersByMerchantID`、商家查询/发货、以商户拆单、`orders.order_main/order_item/order_log` 商家字段 | 下单主体、订单快照、状态机、实付金额、订单行、实际履约分组和操作审计；不机械合并所有 order_group/outbox，也不删旧历史订单 |
| Search `backend/pkg/searchindex/{searchindex,client}.go`、`product` CDC 投影 | `MerchantID` JSON、ES mapping `merchant_id`、商家过滤/投影 | PostgreSQL → Debezium → Kafka → Elasticsearch 搜索链路；根据真实调用方评估字段兼容迁移和索引版本/别名切换，不重建或删除现网 ES 未获授权 |
| Consumer `MerchantCartGroup.tsx`、`store/cart.ts`、`hooks/useCart.ts`、`routes/cart/index.tsx`、`components/checkout/CheckoutPage.tsx`、`routes/product/$spuCode.tsx` | 商家分组、商家全选、店名与商家 ID 在购物车/商品详情/结算多处传递 | 保留全选/单选、购物车增删、总价、数量、详情、权限、错误反馈；更新测试和生成 TS，不移除断言躲过失败 |
| Admin `AdminSidebar.tsx`、`routes/{index,orders,products,reports}/index.tsx`、`locales/{en,zh-CN}/admin.json`、`routeTree.gen.ts`、a11y tests | 第三方商家数量、审核卡、商家列、虚假商家演示数据、入驻菜单 | 自营人员的商品/订单/消费者/审计功能；不用虚构数据替代旧商家；重新生成路由及真实功能验证 |
| 共享身份/网关 `backend/pkg/identity/identity.go`、跨端 UI `BffAuthProvider.tsx`、`copilot/src/types.ts` | 只为本项目商家角色存在的入口/识别 | Casdoor、OpenFGA、control-tower 共享组件；可能服务其他产品，不删除整个角色/通用认证；必须确认独立权限作用域 |

## 3. 第三批：部署、工具、外仓及数据生命周期（需单独检查）

- `.service-matrix.yaml` merchant 发现、routing、前端 app 端口；当前是事实表，退役生效后才同步删项。`backend/compose.yaml`、`application-vpa.yml`、`helm/{Chart.yaml,values.yaml,values-prod.yaml,files/zero-trust.yaml}`、服务 deploy/helm parity、`backend/tools/config-{guard,seed}/`、`backend/structcheck/vpa_test.go`、CI 镜像矩阵/脚本、.lint-baseline 等要同步，不能凭文件名删公共策略。
- `frontend/package.json` 的 merchant dev/build、`frontend/apps/desktop/package.json`/README、pnpm lock、workspace、生成路由/类型和 CI 过滤。共享 9+ packages 不整体删除，仅实际 merchant 专用接口/文案/枚举，生成物由源生成。
- `control-tower/routes/dev.yaml`、`routes/pre.yaml` 实际存在匹配 merchant 路由；生产当前配置由 Config Center / 实际路由权威，需只读核实是否有其他调用，且不得修改共享 gateway 的 Pal 或其他项目配置。商家角色、政策、RBAC、观察告警、引用该服务的 Secret、Config Center key、Argo、registry/CI artifact 都列为待核实，不凭源码出现值声称线上已退役。
- 数据库中 `merchants.merchant_application/merchant/agreement` 为独立 schema，先只读行数、归属/引用、合同或个人信息留存需求；若确认为 Mock 且无业务依赖，备份及复核后单独删除。**不要直接改 `00001` 等已应用 migration**。旧产品、cart、inventory、order 及 sales 数据字段需新迁移逐步兼容；读流量迁移（expand-contract）、保存映射、验证失败回退、不破坏数据归属/支付账务。真实 Pal 源数据库只读不改，其他项目同样不碰。
- `docs/design/merchant/*`、`docs/MERCHANT_AGREEMENT.md` 与学习手册条目 `docs/learning/markdown/05-merchant.md` 已退役，可从基线提交查看；本轮不改写已应用的历史数据库迁移。源码中的 `merchant_id` 不是一律可删：必须区分卖方/付款商户号（支付提供商真实语义）、权限、第三方 SDK 和历史快照。

## 4. 完整性与验收条件

1. 纯商家入口和 API 不再开放，通用消费者/管理员鉴权与流量无回归，其他产品的角色、路由不受影响。
2. 先新的只读 Product 数据契约、真实目录对账与 UI 通过，后逐层删除旧商家耦合；观测到迁移都无消费者方依赖再清理旧字段/服务。原始资料库记录不当做可交易商品、商家或库存。
3. 本地先 `scripts/verify-context.sh`，后实际按范围运行 backend structcheck/go tests、proto/sqcl 生成一致性、frontend tests/build/Playwright、kyaml/deploy parity；验证真实线上数据与浏览还需后续安全部署；不能通过降级门禁换绿。
4. 所有后续新增代码、删除/替换文件、proto 字段、DDL、新旧数据的每项影响和实际测试，明确记为 AI 执行，独立 diff 与审批（删除范围、表记录、路由、Config Center/Argo 操作）。用户保有核心交易学习任务。

## 5. 源码依据（静态检索）

附录由 `git ls-files` 与 `git grep -Il` 在基线生成后按路径分类；只读，不包括真实凭据文本。强匹配是审查范围，不等价所有文件都应该修改或删除。不同分类内可重叠，不能把计数相加当删除文件总数。外仓只核对上述 routes/dev.yaml、pre.yaml，尚未完成全依赖图和运行回读。

### A · 纯商家路径基线（113 个，29 个已退役）

未标「已退役」的路径保留在本次提交中，不代表已批准删库或卸载。

- `backend/api/merchant/v1/merchant.openapi.json`
- `backend/api/merchant/v1/merchant.pb.go`
- `backend/api/merchant/v1/merchant.proto`
- `backend/api/merchant/v1/merchant_pb.ts`
- `backend/api/merchant/v1/merchantv1connect/merchant.connect.go`
- `backend/constants/merchant.go`
- `backend/services/merchant/.stignore`
- `backend/services/merchant/Dockerfile`
- `backend/services/merchant/Makefile`
- `backend/services/merchant/buf.gen.ts.yaml`
- `backend/services/merchant/buf.gen.yaml`
- `backend/services/merchant/buf.lock`
- `backend/services/merchant/buf.yaml`
- `backend/services/merchant/cmd/server/main.go`
- `backend/services/merchant/cmd/server/main_test.go`
- `backend/services/merchant/compose.yaml`
- `backend/services/merchant/configs/bootstrap.schema.json`
- `backend/services/merchant/configs/config.yaml.example`
- `backend/services/merchant/configs/source.yaml.example`
- `backend/services/merchant/deploy/base/deployment.yaml`
- `backend/services/merchant/deploy/base/kustomization.yaml`
- `backend/services/merchant/deploy/base/service.yaml`
- `backend/services/merchant/deploy/overlays/prod/deployment.patch.json`
- `backend/services/merchant/deploy/overlays/prod/kustomization.yaml`
- `backend/services/merchant/infrastructure/consul/compose.yaml`
- `backend/services/merchant/infrastructure/postgres/compose.yaml`
- `backend/services/merchant/infrastructure/redis/compose.yaml`
- `backend/services/merchant/infrastructure/redis/redis.conf`
- `backend/services/merchant/internal/biz/biz.go`
- `backend/services/merchant/internal/biz/merchant.go`
- `backend/services/merchant/internal/conf/v1/conf.pb.go`
- `backend/services/merchant/internal/conf/v1/conf.proto`
- `backend/services/merchant/internal/data/data.go`
- `backend/services/merchant/internal/data/merchant.go`
- `backend/services/merchant/internal/data/migrations/00001_merchant.sql`
- `backend/services/merchant/internal/data/models/db.go`
- `backend/services/merchant/internal/data/models/merchant.sql.go`
- `backend/services/merchant/internal/data/models/models.go`
- `backend/services/merchant/internal/data/models/querier.go`
- `backend/services/merchant/internal/data/queries/merchant.sql`
- `backend/services/merchant/internal/pkg/config/config.go`
- `backend/services/merchant/internal/pkg/config/config_test.go`
- `backend/services/merchant/internal/pkg/log/log.go`
- `backend/services/merchant/internal/pkg/log/log_test.go`
- `backend/services/merchant/internal/pkg/otel/otel.go`
- `backend/services/merchant/internal/pkg/otel/otel_test.go`
- `backend/services/merchant/internal/pkg/registry/consul.go`
- `backend/services/merchant/internal/pkg/registry/registry_test.go`
- `backend/services/merchant/internal/server/health.go`
- `backend/services/merchant/internal/server/logging.go`
- `backend/services/merchant/internal/server/middleware.go`
- `backend/services/merchant/internal/server/server.go`
- `backend/services/merchant/internal/service/merchant_service.go`
- `backend/services/merchant/internal/service/merchant_service_test.go`
- `backend/services/merchant/internal/service/service.go`
- `backend/services/merchant/internal/tests/http-client.env.json`
- `backend/services/merchant/internal/tests/req.http`
- `backend/services/merchant/pg_ca_pem.crt`
- `backend/services/merchant/sqlc.yaml`
- `backend/services/merchant/third_party/errors/errors.proto`
- `backend/services/merchant/third_party/google/api/annotations.proto`
- `backend/services/merchant/third_party/google/api/client.proto`
- `backend/services/merchant/third_party/google/api/field_behavior.proto`
- `backend/services/merchant/third_party/google/api/http.proto`
- `backend/services/merchant/third_party/google/api/httpbody.proto`
- `backend/services/merchant/third_party/google/protobuf/any.proto`
- `backend/services/merchant/third_party/google/protobuf/api.proto`
- `backend/services/merchant/third_party/google/protobuf/compiler/plugin.proto`
- `backend/services/merchant/third_party/google/protobuf/descriptor.proto`
- `backend/services/merchant/third_party/google/protobuf/duration.proto`
- `backend/services/merchant/third_party/google/protobuf/empty.proto`
- `backend/services/merchant/third_party/google/protobuf/field_mask.proto`
- `backend/services/merchant/third_party/google/protobuf/source_context.proto`
- `backend/services/merchant/third_party/google/protobuf/struct.proto`
- `backend/services/merchant/third_party/google/protobuf/timestamp.proto`
- `backend/services/merchant/third_party/google/protobuf/type.proto`
- `backend/services/merchant/third_party/google/protobuf/wrappers.proto`
- `backend/services/merchant/third_party/validate/validate.proto`
- `backend/services/merchant/third_party/validate/validate_pb.ts`
- `frontend/apps/admin/src/routes/merchants/index.tsx`（已退役）
- `frontend/apps/desktop/src-tauri/tauri.merchant.conf.json`（已退役）
- `frontend/apps/merchant/.env.dev`（已退役）
- `frontend/apps/merchant/.env.production`（已退役）
- `frontend/apps/merchant/index.html`（已退役）
- `frontend/apps/merchant/package.json`（已退役）
- `frontend/apps/merchant/src/a11y/pages.a11y.test.tsx`（已退役）
- `frontend/apps/merchant/src/bootstrap.tsx`（已退役）
- `frontend/apps/merchant/src/components/ECharts.tsx`（已退役）
- `frontend/apps/merchant/src/components/LazyECharts.tsx`（已退役）
- `frontend/apps/merchant/src/components/MerchantHeader.tsx`（已退役）
- `frontend/apps/merchant/src/components/MerchantSidebar.tsx`（已退役）
- `frontend/apps/merchant/src/copilot/CopilotActions.tsx`（已退役）
- `frontend/apps/merchant/src/copilot/actions.ts`（已退役）
- `frontend/apps/merchant/src/locales/en/merchant.json`（已退役）
- `frontend/apps/merchant/src/locales/zh-CN/merchant.json`（已退役）
- `frontend/apps/merchant/src/main.tsx`（已退役）
- `frontend/apps/merchant/src/routeTree.gen.ts`（已退役）
- `frontend/apps/merchant/src/routes/__root.tsx`（已退役）
- `frontend/apps/merchant/src/routes/index.tsx`（已退役）
- `frontend/apps/merchant/src/routes/orders/index.tsx`（已退役）
- `frontend/apps/merchant/src/routes/products/index.tsx`（已退役）
- `frontend/apps/merchant/src/routes/reports/index.tsx`（已退役）
- `frontend/apps/merchant/src/routes/settings/index.tsx`（已退役）
- `frontend/apps/merchant/src/styles/theme.ts`（已退役）
- `frontend/apps/merchant/src/styles/tokens.ts`（已退役）
- `frontend/apps/merchant/src/types/i18next.d.ts`（已退役）
- `frontend/apps/merchant/tsconfig.json`（已退役）
- `frontend/apps/merchant/vite.config.ts`（已退役）
- `helm/charts/merchant/Chart.yaml`
- `helm/charts/merchant/templates/deployment.yaml`
- `helm/charts/merchant/templates/service.yaml`
- `helm/charts/merchant/templates/vpa.yaml`
- `helm/charts/merchant/values.yaml`

### B · 跨公共域商家字段强匹配（77 个）

- `backend/api/cart/v1/cart.openapi.json`
- `backend/api/cart/v1/cart.pb.go`
- `backend/api/cart/v1/cart.proto`
- `backend/api/cart/v1/cart_pb.ts`
- `backend/api/cart/v1/cartv1connect/cart.connect.go`
- `backend/api/inventory/v1/inventory.openapi.json`
- `backend/api/inventory/v1/inventory.pb.go`
- `backend/api/inventory/v1/inventory.proto`
- `backend/api/inventory/v1/inventory_pb.ts`
- `backend/api/product/v1/product.openapi.json`
- `backend/api/product/v1/product.pb.go`
- `backend/api/product/v1/product.proto`
- `backend/api/product/v1/product_pb.ts`
- `backend/api/validation_test.go`
- `backend/services/address/internal/tests/http-client.env.json`
- `backend/services/behavior/internal/tests/http-client.env.json`
- `backend/services/cart/internal/biz/cart.go`
- `backend/services/cart/internal/data/cart.go`
- `backend/services/cart/internal/data/migrations/00001_cart.sql`
- `backend/services/cart/internal/data/migrations/README.md`
- `backend/services/cart/internal/data/models/cart.sql.go`
- `backend/services/cart/internal/data/models/models.go`
- `backend/services/cart/internal/data/models/querier.go`
- `backend/services/cart/internal/data/queries/cart.sql`
- `backend/services/cart/internal/data/seeds/00001_cart_examples.sql`
- `backend/services/cart/internal/service/cart.go`
- `backend/services/cart/internal/tests/http-client.env.json`
- `backend/services/cart/internal/tests/req.http`
- `backend/services/inventory/internal/biz/inventory.go`
- `backend/services/inventory/internal/data/inventory.go`
- `backend/services/inventory/internal/data/migrations/00001_inventory.sql`
- `backend/services/inventory/internal/data/models/models.go`
- `backend/services/inventory/internal/data/models/querier.go`
- `backend/services/inventory/internal/data/models/query.sql.go`
- `backend/services/inventory/internal/data/queries/query.sql`
- `backend/services/inventory/internal/service/inventory.go`
- `backend/services/inventory/internal/service/inventory_test.go`
- `backend/services/inventory/internal/tests/http-client.env.json`
- `backend/services/inventory/internal/tests/req.http`
- `backend/services/order/internal/biz/application/order.go`
- `backend/services/order/internal/biz/domain/entity.go`
- `backend/services/order/internal/data/migrations/00001_order.sql`
- `backend/services/order/internal/data/models/models.go`
- `backend/services/order/internal/data/models/querier.go`
- `backend/services/order/internal/data/models/query.sql.go`
- `backend/services/order/internal/data/order.go`
- `backend/services/order/internal/data/seeds/00001_orders_examples.sql`
- `backend/services/order/internal/tests/http-client.env.json`
- `backend/services/payment/internal/tests/http-client.env.json`
- `backend/services/product/internal/biz/product.go`
- `backend/services/product/internal/data/migrations/00001_spus.sql`
- `backend/services/product/internal/data/migrations/00002_skus.sql`
- `backend/services/product/internal/data/migrations/00003_sale_detail.sql`
- `backend/services/product/internal/data/migrations/00005_search_catalog.sql`
- `backend/services/product/internal/data/models/models.go`
- `backend/services/product/internal/data/seeds/00001_spus.sql`
- `backend/services/product/internal/data/seeds/00002_skus.sql`
- `backend/services/product/internal/data/seeds/00003_sale_detail.sql`
- `backend/services/product/internal/service/product.go`
- `backend/services/product/internal/tests/http-client.env.json`
- `backend/services/search/internal/tests/http-client.env.json`
- `backend/services/user/internal/tests/http-client.env.json`
- `frontend/apps/consumer-next/scripts/mock-gateway.mjs`
- `frontend/apps/consumer-next/src/gen/api/product/v1/product_pb.ts`
- `frontend/apps/consumer/e2e/hotspots.smoke.mjs`
- `frontend/apps/consumer/src/a11y/pages.a11y.test.tsx`
- `frontend/apps/consumer/src/components/cart/MerchantCartGroup.tsx`
- `frontend/apps/consumer/src/components/checkout/CheckoutPage.tsx`
- `frontend/apps/consumer/src/gen/api/cart/v1/cart_pb.ts`
- `frontend/apps/consumer/src/gen/api/product/v1/product_pb.ts`
- `frontend/apps/consumer/src/hooks/useCart.test.tsx`
- `frontend/apps/consumer/src/hooks/useCart.ts`
- `frontend/apps/consumer/src/routes/cart/index.tsx`
- `frontend/apps/consumer/src/routes/checkout/-checkout.test.tsx`
- `frontend/apps/consumer/src/routes/product/$spuCode.tsx`
- `frontend/apps/consumer/src/store/cart.test.ts`
- `frontend/apps/consumer/src/store/cart.ts`

### C · 部署和工具弱匹配（16 个）

- `.github/workflows/edgeone-pages-consumer-next.yml`
- `.github/workflows/edgeone-pages.yml`
- `.service-matrix.yaml`
- `application-vpa.yml`
- `backend/compose.yaml`
- `backend/structcheck/vpa_test.go`
- `backend/tools/config-guard/main.go`
- `backend/tools/config-seed/main.go`
- `backend/tools/config-seed/main_test.go`
- `frontend/apps/desktop/README.md`
- `frontend/apps/desktop/package.json`
- `frontend/package.json`
- `helm/Chart.yaml`
- `helm/files/zero-trust.yaml`
- `helm/values-prod.yaml`
- `helm/values.yaml`

### D · 共享及 admin 需人工判断（18 个）

- `backend/pkg/identity/identity.go`
- `backend/pkg/identity/identity_test.go`
- `backend/pkg/searchindex/client.go`
- `backend/pkg/searchindex/integration_test.go`
- `backend/pkg/searchindex/searchindex.go`
- `backend/pkg/searchindex/searchindex_test.go`
- `frontend/apps/admin/src/a11y/pages.a11y.test.tsx`
- `frontend/apps/admin/src/components/AdminSidebar.tsx`
- `frontend/apps/admin/src/locales/en/admin.json`
- `frontend/apps/admin/src/locales/zh-CN/admin.json`
- `frontend/apps/admin/src/routeTree.gen.ts`
- `frontend/apps/admin/src/routes/index.tsx`
- `frontend/apps/admin/src/routes/orders/index.tsx`
- `frontend/apps/admin/src/routes/products/index.tsx`
- `frontend/apps/admin/src/routes/reports/index.tsx`
- `frontend/packages/copilot/src/types.ts`
- `frontend/packages/lantern/src/demoProducts.ts`
- `frontend/packages/ui/src/auth/BffAuthProvider.tsx`
