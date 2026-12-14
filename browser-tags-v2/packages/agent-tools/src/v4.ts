/**
 * The slice of Depict's native V4 API (`https://api.depict.ai/v4/{merchant}/...`) the headless page tools read.
 * Every request is a GET that carries the x-depict-agent-tool header naming the tool, so the edge can log it as a
 * tool call. Routes, parameters and response shapes follow realtime's `v4/types/src` contract (`@depict-ai/v4-types`).
 */
import type {
  BrowseResponse,
  ContextResponse,
  ListingTreeResponse,
  ProductsResponse,
  RecommendationsResponse,
} from "@depict-ai/v4-types";
import { agentToolHeaders } from "./core";

export const DEFAULT_API_BASE = "https://api.depict.ai";
/** How long one V4 read may take before the tool gives up. */
export const V4_TIMEOUT_MS = 10_000;

/** A value, or a function returning the current value (the UI SDK's market can change while the page lives). */
export type Live<T> = T | (() => T);

export function read<T>(value: Live<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

/** Where the tools read from and which store they speak for. */
export interface HeadlessToolsConfig {
  merchant: Live<string>;
  market: Live<string>;
  /** BCP 47 (`sv-SE`); `sv_SE` is tolerated. Absent means the market's default locale. */
  locale?: Live<string | undefined>;
  /** Defaults to https://api.depict.ai. */
  apiBase?: string;
  /** Product and collection links are put on this origin. Defaults to the page's own `location.origin`. */
  origin?: string;
  /** Defaults to the global fetch. */
  fetch?: typeof fetch;
}

export class V4Error extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "V4Error";
  }
}

type Param = [key: string, value: string | number | undefined];

/** `encodeURIComponent`, as V4's own encoder writes a value (`+` would mean a space). */
const encode = (value: string) => encodeURIComponent(value);

/** Builds `{apiBase}/v4/{merchant}{path}?market=..&locale=..&...`, leaving out absent values. */
export function v4Url(config: HeadlessToolsConfig, path: string, params: Param[] = []): string {
  const merchant = read(config.merchant);
  const market = read(config.market);
  if (!merchant || !market) throw new Error("The page tools need the store's merchant and market.");
  const locale = config.locale === undefined ? undefined : read(config.locale);
  const base = (config.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
  const pairs = [`market=${encode(market)}`];
  if (locale) pairs.push(`locale=${encode(locale)}`);
  for (const [key, value] of params) {
    if (value === undefined) continue;
    pairs.push(`${key}=${typeof value === "number" ? String(value) : value}`);
  }
  return `${base}/v4/${encode(merchant)}${path}?${pairs.join("&")}`;
}

/** Aborts when either the caller's signal aborts or the timeout passes. */
function timeoutSignal(outer: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, ms);
  if (outer?.aborted) controller.abort();
  outer?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", abort);
    },
  };
}

/** One GET on V4 with the tool header; the decoded body, or a V4Error naming V4's error code. */
export async function v4Get<T>(config: HeadlessToolsConfig, toolName: string, url: string, signal?: AbortSignal): Promise<T> {
  const doFetch = config.fetch ?? globalThis.fetch;
  if (typeof doFetch !== "function") throw new Error("This page cannot make network requests.");
  const { signal: requestSignal, done } = timeoutSignal(signal, V4_TIMEOUT_MS);
  let response: Response;
  try {
    response = await doFetch(url, {
      method: "GET",
      headers: agentToolHeaders(toolName),
      credentials: "omit",
      signal: requestSignal,
    });
  } catch {
    if (signal?.aborted) throw new Error("The call was cancelled.");
    throw new Error(requestSignal.aborted ? "The store's catalogue did not answer in time." : "The store's catalogue could not be reached.");
  } finally {
    done();
  }
  if (response.status !== 200) {
    let code: string | undefined;
    let message: string | undefined;
    try {
      const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
      if (typeof body?.error?.code === "string") code = body.error.code;
      if (typeof body?.error?.message === "string") message = body.error.message;
    } catch {
      // not V4's error body
    }
    throw new V4Error(`The store's catalogue answered ${response.status}${code ? ` ${code}` : ""}${message ? `: ${message}` : ""}`, response.status, code);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("The store's catalogue answered with something other than JSON.");
  }
}

export interface BrowseParams {
  query?: string;
  listing?: { id: string } | { external_id: string };
  filterBy?: string;
  include?: string[];
  cursor?: string;
  limit?: number;
}

export function browseUrl(config: HeadlessToolsConfig, params: BrowseParams): string {
  const listing = params.listing;
  return v4Url(config, "/browse", [
    ["query", params.query === undefined ? undefined : encode(params.query)],
    ["listing", listing && "id" in listing ? encode(listing.id) : undefined],
    ["listing_external_id", listing && "external_id" in listing ? encode(listing.external_id) : undefined],
    ["filter_by", params.filterBy ? encode(params.filterBy) : undefined],
    ["include", params.include ? params.include.join(",") : undefined],
    ["cursor", params.cursor],
    ["limit", params.limit],
  ]);
}

export const fetchBrowse = (config: HeadlessToolsConfig, tool: string, params: BrowseParams, signal?: AbortSignal) =>
  v4Get<BrowseResponse>(config, tool, browseUrl(config, params), signal);

export const fetchProducts = (config: HeadlessToolsConfig, tool: string, ids: string[], signal?: AbortSignal) =>
  v4Get<ProductsResponse>(config, tool, v4Url(config, "/products", [["ids", ids.map(encode).join(",")]]), signal);

export const fetchListingTree = (config: HeadlessToolsConfig, tool: string, types: string[] | undefined, signal?: AbortSignal) =>
  v4Get<ListingTreeResponse>(config, tool, v4Url(config, "/listings", [["types", types?.length ? types.map(encode).join(",") : undefined]]), signal);

export const fetchContext = (config: HeadlessToolsConfig, tool: string, signal?: AbortSignal) => {
  const base = (config.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
  const merchant = read(config.merchant);
  if (!merchant) throw new Error("The page tools need the store's merchant and market.");
  return v4Get<ContextResponse>(config, tool, `${base}/v4/${encode(merchant)}/context`, signal);
};

export const fetchRecommendations = (
  config: HeadlessToolsConfig,
  tool: string,
  params: { type: string; productId: string; limit: number },
  signal?: AbortSignal
) =>
  v4Get<RecommendationsResponse>(
    config,
    tool,
    v4Url(config, "/recommendations", [
      ["type", encode(params.type)],
      // `anchor=product:<id>`: V4 decodes the value first, then splits at its first colon, so the id may hold colons.
      ["anchor", encode(`product:${params.productId}`)],
      ["limit", params.limit],
    ]),
    signal
  );
