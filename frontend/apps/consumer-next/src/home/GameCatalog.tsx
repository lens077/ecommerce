"use client";

import { useEffect, useState } from "react";
import styles from "./game-catalog.module.css";

import { useStorefront } from "./useStorefront";
type Reference = {
  code: string;
  name: string;
  category?: string;
  rarity?: string;
  icon?: string;
};
type Library = { categories: string[]; items: Reference[]; pals: Reference[] };
const base = "/pal-catalog/";
const rootGroups = ["item", "pal", "special"] as const;
type Group = (typeof rootGroups)[number];
const categoryGroup = (value: string): Group =>
  value === "pal" ? "pal" : value === "pal_special" ? "special" : "item";
const points = new Intl.NumberFormat("zh-CN");
const validIcon = (value: string | null | undefined) =>
  value && /^icons\/(?:items|pals)\/[A-Za-z0-9_.-]+\.(?:webp|png)$/.test(value);

function Artwork({ icon }: { icon?: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.art}>
      {validIcon(icon) && !failed ? (
        <img
          src={base + icon}
          alt=""
          width={100}
          height={100}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-hidden="true">◇</span>
      )}
    </div>
  );
}

export function GameCatalog({ lang }: { lang: string }) {
  const en = lang === "en";
  const [section, setSection] = useState<"store" | "library">("store");
  const [group, setGroup] = useState<Group>("item");
  const [referenceGroup, setReferenceGroup] = useState<"items" | "pals">(
    "items",
  );
  const [category, setCategory] = useState("");
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState(24);
  const [sort, setSort] = useState("default");
  const [library, setLibrary] = useState<Library>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string>();
  const offset = Math.max(0, limit - 24);
  const store = useStorefront(
    lang,
    section === "store",
    group,
    category,
    term,
    sort,
    offset,
    selected,
    retry,
  );
  useEffect(() => {
    if (section !== "library" || library) return;
    const controller = new AbortController();
    fetch(base + "library.json", {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw Error("catalog unavailable");
        return response.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setLibrary(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [section, library, retry]);
  const labels = en
    ? ["Items", "Pals", "Special forms"]
    : ["物品", "帕鲁", "特殊形态"];
  const categories =
    section === "store"
      ? group === "item"
        ? (store.categories.filter((c) => categoryGroup(c.code) === "item") ??
          [])
        : []
      : referenceGroup === "items"
        ? (library?.categories.map((name) => ({ code: name, name })) ?? [])
        : [];
  const matches = (...fields: Array<string | null | undefined>) =>
    fields.some((v) => v?.toLowerCase().includes(term.trim().toLowerCase()));
  const products = store.products ?? [];
  const docs =
    library?.[referenceGroup].filter(
      (p) => (!category || p.category === category) && matches(p.name, p.code),
    ) ?? [];
  const count = section === "store" ? store.total : docs.length;
  const reset = () => {
    setCategory("");
    setLimit(24);
    setSelected(undefined);
  };
  const categoryName = (code: string) =>
    store.categories.find((c) => c.code === code)?.name ?? code;
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <a href={`/${lang}`} className={styles.brand}>
          <span aria-hidden="true">✦</span> PalCommerce
        </a>
        <a href={en ? "/zh" : "/en"} lang={en ? "zh" : "en"}>
          {en ? "简体中文" : "English"}
        </a>
      </header>
      <div className={styles.container}>
        <section className={styles.intro} aria-labelledby="game-market">
          <div className={styles.hero}>
            <small>PALWORLD ITEM MARKET</small>
            <h1 id="game-market">
              {en
                ? "Ready for the next adventure."
                : "下一次冒险，从这里出发。"}
            </h1>
            <p>
              {en
                ? "Explore the shop and look up items, companions, and special forms."
                : "浏览游戏商品，查阅物品、帕鲁与特殊形态。"}
            </p>
            <a href="#catalog-area">
              {en ? "Explore the catalog ↓" : "探索目录 ↓"}
            </a>
          </div>
          <aside className={styles.notice}>
            <strong>{en ? "Read-only catalog" : "只读目录"}</strong>
            <p>
              {en
                ? "Published listings and point prices come from this shop’s database. Redemption is not available here."
                : "商品与积分来自本店已发布的目录。仅供浏览，暂不可兑换。"}
            </p>
          </aside>
        </section>
        <section
          aria-label={en ? "Catalog" : "目录"}
          id="catalog-area"
          className={styles.catalog}
        >
          <div className={styles.switcher}>
            <button
              type="button"
              aria-pressed={section === "store"}
              onClick={() => {
                reset();
                setError(false);
                setSection("store");
              }}
            >
              {en ? "Shop catalog" : "商城目录"}
            </button>
            <button
              type="button"
              aria-pressed={section === "library"}
              onClick={() => {
                reset();
                setError(false);
                setSection("library");
              }}
            >
              {en ? "Game library" : "游戏资料库"}
            </button>
          </div>
          <div className={styles.tools}>
            <input
              type="search"
              aria-label={en ? "Search catalog" : "搜索目录"}
              placeholder={en ? "Search by name or code" : "搜索名称或编码"}
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setLimit(24);
                setSelected(undefined);
              }}
            />
            {section === "store" && (
              <select
                aria-label={en ? "Sort" : "排序"}
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  setLimit(24);
                }}
              >
                <option value="default">
                  {en ? "Catalog order" : "目录顺序"}
                </option>
                <option value="asc">
                  {en ? "Points: low to high" : "积分从低到高"}
                </option>
                <option value="desc">
                  {en ? "Points: high to low" : "积分从高到低"}
                </option>
              </select>
            )}
          </div>
          <div className={styles.groups} aria-label={en ? "Groups" : "分组"}>
            {section === "store"
              ? rootGroups.map((g, i) => (
                  <button
                    type="button"
                    key={g}
                    aria-pressed={group === g}
                    onClick={() => {
                      reset();
                      setGroup(g);
                    }}
                  >
                    {labels[i]}
                  </button>
                ))
              : (["items", "pals"] as const).map((g, i) => (
                  <button
                    type="button"
                    key={g}
                    aria-pressed={referenceGroup === g}
                    onClick={() => {
                      reset();
                      setReferenceGroup(g);
                    }}
                  >
                    {labels[i]}
                  </button>
                ))}
          </div>
          {categories.length > 0 && (
            <div
              className={styles.categories}
              aria-label={en ? "Categories" : "分类"}
            >
              <button
                type="button"
                aria-pressed={!category}
                onClick={() => {
                  setCategory("");
                  setLimit(24);
                  setSelected(undefined);
                }}
              >
                {en ? "All items" : "全部物品"}
              </button>
              {categories.map((c) => (
                <button
                  type="button"
                  aria-pressed={category === c.code}
                  key={c.code}
                  onClick={() => {
                    setCategory(c.code);
                    setLimit(24);
                    setSelected(undefined);
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          {(section === "store" ? store.error : error) ? (
            <p role="alert">
              {en ? "Could not load the catalog." : "目录加载失败。"}{" "}
              <button
                type="button"
                onClick={() => {
                  setError(false);
                  setLimit(24);
                  setSelected(undefined);
                  setRetry(retry + 1);
                }}
              >
                {en ? "Retry" : "重试"}
              </button>
            </p>
          ) : !(section === "store" ? store.products : library) ? (
            <p role="status">{en ? "Loading…" : "正在加载目录…"}</p>
          ) : (
            <>
              <p className={styles.count} role="status">
                {en
                  ? `${count} matches · Showing ${section === "store" ? products.length : Math.min(count, limit)}`
                  : `${count} 条匹配 · 已显示 ${section === "store" ? products.length : Math.min(count, limit)} 条`}
              </p>
              {section === "store" && count > 0 && (
                <small>
                  {en ? "Page" : "第"} {Math.floor(offset / 24) + 1} /{" "}
                  {Math.ceil(count / 24)}
                </small>
              )}
              {count === 0 && (
                <p>
                  {en
                    ? "No matches. Try another keyword or category."
                    : "未找到匹配条目，试试其他关键词或分类。"}
                </p>
              )}
              <div className={styles.grid}>
                {section === "store"
                  ? products.map((p) => (
                      <article key={p.id} className={styles.card}>
                        <Artwork icon={p.icon} />
                        <div className={styles.body}>
                          <small>
                            {categoryName(p.category)}
                            {p.rarity ? ` · ${p.rarity}` : ""}
                          </small>
                          <h2>{p.name}</h2>
                          <div className={styles.bottom}>
                            <strong>
                              {p.displayOnly
                                ? en
                                  ? "Display only"
                                  : "仅展示"
                                : `${points.format(BigInt(p.points))} ${en ? "points" : "积分"}`}
                            </strong>
                            <button
                              type="button"
                              aria-label={`${en ? "Details" : "查看详情"}：${p.name}`}
                              aria-expanded={selected === p.id}
                              onClick={() =>
                                setSelected(
                                  selected === p.id ? undefined : p.id,
                                )
                              }
                            >
                              {en ? "Details" : "查看详情"} ↗
                            </button>
                          </div>
                          {selected === p.id && (
                            <p>
                              {!store.detail
                                ? en
                                  ? "Loading details…"
                                  : "正在读取详情…"
                                : [store.detail.description, store.detail.code]
                                    .filter(Boolean)
                                    .join(" · ") ||
                                  (en
                                    ? "No additional details."
                                    : "暂无更多资料。")}
                            </p>
                          )}
                        </div>
                      </article>
                    ))
                  : docs.slice(0, limit).map((p) => (
                      <article key={p.code} className={styles.card}>
                        <Artwork icon={p.icon} />
                        <div className={styles.body}>
                          <small>
                            {p.category ?? (en ? "Pal" : "帕鲁")}
                            {p.rarity ? ` · ${p.rarity}` : ""}
                          </small>
                          <h2>{p.name}</h2>
                          <p>{p.code}</p>
                        </div>
                      </article>
                    ))}
              </div>
              {section === "store" && offset > 0 && (
                <button
                  type="button"
                  className={styles.more}
                  onClick={() => {
                    setSelected(undefined);
                    setLimit(limit - 24);
                  }}
                >
                  {en ? "Previous page" : "上一页"}
                </button>
              )}
              {limit < count && (
                <button
                  type="button"
                  className={styles.more}
                  onClick={() => {
                    setSelected(undefined);
                    setLimit(limit + 24);
                  }}
                >
                  {section === "store"
                    ? en
                      ? "Next page"
                      : "下一页"
                    : en
                      ? "Show more"
                      : "加载更多"}
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
