// Exercise the storefront without sending requests to a gateway or reading a user session.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = "http://127.0.0.1:3004";
const browser = await chromium.launch();
try {
  for (const [lang, width] of [
    ["zh", 1440],
    ["zh", 390],
    ["en", 375],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    const queries = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname !== "/api/search.v1.SearchService/Search")
        return route.fulfill({ status: 401, json: {} });
      const { name } = request.postDataJSON();
      queries.push(name);
      if (name === "offline") return route.fulfill({ status: 502, json: {} });
      if (name === "empty") return route.fulfill({ json: {} });
      if (name === "slow") await new Promise((resolve) => setTimeout(resolve, 600));
      const products = [25, 12].map((price, i) => ({
        id: i + 1,
        name: `${name}-${i}`,
        price,
        spuCode: `LAMP-${i}`,
        status: "online",
        mainMediaUrl: "https://invalid.example/image.png",
      }));
      return route.fulfill({ json: { products } });
    });
    const response = await page.goto(`${base}/${lang}`, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    const input = page.getByRole("searchbox");
    await expect(input).toHaveCount(1);
    assert.deepEqual(queries, []);
    const submit = async (term) => {
      await input.fill(term);
      await input.press("Enter");
    };
    await page.getByRole("button", { name: lang === "zh" ? "台灯" : "Desk lamps" }).click();
    const cards = page.locator("main article");
    await expect(cards).toHaveCount(2);
    assert.equal(queries[0], lang === "zh" ? "台灯" : "Desk lamps");
    await page.getByRole("combobox").selectOption("asc");
    await expect(cards.first().getByRole("link")).toHaveAttribute(
      "href",
      `/${lang}/product/LAMP-1`,
    );
    await expect(cards.first()).toContainText("12.00");
    await expect(cards.first().locator("img")).toHaveCount(0);
    await submit("offline");
    await expect(page.locator("main [role=alert]")).toBeVisible();
    await page.getByRole("button", { name: lang === "zh" ? "重新搜索" : "Retry" }).click();
    await expect.poll(() => queries.filter((q) => q === "offline").length).toBe(2);
    await submit("empty");
    await expect(page.locator("main [role=status]")).toContainText("empty");
    await expect(cards).toHaveCount(0);
    await submit("slow");
    await expect.poll(() => queries.includes("slow")).toBeTruthy();
    await submit("newer");
    await expect(cards.first()).toContainText("newer");
    await page.waitForTimeout(700);
    await expect(cards.first()).toContainText("newer");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.getByRole("button", { name: lang === "zh" ? "返回浏览" : "Back to browse" }).click();
    await expect(input).toBeFocused();
    await expect(cards).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log(`${lang} ${width}: pass (${queries.length} intercepted searches)`);
    await page.close();
  }
} finally {
  await browser.close();
}
