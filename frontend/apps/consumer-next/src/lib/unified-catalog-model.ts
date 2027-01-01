// A source-preserving index: exact code + domain, never fuzzy names/rarity.
export type CatalogGroup = "item" | "pal";
export const itemCategories = [
  ["material", "基础材料", "Materials"],
  ["pal_sphere", "帕鲁球", "Pal spheres"],
  ["food", "食材", "Food"],
  ["medicine", "药品", "Medicine"],
  ["ammo", "弹药", "Ammo"],
  ["weapon", "武器", "Weapons"],
  ["armor", "防具与套装", "Armor"],
  ["accessory", "饰品", "Accessories"],
  ["glider", "滑翔伞", "Gliders"],
  ["pal_gear", "鞍具", "Pal gear"],
  ["skill_card", "技能果实", "Skill fruits"],
  ["book", "书", "Books"],
  ["implant", "植入体", "Implants"],
  ["egg", "帕鲁蛋", "Eggs"],
  ["fishing", "钓鱼", "Fishing"],
  ["blueprint", "设计图", "Blueprints"],
  ["trophy", "讨伐证明", "Trophies"],
  ["other", "其他", "Other"],
] as const;
export const palCategories = [
  ["normal", "普通帕鲁", "Ordinary pals"],
  ["special", "特殊形态", "Special forms"],
  ["rare", "稀有", "Rare"],
  ["otherpal", "其他", "Other"],
] as const;
export const specialCategories = [
  ["boss", "Boss", "Boss"],
  ["tower", "塔主", "Tower leaders"],
  ["special_other", "其他", "Other"],
] as const;
export const bossCategories = [
  ["boss_normal", "普通 Boss", "Ordinary Boss"],
  ["rage", "狂暴化的", "Enraged"],
  ["oil", "油田Boss", "Oil rig Boss"],
] as const;
export const towerCategories = [
  ["tower_normal", "塔主", "Tower leader"],
  ["tower_boss", "塔主Boss", "Tower Boss"],
  ["tower_hard", "困难塔主Boss", "Hard Tower Boss"],
] as const;

export type CatalogLeaf = (
  | typeof itemCategories
  | typeof palCategories
  | typeof specialCategories
  | typeof bossCategories
  | typeof towerCategories
)[number][0];
export type ItemReference = {
  code: string;
  name: string;
  category?: string;
  rarity?: string | number;
  tier?: number;
  level?: number;
  tag?: string;
  icon?: string;
};
export type CatalogLibrary = { items: ItemReference[]; pals: ItemReference[] };
export type PublishedCatalogEntry = {
  id: string;
  category: string;
  code: string;
  name: string;
  description: string;
  rarity: string;
  icon: string;
  points: string;
  displayOnly: boolean;
  kind: string;
  version: number;
};
export type UnifiedCatalogRow = {
  key: string;
  group: CatalogGroup;
  leaf: CatalogLeaf;
  code: string;
  name: string;
  icon: string;
  rarity: string;
  listing: PublishedCatalogEntry | null;
  references: ItemReference[];
};
export type CatalogAudit = {
  libraryEntries: number;
  publishedEntries: number;
  uniqueLibraryKeys: number;
  matchedLibraryEntries: number;
  matchedListings: number;
  libraryOnlyEntries: number;
  listingOnly: number;
  totalCards: number;
  ambiguousJoinKeys: { key: string; listings: number; references: number }[];
  classificationDrift: { key: string; publishedCategory: string; referenceCategory: string }[];
  unclassified: Record<string, number>;
  countsByLeaf: Record<string, number>;
};
export type CatalogQuery = {
  group: CatalogGroup;
  category: string;
  form: string;
  sub: string;
  q: string;
  sort: "default" | "asc" | "desc" | "name";
  onlyProducts: boolean;
};
export type CatalogArtwork = { src: string; srcSet: string; width: number; height: number };
export type CatalogCard = {
  key: string;
  group: CatalogGroup;
  leaf: CatalogLeaf;
  code: string;
  name: string;
  rarity: string;
  listingId: string | null;
  points: string | null;
  displayOnly: boolean;
  referenceCount: number;
  artwork: CatalogArtwork | null;
};
export type CatalogDetail = CatalogCard & { description: string; references: ItemReference[] };
export type UnifiedCatalogMeta = { revision: string; catalogRevision: string; audit: CatalogAudit };
export type UnifiedCatalogPage = {
  revision: string;
  rows: CatalogCard[];
  total: number;
  nextOffset: number | null;
};

