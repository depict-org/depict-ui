/**
 * Synthetic V4 responses for the page-tools tests, typed by the V4 contract (`@depict-ai/v4-types`). Every name, id
 * and price here is made up: depict-ui is a public repository, so no real merchant data goes in.
 */
import type {
  BrowseRequest,
  BrowseResponse,
  ContextResponse,
  ListingNode,
  ListingTreeResponse,
  Product,
  ProductsResponse,
  RecommendationsResponse,
} from "@depict-ai/v4-types";

export const ORIGIN = "https://shop.example";
export const API = "https://api.example";

/** A card for synthetic product n: sizes S (in stock) and M (in stock on even n), price 100 + n SEK. */
export function card(n: number, overrides: Partial<Product> = {}): Product {
  return {
    group_id: `g-${n}`,
    title: `Synthetic tee ${n}`,
    slug: `/products/synthetic-tee-${n}`,
    images: [`https://images.example/${n}.jpg`],
    price: { amount: 100 + n },
    in_stock: true,
    badges: [],
    variants: [
      { product_id: `v-${n}-s`, size: "S", in_stock: true },
      { product_id: `v-${n}-m`, size: "M", in_stock: n % 2 === 0 },
    ],
    selected: 0,
    tracking_id: `t-${n}`,
    ...overrides,
  };
}

export const cards = (from: number, to: number, overrides: (n: number) => Partial<Product> = () => ({})) =>
  Array.from({ length: to - from + 1 }, (_, index) => card(from + index, overrides(from + index)));

export function browseResponse(products: Product[], extra: Partial<BrowseResponse> = {}): BrowseResponse {
  return { request_id: "req-browse", currency: "SEK", products, ...extra };
}

export function listingNode(id: string, title: string, children: ListingNode[] = [], slug?: string): ListingNode {
  return { id, title, type: "category", children, ...(slug ? { slug } : {}) };
}

export const listingTree: ListingTreeResponse = {
  request_id: "req-tree",
  listings: [
    listingNode("l-women", "Women", [listingNode("l-women-tops", "Tops", [], "/collections/women/tops"), listingNode("l-women-coats", "Coats")], "/collections/women"),
    listingNode("l-men", "Men", [], "https://elsewhere.example/collections/men?page=1"),
  ],
};

export function productsResponse(products: Product[], missing?: string[]): ProductsResponse {
  return { request_id: "req-products", currency: "SEK", products, ...(missing ? { missing } : {}) };
}

export const contextResponse: ContextResponse = {
  request_id: "req-context",
  markets: [{ key: "se", name: "Sweden", currency: "SEK", locales: ["sv-SE"], default_locale: "sv-SE" }],
  recommendation_types: [
    { type: "recently_viewed", inputs: ["recent_views"] },
    { type: "similar", inputs: ["anchor"] },
    { type: "cross_sell", inputs: ["anchor"] },
  ],
};

export function recommendationsResponse(products: Product[], anchorId?: string): RecommendationsResponse {
  return {
    request_id: "req-recs",
    currency: "SEK",
    products,
    used_inputs: anchorId ? { anchor: { type: "product", id: anchorId } } : {},
  };
}

export interface RecordedCall {
  url: string;
  path: string;
  method: string;
  body?: BrowseRequest;
  params: URLSearchParams;
  headers: Record<string, string>;
}

/** A fetch that answers V4 routes from `routes` (path after /v4/{merchant}) and records every call. */
export function fakeV4(routes: { [path: string]: (call: RecordedCall) => unknown | { status: number; body: unknown } }) {
  const calls: RecordedCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/^\/v4\/[^/]+/, "");
    const call: RecordedCall = {
      url, path, params: parsed.searchParams, headers: { ...(init?.headers as Record<string, string>) },
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes[path];
    const answer = route ? route(call) : { status: 404, body: { error: { code: "not_found", message: "no route" } } };
    const { status, body } =
      answer && typeof answer === "object" && "status" in (answer as object) && "body" in (answer as object)
        ? (answer as { status: number; body: unknown })
        : { status: 200, body: answer };
    return { status, json: async () => body } as Response;
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
