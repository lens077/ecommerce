"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CatalogCard,
  CatalogDetail,
  CatalogQuery,
  UnifiedCatalogMeta,
  UnifiedCatalogPage,
} from "@/lib/unified-catalog-model";

const batchSize = 24;
class RequestError extends Error {
  constructor(readonly status: number) {
    super("Catalogue request failed");
  }
}
async function request<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new RequestError(response.status);
  return response.json() as Promise<T>;
}
const statusOf = (error: unknown) => (error instanceof RequestError ? error.status : 503);
type ListState = {
  key: string;
  meta?: UnifiedCatalogMeta;
  cards: CatalogCard[];
  total: number;
  nextOffset: number | null;
  loading: boolean;
  error?: number;
};
const initial = (key: string): ListState => ({
  key,
  cards: [],
  total: 0,
  nextOffset: null,
  loading: true,
});
const pageUrl = (root: string, revision: string, query: CatalogQuery, offset: number) =>
  root +
  "page?" +
  new URLSearchParams({
    revision,
    group: query.group,
    category: query.category,
    form: query.form,
    sub: query.sub,
    q: query.q,
    sort: query.sort,
    only: query.onlyProducts ? "1" : "0",
    offset: String(offset),
    limit: String(batchSize),
  });
function validatePage(
  page: UnifiedCatalogPage,
  revision: string,
  offset: number,
  cards: CatalogCard[],
) {
  if (page.revision !== revision) throw new RequestError(409);
  const known = new Set(cards.map((card) => card.key));
  for (const card of page.rows) {
    if (known.has(card.key)) throw new RequestError(502);
    known.add(card.key);
  }
  if (
    page.rows.length > batchSize ||
    (page.nextOffset !== null && page.nextOffset !== offset + page.rows.length) ||
    offset + page.rows.length > page.total ||
    (page.nextOffset !== null && page.rows.length === 0)
  )
    throw new RequestError(502);
}

/** Owns generation, cancellation, and auto-recovery of a single revision change. */
export function useUnifiedCatalog(lang: string, query: CatalogQuery, selected?: string) {
  const root = "/" + lang + "/unified-catalog-api/";
  const queryKey = JSON.stringify(query);
  const key = lang + ":" + queryKey;
  const [epoch, setEpoch] = useState(0);
  const [state, setState] = useState<ListState>(() => initial(key));
  const [detailState, setDetailState] = useState<{
    key: string;
    row?: CatalogDetail;
    error?: number;
  }>();
  const [detailEpoch, setDetailEpoch] = useState(0);
  const generation = useRef(0),
    inFlight = useRef<AbortController | null>(null);
  const recovery = useRef({ key, used: false });
  const current = state.key === key ? state : initial(key);

  const recover = useCallback(() => {
    if (recovery.current.key !== key) recovery.current = { key, used: false };
    if (recovery.current.used) return false;
    recovery.current.used = true;
    inFlight.current?.abort();
    // Discard the old revision and all accumulated rows, not merely the failed page.
    setState(initial(key));
    setEpoch((v) => v + 1);
    return true;
  }, [key]);

  useEffect(() => {
    const gen = ++generation.current;
    const controller = new AbortController();
    inFlight.current?.abort();
    inFlight.current = controller;
    if (recovery.current.key !== key) recovery.current = { key, used: false };
    const activeQuery = JSON.parse(queryKey) as CatalogQuery;
    void (async () => {
      try {
        const meta = await request<UnifiedCatalogMeta>(root + "meta", controller.signal);
        const page = await request<UnifiedCatalogPage>(
          pageUrl(root, meta.revision, activeQuery, 0),
          controller.signal,
        );
        validatePage(page, meta.revision, 0, []);
        if (generation.current !== gen || controller.signal.aborted) return;
        setState({
          key,
          meta,
          cards: page.rows,
          total: page.total,
          nextOffset: page.nextOffset,
          loading: false,
        });
      } catch (error) {
        if (generation.current !== gen || controller.signal.aborted) return;
        if (statusOf(error) === 409 && recover()) return;
        setState({ ...initial(key), loading: false, error: statusOf(error) });
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    })();
    return () => {
      controller.abort();
      inFlight.current?.abort();
    };
  }, [key, queryKey, root, epoch, recover]);

  const loadMore = useCallback(() => {
    if (current.loading || !current.meta || current.nextOffset === null || inFlight.current) return;
    const gen = generation.current,
      controller = new AbortController(),
      offset = current.nextOffset;
    const meta = current.meta,
      cards = current.cards,
      activeQuery = JSON.parse(queryKey) as CatalogQuery;
    inFlight.current = controller;
    setState((s) => (s.key === key ? { ...s, loading: true, error: undefined } : s));
    void (async () => {
      try {
        const page = await request<UnifiedCatalogPage>(
          pageUrl(root, meta.revision, activeQuery, offset),
          controller.signal,
        );
        validatePage(page, meta.revision, offset, cards);
        if (generation.current !== gen || controller.signal.aborted) return;
        if (page.total !== current.total) throw new RequestError(502);
        setState({
          key,
          meta,
          cards: [...cards, ...page.rows],
          total: page.total,
          nextOffset: page.nextOffset,
          loading: false,
        });
      } catch (error) {
        if (generation.current !== gen || controller.signal.aborted) return;
        if (statusOf(error) === 409 && recover()) return;
        if (statusOf(error) === 409) {
          setState({ ...initial(key), loading: false, error: 409 });
          return;
        }
        setState((s) => (s.key === key ? { ...s, loading: false, error: statusOf(error) } : s));
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    })();
  }, [current, key, queryKey, root, recover]);

  const retry = useCallback(() => {
    recovery.current = { key, used: false };
    if (
      current.cards.length &&
      current.meta &&
      current.nextOffset !== null &&
      current.error !== 409
    ) {
      loadMore();
    } else {
      inFlight.current?.abort();
      setState(initial(key));
      setEpoch((v) => v + 1);
    }
  }, [current, key, loadMore]);

  const revision = current.meta?.revision;
  const detailKey = revision && selected ? JSON.stringify([revision, selected, key]) : undefined;
  useEffect(() => {
    if (!detailKey || !revision || !selected) return;
    const controller = new AbortController();
    void request<{ revision: string; row: CatalogDetail }>(
      root + "detail?" + new URLSearchParams({ revision, key: selected }),
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.revision !== revision) throw new RequestError(409);
        setDetailState({ key: detailKey, row: data.row });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (statusOf(error) === 409 && recover()) return;
        setDetailState({ key: detailKey, error: statusOf(error) });
      });
    return () => controller.abort();
  }, [detailKey, revision, selected, root, detailEpoch, recover]);
  return {
    ...current,
    loadMore,
    retry,
    detail: detailState?.key === detailKey ? detailState?.row : undefined,
    detailError: detailState?.key === detailKey ? detailState?.error : undefined,
    retryDetail: () => {
      setDetailState(undefined);
      setDetailEpoch((v) => v + 1);
    },
  };
}
