import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { contentHash, encodeCatalogThumbnail } from "./build-catalog-icons.mjs";
import { resolveCatalogIcon } from "../src/lib/catalog-icons.ts";

const require = createRequire(import.meta.url);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");
const base = fileURLToPath(new URL("../public/pal-catalog/icons", import.meta.url));
const manifest = JSON.parse(await readFile(join(base, "hashed/manifest.json"), "utf8"));
const icons = manifest.icons;
const pattern = /^[A-Za-z0-9_.-]+\.(?:webp|png)$/;
const expected = [];
for (const kind of ["items", "pals"]) {
  for (const entry of await readdir(join(base, kind), { withFileTypes: true })) {
    if (entry.isFile() && pattern.test(entry.name)) expected.push(`icons/${kind}/${entry.name}`);
  }
}
assert.deepEqual(
  Object.keys(icons).sort(),
  expected.sort(),
  "Every available catalog icon is mapped",
);
const declared = new Map();
for (const [key, value] of Object.entries(icons)) {
  assert.equal(contentHash(await readFile(join(base, key.slice("icons/".length)))), value.source);
  const resolved = resolveCatalogIcon(key);
  assert.deepEqual(resolved, resolveCatalogIcon(`/pal-catalog/${key}`));
  assert.deepEqual(resolved, {
    src: `/pal-catalog/icons/hashed/${value.small}.webp`,
    srcSet: `/pal-catalog/icons/hashed/${value.small}.webp 160w, /pal-catalog/icons/hashed/${value.large}.webp 320w`,
    width: 160,
    height: 160,
  });
  declared.set(value.small, 160);
  declared.set(value.large, 320);
}
for (const [hash, size] of declared) {
  const bytes = await readFile(join(base, "hashed", `${hash}.webp`));
  assert.equal(contentHash(bytes), hash, "URL content digest must match actual bytes");
  const meta = await sharp(bytes).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, size);
  assert.equal(meta.height, size);
}
const generated = (await readdir(join(base, "hashed"))).filter((name) =>
  /^[0-9a-f]{64}\.webp$/.test(name),
);
assert.equal(generated.length, declared.size, "No stale or duplicate generated files");
for (const input of [
  "",
  "icons/items/not_found.webp",
  "/pal-catalog/icons/items/not_found.webp",
  "https://example.org/a.webp",
  "icons/items/../x.webp",
  "icons/pals/x.webp?secret",
  "/api/user",
  "icons/hashed/abc.webp",
]) {
  assert.equal(
    resolveCatalogIcon(input),
    null,
    `Invalid/missing artwork must not resolve: ${input}`,
  );
}
// Actual encoder + actual content hash: identical input produces identical URLs;
// meaningful pixel changes produce new bytes and a different immutable URL.
const create = (background) =>
  sharp({ create: { width: 80, height: 40, channels: 4, background } })
    .png()
    .toBuffer();
const first = await create({ r: 10, g: 20, b: 30, alpha: 1 });
const second = await create({ r: 200, g: 20, b: 30, alpha: 1 });
for (const size of [160, 320]) {
  const a = await encodeCatalogThumbnail(first, size);
  const repeated = await encodeCatalogThumbnail(first, size);
  const changed = await encodeCatalogThumbnail(second, size);
  assert.equal(
    contentHash(a),
    contentHash(repeated),
    "Same bytes must retain the same content address",
  );
  assert.notEqual(
    contentHash(a),
    contentHash(changed),
    "Changing artwork pixels must change the content address",
  );
  const meta = await sharp(a).metadata();
  assert.equal(meta.width, size);
  assert.equal(meta.height, size);
  const { data, info } = await sharp(a).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.equal(data[3], 0, "Non-square artwork must be transparently letterboxed, not stretched");
}
console.log(
  `PASS: ${expected.length} original mappings, ${declared.size} content-addressed WebP outputs, missing/invalid fallback, deterministic digest, 160/320 dimensions and transparent containment.`,
);