const itemCategoryCodes = new Set<string>(itemCategories.map(([key]) => key));
const bosses: readonly CatalogLeaf[] = ["boss_normal", "rage", "oil"];
const towers: readonly CatalogLeaf[] = ["tower_normal", "tower_boss", "tower_hard"];
const special: readonly CatalogLeaf[] = [...bosses, ...towers, "special_other"];
const libraryCategoryMap: Record<string, CatalogLeaf> = {
  伙伴装备: "pal_gear",
  帕鲁增益饰品道具: "accessory",
  帕鲁球: "pal_sphere",
  弹药: "ammo",
  技能果实: "skill_card",
  武器: "weapon",
  药品: "medicine",
  "蛋！": "egg",
  讨伐证明: "trophy",
  设计图: "blueprint",
  "钓鱼🐟️": "fishing",
  防具与套装: "armor",
  食物: "food",
};
const compositeKey = (group: CatalogGroup, code: string) => group + ":" + code;
export function catalogLabel(leaf: string, en: boolean): string {
  const labels = [
    ...itemCategories,
    ...palCategories,
    ...specialCategories,
    ...bossCategories,
    ...towerCategories,
  ];
  const found = labels.find(([code]) => code === leaf);
  return found ? found[en ? 2 : 1] : en ? "Other" : "其他";
}
export function classifyReferenceItem(ref: ItemReference): CatalogLeaf {
  const tag = ref.tag ?? "";
  if (ref.category === "词条与词书") return /植入体|改造/.test(tag) ? "implant" : "book";
  if (ref.category === "普通道具") {
    if (tag.includes("滑翔")) return "glider";
    if (tag.includes("书籍")) return "book";
    if (tag === "饰品") return "accessory";
    if (/材料|素材|种子|建材|宝石/.test(tag)) return "material";
  }
  return libraryCategoryMap[ref.category ?? ""] ?? "other";
}
// Published "pal_special" is authoritative. For library-only records (which also
// contain NPCs), do not infer a Pal Boss from a BOSS_ prefix or numeric rarity.
function explicitSpecial(
  name: string,
  code: string,
  publishedSpecial: boolean,
): CatalogLeaf | undefined {
  if (name.includes("困难塔主Boss")) return "tower_hard";
  if (/塔主(?:小弟)?Boss/.test(name)) return "tower_boss";
  if (name.includes("塔主")) return "tower_normal";
  if (/掠食|狂暴化/.test(name) || code.startsWith("PREDATOR_")) return "rage";
  if (name.includes("油田Boss") || (publishedSpecial && code.endsWith("_Oilrig"))) return "oil";
  if (name.includes("Boss") || (publishedSpecial && /^boss_/i.test(code))) return "boss_normal";
  return publishedSpecial ? "special_other" : undefined;
}
export function classifyPublished(entry: PublishedCatalogEntry): {
  group: CatalogGroup;
  leaf: CatalogLeaf;
} {
  const isPal =
    entry.kind === "PAL_PRESET" || entry.category === "pal" || entry.category === "pal_special";
  if (!isPal)
    return {
      group: "item",
      leaf: itemCategoryCodes.has(entry.category) ? (entry.category as CatalogLeaf) : "other",
    };
  const variant = explicitSpecial(entry.name, entry.code, entry.category === "pal_special");
  return {
    group: "pal",
    leaf:
      variant ??
      (entry.category === "pal" ? (entry.rarity === "稀有" ? "rare" : "normal") : "otherpal"),
  };
}
function classifyReferencePal(ref: ItemReference): CatalogLeaf {
  return explicitSpecial(ref.name, ref.code, false) ?? "otherpal";
}
// The source contains ampersand entities in a few tower names; render as text, never HTML.
/** R01 user-selected form terminology; underlying source names and IDs stay intact. */
export const catalogDisplayName = (leaf: CatalogLeaf, source: string) =>
  leaf === "rage" ? source.replace(/掠食(?:Boss)?/g, "狂暴化的") : source;
