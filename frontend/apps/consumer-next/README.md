# PalCommerce · Next 游戏商城

`/zh`、`/en` 优先展示[新界面](src/home/GameCatalog.tsx)。商城目录是 [PalCommerce 历史快照的前端投影](public/pal-catalog/store.json)，不是当前上架清单；保留原分组和有效分类顺序。游戏资料库单独读取[原始资料目录](public/pal-catalog/library.json)，保留 2,329 条物品与 744 条帕鲁资料。商品快照中的 `priceCents` 按源页面原值展示为积分，不除以 100。页面离线可浏览，不连游戏服务器、积分账本、身份或支付服务。

从 worktree 根目录运行 `python3 -B frontend/apps/consumer-next/scripts/import-palcommerce-catalog.py /path/to/palcommerce` 可重建本地资料。脚本不执行 SQL，只投影目录表与资料字段，不输出交付载荷。原接口 500 时不要拿资料库条目补齐在售目录。API、数据库和兑换仍由用户主写，见[实践手册](../../../docs/learning/WEB-201-storefront-workshop.md)。

## 上一版首页与详情回退参考

上一版首页曾显示森林绿商品搜索，现已不再作为 `/zh`、`/en` 入口。若要对照旧交互，在提交 `87a48336` 查看当时的首页、搜索客户端和以模拟 RPC 运行的回归脚本；不要在新目录上运行这套旧断言。

游戏目录的卡片在原位展开历史详情，不请求商品 API。原 Ecommerce 商品详情页仍保留独立路由、现有商品查询、规格价格与账户相关信息；「返回商品目录」回到对应语言首页。原商品详情页不展示锁定库存，库存含义及缓存策略留给[详情实践](../../../docs/learning/WEB-201-storefront-workshop.md)验证。

## 本地查看

从独立工作树的 `frontend/` 运行，建议使用稳定 Node 22（本次使用 22.23.5）。确认端口 3004 空闲，保留 3000 上的参考站点。

```bash
pnpm --filter @ecommerce/consumer-next dev --hostname 127.0.0.1
```

另一个终端在同一 `frontend/` 运行以下命令。浏览器检查要求本机已有 Chromium；辨别真实本地静态目录与人为注入的一次 503，检验详情开合、搜索、排序、无匹配、重试和游戏资料库，并禁止页面访问 API 或外部网络。只验证本地前端，不证明生产数据或服务可用。

```bash
pnpm exec tsc --noEmit -p apps/consumer-next/tsconfig.json
pnpm --filter @ecommerce/consumer-next verify:storefront
```

生产式预览使用 `pnpm --filter @ecommerce/consumer-next build`，依照 [Dockerfile](Dockerfile) 将 `.next/static` 和 `public` 放入 standalone 对应应用目录后再运行生成的服务端入口。不要在同一应用目录同时执行 dev 和 build。回退时停止本分支的预览，切回原工作树；不要重置原工作区或删除未提交的学习材料。
