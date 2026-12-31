# PalCommerce · Next 游戏商城

/zh、/en 提供统一只读目录，按物品/帕鲁与精确编码合并 Product 发布记录和仓库 library.json。只有发布记录显示原整数积分，不开放购买或兑换；仅资料条目没有假价格。首页由新 unified-catalog API 提供全局分类、搜索、排序和 24 条滚动追加；旧 catalog-api 保留兼容。构建期生成内容哈希 160/320 WebP，未匹配图片保留占位，不运行时转码。数据与回退见 [目录运行手册](../../../docs/design/platform/published-catalog.md)。

## 上一版首页与详情回退参考

上一版首页曾显示森林绿商品搜索，现已不再作为 `/zh`、`/en` 入口。若要对照旧交互，在提交 `87a48336` 查看当时的首页、搜索客户端和以模拟 RPC 运行的回归脚本；不要在新目录上运行这套旧断言。

游戏目录的卡片按商品 UUID 和已发布版本请求详情，在原位展开。原 Ecommerce 商品详情页仍保留独立路由、现有商品查询、规格价格与账户相关信息；「返回商品目录」回到对应语言首页。原商品详情页不展示锁定库存，库存含义及缓存策略留给[详情实践](../../../docs/learning/WEB-201-storefront-workshop.md)验证。

## 本地查看

从独立工作树的 `frontend/` 运行，建议使用稳定 Node 22（本次使用 22.23.5）。确认端口 3004 空闲，保留 3000 上的参考站点。

```bash
pnpm --filter @ecommerce/consumer-next dev --hostname 127.0.0.1
```

开发预览需要指向真实隔离 Product 的 CONSUMER_NEXT_GATEWAY_URL。验证时用[隔离验收命令](../../../docs/design/platform/published-catalog.md#隔离验收)自动启动一次性 Product 和 Next，不要另启开发实例。保留旧的静态导出脚本只作历史资料，不用它更新在售目录。

生产式预览使用 `pnpm --filter @ecommerce/consumer-next build`，依照 [Dockerfile](Dockerfile) 将 `.next/static` 和 `public` 放入 standalone 对应应用目录后再运行生成的服务端入口。不要在同一应用目录同时执行 dev 和 build。回退时停止本分支的预览，切回原工作树；不要重置原工作区或删除未提交的学习材料。


## R01 验证

- `pnpm test`：精确分组编码去重、独立 listing ID、歧义/漂移、分类、BigInt 排序。
- `pnpm verify:catalog-icons`：实际生成图像 SHA、尺寸与清洁构建一致性。
- `pnpm build`：生成图像与正式 standalone。使用私有本地联调 Go Product 或已授权的只读生产快照，按运行手册执行 `verify:storefront`；不连接真实生产数据库。