const displayName = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
export function reconcileCatalog(library: CatalogLibrary, published: PublishedCatalogEntry[]) {
  const refs = new Map<string, ItemReference[]>(),
    listings = new Map<string, number>(),
    ids = new Set<string>();
  for (const [group, items] of [
    ["item", library.items],
    ["pal", library.pals],
  ] as const) {
    for (const raw of items) {
      if (!raw.code || !raw.name) throw Error("Invalid catalogue reference identity");
      const key = compositeKey(group, raw.code);
      const values = refs.get(key) ?? [];
      values.push({ ...raw, name: displayName(raw.name) });
      refs.set(key, values);
    }
  }
  const rows: UnifiedCatalogRow[] = [],
    classificationDrift: CatalogAudit["classificationDrift"] = [];
  for (const entry of published) {
    if (!entry.id || !entry.code || !entry.name || ids.has(entry.id) || !/^\d+$/.test(entry.points))
      throw Error("Invalid or duplicate published listing identity");
    ids.add(entry.id);
    const { group, leaf } = classifyPublished(entry);
    const key = compositeKey(group, entry.code),
      reference = refs.get(key) ?? [];
    listings.set(key, (listings.get(key) ?? 0) + 1);
    // Keep the published classification and record actual conflicting reference classes.
    if (group === "item") {
      for (const doc of reference) {
        const refLeaf = classifyReferenceItem(doc);
        if (refLeaf !== leaf && refLeaf !== "other")
          classificationDrift.push({ key, publishedCategory: leaf, referenceCategory: refLeaf });
      }
    }
    rows.push({
      key: "listing:" + entry.id,
      group,
      leaf,
      code: entry.code,
      name: catalogDisplayName(leaf, entry.name),
      icon: entry.icon || reference.find((r) => r.icon)?.icon || "",
      rarity: entry.rarity,
      listing: entry,
      references: reference,
    });
  }
  let matchedLibraryEntries = 0,
    matchedListings = 0,
    libraryOnlyEntries = 0;
  const ambiguousJoinKeys: CatalogAudit["ambiguousJoinKeys"] = [];
  for (const [key, docs] of refs) {
    const n = listings.get(key) ?? 0;
    if (docs.length > 1 || n > 1)
      ambiguousJoinKeys.push({ key, listings: n, references: docs.length });
    if (n > 0) {
      matchedLibraryEntries += docs.length;
      matchedListings += n;
      continue;
    }
    libraryOnlyEntries += docs.length;
    const group = key.startsWith("item:") ? "item" : "pal";
    const doc = docs[0];
    const candidates = new Set(
      docs.map((d) => (group === "item" ? classifyReferenceItem(d) : classifyReferencePal(d))),
    );
    const leaf =
      candidates.size === 1 ? [...candidates][0] : group === "item" ? "other" : "otherpal";
    rows.push({
      key: "reference:" + key,
      group,
      leaf,
      code: doc.code,
      name: catalogDisplayName(leaf, doc.name),
      icon: docs.find((d) => d.icon)?.icon ?? "",
      rarity: group === "item" && typeof doc.rarity === "string" ? doc.rarity : "",
      listing: null,
      references: docs,
    });
  }
  for (const [key, n] of listings)
    if (n > 1 && !refs.has(key)) ambiguousJoinKeys.push({ key, listings: n, references: 0 });
  const countsByLeaf: Record<string, number> = {},
    unclassified: Record<string, number> = {};
  for (const r of rows) {
    const key = r.group + ":" + r.leaf;
    countsByLeaf[key] = (countsByLeaf[key] ?? 0) + 1;
    if (r.leaf === "other" || r.leaf === "otherpal" || r.leaf === "special_other")
      unclassified[key] = (unclassified[key] ?? 0) + 1;
  }
  const audit: CatalogAudit = {
    libraryEntries: library.items.length + library.pals.length,
    publishedEntries: published.length,
    uniqueLibraryKeys: refs.size,
    matchedLibraryEntries,
    matchedListings,
    libraryOnlyEntries,
    listingOnly: published.length - matchedListings,
    totalCards: rows.length,
    ambiguousJoinKeys,
    classificationDrift,
    unclassified,
    countsByLeaf,
  };
  if (
    audit.matchedLibraryEntries + audit.libraryOnlyEntries !== audit.libraryEntries ||
    audit.matchedListings + audit.listingOnly !== audit.publishedEntries ||
    rows.filter((r) => r.listing).length !== audit.publishedEntries ||
    new Set(rows.map((r) => r.key)).size !== rows.length
  )
    throw Error("Catalogue reconciliation failed");
  return { rows, audit };
}
const contains = (values: (string | undefined)[], q: string) =>
  values.some((v) => v?.toLocaleLowerCase().includes(q));
