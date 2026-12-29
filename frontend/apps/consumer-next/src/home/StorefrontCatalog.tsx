"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Product } from "@/gen/api/search/v1/search_pb";
import type { Language } from "./copy";
import styles from "./storefront-catalog.module.css";

const suggestions = [
  ["台灯", "Desk lamps"],
  ["耳机", "Headphones"],
  ["背包", "Backpacks"],
  ["咖啡", "Coffee"],
  ["手机", "Phones"],
  ["键盘", "Keyboards"],
];

const paths = [
  "M14 38h36M32 38v16M20 54h24M14 38l9-27h18l9 27M25 39a7 7 0 0 0 14 0M45 39v9",
  "M10 36v-6a22 22 0 0 1 44 0v6M10 32h8a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3h-3a7 7 0 0 1-7-7v-8q0-4 2-6M54 32h-8a3 3 0 0 0-3 3v15a3 3 0 0 0 3 3h3a7 7 0 0 0 7-7v-8q0-4-2-6",
  "M25 15v-3a7 6 0 0 1 14 0v3M13 51V31a19 17 0 0 1 38 0v20q0 5-5 5H18q-5 0-5-5M20 55V41a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v14M25 44h14M28 23h8v5h-8z",
  "M10 25h34v12a15 15 0 0 1-15 15h-4a15 15 0 0 1-15-15zM44 28h5a7 7 0 0 1 0 14h-5M7 56h43M21 18c-7-6 5-7 0-13M33 18c-7-6 5-7 0-13",
  "M22 6h20q6 0 6 6v40q0 6-6 6H22q-6 0-6-6V12q0-6 6-6M27 12h10M29 51h6",
  "M9 16h46q5 0 5 5v22q0 5-5 5H9q-5 0-5-5V21q0-5 5-5M12 24h1m7 0h1m7 0h1m7 0h1m7 0h1m7 0h1M12 32h1m7 0h1m7 0h1m7 0h1m7 0h1m7 0h1M20 40h24",
];

type Result =
  | { phase: "idle" | "loading" | "error"; query: string }
  | { phase: "ready"; query: string; products: Product[] };

function mediaUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    /* Missing or invalid media uses the same fallback. */
  }
  return null;
}

function ProductCard({ product, lang }: { product: Product; lang: Language }) {
  const [failed, setFailed] = useState(false);
  const image = mediaUrl(product.mainMediaUrl);
  const zh = lang === "zh";
  const amount = product.price;
  const price =
    Number.isFinite(amount) && amount >= 0
      ? new Intl.NumberFormat(zh ? "zh-CN" : "en-US", {
          currency: "CNY",
          style: "currency",
        }).format(amount)
      : null;
  return (
    <article className={styles.card}>
      <Link prefetch={false} href={`/${lang}/product/${encodeURIComponent(product.spuCode)}`}>
        <div className={styles.art}>
          {image && !failed ? (
            <img
              src={image}
              alt=""
              height={140}
              width={180}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
            />
          ) : (
            <span>{zh ? "暂无图片" : "No image"}</span>
          )}
        </div>
        <div className={styles.info}>
          <h3>{product.name || product.spuCode}</h3>
          <small>{product.spuCode}</small>
          <div className={styles.bottom}>
            <strong>
              {price ?? (zh ? "价格待确认" : "Check price")}
              {price && <small>{zh ? " 起" : " and up"}</small>}
            </strong>
            <span>{zh ? "查看详情" : "Details"} ↗</span>
          </div>
        </div>
      </Link>
    </article>
  );
}

