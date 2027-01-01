// Server-only adapter: the library is a static deployment asset, while each
// published listing and its price come from the active Go Product revision.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient, Code, ConnectError } from "@connectrpc/connect";
import { ProductService, type CatalogProduct } from "@/gen/api/product/v1/product_pb";
import { createAnonymousCatalogServerTransport } from "./server-transport";
import { resolveCatalogIcon } from "./catalog-icons";
import {
  reconcileCatalog,
  type CatalogLibrary,
  type PublishedCatalogEntry,
  type UnifiedCatalogRow,
  type CatalogCard,
  type CatalogDetail,
} from "./unified-catalog-model";

const pageSize = 100,
  pageConcurrency = 4,
  maxListings = 50_000;
const row = (p: CatalogProduct): PublishedCatalogEntry => ({
  id: p.listingId,
  category: p.categoryCode,
  code: p.gameCode,
  name: p.name,
  description: p.description,
  rarity: p.rarity,
  icon: p.iconPath,
  points: p.points.toString(),
  displayOnly: p.displayOnly,
  kind: p.kind,
  version: p.sourceVersion,
});
type UnifiedIndex = ReturnType<typeof reconcileCatalog> & {
  revision: string;
  catalogRevision: string;
  byKey: Map<string, UnifiedCatalogRow>;
};
type LibrarySnapshot = { hash: string; library: CatalogLibrary };
let libraryPromise: Promise<LibrarySnapshot> | undefined;
let cached: UnifiedIndex | undefined;
let pending: { key: string; build: Promise<UnifiedIndex> } | undefined;

function librarySnapshot() {
  if (!libraryPromise) {
    libraryPromise = readFile(join(process.cwd(), "public/pal-catalog/library.json"))
      .then((bytes) => {
        const library = JSON.parse(bytes.toString("utf8")) as CatalogLibrary;
        if (!Array.isArray(library.items) || !Array.isArray(library.pals))
          throw Error("Invalid library asset");
        return { hash: createHash("sha256").update(bytes).digest("hex"), library };
      })
      .catch((error) => {
        libraryPromise = undefined;
        throw error;
      });
  }
  return libraryPromise;
}

// Native revision-pinned pages remain the source of truth. No stale or partial
// index becomes visible; the existing RPC detects revision changes mid-scan.
async function loadPublished(catalogRevision: string) {
  const client = createClient(ProductService, createAnonymousCatalogServerTransport());
  const signal = AbortSignal.timeout(20_000);
  const page = (offset: number) =>
    client.listCatalogProducts(
      { revision: catalogRevision, offset, limit: pageSize, sort: "default" },
      { signal, timeoutMs: 5000 },
    );
  const first = await page(0);
  const total = first.total;
  if (!Number.isInteger(total) || total < 0 || total > maxListings)
    throw new ConnectError("Unsupported published catalogue size", Code.DataLoss);
  const validate = (p: typeof first, offset: number) => {
    if (p.revision !== catalogRevision)
      throw new ConnectError("Catalogue revision changed", Code.FailedPrecondition);
    if (p.total !== total || p.products.length !== Math.min(pageSize, total - offset))
      throw new ConnectError("Published catalogue page mismatch", Code.DataLoss);
    return p.products.map(row);
  };
  const result = validate(first, 0);
  for (let offset = pageSize; offset < total; offset += pageSize * pageConcurrency) {
    const offsets = Array.from({ length: pageConcurrency }, (_, i) => offset + i * pageSize).filter(
      (v) => v < total,
    );
    const pages = await Promise.all(offsets.map(page));
    pages.forEach((p, i) => result.push(...validate(p, offsets[i])));
  }
  if (result.length !== total)
    throw new ConnectError("Published catalogue incomplete", Code.DataLoss);
  return result;
}

export async function getUnifiedCatalog(signal: AbortSignal): Promise<UnifiedIndex> {
  const client = createClient(ProductService, createAnonymousCatalogServerTransport());
  // Always check the authoritative active revision. The expensive full scan is
  // shared by concurrent requests and reused only for the exact composite key.
  const [source, meta] = await Promise.all([
    librarySnapshot(),
    client.listCatalogCategories({}, { signal, timeoutMs: 5000 }),
  ]);
  if (!meta.revision) throw new ConnectError("No active catalogue revision", Code.Unavailable);
  const key = meta.revision + "." + source.hash;
  if (cached?.revision === key) return cached;
  if (pending?.key === key) return pending.build;

  // A shared rebuild must not be cancelled solely when one browser disconnects.
  // Each RPC and the whole scan have bounded deadlines; only a verified index is cached.
  const build = loadPublished(meta.revision)
    .then((published) => {
      const index = reconcileCatalog(source.library, published);
      const result = {
        ...index,
        revision: key,
        catalogRevision: meta.revision,
        byKey: new Map(index.rows.map((row) => [row.key, row])),
      };
      if (pending?.key === key) cached = result;
      return result;
    })
    .finally(() => {
      if (pending?.key === key) pending = undefined;
    });
  pending = { key, build };
  return build;
}

export function catalogCard(row: UnifiedCatalogRow): CatalogCard {
  return {
    key: row.key,
    group: row.group,
    leaf: row.leaf,
    code: row.code,
    name: row.name,
    rarity: row.rarity,
    listingId: row.listing?.id ?? null,
    points: row.listing?.points ?? null,
    displayOnly: row.listing?.displayOnly ?? false,
    referenceCount: row.references.length,
    artwork:
      resolveCatalogIcon(row.icon) ??
      row.references.map((ref) => resolveCatalogIcon(ref.icon ?? "")).find(Boolean) ??
      null,
  };
}
export function catalogDetail(row: UnifiedCatalogRow): CatalogDetail {
  return {
    ...catalogCard(row),
    description: row.listing?.description ?? "",
    references: row.references,
  };
}
