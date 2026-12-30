"use client";
import { useEffect, useState } from "react";

export type ShopRow = {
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
type Categories = {
  revision: string;
  categories: { code: string; name: string }[];
};
type Page = { revision: string; products: ShopRow[]; total: number };
type Detail = { revision: string; product: ShopRow };

function useCatalogRequest<T>(url: string | undefined, retry: number) {
  const key = url && JSON.stringify([url, retry]);
  const [result, setResult] = useState<{
    key: string;
    value?: T;
    error?: number;
  }>();
  useEffect(() => {
    if (!key || !url) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const r = await fetch(url, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!r.ok) {
          if (!controller.signal.aborted) setResult({ key, error: r.status });
          return;
        }
        const value: T = await r.json();
        if (!controller.signal.aborted) setResult({ key, value });
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: 503 });
      }
    })();
    return () => controller.abort();
  }, [key, url]);
  return result?.key === key ? result : undefined;
}
export function useStorefront(
  lang: string,
  enabled: boolean,
  group: string,
  category: string,
  q: string,
  sort: string,
  offset: number,
  id: string | undefined,
  retry: number,
) {
  const root = `/${lang}/catalog-api/`;
  const meta = useCatalogRequest<Categories>(
    enabled ? root + "categories" : undefined,
    retry,
  );
  const revision = meta?.value?.revision;
  const page = useCatalogRequest<Page>(
    revision
      ? root +
          "products?" +
          new URLSearchParams({
            revision,
            group,
            category,
            q,
            sort,
            offset: String(offset),
            limit: "24",
          })
      : undefined,
    retry,
  );
  const detail = useCatalogRequest<Detail>(
    revision && id
      ? root + "product?" + new URLSearchParams({ revision, id })
      : undefined,
    retry,
  );
  return {
    categories: meta?.value?.categories ?? [],
    products: page?.value?.products,
    total: page?.value?.total ?? 0,
    revision,
    error: meta?.error || page?.error || detail?.error,
    detail: detail?.value?.product,
  };
}
