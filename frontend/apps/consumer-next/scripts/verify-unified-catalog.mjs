import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  classifyPublished,
  classifyReferenceItem,
  queryCatalog,
  reconcileCatalog,
} from "../src/lib/unified-catalog-model.ts";

const item = (id, code, category = "material", points = "50") => ({
  id,
  code,
  name: code,
  category,
  description: "",
  rarity: "普通",
  icon: "",
  points,
  displayOnly: false,
  kind: "ITEM",
  version: 1,
});
const pal = (id, code, name, category = "pal_special", rarity = "传奇") => ({
  ...item(id, code, category),
  name,
  kind: "PAL_PRESET",
  rarity,
});
const library = {
  items: [
    { code: "shared", name: "同组资料", category: "普通道具", tag: "材料" },
    { code: "shared", name: "同编码第二资料", category: "设计图" },
    { code: "blueprint", name: "设计图", category: "设计图" },
    { code: "trophy", name: "讨伐证明", category: "讨伐证明" },
    { code: "unclassified", name: "未知条目", category: "未知分类" },
  ],
  pals: [
    { code: "shared", name: "不同组的同编码", rarity: 7 },
    { code: "GYM_ref", name: "佐伊 &amp; 暴电熊（塔主）", rarity: 5 },
    { code: "BOSS_NPC", name: "通缉犯", rarity: 1 },
  ],
};
const published = [
  item("one", "shared", "material", "9007199254740993"),
  item("two", "shared", "material", "9007199254740992"),
  pal("p1", "PREDATOR_foo", "foo(掠食Boss)"),
  pal("p2", "OIL", "foo(油田Boss)"),
  pal("p3", "GYM_foo_Otomo", "佐伊 & 暴电熊(塔主Boss)"),
  pal("p4", "GYM_foo_2", "佐伊 & 暴电熊(困难塔主Boss)"),
  pal("p5", "SUMMON_foo", "杰诺贝达(塔主小弟Boss)"),
  pal("p6", "Boss_Anubis", "阿努比斯"),
  pal("p7", "unknown", "来源特殊但未明确"),
  pal("p8", "rare", "稀有帕鲁", "pal", "稀有"),
  pal("p9", "normal", "普通形态", "pal", "史诗"),
];
const { rows, audit } = reconcileCatalog(library, published);
assert.equal(audit.libraryEntries, 8);
assert.equal(audit.publishedEntries, 11);
assert.equal(audit.matchedLibraryEntries, 2);
assert.equal(audit.matchedListings, 2);
assert.equal(audit.libraryOnlyEntries, 6);
assert.equal(audit.listingOnly, 9);
assert.equal(rows.length, 17);
assert.equal(audit.ambiguousJoinKeys.length, 1);
assert.equal(audit.classificationDrift.length, 2);
assert.equal(rows.find((r) => r.key === "reference:pal:shared").leaf, "otherpal");
assert.equal(rows.find((r) => r.code === "GYM_ref").name, "佐伊 & 暴电熊（塔主）");
assert.equal(rows.find((r) => r.code === "GYM_ref").leaf, "tower_normal");
assert.equal(rows.find((r) => r.code === "BOSS_NPC").leaf, "otherpal");
assert.deepEqual(
  published.slice(2).map((p) => classifyPublished(p).leaf),
  [
    "rage",
    "oil",
    "tower_boss",
    "tower_hard",
    "tower_boss",
    "boss_normal",
    "special_other",
    "rare",
    "normal",
  ],
);
assert.deepEqual(library.items.slice(2).map(classifyReferenceItem), [
  "blueprint",
  "trophy",
  "other",
]);
const base = {
  group: "item",
  category: "all",
  form: "all",
  sub: "all",
  q: "",
  sort: "default",
  onlyProducts: false,
};
const filter = (q) => queryCatalog(rows, { ...base, ...q });
assert.deepEqual(
  filter({ sort: "asc" })
    .filter((r) => r.listing)
    .map((r) => r.listing.id),
  ["two", "one"],
);
assert.deepEqual(
  filter({ sort: "desc" })
    .filter((r) => r.listing)
    .map((r) => r.listing.id),
  ["one", "two"],
);
assert.equal(filter({ onlyProducts: true }).length, 2);
assert.equal(filter({ q: "第二资料" }).length, 2);
assert.deepEqual(
  filter({ group: "pal", category: "special", form: "boss", sub: "rage" }).map((r) => r.listing.id),
  ["p1"],
);
const rageQuery = { group: "pal", category: "special", form: "boss", sub: "rage" };
const renamed = filter(rageQuery)[0];
assert.equal(renamed.name, "foo(狂暴化的)");
assert.equal(renamed.listing.name, "foo(掠食Boss)");
assert.equal(renamed.code, "PREDATOR_foo");
assert.deepEqual(filter({ ...rageQuery, q: "掠食Boss" }), filter({ ...rageQuery, q: "狂暴化的" }));
assert.equal(filter({ group: "pal", category: "special", form: "tower" }).length, 4);
assert.throws(() => reconcileCatalog(library, [published[0], published[0]]), /duplicate/);
console.log(
  "PASS source preservation, exact composite match, ambiguities/drift, all taxonomy leaves, global search and lossless BigInt sorting",
);

if (process.env.CATALOG_RECONCILE_PUBLISHED_PATH) {
  // Optional explicit read-only snapshot; never fetch production or commit it.
  const fullLibrary = JSON.parse(
    await readFile(new URL("../public/pal-catalog/library.json", import.meta.url), "utf8"),
  );
  const fullPublished = JSON.parse(
    await readFile(process.env.CATALOG_RECONCILE_PUBLISHED_PATH, "utf8"),
  );
  const full = reconcileCatalog(fullLibrary, fullPublished);
  assert.equal(full.audit.libraryEntries, fullLibrary.items.length + fullLibrary.pals.length);
  assert.equal(full.audit.publishedEntries, fullPublished.length);
  assert.equal(
    full.audit.matchedLibraryEntries + full.audit.libraryOnlyEntries,
    full.audit.libraryEntries,
  );
  assert.equal(full.audit.matchedListings + full.audit.listingOnly, full.audit.publishedEntries);
  for (const group of ["item", "pal"]) {
    const all = queryCatalog(full.rows, { ...base, group });
    assert.equal(new Set(all.map((r) => r.key)).size, all.length);
    assert.equal(all.length, full.rows.filter((r) => r.group === group).length);
    const paged = Array.from({ length: Math.ceil(all.length / 24) }, (_, i) =>
      all.slice(i * 24, i * 24 + 24),
    ).flat();
    assert.deepEqual(paged, all);
  }
  const enraged = queryCatalog(full.rows, { ...base, ...rageQuery });
  assert.equal(enraged.length, 43);
  assert.ok(
    enraged.every(
      (row) =>
        row.name.includes("狂暴化的") &&
        !row.name.includes("掠食") &&
        row.listing.name.includes("掠食Boss") &&
        row.code.startsWith("PREDATOR_"),
    ),
  );
  assert.deepEqual(queryCatalog(full.rows, { ...base, ...rageQuery, q: "掠食Boss" }), enraged);
  assert.deepEqual(queryCatalog(full.rows, { ...base, ...rageQuery, q: "狂暴化的" }), enraged);
  console.log("PASS all 43 Enraged names, code/source unchanged, old/new naming search compatible");
  console.log("RECONCILIATION", JSON.stringify(full.audit));
}