export function queryCatalog(rows: UnifiedCatalogRow[], q: CatalogQuery): UnifiedCatalogRow[] {
  const term = q.q.trim().toLocaleLowerCase();
  const result = rows.filter((r) => {
    if (r.group !== q.group || (q.onlyProducts && !r.listing)) return false;
    if (q.category && q.category !== "all") {
      if (q.category === "special") {
        if (!special.includes(r.leaf)) return false;
        if (q.form === "boss" && !bosses.includes(r.leaf)) return false;
        if (q.form === "tower" && !towers.includes(r.leaf)) return false;
        if (q.form === "special_other" && r.leaf !== "special_other") return false;
        if (q.sub && q.sub !== "all" && r.leaf !== q.sub) return false;
      } else if (r.leaf !== q.category) return false;
    }
    return (
      !term ||
      contains(
        [r.name, r.code, r.listing?.name, ...r.references.flatMap((d) => [d.name, d.code, d.tag])],
        term,
      )
    );
  });
  if (q.sort === "default") {
    // Keep each source's stable order inside each category, while interleaving
    // three published cards with one reference-only card. The combined catalog
    // shows both sources without forcing the reader through all priced listings.
    const order =
      q.group === "item"
        ? itemCategories.map(([leaf]) => leaf)
        : ["normal", ...bosses, ...towers, "special_other", "rare", "otherpal"];
    const grouped = new Map<string, UnifiedCatalogRow[]>();
    for (const row of result) {
      const group = grouped.get(row.leaf) ?? [];
      group.push(row);
      grouped.set(row.leaf, group);
    }
    const arranged: UnifiedCatalogRow[] = [];
    for (const leaf of order) {
      const group = grouped.get(leaf) ?? [],
        products = group.filter((r) => r.listing),
        references = group.filter((r) => !r.listing);
      let i = 0,
        j = 0;
      while (i < products.length || j < references.length) {
        arranged.push(...products.slice(i, i + 3));
        i += 3;
        if (j < references.length) arranged.push(references[j++]);
      }
    }
    if (arranged.length !== result.length) throw Error("Unmapped catalogue leaf");
    return arranged;
  }
  // Sorting is global before slicing; stable native order is the tie breaker.
  if (q.sort === "asc" || q.sort === "desc")
    result.sort((a, b) => {
      if (!a.listing || !b.listing) return a.listing ? -1 : b.listing ? 1 : 0;
      const x = BigInt(a.listing.points),
        y = BigInt(b.listing.points);
      return (x < y ? -1 : x > y ? 1 : 0) * (q.sort === "asc" ? 1 : -1);
    });
  if (q.sort === "name")
    result.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.code.localeCompare(b.code));
  return result;
}
