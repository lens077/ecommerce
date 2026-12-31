# WEB-201｜自营积分目录：数据链、归属和运行手册

本变更从商家退役 PR 的 9269f1a6 继续。下面是 **AI 编写**的只读功能，不是用户已写好的业务逻辑，也不代表已经发布。当前进度仍由 [工程任务](../../../plan/TODO.md) 管理。

## 给用户：什么变了

浏览器打开 /zh 或 /en → Next 同源的三种目录操作 → 网关 → Ecommerce 原有 Product 服务 → Ecommerce 自己 PostgreSQL 的已发布版本。**运行时不依赖 Pal，也不读静态店铺 JSON。** Pal 是一次导入的来源；这是截至采集时点的发布快照，不是跨库实时库存。游戏资料库可以继续读 library.json。没有活动版本显示不可用，不把“服务出错”说成“没有商品”。不开放兑换。

| AI 改动 | 用途与不变量 |
|---|---|
| Product 00007 Goose 迁移 + SQLC + biz/data/service | 新增 revision、category、listing、current 四表；用复合外键约束同版分类，保留商品原 UUID；不覆盖旧 SPU/SKU/CNY、推荐或搜索索引。未发布候选不能由请求传任意 ID 读取。先读活动指针，再按同一不可变版本读；跨请求旧版本返回 FailedPrecondition。 |
| product.proto 与派生产物 | ListCatalogCategories、ListCatalogProducts、GetCatalogProduct，支持固定排序、分类/分组、字面子串、24 条默认分页、最多 100 条、精确详情。积分按源最小单位整数保存，大整数到页面保持精确，不伪造售价、商家、库存、成本。 |
| Product 的 [catalogctl](../../../backend/services/product/cmd/catalogctl/) | 只读源导出、离线校验、只读规划、事务导入和发布指针。候选无 UPDATE/DELETE 操作；激活先回读完整公开内容，核对 hash 和数量。相同内容不叠加版本；相同已登记导出 ID 不得指向不同内容。 |
| [Next 页面](../../../frontend/apps/consumer-next/src/home/GameCatalog.tsx) 与语言路由 | 保留帕鲁商城外观和独立资料库；从 API 分页并在卡片展开时按 ID 请求同版详情。请求取消及响应 key 隔离旧结果。503 可重试；切版/冲突刷新后回到首页。无静态 fallback。 |
| Next Helm / 裸 HTTPRoute 配置 | **候选**：/pal-catalog/icons 的前缀及 /pal-catalog/library.json 精确路径到 Next；不开整个 /api 或 /pal-catalog，不改共享网关权限。 |
| [可重复验收](../../../backend/services/product/cmd/catalogctl/main_test.go) | 独立数据库、独立 Product Connect handler、真实 HTTP Next/Chromium。使用合成夹具，不读取用户/订单/发货数据。 |

支付、结算、履约、真实库存、错误治理仍由用户学习实施。目录切片没有把任一旧接口伪装成多商家已全量清理；旧 Mock 未删，原产品详情仍查原表。

## 隔离验收

要求 Go、稳定 Node 22、已安装前端锁定依赖与 Playwright Chromium；独立 PostgreSQL 实例监听**绝对路径的本机 Unix socket**、端口 56432、测试用户 catalogcheck 能创建 DB。不要使用线上连接。每次运行创建全新的随机数据库，仅清理自己本次创建的临时库。测试自动启动使用随机端口的 Product HTTP 和 Next，不依赖公网，不使用静态店铺数据。不要同时在同一工作树跑另一套 Next dev/build。

~~~sh
cd backend
CATALOG_TEST_SOCKET=/absolute/path/to/private-test-socket \
CATALOG_TEST_BROWSER=1 \
CATALOG_TEST_ARTIFACTS=/absolute/path/to/local-screenshots \
go test -count=1 -v ./services/product/cmd/catalogctl
go test -short ./services/product/...
~~~

构造 35 个来源条目，覆盖下架、未开始、过期、失活分类、缺少生效版本各 1；公开 30 条、3 类（28 + 1 + 1）。独立断言 24+4 分页、取不到未发布版、字面 % 不匹配、未知详情、CAS 拒绝、无重复导入、FK 写失败全回滚、更换/恢复版本，积分 9,007,199,254,740,993 不被 JS 舍入。浏览器中文桌面/平板、英文手机覆盖 503 与重试、空结果、搜索、排序、详情、独立资料库及横向溢出。颜色偏好场景不等价于实现新的两套主题。产品 handler + API 是真实代码；测试**没有**覆盖线上网关、真实公开数据库版本、真实主域、全部运行时拦截器或发布。

## 操作手册（发布准备，不是自动部署脚本）

