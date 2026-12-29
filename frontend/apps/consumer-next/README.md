# 灯市 Next 公开首页

这是 PalCommerce 视觉迁移的前端练习。入口为 `/zh` 和 `/en`，使用[森林绿首页主题](../../../DESIGN.md)。[首页](app/[lang]/page.tsx)保留语言、站点头尾和元数据；[浏览组件](src/home/StorefrontCatalog.tsx)负责关键词建议、搜索、结果排序和本页最近搜索，未持久化搜索历史。独立目录接口的设计和后端代码由用户主写，见[逐步实践手册](../../../docs/learning/WEB-201-storefront-workshop.md)。

搜索只经[既有客户端](src/home/search-client.ts)和同源 [Next 代理](app/api/[...path]/route.ts)访问 Ecommerce。首次打开不发空查询。建议词来自界面文案，不是服务端分类。商品只来自本次返回，价格以现有人民币参考起价展示，不用于结算。没有接入游戏积分、身份、订单或发货。未设置 `CONSUMER_NEXT_GATEWAY_URL` 时，默认开发网关需先能在本机解析。只使用获准的开发环境；不要为排查 502 切换到生产。

详情页也使用森林绿主题，保留现有商品查询、规格价格与账户相关信息。目录卡片沿原商品路由进入详情，点击「返回商品目录」回到对应语言首页。详情页不展示锁定库存，库存含义及缓存策略留给[详情实践](../../../docs/learning/WEB-201-storefront-workshop.md)验证。

## 本地查看

从独立工作树的 `frontend/` 运行，建议使用稳定 Node 22（本次使用 22.23.5）。确认端口 3004 空闲，保留 3000 上的参考站点。

```bash
pnpm --filter @ecommerce/consumer-next dev --hostname 127.0.0.1
```

另一个终端在同一 `frontend/` 运行以下命令。浏览器检查要求本机已有 Chromium，使用临时上下文拦截 API，只断言前端，不证明真实服务可用。

```bash
pnpm exec tsc --noEmit -p apps/consumer-next/tsconfig.json
node apps/consumer-next/scripts/verify-storefront.mjs
```

生产式预览使用 `pnpm --filter @ecommerce/consumer-next build`，依照 [Dockerfile](Dockerfile) 将 `.next/static` 和 `public` 放入 standalone 对应应用目录后再运行生成的服务端入口。不要在同一应用目录同时执行 dev 和 build。回退时停止本分支的预览，切回原工作树；不要重置原工作区或删除未提交的学习材料。
