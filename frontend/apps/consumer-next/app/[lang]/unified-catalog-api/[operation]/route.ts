import { Code, ConnectError } from "@connectrpc/connect";
import { catalogCard, catalogDetail, getUnifiedCatalog } from "@/lib/unified-catalog-server";
import {
  bossCategories,
  itemCategories,
  palCategories,
  queryCatalog,
  specialCategories,
  towerCategories,
  type CatalogQuery,
} from "@/lib/unified-catalog-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(
  request: Request,
  ctx: { params: Promise<{ lang: string; operation: string }> },
) {
  const { lang, operation } = await ctx.params;
  if (!["zh", "en"].includes(lang) || !["meta", "page", "detail"].includes(operation))
    return json({ error: "not_found" }, 404);
  const params = new URL(request.url).searchParams;
  try {
    const index = await getUnifiedCatalog(request.signal);
    if (operation === "meta")
      return json({
        revision: index.revision,
        catalogRevision: index.catalogRevision,
        audit: index.audit,
      });
    if (params.get("revision") !== index.revision) return json({ error: "catalog_changed" }, 409);
    if (operation === "detail") {
      const row = index.byKey.get(params.get("key") ?? "");
      return row
        ? json({ revision: index.revision, row: catalogDetail(row) })
        : json({ error: "not_found" }, 404);
    }
    const group = params.get("group") ?? "item",
      category = params.get("category") ?? "all",
      form = params.get("form") ?? "all",
      sub = params.get("sub") ?? "all",
      q = params.get("q") ?? "",
      sort = params.get("sort") ?? "default",
      only = params.get("only") ?? "0",
      offsetText = params.get("offset") ?? "0",
      limitText = params.get("limit") ?? "24";
    if (
      (group !== "item" && group !== "pal") ||
      ![
        "all",
        ...(group === "item" ? itemCategories : palCategories).map(([code]) => code),
      ].includes(category) ||
      !["all", ...specialCategories.map(([code]) => code)].includes(form) ||
      ![
        "all",
        ...bossCategories.map(([code]) => code),
        ...towerCategories.map(([code]) => code),
      ].includes(sub) ||
      (form !== "all" && (group !== "pal" || category !== "special")) ||
      (sub !== "all" &&
        !(
          (form === "boss" && bossCategories.some(([code]) => code === sub)) ||
          (form === "tower" && towerCategories.some(([code]) => code === sub))
        )) ||
      Array.from(q).length > 128 ||
      !["default", "asc", "desc", "name"].includes(sort) ||
      !["0", "1"].includes(only) ||
      !/^\d{1,9}$/.test(offsetText) ||
      !/^(?:[1-9]\d?|100)$/.test(limitText)
    )
      return json({ error: "invalid_query" }, 400);
    const rows = queryCatalog(index.rows, {
      group,
      category,
      form,
      sub,
      q,
      sort: sort as CatalogQuery["sort"],
      onlyProducts: only === "1",
    });
    const offset = Number(offsetText),
      limit = Number(limitText);
    const result = rows.slice(offset, offset + limit).map(catalogCard);
    return json({
      revision: index.revision,
      rows: result,
      total: rows.length,
      nextOffset: offset + result.length < rows.length ? offset + result.length : null,
    });
  } catch (error) {
    const code = ConnectError.from(error).code;
    if (code === Code.FailedPrecondition) return json({ error: "catalog_changed" }, 409);
    // Never return a stale or partially assembled index after an upstream failure.
    return json({ error: "catalog_unavailable" }, 503);
  }
}
