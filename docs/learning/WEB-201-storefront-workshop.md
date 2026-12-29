# WEB-201 实践手册｜从一次空搜索到真实商品目录

你已经有一个能发请求、呈现结果和错误的 Next 首页。下一步由你解释数据链路、设计契约、写测试和后端代码。AI 可以讲解、追问、审查你的差异、协助运行验证和实现你确认的 UI。**不要让 AI 先给出完整接口定义、查询实现或替你作架构裁决。**

只在 `ecommerce-palcommerce-migration` 工作树操作。先看[任务契约](../../plan/README.md)、[WEB-201 方案](../../plan/active/WEB-201/plan.md)和[前端运行说明](../../frontend/apps/consumer-next/README.md)。本文记录学习路径，进度只写[任务中心](../../plan/TODO.md)。下文的现场现象只代表本次迁移调试，复现时请记录自己的结果。

## 第一次练习｜先用 20 分钟解释一条请求

**现象**　PalCommerce 本地页面曾显示 704 件物品，首批加载 48 件。它调用自己的 `shop.v1.shopService/ListProducts`。灯市查询「手机」时曾收到 HTTP 200 和 `{}`，页面显示没有匹配结果。另一次预览返回 502，当时本机无法解析默认网关。三个观察来自不同的数据源或运行条件。不要导入 PalCommerce 账号、订单、服务凭据或积分来填空。

1. **先预测**。不用查资料，写下「网络不通」「没有匹配」「商品未被索引」在浏览器里可能有什么区别。想不出来的地方画问号。
2. **确认页面**。打开实际运行的 Next `/zh`，不要把 `3000/index.html` 当成 Next。按 F12 打开 Network → Fetch/XHR，清空记录。点击「台灯」，再手输一个词搜索。若没启动，先按[应用说明](../../frontend/apps/consumer-next/README.md)运行。只用获准的开发网关。
3. **记录事实**。找到 `/api/search.v1.SearchService/Search`，只记方法、路径、请求中 `name`、响应码、是否有 `products`、条数和页面反馈。不要复制 Cookie、认证头或整份 HAR。用下表做个人笔记。

| 操作 | 请求发出了吗 | name | HTTP | products 字段及条数 | 界面 | 还不能证明什么 |
|---|---|---|---|---|---|---|
| 首次打开首页 | | | | | | |
| 输入关键词 | | | | | | |
| 清空或返回浏览 | | | | | | |

4. **沿调用链读代码**。在 [StorefrontCatalog.tsx](../../frontend/apps/consumer-next/src/home/StorefrontCatalog.tsx) 找 `search`、`reset` 和 `result.phase`。再看 [search-client.ts](../../frontend/apps/consumer-next/src/home/search-client.ts) 的 `client.search` 与 `response.products ?? []`，最后看 [Next 代理](../../frontend/apps/consumer-next/app/api/[...path]/route.ts) 的上游选择和错误分支。画出各层的输入、输出和失败位置。
5. **做对照**。请用已获准的开发数据找到一个确实在线、已进入同一索引的 SPU，再用一个确定不存在的词查询。没有可确认的正例就写「数据未验证」。不能用 HTTP 200 推断商品一定存在，也不能据 `{}` 断言整库为空。
6. **验收并停下**。能指出是谁把没有返回的列表投影成空数组、哪个步骤可以产生 502、还缺什么证据才能判断数据是否存在。先把表和你的解释发给 AI，不需要改代码。

给下一位 AI 的提问可以直接用这句：「我在做 WEB-201 第一课。这是我的三行观测。请先检查我的推断，最多给一个定位提示，不要代写接口或后端。」

## 第二课｜定位空关键词在哪一层被拦住

**卡点**　首页没有全量商品网格。现有 UI 只发送非空关键词，当前对外请求也要求 `name` 长度为 1–128。内部索引客户端有空词分支。内部能力并不能证明公开接口允许调用。

