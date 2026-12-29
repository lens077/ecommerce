"use client";

import { useQuery } from "@connectrpc/connect-query";
import { useEffect } from "react";
import { ViewTransition } from "react";
import { ProductService } from "@/gen/api/product/v1/product_pb";
import { formatMoney } from "@/lib/money";
import { PRODUCT_QUERY_STALE_TIME_MS } from "@/lib/product-query";

type Language = "zh" | "en";

const COPY = {
  zh: {
    eyebrow: "商品详情",
    price: "价格",
    sku: "商品规格",
    loading: "正在加载商品…",
    missing: "暂时没有商品详情。",
    error: "商品详情暂不可用，请稍后重试。",
  },
  en: {
    eyebrow: "Product details",
    price: "Price",
    sku: "Product option",
    loading: "Loading product…",
    missing: "Product details are currently unavailable.",
    error: "Product details are temporarily unavailable. Please try again later.",
  },
} satisfies Record<Language, Record<string, string>>;

export function ProductDetail({ lang, spuCode }: { lang: Language; spuCode: string }) {
  const query = useQuery(
    ProductService.method.getProductDetail,
    { spuCode },
    {
      staleTime: PRODUCT_QUERY_STALE_TIME_MS,
    },
  );
  const copy = COPY[lang];

  useEffect(() => {
    document.documentElement.dataset.consumerNextHydrated = "true";
    return () => {
      delete document.documentElement.dataset.consumerNextHydrated;
    };
  }, []);

  if (query.isPending) {
    return <p className="status">{copy.loading}</p>;
  }

  if (query.error) {
    return (
      <p className="status statusError" role="alert">
        {copy.error}
      </p>
    );
  }

  const product = query.data.productDetail;
  if (!product) {
    return (
      <p className="status statusError" role="alert">
        {copy.missing}
      </p>
    );
  }

  return (
    <main className="shell" data-rpc-state="success" data-spu-code={product.spuCode}>
      <header className="hero">
        <p className="eyebrow">{copy.eyebrow}</p>
        <h1>{product.spuName}</h1>
        <p className="code">{product.spuCode}</p>
      </header>

      <section className="skuGrid" aria-label={copy.sku}>
        {product.skus.map((sku) => (
          <ViewTransition key={sku.skuCode}>
            <article className="skuCard">
              <p className="skuLabel">{copy.sku}</p>
              <h2>{sku.skuName}</h2>
              <dl>
                <div>
                  <dt>{copy.price}</dt>
                  <dd>{formatMoney(sku.price)}</dd>
                </div>
              </dl>
            </article>
          </ViewTransition>
        ))}
      </section>
    </main>
  );
}