1. 确认权限、磁盘、K3 I/O、Argo、网关和备份恢复演练安全。先核对 Product 实际 Config Center 数据库与迁移 Secret 中的目标库相同（2026-12-31 实测 pre 为 app、prod 为 ecommerce；prod Secret 曾错误地指向 app）。不要把迁移到另一个库误判为生产就绪。 记录 Product/Next 镜像 digest、实际 DB、既有 active revision、路由配置版本和恢复点。不在繁忙唯一主库跑导出；优先只读副本。有任一步失败，就保持旧现场。
2. 从 backend 构建单个命令：`go build -o ./catalogctl ./services/product/cmd/catalogctl`。工具没有内建源账号和生产主机。已核实源连接后用 `psql -X -qAt -v ON_ERROR_STOP=1 -f services/product/cmd/catalogctl/export.sql > batch.json` 导出。来源必须为 Pal 的 catalog 数据库；连接通过既有安全机制提供，不把密码写入命令行、日志或 Git。导出只读事务、固定时点、超时 5 秒；仅指定公开字段，不读钱包、订单、密钥或发货参数。版本指针冲突会拒绝；无价格/窗口不符不作公开条目。单批限 32 MiB。
3. `./catalogctl check < batch.json` 不连接数据库，输出规范化内容 SHA、分类/分组、上下架排除、积分合计和范围。复核源变动与图标授权。历史数量不能充当验收标准。缺图显示占位，不抓取未知外部图片。
4. 先在隔离 Product 数据库执行正式 Goose 迁移和发布演练。通过现有秘密注入设置 CATALOG_TARGET_DSN；每次显式指定 `--database <目标库名>` 并校验 current_database()。已建表后 `catalogctl plan --database <目标库名> < batch.json` 是只读计划。审核后 `catalogctl import --database <目标库名> < batch.json` 只写新候选，不切流；idempotent 重跑返回 changed=false。
5. 确认目标 revision、源/目标指标、回退点；然后 `catalogctl activate --database <目标库名> --revision <候选UUID> --expect <现行UUID或none>`。锁内检查旧指针及回读 SHA 后切换；空服务返回 unavailable。仅允许 Product 运行身份读新表、迁移/导入身份按需写，不为上线向外开放数据库。
6. 上线前为 Control Tower 单独核对且仅开放 product.v1.ProductService 下上述三条**精确读 RPC**，同步服务矩阵；本批未更改认证。用未登录访问新读路径、再验原敏感路径仍拒绝。先兼容发布 Product、确认候选读链，最后发布 Next 与两个静态资源路由。主域、两种语言、真实数据库独有 UUID、分页、详情、PNG/WebP/JSON MIME、5xx、回退皆需公共链路回读。
7. 回退优先 CAS 切回已知旧 revision，并按需恢复旧 Next/Product 镜像与路由。首次发布无上版指针时先恢复原客户端、网关与后端发行物，标明它展示历史资料；不冒充实时目录。新增表保留；迁移 Down 拒绝自动删表。即使数据可删除，也不要把降级代码等同于删除测试库或旧 SPU/SKU。

### 生产旧 SPA 退役与回退

- 仅生产下线旧 `ecommerce-frontend`；pre 保留源、镜像与 Rollout。旧购物车、结算、订单、账户等页面在生产不再提供；不以旧 SPA 或首页伪装这些功能。Next 的中英文目录、详情与静态图标、同源 `/api` 保留，HTTP→HTTPS 301 原资源改由 Next 持有，HTTPS 保留 HSTS。
- 顺序：先部署并通过公网 Next 目录和详情验收，再应用 Next 的两条 HTTPRoute（从其 prod overlay 渲染，仅选 HTTPRoute）；验证两 host 的 HTTPS 路由及 301、`/api`、SVG 图标。最后合并生产 `frontend.enabled=false`（旧裸 prod overlay 空），由 GitOps prune 旧 HTTPS catch-all、Rollout 与 Service。若 Argo 控制器未能同步，正常 apply 不会 prune：只删除确认为旧站的 `ecommerce-frontend` HTTPS HTTPRoute，再将同名旧 Rollout `ecommerce-frontend-deploy` 缩至 0；不删除 Next redirect、Service、PDB 或十个后端。回读旧路由无、旧 Pod 数 0，同时公网各明确路径正常，未支持旧路径返回非成功状态。
- 回退不删旧镜像或源码。按前一已验收 Git 版本恢复旧生产 overlay 与 Helm enabled，先恢复并验证旧 Rollout/Service 就绪，再恢复旧 HTTPS catch-all；Next 的 HTTP redirect 所有权保持唯一。仅在 Next 自身回退时恢复对应 Next 镜像 digest，不把旧 SPA 与 Next 上一镜像混为一谈。渲染门禁 `scripts/verify-deploy-parity.sh` 需验证 pre/prod 同构。