1. 从 [Search Proto](../../backend/api/search/v1/search.proto) 找到请求字段、校验注解和返回列表。用自己的话解释 `index` 为什么不能让浏览器决定。
2. 依次看 [service](../../backend/services/search/internal/service/search.go)、[biz](../../backend/services/search/internal/biz/search.go)、[data](../../backend/services/search/internal/data/search.go)、[catalog](../../backend/services/search/internal/data/catalog.go)、[索引客户端](../../backend/pkg/searchindex/client.go)。标记关键词在哪里被校验、传递、拼入查询。对照[搜索设计](../design/search/search.md)区分目标和实现。
3. 先写一张输入表，覆盖未传、空字符串、纯空格、一个字符、128 个字符和 129 个字符。分别写下当前表现以及你期望搜索和目录浏览各自如何表现。
4. 参照[现有验证测试](../../backend/api/validation_test.go)，你亲手补一条能说明边界的最小测试。先在 `backend/` 执行 `go test -count=1 ./api ./api/search/v1`。若显示没有测试，说明尚未建立新断言。若报缺依赖或编译错误，先解决环境，不能当业务红灯。
5. **验收**。能指出首次拒绝发生在哪一层，并解释为何不要从页面发空格、通配符或随意关键词来假装浏览全部。不要先删校验。

## 第三课｜由你设计独立目录查询

**已定范围**　使用 Ecommerce 自有商品和搜索数据，允许增加独立目录能力。原来的关键词搜索要继续可用。具体接口形状、归属和迁移方式由你裁决。

1. 先写用户问题：未输入关键词时展示哪些商品？下架数据能否出现？搜索结果与商品详情冲突时以谁为准？
2. 对照 [Product Proto](../../backend/api/product/v1/product.proto)、[Search Proto](../../backend/api/search/v1/search.proto) 和[服务矩阵](../../.service-matrix.yaml)。做一张字段表，至少列出 SPU 编码、商品名、主图、价格、币种、类目、可售性。每行写来源、含义、是否可空、过期风险。特别检查 `quantity` 的实际赋值，禁止按字段名断言实时库存。
3. 比较「新增独立目录 RPC」和「扩展既有读接口」的调用者、部署顺序、回滚成本、匿名访问与资源消耗。先说明你的取舍，再让 AI 审查。没有决定前不改 Proto。
4. 阅读 [Proto 规则](../../context/team/proto-design.md)，亲手写契约草案，逐字段解释类型、默认值、范围、缺失行为和旧客户端兼容。为缺图、未知币种、商品下架、服务不可用和空结果分配明确表现。
5. **验收**。你能用一个正常响应和一个失败响应推演页面，不需要 UI 猜测字段含义。状态和审批结论回到任务中心与对应方案，不在本文勾选。

### 工具准备｜在你开始写契约之前

