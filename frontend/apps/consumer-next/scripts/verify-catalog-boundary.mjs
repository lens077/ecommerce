// Regression for the production gateway's unambiguous request-body boundary.
// Run with the same supported Node release used in deployment; no external traffic.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";

const records = [];
const revision = "fixture-revision";
const product = {
  listingId: "fixture-id",
  categoryCode: "material",
  gameCode: "BACKPACK",
  name: "背包",
  description: "local fixture",
  rarity: "common",
  points: "9007199254740993",
  displayOnly: true,
  kind: "item",
  sourceVersion: 1,
};
const send = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(data),
  });
  res.end(data);
};
const gateway = createServer(async (req, res) => {
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const bytes = Buffer.concat(body);
  const method = req.url?.split("/").at(-1);
  const record = {
    method,
    contentLength: req.headers["content-length"],
    transferEncoding: req.headers["transfer-encoding"],
    bytes: bytes.length,
    scope: req.headers["x-consumer-next-scope"],
    cookie: req.headers.cookie,
    authorization: req.headers.authorization,
  };
  records.push(record);
  console.log("boundary", JSON.stringify(record));
  if (
    req.method !== "POST" ||
    record.transferEncoding ||
    record.contentLength !== String(bytes.length) ||
    record.scope !== "public-ssr" ||
    record.cookie ||
    record.authorization
  ) {
    return send(res, 400, {
      code: "invalid_argument",
      message: "AMBIGUOUS_REQUEST_BOUNDARY",
    });
  }
  const input = JSON.parse(bytes.toString());
  if (method === "ListCatalogCategories") {
    return send(res, 200, { revision, categories: [{ code: "material", name: "基础材料" }] });
  }
  if (method === "GetCatalogProduct") {
    if (input.listingId === "missing")
      return send(res, 404, { code: "not_found", message: "missing" });
    assert.equal(input.listingId, product.listingId);
    assert.equal(input.revision, revision);
    return send(res, 200, { revision, product });
  }
  if (method === "ListCatalogProducts") {
    if (input.query === "timeout") {
      // The application must terminate this request using its existing 5s deadline.
      const timer = setTimeout(() => send(res, 200, { revision, products: [], total: 0 }), 8000);
      res.on("close", () => clearTimeout(timer));
      return;
    }
    if (input.query === "stale")
      return send(res, 400, { code: "failed_precondition", message: "stale" });
    if (input.query === "outage") return send(res, 503, { code: "unavailable", message: "outage" });
    assert.equal(input.revision, revision);
    assert.equal(input.query, "背包");
    assert.equal(input.offset, 24);
    assert.equal(input.limit, 24);
    return send(res, 200, { revision, products: [product], total: 31 });
  }
  send(res, 404, { code: "not_found" });
});
gateway.listen(0, "127.0.0.1");
await once(gateway, "listening");

const portProbe = createServer().listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const standalone = process.env.CATALOG_BOUNDARY_STANDALONE === "1";
const next = spawn(
  process.execPath,
  standalone
    ? [".next/standalone/apps/consumer-next/server.js"]
    : ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
  {
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      ...(standalone ? { HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production" } : {}),
      CONSUMER_NEXT_GATEWAY_URL: `http://127.0.0.1:${gateway.address().port}`,
      CONSUMER_NEXT_PUBLIC_URL: origin,
    },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  },
);
async function request(path, expected) {
  const r = await fetch(origin + path, {
    headers: { Cookie: "fixture-only=1" },
    signal: AbortSignal.timeout(15000),
  });
  const result = await r.json();
  assert.equal(r.status, expected, `${path}: ${JSON.stringify(result)}`);
  return result;
}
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
  assert.ok(ready, "Next readiness");
  const categories = await request("/zh/catalog-api/categories", 200);
  assert.equal(categories.revision, revision);
  assert.equal(categories.categories[0].name, "基础材料");
  const search = await request(
    "/en/catalog-api/products?" +
      new URLSearchParams({ revision, q: "背包", offset: "24", limit: "24" }),
    200,
  );
  assert.equal(search.total, 31);
  assert.equal(search.products[0].name, "背包");
  assert.equal(search.products[0].points, product.points);
  const detail = await request(`/zh/catalog-api/product?revision=${revision}&id=fixture-id`, 200);
  assert.equal(detail.product.description, "local fixture");
  assert.deepEqual(await request(`/en/catalog-api/product?revision=${revision}&id=missing`, 404), {
    error: "catalog_request_failed",
  });
  assert.deepEqual(await request(`/en/catalog-api/products?revision=${revision}&q=stale`, 409), {
    error: "catalog_changed",
  });
  assert.deepEqual(await request(`/zh/catalog-api/products?revision=${revision}&q=outage`, 503), {
    error: "catalog_request_failed",
  });
  const started = Date.now();
  assert.deepEqual(await request(`/zh/catalog-api/products?revision=${revision}&q=timeout`, 503), {
    error: "catalog_request_failed",
  });
  assert.ok(Date.now() - started < 7300, "5s upstream deadline must stop the request");
  assert.equal(records.length, 7);
  console.log(
    "PASS categories, UTF-8 search/pagination and detail, 404/409/503 and timeout; 7 exact Content-Length, no chunked/auth/cookie leakage",
  );
} finally {
  if (next.exitCode === null) {
    try {
      process.kill(-next.pid, "SIGTERM");
    } catch {}
    await once(next, "exit");
  }
  gateway.closeAllConnections();
  await new Promise((resolve) => gateway.close(resolve));
}
