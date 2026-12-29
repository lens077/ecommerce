// Verify the active read-only PalCommerce home without any gateway or user session.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const local = new URL(process.env.STOREFRONT_TEST_ORIGIN ?? "http://127.0.0.1:3004");
assert.equal(local.protocol, "http:");
assert.equal(local.hostname, "127.0.0.1");
assert.equal(local.href, local.origin + "/");
const { origin } = local;
const readCatalog = (file) =>
  readFile(new URL("../public/pal-catalog/" + file, import.meta.url), "utf8").then(JSON.parse);
const [shop, library] = await Promise.all([readCatalog("store.json"), readCatalog("library.json")]);
const items = shop.products.filter(({ category }) => !["pal", "pal_special"].includes(category));
const byPoints = [...items].sort((a, b) => a.priceCents - b.priceCents);
const [cheapest] = byPoints;
const mostExpensive = [...items].sort((a, b) => b.priceCents - a.priceCents)[0];
const selectable = items.find(({ code, description }) => code && description);
assert.ok(selectable && cheapest.priceCents < mostExpensive.priceCents && items.length > 24);
assert.ok(library.items.length > 24 && library.pals.length > 24);

const browser = await chromium.launch();
try {
  for (const [lang, width, failFirst] of [
    ["zh", 1440, false],
    ["zh", 390, true],
    ["en", 375, false],
  ]) {
    const en = lang === "en";
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    const gateway = [];
    let storeReads = 0;
    let libraryReads = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) {
        gateway.push(url.pathname);
        return route.abort();
      }
      if (url.pathname === "/pal-catalog/store.json" && ++storeReads === 1 && failFirst) {
        return route.fulfill({ status: 503, body: "intentional fixture outage" });
      }
      if (url.pathname === "/pal-catalog/library.json") libraryReads += 1;
      return route.continue();
    });

    const response = await page.goto(`${origin}/${lang}`);
    assert.equal(response.status(), 200);
    assert.equal(new URL(page.url()).pathname, `/${lang}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en ? "Ready for the next adventure." : "下一次冒险，从这里出发。",
    );
    await expect(page.getByRole("link", { name: en ? "简体中文" : "English" })).toHaveAttribute(
      "href",
      en ? "/zh" : "/en",
    );
    const catalog = page.getByRole("region", { name: en ? "Catalog" : "目录" });
    const status = catalog.getByRole("status");
    const cards = catalog.getByRole("article");
    if (failFirst) {
      await expect(catalog.getByRole("alert")).toContainText("目录加载失败。");
      await expect(cards).toHaveCount(0);
      await page.getByRole("button", { name: "重试" }).click();
      await expect(catalog.getByRole("alert")).toHaveCount(0);
    }
    await expect(cards).toHaveCount(24);
    await expect(status).toContainText(String(items.length));
    assert.equal(libraryReads, 0);
    await page.getByRole("button", { name: en ? "Show more" : "加载更多" }).click();
    await expect(cards).toHaveCount(Math.min(48, items.length));

    const sort = page.getByRole("combobox", { name: en ? "Sort" : "排序" });
    await sort.selectOption("asc");
    await expect(cards.first().getByRole("heading")).toHaveText(cheapest.name);
    await sort.selectOption("desc");
    await expect(cards.first().getByRole("heading")).toHaveText(mostExpensive.name);
    const priced = byPoints.find((row) => !row.displayOnly);
    const search = page.getByRole("searchbox");
    await search.fill(priced.name);
    const pricedCard = cards
      .filter({ has: page.getByRole("heading", { name: priced.name, exact: true }) })
      .first();
    await expect(pricedCard).toContainText(
      `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(priced.priceCents)} ${en ? "points" : "积分"}`,
    );

    await search.fill(selectable.code);
    const selectedCard = cards
      .filter({ has: page.getByRole("heading", { name: selectable.name, exact: true }) })
      .first();
    const details = selectedCard.getByRole("button", { name: en ? /^Details：/ : /^查看详情：/ });
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await details.click();
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await expect(selectedCard).toContainText(selectable.description);
    await expect(selectedCard).toContainText(selectable.code);
    await details.click();
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await search.fill("__no_matching_palcommerce_entry__");
    await expect(cards).toHaveCount(0);
    await expect(status).toContainText(en ? "0 matches" : "0 条匹配");
    await expect(page.getByText(en ? /^No matches\./ : /^未找到匹配条目/)).toBeVisible();
    await search.fill("");
    await expect(cards).toHaveCount(24);

    await page.getByRole("button", { name: en ? "Game library" : "游戏资料库" }).click();
    await expect(sort).toHaveCount(0);
    await expect(status).toContainText(String(library.items.length));
    const pals = page.getByRole("button", { name: en ? "Pals" : "帕鲁", exact: true });
    await pals.click();
    await expect(pals).toHaveAttribute("aria-pressed", "true");
    await expect(status).toContainText(String(library.pals.length));
    await expect(cards.first().getByRole("heading")).toHaveText(library.pals[0].name);
    await page.getByRole("button", { name: en ? "Shop catalog" : "商城目录" }).click();
    await expect(cards).toHaveCount(24);
    await expect(sort).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.equal(storeReads, failFirst ? 2 : 1);
    assert.equal(libraryReads, 1);
    assert.deepEqual(gateway, []);
    assert.deepEqual(errors, []);
    console.log(
      `${lang} ${width}: PASS (store reads=${storeReads}; library reads=${libraryReads}; API calls=0)`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