上一次生成尝试找不到 `buf`。使用 macOS 时可按 [Buf 官方安装说明](https://buf.build/docs/cli/installation/)安装；只有你确认要修改本地工具链才执行安装。先检查 `buf --version`、`protoc-gen-go --version`、`protoc-gen-connect-go --version`，再从 `frontend/` 检查 `pnpm exec protoc-gen-es --version`。Buf 路线不要求另装独立 `protoc`。缺工具不影响第一、二课的源码阅读。

你确认契约并写完后，再看 [Go 生成模板](../../backend/buf.gen.yaml)、[Next 模板](../../frontend/apps/consumer-next/buf.gen.yaml) 和 [Next 生成命令](../../frontend/apps/consumer-next/package.json)。只生成目标接口及已登记消费方，核对 Git 差异，禁止手改生成文件。若生成命令未包含新增契约，先说明要调整哪些入口，不盲跑全仓生成。

## 第四课｜分页和类目为什么不能只靠 UI

1. 在 [索引客户端](../../backend/pkg/searchindex/client.go) 找当前默认数量和上限。区分「这次返回的条数」「匹配总数」「还有下一页」和「总数只是下界」。现有前端只能报告本次返回数。
2. 在纸上造 5 条测试数据，让两个商品同价、同更新时间。按每页 2 条排列，模拟翻页前新增和删除一件商品。记录重复、漏项与排序变化。比较偏移量与游标，再提出你接受的一致性和查询成本。
3. 查看[商品迁移目录](../../backend/services/product/internal/data/migrations/)和搜索投影，确认是否存在可直接使用的稳定类目标识、展示名及排序。缺少任一项就记录缺口；六张主题图是搜索词，不是正式类目。不要从名称猜分类，也不要把游戏分类直接当成灯市分类。
4. 你亲手编写分页边界、同值排序、空页、过大请求、过滤后翻页的测试，再实现你批准的读路径。只在隔离环境验证。可先运行 `go test -count=1 ./pkg/searchindex ./services/search/internal/...`，记录哪些测试用了替身，哪些真正访问了隔离索引。
5. **交回 UI 的条件**。你给出经验证的调用入口、字段说明、正常和错误示例，以及翻页终止条件。AI 再接首屏、分类、分页、重试和可访问反馈。真实目录验收至少有已知商品的正例、无匹配反例、第二页和可访问的详情。

## 详情加练｜锁定库存与缓存

详情页沿用现有商品查询，只展示返回的规格与价格。旧界面显示的 `stockLocked` 是锁定量，不能据此判断还能买多少；这次先从顾客界面移除该字段。

1. 对照[规格字段定义](../../backend/api/product/v1/product.proto)与[库存设计](../design/inventory/inventory.md)。用纸笔模拟实物 10 件、其中 3 件已预占，再取消一单。分别写出实物量、可售量、预占量和锁定量，标出尚无法从字段或文档确认的含义。
2. 从[详情路由](../../frontend/apps/consumer-next/app/[lang]/product/[spuCode]/page.tsx)找到 `revalidate` 和数据加载分支。画出三条路径：商品存在、确认不存在、网关超时。对每条写下你希望用户看到什么、搜索引擎看到什么、下一次访问是否可以复用结果。
3. 在隔离环境对同一个 SPU 重复访问，并对比一个不存在的 SPU 和一次上游失败。记录 HTTP 状态、页面文字及是否再次向上游查询。先让 AI 审查你的判断，再由你决定是否改库存契约或缓存策略，并亲手写回归测试。

## 目录加练｜验证旧快照与当前目录的差别

游戏商城预览已使用[离线导入器](../../frontend/apps/consumer-next/scripts/import-palcommerce-catalog.py)投影原目录。源本地 `ListCategories` 和有效的商品列表请求本次均返回 HTTP 500；旧快照的条数不是当前在售条数。全资料库与历史商城分开浏览。不要用快照恢复交易，也不要合并或补回当时决定不展示的商城分类。

1. 在隔离环境用浏览器记录原 `ListCategories`、`ListProducts` 的响应与命中的数据源。只记录分类顺序、公开商品数和匿名响应；不要复制会话或探查真实订单。
2. 对照 `palcommerce/backend/services/shop/internal/data/queries/catalog.sql`，逐条写出商品可见条件：商品状态、类目状态和生效版本。选 1 个上架商品、1 个下架商品和 1 个归档分类，用你的查询验证预期。
3. 设计导入对账，分开统计物品资料、帕鲁资料、有效商城分类和可展示商品；用稳定 ID 比对类目、积分单位、缺图和空结果。等你完成数据契约和查询，AI 再接真实目录 UI。

## 第五课｜完整帕鲁积分商城整合，单独决策

先从参考仓 `palcommerce/shop-web/index.html` 的商品展示和 `palcommerce/backend/api/shop/v1/shop.proto` 的列表契约学习。两个路径都相对于同级项目目录；不复制环境文件、账号、令牌、真实订单或游戏服务器命令。

按顺序各做一次设计练习：先区分物品、伙伴、稀有度与通用商品；再画商城账号、QQ 和游戏角色的归属；然后用人工账本演算签到、积分支出、重复请求和冲正；最后模拟兑换已扣分但发货超时，说明如何确认结果、补偿并对账。分别写出不能发生的错误和验证办法。积分、人民币、支付和游戏履约的关系必须先由你决定。未确认前不接真实渠道，支付按 CORE-065 由你亲自实现。

## 每次学习结束交给 AI 的四项内容

只需写下「我的预测」「实际观察或失败测试」「我亲手做的变化」「仍不理解的一点」。AI 先审查证据，再给最小提示；业务实现和重大选择留给你。后续再出现需要你主写的卡点，在这里补充现象、阅读入口、练习和验收，避免另起一套工程进度表。
