"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./game-catalog.module.css";
import {
  bossCategories,
  catalogLabel,
  catalogDisplayName,
  itemCategories,
  palCategories,
  specialCategories,
  towerCategories,
  type CatalogArtwork,
  type CatalogCard,
  type CatalogGroup,
  type CatalogQuery,
} from "@/lib/unified-catalog-model";
import { useUnifiedCatalog } from "./useUnifiedCatalog";

type Chip = readonly [string, string, string];
const points = new Intl.NumberFormat("zh-CN");
const initialQuery: CatalogQuery = {
  group: "item",
  category: "all",
  form: "all",
  sub: "all",
  q: "",
  sort: "default",
  onlyProducts: false,
};
function Artwork({
  artwork,
  detail = false,
}: {
  artwork: CatalogArtwork | null;
  detail?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={detail ? styles.detailArt : styles.art}>
      {artwork && !failed ? (
        <img
          src={artwork.src}
          srcSet={artwork.srcSet}
          sizes={detail ? "160px" : "(max-width: 560px) 88px, 104px"}
          alt=""
          width={artwork.width}
          height={artwork.height}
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
function Chips({
  values,
  value,
  change,
  en,
  label,
  className,
}: {
  values: readonly Chip[];
  value: string;
  change: (key: string) => void;
  en: boolean;
  label: string;
  className?: string;
}) {
  return (
    <div className={className ?? styles.categories} role="group" aria-label={label}>
      {values.map(([code, zh, english]) => (
        <button type="button" key={code} aria-pressed={value === code} onClick={() => change(code)}>
          {en ? english : zh}
        </button>
      ))}
    </div>
  );
}
const all = (zh: string, en: string): Chip => ["all", zh, en];
function cardPrice(card: CatalogCard, en: boolean) {
  if (!card.listingId) return en ? "Reference only" : "仅资料";
  if (card.displayOnly) return en ? "Display only" : "仅展示";
  return card.points === null
    ? ""
    : points.format(BigInt(card.points)) + (en ? " points" : " 积分");
}
export function GameCatalog({ lang }: { lang: string }) {
  const en = lang === "en";
  const [query, setQuery] = useState<CatalogQuery>(initialQuery);
  const [selected, setSelected] = useState<string>();
  const sentinel = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    catalogArea = useRef<HTMLElement>(null);
  const catalog = useUnifiedCatalog(lang, query, selected);
  const { cards, total, loading, error, nextOffset, loadMore } = catalog;
  const change = (patch: Partial<CatalogQuery>) => {
    setSelected(undefined);
    const top = catalogArea.current?.getBoundingClientRect().top;
    if (top !== undefined && top < -24) catalogArea.current?.scrollIntoView({ block: "start" });
    setQuery((prev) => ({ ...prev, ...patch }));
  };
  const group = query.group;
  const isSpecial = group === "pal" && query.category === "special";
  const setGroup = (group: CatalogGroup) =>
    change({ group, category: "all", form: "all", sub: "all" });

  useEffect(() => {
    if (
      loading ||
      error ||
      nextOffset === null ||
      !sentinel.current ||
      !("IntersectionObserver" in window)
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "320px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [loading, error, nextOffset, loadMore]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (selected && !el.open) el.showModal();
    if (!selected && el.open) el.close();
  }, [selected]);
  const selectedCard = cards.find((card) => card.key === selected);
  const detail = catalog.detail;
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
        <section className={styles.hero} aria-labelledby="game-market">
          <div>
            <small>PALWORLD ITEM MARKET</small>
            <h1 id="game-market">
              {en ? "Ready for the next adventure." : "下一次冒险，从这里出发。"}
            </h1>
            <p>
              {en
                ? "Explore items, Pals and their special forms in one catalog."
                : "在同一目录探索物品、帕鲁和它们的特殊形态。"}
            </p>
          </div>
          <aside className={styles.notice}>
            <strong>{en ? "Read-only catalog" : "只读目录"}</strong>
            <p className={styles.noticeDesktop}>
              {en
                ? "Published listings and points come from the shop. Redemption is unavailable."
                : "商品积分来自已发布目录。仅供浏览，暂不可兑换。"}
            </p>
            <p className={styles.noticeMobile}>
              {en ? "View only · No redemption." : "仅供浏览，暂不可兑换。"}
            </p>
          </aside>
        </section>
        <section
          aria-label={en ? "Catalog" : "目录"}
          id="catalog-area"
          className={styles.catalog}
          ref={catalogArea}
        >
          <div className={styles.filters}>
            <div className={styles.toolbar}>
              <div className={styles.groups} role="group" aria-label={en ? "Groups" : "分组"}>
                <button
                  type="button"
                  aria-pressed={group === "item"}
                  onClick={() => setGroup("item")}
                >
                  {en ? "Items" : "物品"}
                </button>
                <button
                  type="button"
                  aria-pressed={group === "pal"}
                  onClick={() => setGroup("pal")}
                >
                  {en ? "Pals" : "帕鲁"}
                </button>
              </div>
              <div className={styles.tools}>
                <input
                  type="search"
                  aria-label={en ? "Search catalog" : "搜索目录"}
                  placeholder={en ? "Name or code" : "搜索名称或编码"}
                  value={query.q}
                  maxLength={128}
                  autoComplete="off"
                  onChange={(e) => change({ q: e.target.value })}
                />
                <select
                  aria-label={en ? "Sort" : "排序"}
                  value={query.sort}
                  onChange={(e) => change({ sort: e.target.value as CatalogQuery["sort"] })}
                >
                  <option value="default">{en ? "Catalog order" : "目录顺序"}</option>
                  <option value="asc">{en ? "Points ↑" : "积分 ↑"}</option>
                  <option value="desc">{en ? "Points ↓" : "积分 ↓"}</option>
                  <option value="name">{en ? "Name" : "名称"}</option>
                </select>
              </div>
            </div>
            <Chips
              values={
                group === "item"
                  ? [all("全部物品", "All items"), ...itemCategories]
                  : [all("全部帕鲁", "All pals"), ...palCategories]
              }
              value={query.category}
              change={(category) => change({ category, form: "all", sub: "all" })}
              en={en}
              label={en ? "Categories" : "分类"}
            />
            {isSpecial && (
              <div className={styles.subrow}>
                <span>{en ? "Special forms /" : "特殊形态 /"}</span>
                <Chips
                  values={[all("全部特殊形态", "All special forms"), ...specialCategories]}
                  value={query.form}
                  change={(form) => change({ form, sub: "all" })}
                  en={en}
                  label={en ? "Forms" : "形态"}
                />
              </div>
            )}
            {isSpecial && (query.form === "boss" || query.form === "tower") && (
              <div className={styles.subrow}>
                <span>{catalogLabel(query.form, en)} /</span>
                <Chips
                  values={
                    query.form === "boss"
                      ? [all("全部 Boss", "All Bosses"), ...bossCategories]
                      : [all("全部塔主", "All tower leaders"), ...towerCategories]
                  }
                  value={query.sub}
                  change={(sub) => change({ sub })}
                  en={en}
                  label={en ? "Form types" : "细分类"}
                />
              </div>
            )}
          </div>
          <div className={styles.statusline}>
            <span role="status">
              {loading && cards.length === 0
                ? en
                  ? "Loading catalog…"
                  : "正在加载目录…"
                : catalog.meta
                  ? en
                    ? `${total} matches · Showing ${cards.length}`
                    : `${total} 条匹配 · 已显示 ${cards.length} 条`
                  : " "}
            </span>
            <label>
              <input
                type="checkbox"
                checked={query.onlyProducts}
                onChange={(e) => change({ onlyProducts: e.target.checked })}
              />{" "}
              {en ? "Products only" : "仅显示商品"}
            </label>
          </div>
          {!loading && !error && total === 0 && (
            <p>
              {en
                ? "No matches. Try another keyword or category."
                : "未找到匹配条目，试试其他关键词或分类。"}
            </p>
          )}
          <div className={styles.grid} aria-label={en ? "Catalog entries" : "目录条目"}>
            {cards.map((card) => (
              <article key={card.key} data-catalog-key={card.key} className={styles.card}>
                <Artwork key={card.artwork?.src ?? "none"} artwork={card.artwork} />
                {group === "pal" && !["normal", "otherpal"].includes(card.leaf) && (
                  <span className={styles.badge}>{catalogLabel(card.leaf, en)}</span>
                )}
                <div className={styles.body}>
                  <small>
                    {catalogLabel(card.leaf, en)}
                    {card.rarity ? ` · ${card.rarity}` : ""}
                  </small>
                  <h2>{card.name}</h2>
                  <div className={styles.bottom}>
                    <strong className={!card.listingId ? styles.reference : undefined}>
                      {cardPrice(card, en)}
                    </strong>
                    <button
                      type="button"
                      aria-label={`${en ? "Details" : "详情"}：${card.name}`}
                      onClick={() => setSelected(card.key)}
                    >
                      {en ? "Details ↗" : "详情 ↗"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <div ref={sentinel} className={styles.sentinel} aria-hidden="true" />
          <div className={styles.loadstate}>
            {error ? (
              <p role="alert">
                {error === 409
                  ? en
                    ? "The catalog changed."
                    : "目录版本已更新。"
                  : en
                    ? "Could not load the catalog."
                    : "目录加载失败。"}{" "}
                <button type="button" onClick={catalog.retry}>
                  {en ? "Retry" : "重试"}
                </button>
              </p>
            ) : loading && cards.length > 0 ? (
              <span>{en ? "Loading more…" : "正在加载更多…"}</span>
            ) : nextOffset !== null ? (
              <button type="button" onClick={loadMore}>
                {en ? "Load more" : "加载更多"}
              </button>
            ) : cards.length > 0 ? (
              <span>{en ? "All matching entries shown" : "已显示全部匹配条目"}</span>
            ) : null}
          </div>
        </section>
      </div>
      <dialog
        ref={dialog}
        className={styles.detailDialog}
        aria-labelledby="catalog-detail-title"
        onClose={() => setSelected(undefined)}
      >
        <header className={styles.dialoghead}>
          <h2 id="catalog-detail-title">
            {detail?.name ?? selectedCard?.name ?? (en ? "Entry details" : "条目详情")}
          </h2>
          <button
            type="button"
            aria-label={en ? "Close" : "关闭"}
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </header>
        <div className={styles.dialogbody}>
          {catalog.detailError ? (
            <p role="alert">
              {en ? "Could not load details." : "详情加载失败。"}{" "}
              <button type="button" onClick={catalog.retryDetail}>
                {en ? "Retry" : "重试"}
              </button>
            </p>
          ) : detail ? (
            <>
              <Artwork key={detail.artwork?.src ?? "none"} artwork={detail.artwork} detail />
              <p className={styles.detailMeta}>
                {catalogLabel(detail.leaf, en)}
                {detail.rarity ? ` · ${detail.rarity}` : ""}
              </p>
              <code>{detail.code}</code>
              <p>
                <strong>{cardPrice(detail, en)}</strong>
              </p>
              {detail.description && <p>{detail.description}</p>}
              {detail.references.length > 0 && (
                <section aria-label={en ? "Reference information" : "资料信息"}>
                  <h3>{en ? "Reference information" : "资料信息"}</h3>
                  {detail.references.map((r, i) => (
                    <div key={i} className={styles.referenceDetail}>
                      <strong>{catalogDisplayName(detail.leaf, r.name)}</strong>
                      {r.tag && <p>{r.tag}</p>}
                      {r.level !== undefined && (
                        <p>
                          {en ? "Level" : "等级"} {r.level}
                        </p>
                      )}
                      {r.tier !== undefined && (
                        <p>
                          {en ? "Tier" : "层级"} {r.tier}
                        </p>
                      )}
                      {typeof r.rarity === "number" && (
                        <p>
                          {en ? "Source rarity" : "资料稀有度"} {r.rarity}
                        </p>
                      )}
                    </div>
                  ))}
                </section>
              )}
              <p className={styles.reference}>
                {detail.listingId
                  ? en
                    ? "Source: published shop catalog"
                    : "来源：已发布商城目录"
                  : en
                    ? "Source: game library"
                    : "来源：游戏资料库"}
              </p>
            </>
          ) : (
            <p role="status">{en ? "Loading details…" : "正在加载详情…"}</p>
          )}
        </div>
      </dialog>
    </main>
  );
}
