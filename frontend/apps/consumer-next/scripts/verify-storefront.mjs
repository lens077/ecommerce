// Executed by TestIsolatedStorefront, connected to its real Product handler + disposable PostgreSQL.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const upstream = new URL(process.env.CATALOG_TEST_PRODUCT_URL ?? "about:blank");
assert.equal(
  upstream.protocol,
  "http:",
  "Run TestIsolatedStorefront with CATALOG_TEST_BROWSER=1",
);
assert.equal(upstream.hostname, "127.0.0.1", "Local fixture only");
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const next = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "dev",
    "--hostname",
    "127.0.0.1",
    "--port",
    String(port),
  ],
  {
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      CONSUMER_NEXT_GATEWAY_URL: upstream.origin,
    },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  },
);
let browser;
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (next.exitCode !== null) throw Error("Next exited");
    try {
      if ((await fetch(origin + "/healthz")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(ready, "Next readiness");
  const lib = JSON.parse(
    await readFile(
      new URL("../public/pal-catalog/library.json", import.meta.url),
      "utf8",
    ),
  );
  const out = process.env.CATALOG_TEST_ARTIFACTS;
  if (out) await mkdir(out, { recursive: true });
  browser = await chromium.launch();
  for (const [lang, width, colorScheme] of [
    ["zh", 1440, "light"],
    ["zh", 768, "dark"],
    ["en", 390, "light"],
  ]) {
    const en = lang === "en";
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      colorScheme,
    });
    const errors = [],
      paths = [];
    let failOnce = width === 768;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== origin) return r.abort();
      paths.push(url.pathname);
      if (failOnce && url.pathname.endsWith("/products")) {
        failOnce = false;
        return r.fulfill({ status: 503, body: "fixture outage" });
      }
      return r.continue();
    });
    await page.goto(origin + "/" + lang);
    const area = page.locator("#catalog-area");
    const cards = area.locator("article");
    if (width === 768) {
      await expect(area.getByRole("alert")).toBeVisible();
      await expect(cards).toHaveCount(0);
      await area.getByRole("button", { name: "重试" }).click();
    }
    await expect(cards).toHaveCount(24);
    await expect(area.getByRole("status")).toContainText("28");
    const first = await cards.first().getByRole("heading").innerText();
    await area
      .getByRole("button", { name: en ? "Next page" : "下一页" })
      .click();
    await expect(cards).toHaveCount(4);
    assert.notEqual(
      first,
      await cards.first().getByRole("heading").innerText(),
    );
    await area
      .getByRole("button", { name: en ? "Previous page" : "上一页" })
      .click();
    await expect(cards).toHaveCount(24);
    const sort = area.getByRole("combobox");
    await sort.selectOption("asc");
    await expect(cards.first().getByRole("heading")).toHaveText("隔离商品 002");
    await sort.selectOption("desc");
    await expect(cards.first().getByRole("heading")).toHaveText("隔离商品 001");
    await expect(cards.first()).toContainText("9,007,199,254,740,993");
    const detail = cards.first().getByRole("button");
    await detail.click();
    await expect(detail).toHaveAttribute("aria-expanded", "true");
    await expect(cards.first()).toContainText("仅存在测试数据库");
    await detail.click();
    await expect(detail).toHaveAttribute("aria-expanded", "false");
    await area.getByRole("button", { name: "基础材料" }).click();
    await expect(cards).toHaveCount(24);
    const search = area.getByRole("searchbox");
    await search.fill("ITEM-28");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("隔离商品 028");
    await search.fill("never-a-match");
    await expect(
      area.getByText(en ? /^No matches\./ : /^未找到匹配条目/),
    ).toBeVisible();
    await expect(area.getByRole("alert")).toHaveCount(0);
    await search.fill("");
    await area
      .getByRole("button", {
        name: en ? "Special forms" : "特殊形态",
        exact: true,
      })
      .click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("隔离商品 034");
    await area
      .getByRole("button", { name: en ? "Game library" : "游戏资料库" })
      .click();
    await expect(sort).toHaveCount(0);
    await expect(area.getByRole("status")).toContainText(
      String(lib.items.length),
    );
    await area
      .getByRole("button", { name: en ? "Pals" : "帕鲁", exact: true })
      .click();
    await expect(cards.first().getByRole("heading")).toHaveText(
      lib.pals[0].name,
    );
    await area
      .getByRole("button", { name: en ? "Shop catalog" : "商城目录" })
      .click();
    await area
      .getByRole("button", { name: en ? "Items" : "物品", exact: true })
      .click();
    await expect(cards).toHaveCount(24);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    assert.deepEqual(errors, []);
    assert.ok(!paths.includes("/pal-catalog/store.json"));
    for (const operation of ["categories", "products", "product"])
      assert.ok(paths.includes(`/${lang}/catalog-api/${operation}`));
    if (out)
      await page.screenshot({
        path: path.join(out, `catalog-${lang}-${width}-${colorScheme}.png`),
      });
    console.log(
      `PASS ${lang} ${width} ${colorScheme}; DB-backed list/detail/search/filter/sort/pagination/library; no static fallback or viewport overflow`,
    );
    await page.close();
  }
} finally {
  try {
    if (browser) await browser.close();
  } finally {
    try {
      process.kill(-next.pid, "SIGTERM");
    } catch {}
  }
}
