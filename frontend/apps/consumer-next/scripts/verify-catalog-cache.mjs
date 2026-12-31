import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolveCatalogIcon } from "../src/lib/catalog-icons.ts";

// Run against the local production build. Never inspect a production/private origin.
const origin = new URL(process.env.CATALOG_CACHE_TEST_ORIGIN ?? "http://127.0.0.1:3004");
assert.equal(origin.protocol, "http:");
assert.equal(origin.hostname, "127.0.0.1");
assert.equal(origin.pathname, "/");
const target = resolveCatalogIcon("icons/items/AIcore.webp");
assert.ok(target);
const hash = target.src.split("/").at(-1).slice(0, -5);
const hashed = await fetch(new URL(target.src, origin));
assert.equal(hashed.status, 200);
assert.match(hashed.headers.get("content-type"), /^image\/webp\b/);
assert.match(
  hashed.headers.get("cache-control"),
  /\bpublic\b.*\bmax-age=31536000\b.*\bimmutable\b/,
);
assert.equal(hashed.headers.get("x-content-type-options"), "nosniff");
assert.equal(hashed.headers.get("x-frame-options"), "SAMEORIGIN");
assert.equal(
  createHash("sha256")
    .update(Buffer.from(await hashed.arrayBuffer()))
    .digest("hex"),
  hash,
);

const fixed = await fetch(new URL("/pal-catalog/icons/items/AIcore.webp", origin));
assert.equal(fixed.status, 200);
assert.match(
  fixed.headers.get("cache-control"),
  /\bpublic\b.*\bmax-age=3600\b.*\bmust-revalidate\b/,
);
assert.doesNotMatch(fixed.headers.get("cache-control"), /\bimmutable\b/);
await fixed.arrayBuffer();
const manifest = await fetch(new URL("/pal-catalog/icons/hashed/manifest.json", origin));
assert.equal(manifest.status, 200);
assert.doesNotMatch(manifest.headers.get("cache-control") ?? "", /\bimmutable\b/);
await manifest.arrayBuffer();
const missing = await fetch(new URL(`/pal-catalog/icons/hashed/${"0".repeat(64)}.webp`, origin));
assert.equal(missing.status, 404);
assert.doesNotMatch(
  missing.headers.get("cache-control") ?? "",
  /\bimmutable\b/,
  "Missing bytes must not receive a long immutable cache TTL",
);
const health = await fetch(new URL("/healthz", origin));
assert.equal(health.status, 200);
assert.doesNotMatch(health.headers.get("cache-control") ?? "", /\bimmutable\b/);

const requireFromConsumer = createRequire(new URL("../../consumer/package.json", import.meta.url));
const { chromium } = requireFromConsumer("playwright");
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const url = new URL(target.src, origin).href;
  const samples = [];
  async function load(index) {
    let request;
    const observed = { fromDiskCache: false, servedFromCache: false, encodedDataLength: null };
    const started = (e) => {
      if (e.request.url === url) request = e.requestId;
    };
    const cached = (e) => {
      if (e.requestId === request) observed.servedFromCache = true;
    };
    const response = (e) => {
      if (e.requestId === request) observed.fromDiskCache = Boolean(e.response.fromDiskCache);
    };
    const finished = (e) => {
      if (e.requestId === request) observed.encodedDataLength = e.encodedDataLength;
    };
    cdp.on("Network.requestWillBeSent", started);
    cdp.on("Network.requestServedFromCache", cached);
    cdp.on("Network.responseReceived", response);
    cdp.on("Network.loadingFinished", finished);
    try {
      // Two different documents on the same site, one fresh browser context.
      // This avoids observing only the current element's already-decoded image.
      await page.goto(new URL(`/robots.txt?catalog-cache-test=${index}`, origin).href);
      const dimensions = await page.evaluate(
        (path) =>
          new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
            image.onerror = reject;
            image.src = path;
            document.body.append(image);
          }),
        target.src,
      );
      assert.deepEqual(dimensions, [160, 160]);
      await page.waitForTimeout(80);
      assert.ok(request, "CDP observed the actual image request");
      samples.push(observed);
    } finally {
      cdp.off("Network.requestWillBeSent", started);
      cdp.off("Network.requestServedFromCache", cached);
      cdp.off("Network.responseReceived", response);
      cdp.off("Network.loadingFinished", finished);
    }
  }
  await load(1);
  await load(2);
  assert.equal(
    samples[0].servedFromCache || samples[0].fromDiskCache,
    false,
    "Cold resource request must go over HTTP",
  );
  assert.ok(
    samples[1].servedFromCache || samples[1].fromDiskCache,
    "Second document reuses the browser HTTP cache",
  );
  console.log(
    JSON.stringify(
      {
        hashed: hashed.headers.get("cache-control"),
        fixed: fixed.headers.get("cache-control"),
        missing: missing.headers.get("cache-control"),
        manifest: manifest.headers.get("cache-control"),
        health: health.headers.get("cache-control"),
        chromium: samples,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
