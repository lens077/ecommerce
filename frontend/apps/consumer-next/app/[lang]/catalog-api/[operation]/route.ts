import { Code, ConnectError, createClient } from "@connectrpc/connect";
import {
  ProductService,
  type CatalogProduct,
} from "@/gen/api/product/v1/product_pb";
import { createAnonymousServerTransport } from "@/lib/server-transport";

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
const row = (p: CatalogProduct) => ({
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

export async function GET(
  request: Request,
  ctx: { params: Promise<{ lang: string; operation: string }> },
) {
  const { lang, operation } = await ctx.params;
  if (
    !["zh", "en"].includes(lang) ||
    !["categories", "products", "product"].includes(operation)
  )
    return json({ error: "not_found" }, 404);
  const q = new URL(request.url).searchParams;
  const client = createClient(ProductService, createAnonymousServerTransport());
  const opts = { signal: request.signal, timeoutMs: 5000 };
  try {
    if (operation === "categories") {
      const r = await client.listCatalogCategories({}, opts);
      return json({
        revision: r.revision,
        categories: r.categories.map(({ code, name }) => ({ code, name })),
      });
    }
    const revision = q.get("revision") ?? "";
    if (operation === "product") {
      const r = await client.getCatalogProduct(
        { revision, listingId: q.get("id") ?? "" },
        opts,
      );
      if (!r.product) return json({ error: "invalid_upstream" }, 502);
      return json({ revision: r.revision, product: row(r.product) });
    }
    const offsetText = q.get("offset") ?? "0",
      limitText = q.get("limit") ?? "24";
    if (!/^\d{1,9}$/.test(offsetText) || !/^(?:[1-9]\d?|100)$/.test(limitText))
      return json({ error: "invalid_page" }, 400);
    const r = await client.listCatalogProducts(
      {
        revision,
        group: q.get("group") ?? "",
        query: q.get("q") ?? "",
        categoryCode: q.get("category") ?? "",
        sort: q.get("sort") ?? "",
        limit: Number(limitText),
        offset: Number(offsetText),
      },
      opts,
    );
    return json({
      revision: r.revision,
      products: r.products.map(row),
      total: r.total,
    });
  } catch (error) {
    const code = ConnectError.from(error).code;
    return json(
      {
        error:
          code === Code.FailedPrecondition
            ? "catalog_changed"
            : "catalog_request_failed",
      },
      code === Code.InvalidArgument
        ? 400
        : code === Code.NotFound
          ? 404
          : code === Code.FailedPrecondition
            ? 409
            : 503,
    );
  }
}