export function StorefrontCatalog({ lang }: { lang: Language }) {
  const zh = lang === "zh";
  const [value, setValue] = useState("");
  const [sort, setSort] = useState("default");
  const [result, setResult] = useState<Result>({ phase: "idle", query: "" });
  const [recent, setRecent] = useState<string[]>([]);
  const request = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    request.current?.abort();
    setValue("");
    setResult({ phase: "idle", query: "" });
    field.current?.focus();
  }

  async function search(raw: string) {
    const query = raw.trim();
    if (!query) return reset();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setValue(query);
    setSort("default");
    setResult({ phase: "loading", query });
    try {
      const { searchProducts } = await import("./search-client");
      if (controller.signal.aborted) return;
      const products = await searchProducts(query, controller.signal);
      if (controller.signal.aborted) return;
      setRecent((old) => [query, ...old.filter((term) => term !== query)].slice(0, 4));
      setResult({ phase: "ready", query, products });
    } catch {
      if (!controller.signal.aborted) setResult({ phase: "error", query });
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(value);
  }

  const items = result.phase === "ready" ? [...result.products] : [];
  if (sort !== "default")
    items.sort((a, b) => (sort === "asc" ? a.price - b.price : b.price - a.price));
  const label = zh ? "商品搜索" : "Product search";
  return (
    <div className={styles.storefront}>
      <div className={styles.intro}>
        <section className={styles.hero} aria-labelledby="market-title">
          <p className={styles.kicker}>LANTERN MARKET</p>
          <h1 id="market-title">
            {zh ? (
              <>
                点一盏灯，
                <br />
                逛一逛好物。
              </>
            ) : (
              <>
                A little light
                <br />
                for everyday life.
              </>
            )}
          </h1>
          <p>
            {zh
              ? "从书桌到旅途，找一件陪你过日子的好物。"
              : "Find something for your desk, your home or your next trip."}
          </p>
        </section>
        <aside className={styles.recent} aria-labelledby="recent-title">
          <div className={styles.row}>
            <h2 id="recent-title">{zh ? "最近搜索" : "Recent searches"}</h2>
            {recent.length > 0 && (
              <button onClick={() => setRecent([])}>{zh ? "清空" : "Clear"}</button>
            )}
          </div>
          {recent.length ? (
            <div className={styles.chips}>
              {recent.map((term) => (
                <button key={term} onClick={() => void search(term)}>
                  {term}
                </button>
              ))}
            </div>
          ) : (
            <p>
              {zh
                ? "本页搜索过的关键词会显示在这里。"
                : "Searches from this page will appear here."}
            </p>
          )}
          <a href="#market-search">{zh ? "去搜索" : "Find products"} ↓</a>
        </aside>
      </div>
      <section className={styles.catalog} aria-labelledby="catalog-title">
        <div className={styles.row}>
          <h2 id="catalog-title">{zh ? "商品目录" : "Product catalog"}</h2>
          {result.phase !== "idle" && (
            <button onClick={reset}>{zh ? "返回浏览" : "Back to browse"} ↺</button>
          )}
        </div>
        <div className={styles.controls}>
          <form role="search" aria-label={label} onSubmit={submit}>
            <svg
              aria-hidden="true"
              width="19"
              height="19"
              viewBox="0 0 24 24"
              stroke="currentColor"
              fill="none"
              strokeWidth="2"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              id="market-search"
              ref={field}
              type="search"
              aria-label={label}
              value={value}
              autoComplete="off"
              maxLength={128}
              placeholder={zh ? "搜索商品名称或编码" : "Search by name or product code"}
              onChange={(e) => setValue(e.target.value)}
            />
            <button
              type="submit"
              disabled={
                !value.trim() || (result.phase === "loading" && result.query === value.trim())
              }
            >
              {zh ? "搜索" : "Search"}
            </button>
          </form>
          {items.length > 1 && (
            <select
              aria-label={zh ? "本次结果排序" : "Sort these results"}
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="default">{zh ? "相关度排序" : "Relevance"}</option>
              <option value="asc">{zh ? "价格从低到高" : "Price: low to high"}</option>
              <option value="desc">{zh ? "价格从高到低" : "Price: high to low"}</option>
            </select>
          )}
        </div>
        {result.phase === "idle" ? (
          <>
            <h3 className={styles.hint}>{zh ? "试试这些关键词" : "Try a search"}</h3>
            <div className={styles.grid}>
              {suggestions.map(([term, en], i) => (
                <button
                  className={styles.topic}
                  key={term}
                  onClick={() => void search(zh ? term : en)}
                >
                  <span className={styles.art}>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 64 64"
                      width="72"
                      height="72"
                      stroke="currentColor"
                      fill="none"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d={paths[i]} />
                    </svg>
                  </span>
                  <span className={styles.caption}>
                    {zh ? term : en}
                    <span aria-hidden="true">↗</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className={styles.chips}>
            {suggestions.map(([term, en]) => {
              const q = zh ? term : en;
              return (
                <button aria-pressed={result.query === q} key={term} onClick={() => void search(q)}>
                  {q}
                </button>
              );
            })}
          </div>
        )}
        {result.phase === "loading" && (
          <>
            <p role="status" className={styles.hint}>
              {zh ? "正在搜索…" : "Searching…"}
            </p>
            <div aria-hidden="true" className={styles.grid}>
              {paths.map((path) => (
                <div className={styles.skeleton} key={path} />
              ))}
            </div>
          </>
        )}
        {result.phase === "error" && (
          <div className={styles.message} role="alert">
            <p>
              {zh
                ? "暂时无法读取商品目录，请稍后重试。"
                : "The catalog is temporarily unavailable."}
            </p>
            <button onClick={() => void search(result.query)}>{zh ? "重新搜索" : "Retry"}</button>
          </div>
        )}
        {result.phase === "ready" && (
          <>
            <p role="status" className={styles.hint}>
              {items.length
                ? zh
                  ? `「${result.query}」本次返回 ${items.length} 件 · 价格为参考起价`
                  : `“${result.query}” · ${items.length} returned · Starting prices`
                : zh
                  ? `没有找到「${result.query}」，试试其他关键词。`
                  : `No results for “${result.query}”. Try another search.`}
            </p>
            <div className={styles.grid}>
              {items.map((product) => (
                <ProductCard key={product.spuCode} product={product} lang={lang} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
