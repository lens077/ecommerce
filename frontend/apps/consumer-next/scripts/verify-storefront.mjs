// Production-shaped browser acceptance. The existing Go TestIsolatedStorefront
// supplies a real disposable PostgreSQL-backed RPC handler; optionally exercise
// the captured read-only catalogue snapshot through a strict local RPC fixture.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const snapshot = process.env.CATALOG_RECONCILE_PUBLISHED_PATH;
const library = JSON.parse(
  await readFile(new URL("../public/pal-catalog/library.json", import.meta.url), "utf8"),
);
let fixture,
  upstream,
  publishedCount = 30;
if (snapshot) {
  const published = JSON.parse(await readFile(snapshot, "utf8"));
  publishedCount = published.length;
  const product = (p) => ({
    listingId: p.id,
    categoryCode: p.category,
    gameCode: p.code,
    name: p.name,
    description: p.description,
    rarity: p.rarity,
    iconPath: p.icon,
    points: p.points,
    displayOnly: p.displayOnly,
    kind: p.kind,
    sourceVersion: p.version,
  });
  fixture = { revision: "fixture-1", listCalls: 0, failNext: false, requests: [] };
  const send = (res, status, data) => {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    });
    res.end(body);
  };
  fixture.server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks),
        method = req.url?.split("/").at(-1);
      assert.equal(req.method, "POST");
      assert.equal(req.headers["transfer-encoding"], undefined);
      assert.equal(req.headers["content-length"], String(bytes.length));
      assert.equal(req.headers["x-consumer-next-scope"], "public-ssr");
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      const body = JSON.parse(bytes.toString());
      fixture.requests.push({ method, body });
      if (method === "ListCatalogCategories") {
        if (fixture.failNext) {
          fixture.failNext = false;
          return send(res, 503, { code: "unavailable", message: "fixture outage" });
        }
        return send(res, 200, {
          revision: fixture.revision,
          categories: [...new Set(published.map((p) => p.category))].map((code) => ({
            code,
            name: code,
          })),
        });
      }
      if (body.revision !== fixture.revision)
        return send(res, 400, { code: "failed_precondition", message: "revision changed" });
      if (method === "ListCatalogProducts") {
        fixture.listCalls++;
        assert.equal(body.limit, 100);
        assert.equal(body.group ?? "", "");
        assert.equal(body.query ?? "", "");
        const offset = body.offset ?? 0;
        return send(res, 200, {
          revision: fixture.revision,
          total: published.length,
          products: published.slice(offset, offset + 100).map(product),
        });
      }
      return send(res, 404, { code: "not_found" });
    } catch (error) {
      console.error(error);
      send(res, 400, { code: "invalid_argument", message: "fixture assertion failed" });
    }
  });
  fixture.server.listen(0, "127.0.0.1");
  await once(fixture.server, "listening");
  upstream = new URL(`http://127.0.0.1:${fixture.server.address().port}`);
} else {
  upstream = new URL(process.env.CATALOG_TEST_PRODUCT_URL ?? "about:blank");
  assert.equal(
    upstream.protocol,
    "http:",
    "Run TestIsolatedStorefront or supply an explicit snapshot",
  );
  assert.equal(upstream.hostname, "127.0.0.1", "Local fixture only");
}
const standalone = process.env.UNIFIED_STANDALONE === "1";
// Direct dev spawn bypasses the package dev pre-step. Always generate the
// immutable manifest on clean development checkouts; standalone uses build output.
if (!standalone)
  execFileSync(process.execPath, ["scripts/build-catalog-icons.mjs"], { stdio: "inherit" });
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const next = spawn(
  process.execPath,
  standalone
    ? [".next/standalone/apps/consumer-next/server.js"]
    : ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
  {
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      CONSUMER_NEXT_GATEWAY_URL: upstream.origin,
      CONSUMER_NEXT_PUBLIC_URL: origin,
      ...(standalone ? { HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production" } : {}),
    },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  },
);
let browser;
const results = [];
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (next.exitCode !== null) throw Error("Next exited");
    try {
      if ((await fetch(origin + "/healthz")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(ready, "Next ready");
  const initial = await fetch(origin + "/zh/unified-catalog-api/meta");
  assert.equal(initial.status, 200);
  const meta = await initial.json();
  assert.equal(meta.audit.publishedEntries, publishedCount);
  assert.equal(meta.audit.libraryEntries, library.items.length + library.pals.length);
  assert.equal(
    meta.audit.matchedLibraryEntries + meta.audit.libraryOnlyEntries,
    meta.audit.libraryEntries,
  );
  assert.equal(meta.audit.matchedListings + meta.audit.listingOnly, meta.audit.publishedEntries);
  assert.match(meta.revision, /\.[a-f0-9]{64}$/);
  if (fixture) assert.equal(fixture.listCalls, Math.ceil(publishedCount / 100));
  const out = process.env.CATALOG_TEST_ARTIFACTS;
  if (out) await mkdir(out, { recursive: true });
  browser = await chromium.launch();
  for (const [lang, width, colorScheme] of [
    ["zh", 1440, "light"],
    ["zh", 768, "dark"],
    ["en", 390, "dark"],
    ["en", 320, "light"],
  ]) {
    const en = lang === "en",
      page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme });
    const errors = [],
      badArtwork = [],
      paths = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.url().includes("/pal-catalog/icons/hashed/") && r.status() >= 400)
        badArtwork.push(r.url());
    });
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin) return r.abort();
      paths.push(u.pathname);
      return r.continue();
    });
    await page.goto(origin + "/" + lang);
    const area = page.locator("#catalog-area"),
      cards = area.locator("article"),
      status = area.getByRole("status");
    await expect(cards).toHaveCount(24);
    await expect(status).toContainText(
      String(
        Object.entries(meta.audit.countsByLeaf)
          .filter(([key]) => key.startsWith("item:"))
          .reduce((n, [, count]) => n + count, 0),
      ),
    );
    const keys = () => cards.evaluateAll((es) => es.map((e) => e.dataset.catalogKey));
    const before = await keys();
    assert.equal(new Set(before).size, 24);
    const artwork = cards.locator("img").first();
    await artwork.scrollIntoViewIfNeeded();
    await expect
      .poll(() => artwork.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    const artworkUrl = await artwork.evaluate((img) => img.currentSrc);
    assert.match(artworkUrl, /\/pal-catalog\/icons\/hashed\/[a-f0-9]{64}\.webp$/);
    const imageResponse = await page.request.get(artworkUrl);
    assert.equal(imageResponse.status(), 200);
    assert.match(imageResponse.headers()["content-type"], /^image\/webp/);

    if (out)
      await page.screenshot({
        path: path.join(out, `unified-initial-${lang}-${width}-${colorScheme}.png`),
      });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(48);
    const appended = await keys();
    assert.deepEqual(appended.slice(0, 24), before);
    assert.equal(new Set(appended).size, appended.length);
    assert.equal(
      await area.getByRole("button", { name: /下一页|Next page|上一页|Previous page/ }).count(),
      0,
    );
    assert.ok(
      await area.getByRole("checkbox", { name: en ? "Products only" : "仅显示商品" }).count(),
    );
    const only = area.getByRole("checkbox", { name: en ? "Products only" : "仅显示商品" });
    await only.check();
    await expect(status).toContainText(snapshot ? "704" : "28");
    const sort = area.getByRole("combobox");
    await sort.selectOption("desc");
    if (!snapshot) {
      await expect(cards.first()).toContainText("9,007,199,254,740,993");
    }
    const search = area.getByRole("searchbox");
    await search.fill(snapshot ? "背包" : "ITEM-28");
    const n = snapshot ? 4 : 1;
    await expect(cards).toHaveCount(n);
    if (snapshot)
      assert.ok(
        (await cards.getByRole("heading").allTextContents()).every((x) => x.includes("背包")),
      );
    else await expect(cards.first()).toContainText("隔离商品 028");
    await cards.first().getByRole("button").click();
    const detail = page.getByRole("dialog");
    await expect(detail).toBeVisible();
    await expect(detail.locator("code")).toBeVisible();
    if (out)
      await page.screenshot({
        path: path.join(out, `unified-detail-${lang}-${width}-${colorScheme}.png`),
      });
    if (!snapshot) await expect(detail).toContainText("仅存在测试数据库");
    await detail.getByRole("button", { name: en ? "Close" : "关闭", exact: true }).click();
    await expect(detail).not.toBeVisible();
    await search.fill("never-a-match");
    await expect(cards).toHaveCount(0);
    await expect(area.getByText(en ? /^No matches\./ : /^未找到匹配条目/)).toBeVisible();
    await search.fill("");
    await only.uncheck();
    const groups = area.getByRole("group", { name: en ? "Groups" : "分组" });
    await groups.getByRole("button", { name: en ? "Pals" : "帕鲁", exact: true }).click();
    const categories = area.getByRole("group", { name: en ? "Categories" : "分类" });
    await categories
      .getByRole("button", { name: en ? "Special forms" : "特殊形态", exact: true })
      .click();
    const forms = area.getByRole("group", { name: en ? "Forms" : "形态" });
    await forms.getByRole("button", { name: en ? "Other" : "其他", exact: true }).click();
    // The explicitly published special form without a known subtype stays reachable.
    await expect(cards).toHaveCount(1);
    if (snapshot) await expect(cards.first()).toContainText("派克龙");
    else await expect(cards.first()).toContainText("隔离商品 034");
    await forms.getByRole("button", { name: "Boss", exact: true }).click();
    const sub = area.getByRole("group", { name: en ? "Form types" : "细分类" });
    await sub.getByRole("button", { name: en ? "Enraged" : "狂暴化的", exact: true }).click();
    if (snapshot) {
      await expect(status).toContainText("43");
      // Validate the actual rendered headings for the complete 43-entry subtype,
      // not only its aggregate count. Scroll the second native UI batch into view.
      await expect(cards).toHaveCount(24);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(cards).toHaveCount(43);
      const names = await cards.getByRole("heading").allTextContents();
      assert.ok(names.every((name) => name.includes("狂暴化的") && !name.includes("掠食")));
      // On desktop explicitly open every detail and confirm the renamed heading;
      // the immutable listing/code still comes from the same source revision.
      if (width === 1440) {
        for (let i = 0; i < names.length; i++) {
          await cards.nth(i).getByRole("button").click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(names[i]);
          await expect(dialog.locator("code")).toContainText("PREDATOR_");
          await dialog.getByRole("button", { name: en ? "Close" : "关闭", exact: true }).click();
          await expect(dialog).not.toBeVisible();
        }
      }
    }
    if (out && snapshot)
      await page.screenshot({
        path: path.join(out, `unified-predator-${lang}-${width}-${colorScheme}.png`),
      });
    await categories.getByRole("button", { name: en ? "Other" : "其他", exact: true }).click();
    await expect(cards.first()).toBeVisible();
    await groups.getByRole("button", { name: en ? "Items" : "物品", exact: true }).click();
    const items = area.getByRole("group", { name: en ? "Categories" : "分类" });
    await items.getByRole("button", { name: en ? "Other" : "其他", exact: true }).click();
    await expect(cards.first()).toBeVisible();
    const overflow = await page.evaluate(() =>
      Math.max(0, document.documentElement.scrollWidth - innerWidth),
    );
    assert.equal(overflow, 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).margin), "0px");
    assert.deepEqual(errors, []);
    assert.deepEqual(badArtwork, []);
    assert.ok(!paths.includes("/pal-catalog/library.json"));
    for (const op of ["meta", "page", "detail"])
      assert.ok(paths.includes(`/${lang}/unified-catalog-api/${op}`));
    if (out)
      await page.screenshot({
        path: path.join(out, `unified-${lang}-${width}-${colorScheme}.png`),
      });
    results.push({
      lang,
      width,
      colorScheme,
      overflow,
      appended: appended.length,
      errors: errors.length,
      other: true,
      detail: true,
    });
    await page.close();
  }
  // Native index queries have already been served across all viewports and
  // filters. One source revision must require precisely one native page scan.
  if (fixture) {
    assert.equal(fixture.listCalls, Math.ceil(publishedCount / 100));
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(origin + "/zh");
    const area = page.locator("#catalog-area"),
      cards = area.locator("article");
    await expect(cards).toHaveCount(24);
    fixture.failNext = true;
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(area.getByRole("alert")).toBeVisible();
    assert.equal(await cards.count(), 24);
    await area.getByRole("button", { name: "重试" }).click();
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(48);
    fixture.revision = "fixture-2";
    const revisionResponse = page.waitForResponse(
      (r) => r.url().includes("/unified-catalog-api/meta") && r.status() === 200,
    );
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await revisionResponse;
    await expect.poll(() => fixture.listCalls).toBe(2 * Math.ceil(publishedCount / 100));
    await expect(area.getByRole("alert")).toHaveCount(0);
    const after = await cards.evaluateAll((es) => es.map((e) => e.dataset.catalogKey));
    assert.equal(new Set(after).size, after.length);
    // Rapid replacement of a query must not append a late response to the newer query.
    const box = area.getByRole("searchbox");
    await page.route("**/unified-catalog-api/page?*", async (route) => {
      const q = new URL(route.request().url()).searchParams.get("q");
      if (q === "never-a-match") {
        await new Promise((r) => setTimeout(r, 450));
      }
      try {
        await route.continue();
      } catch {}
    });
    await box.fill("never-a-match");
    await box.fill("背包");
    await area.getByRole("checkbox", { name: "仅显示商品" }).check();
    await expect(cards).toHaveCount(4);
    await page.waitForTimeout(600);
    await expect(cards).toHaveCount(4);
    await page.close();
    results.push({
      retry: true,
      revisionRecovery: true,
      cancellation: true,
      nativePages: fixture.listCalls,
    });
  }
  console.log("PASS unified catalogue browser", JSON.stringify(results));
  if (out)
    await writeFile(
      path.join(out, "unified-browser.json"),
      JSON.stringify({ audit: meta.audit, results }, null, 2),
    );
} finally {
  if (browser) await browser.close();
  try {
    process.kill(-next.pid, "SIGTERM");
  } catch {}
  if (next.exitCode === null) await once(next, "exit");
  if (fixture) {
    fixture.server.closeAllConnections();
    await new Promise((resolve) => fixture.server.close(resolve));
  }
}
