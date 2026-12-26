import { AGENT_TOOL_HEADER, type AgentToolDefinition, PAGE_TOOL_NAMES, wrapExecute } from "./core";
import { decodeNext, MAX_PRODUCTS, type ToolResult } from "./results";
import {
  API,
  browseResponse,
  card,
  cards,
  contextResponse,
  fakeV4,
  listingNode,
  listingTree,
  ORIGIN,
  productsResponse,
  recommendationsResponse,
} from "./testing/fixtures";
import { createHeadlessTools } from "./tools";
import { MAX_COLLECTIONS } from "./tools/list_collections";
import type { HeadlessToolsConfig } from "./v4";

type Routes = Parameters<typeof fakeV4>[0];

function setup(routes: Routes, extra: Partial<HeadlessToolsConfig> = {}) {
  const v4 = fakeV4(routes);
  const config: HeadlessToolsConfig = { merchant: "synthetic-store", market: "se", locale: "sv-SE", apiBase: API, origin: ORIGIN, fetch: v4.fetch, ...extra };
  const tools = createHeadlessTools(config);
  const byName = (name: string) => tools.find(tool => tool.name === name)!;
  /** Calls a tool the way a browser does: through the core's wrapper, arguments as an object. */
  const call = async (name: string, args: unknown = {}) => (await wrapExecute(byName(name))(args)) as unknown as ToolResult & { [key: string]: unknown };
  return { ...v4, tools, call };
}

const allRoutes: Routes = {
  "/listings": () => listingTree,
  "/browse": () => browseResponse(cards(1, 48), { cursor: "page2", listing: undefined }),
  "/products": () => productsResponse([card(7)]),
  "/context": () => contextResponse,
  "/recommendations": () => recommendationsResponse(cards(20, 60), "g-7"),
};

const argumentsFor: Record<string, object> = {
  merchant_list_collections: {},
  merchant_browse_collection: { collection_id: "l-women" },
  merchant_search: { query: "tee" },
  merchant_get_product: { product_id: "g-7" },
  merchant_goes_with: { product_id: "g-7" },
};

describe("the five headless tools", () => {
  it("are exactly the five contract names, in contract order, each with a and b descriptions", () => {
    const { tools } = setup(allRoutes);
    expect(tools.map(tool => tool.name)).toEqual([...PAGE_TOOL_NAMES]);
    for (const tool of tools) {
      expect(typeof tool.description).toBe("object");
      const { a, b } = tool.description as { a: string; b: string };
      expect(a.length).toBeGreaterThan(40);
      expect(b.length).toBeGreaterThan(40);
      expect(a).not.toEqual(b);
    }
  });

  it.each([...PAGE_TOOL_NAMES])("%s returns at most 12 products, a position 1..n on each, and a non-empty order_meaning", async name => {
    const { call } = setup(allRoutes);
    const result = await call(name, argumentsFor[name]);
    expect(typeof result.order_meaning).toBe("string");
    expect(result.order_meaning.trim().length).toBeGreaterThan(20);
    expect(Array.isArray(result.products)).toBe(true);
    expect(result.products.length).toBeLessThanOrEqual(MAX_PRODUCTS);
    result.products.forEach((product, index) => {
      expect(product.position).toBe(index + 1);
      expect(product.url.startsWith(ORIGIN + "/")).toBe(true);
      expect(product.currency).toBe("SEK");
      expect(typeof product.price).toBe("number");
      expect(typeof product.in_stock).toBe("boolean");
    });
  });

  it.each([...PAGE_TOOL_NAMES])("%s sends the x-depict-agent-tool header naming itself on every V4 call", async name => {
    const { call, calls } = setup(allRoutes);
    await call(name, argumentsFor[name]);
    expect(calls.length).toBeGreaterThan(0);
    for (const recorded of calls) {
      expect(recorded.url.startsWith(`${API}/v4/synthetic-store/`)).toBe(true);
      expect(recorded.headers).toEqual({ [AGENT_TOOL_HEADER]: name });
    }
  });

  it("answers a V4 error as a tool_failed result naming V4's error code, without throwing to the browser", async () => {
    const { call } = setup({ "/browse": () => ({ status: 404, body: { error: { code: "unknown_listing", message: "no such listing" } } }) });
    const result = await call("merchant_browse_collection", { collection_id: "nope" });
    expect(result).toEqual({ error: "tool_failed", message: "The store's catalogue answered 404 unknown_listing: no such listing" });
  });

  it("answers bad arguments with invalid_arguments and makes no V4 call", async () => {
    const { call, calls } = setup(allRoutes);
    expect(await call("merchant_search", {})).toMatchObject({ error: "invalid_arguments", message: "query is required." });
    expect(await call("merchant_browse_collection", {})).toMatchObject({ error: "invalid_arguments" });
    expect(await call("merchant_search", { query: "tee", max_price: -5 })).toMatchObject({ error: "invalid_arguments" });
    expect(await call("merchant_search", { query: "tee", cursor: "not a cursor!" })).toMatchObject({ error: "invalid_arguments" });
    expect(calls).toHaveLength(0);
  });

  it("accepts arguments as a JSON string, as browsers before Chrome 155 send them", async () => {
    const { tools } = setup(allRoutes);
    const search = tools.find(tool => tool.name === "merchant_search")!;
    const result = (await wrapExecute(search)(JSON.stringify({ query: "tee" }))) as unknown as ToolResult;
    expect(result.products).toHaveLength(12);
  });
});

describe("merchant_list_collections", () => {
  it("lists the tree depth first with ids, parent titles and links on the page's own origin, and no products", async () => {
    const { call, calls } = setup(allRoutes);
    const result = await call("merchant_list_collections");
    expect(calls[0].path).toBe("/listings");
    expect(calls[0].params.get("market")).toBe("se");
    expect(calls[0].params.get("locale")).toBe("sv-SE");
    expect(result.products).toEqual([]);
    expect(result.collections).toEqual([
      { position: 1, id: "l-women", title: "Women", type: "category", url: `${ORIGIN}/collections/women` },
      { position: 2, id: "l-women-tops", title: "Tops", type: "category", parents: ["Women"], url: `${ORIGIN}/collections/women/tops` },
      { position: 3, id: "l-women-coats", title: "Coats", type: "category", parents: ["Women"] },
      { position: 4, id: "l-men", title: "Men", type: "category", url: `${ORIGIN}/collections/men?page=1` },
    ]);
    expect(result.next).toBeUndefined();
  });

  it("asks V4 for one collection type when given one", async () => {
    const { call, calls } = setup(allRoutes);
    await call("merchant_list_collections", { type: "campaign" });
    expect(calls[0].params.get("types")).toBe("campaign");
  });

  it("lists at most 50 collections per answer and pages through the rest with next", async () => {
    const many = Array.from({ length: 70 }, (_, index) => listingNode(`l-${index + 1}`, `Collection ${index + 1}`));
    const { call } = setup({ "/listings": () => ({ request_id: "r", listings: many }) });
    const first = await call("merchant_list_collections");
    expect((first.collections as unknown[]).length).toBe(MAX_COLLECTIONS);
    expect(first.next).toBe("50");
    const second = await call("merchant_list_collections", { cursor: first.next });
    expect((second.collections as { position: number }[]).map(collection => collection.position)).toEqual(Array.from({ length: 20 }, (_, i) => 51 + i));
    expect(second.next).toBeUndefined();
  });
});

describe("merchant_browse_collection", () => {
  it("returns the first 12 products of the listing in V4's order, positions 1..12, with a next cursor", async () => {
    const { call, calls } = setup({
      "/browse": () => browseResponse(cards(1, 48), { cursor: "v4page2", listing: { ...listingHeader("l-women", "Women") } }),
    });
    const result = await call("merchant_browse_collection", { collection_id: "l-women" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${API}/v4/synthetic-store/browse?market=se&locale=sv-SE&listing=l-women&filter_by=in_stock%3A%3Dtrue&include=listing&limit=48`
    );
    expect(result.products.map(product => product.title)).toEqual(cards(1, 12).map(c => c.title));
    expect(result.products.map(product => product.position)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(result.order_meaning).toContain('"Women"');
    expect(result.order_meaning).toContain("set by the store's merchandisers");
    expect(decodeNext(result.next)).toEqual({ offset: 12, returned: 12 });
  });

  it("resumes with next exactly after the last product returned, on the same V4 page", async () => {
    const { call, calls } = setup({ "/browse": () => browseResponse(cards(1, 48), { cursor: "v4page2" }) });
    const first = await call("merchant_browse_collection", { collection_id: "l-women" });
    const second = await call("merchant_browse_collection", { collection_id: "l-women", cursor: first.next });
    expect(second.products[0]).toMatchObject({ position: 13, title: "Synthetic tee 13" });
    expect(second.products.map(product => product.position)).toEqual(Array.from({ length: 12 }, (_, i) => 13 + i));
    expect(calls[1].method).toBe("GET");
    expect(calls[1].params.get("cursor")).toBeNull();
    expect(second.order_meaning).toContain("continues the same order");
    expect(second.order_meaning).toContain("its first product is at position 13");
    expect(first.order_meaning).not.toContain("continues");
    const third = await call("merchant_browse_collection", { collection_id: "l-women", cursor: second.next });
    expect(third.products[0]).toMatchObject({ position: 25, title: "Synthetic tee 25" });
    expect(decodeNext(third.next)).toMatchObject({ returned: 36 });
  });

  it("applies the size limit before trimming: only products with that size in stock, still in the store's order", async () => {
    const { call, calls } = setup({ "/browse": () => browseResponse(cards(1, 48)) });
    const result = await call("merchant_browse_collection", { collection_id: "l-women", size: " m " });
    // Size M is in stock on even-numbered products only.
    expect(result.products.map(product => product.title)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24].map(n => `Synthetic tee ${n}`));
    expect(result.products.every(product => product.sizes_in_stock!.includes("M"))).toBe(true);
    expect(calls[0].params.get("limit")).toBe("100");
    expect(result.order_meaning).toContain("Only products size m in stock are listed");
  });

  it("applies the price cap before trimming, on V4 and again on each card", async () => {
    const { call, calls } = setup({ "/browse": () => browseResponse(cards(1, 48)) });
    const result = await call("merchant_browse_collection", { collection_id: "l-women", max_price: 105 });
    expect(calls[0].params.get("filter_by")).toBe("in_stock:=true && price:<=105");
    expect(result.products.map(product => product.price)).toEqual([101, 102, 103, 104, 105]);
    expect(result.order_meaning).toContain("priced at or under 105 SEK");
  });

  it("uses a size's own price for the cap when the size is priced differently", async () => {
    const pricy = card(1, {
      price: { amount: 300 },
      variants: [
        { product_id: "v-1-s", size: "S", in_stock: true, price: { amount: 90 } },
        { product_id: "v-1-m", size: "M", in_stock: true },
      ],
    });
    const { call } = setup({ "/browse": () => browseResponse([pricy]) });
    const result = await call("merchant_browse_collection", { collection_id: "l-women", size: "S", max_price: 100 });
    expect(result.products).toEqual([expect.objectContaining({ price: 90, title: "Synthetic tee 1" })]);
    const none = await call("merchant_browse_collection", { collection_id: "l-women", size: "M", max_price: 100 });
    expect(none.products).toEqual([]);
  });

  it("reads up to three V4 pages to fill the list when the limits leave most products out", async () => {
    const pages: Record<string, ReturnType<typeof cards>> = {
      first: cards(1, 10, n => ({ variants: [{ product_id: `v-${n}`, size: n === 1 ? "XL" : "S", in_stock: true }] })),
      p2: cards(11, 20, n => ({ variants: [{ product_id: `v-${n}`, size: n === 15 ? "XL" : "S", in_stock: true }] })),
      p3: cards(21, 30, n => ({ variants: [{ product_id: `v-${n}`, size: n === 29 ? "XL" : "S", in_stock: true }] })),
    };
    const next: Record<string, string | undefined> = { first: "p2", p2: "p3", p3: "p4" };
    const { call, calls } = setup({
      "/browse": request => {
        const page = request.body?.cursor ?? "first";
        return browseResponse(pages[page], { cursor: next[page] });
      },
    });
    const result = await call("merchant_browse_collection", { collection_id: "l-women", size: "XL" });
    expect(calls).toHaveLength(3);
    expect(calls[1].body).toEqual({
      market: "se", locale: "sv-SE", listing: { id: "l-women" }, filter_by: "in_stock:=true", include: ["listing"], limit: 100, cursor: "p2",
    });
    expect(result.products.map(product => [product.position, product.title])).toEqual([
      [1, "Synthetic tee 1"],
      [2, "Synthetic tee 15"],
      [3, "Synthetic tee 29"],
    ]);
    expect(decodeNext(result.next)).toEqual({ cursor: "p4", offset: 0, returned: 3 });
  });

  it("finds the collection by title through the listing tree when no id is given", async () => {
    const { call, calls } = setup({ "/listings": () => listingTree, "/browse": () => browseResponse(cards(1, 3)) });
    const result = await call("merchant_browse_collection", { collection_title: "coats" });
    expect(calls.map(recorded => recorded.path)).toEqual(["/listings", "/browse"]);
    expect(calls[1].params.get("listing")).toBe("l-women-coats");
    expect(result.products).toHaveLength(3);
    expect(result.next).toBeUndefined();
  });

  it("says so, with no products, when no collection has the title", async () => {
    const { call } = setup({ "/listings": () => listingTree });
    const result = await call("merchant_browse_collection", { collection_title: "Swimwear" });
    expect(result).toEqual({ order_meaning: expect.stringContaining('no collection titled "Swimwear"'), products: [] });
  });

  it("leaves out products not in stock by default, and keeps them when in_stock_only is false", async () => {
    const mixed = [card(1, { in_stock: false }), card(2)];
    const { call, calls } = setup({ "/browse": () => browseResponse(mixed) });
    expect((await call("merchant_browse_collection", { collection_id: "l" })).products.map(p => p.title)).toEqual(["Synthetic tee 2"]);
    const all = await call("merchant_browse_collection", { collection_id: "l", in_stock_only: false });
    expect(all.products.map(p => [p.title, p.in_stock])).toEqual([
      ["Synthetic tee 1", false],
      ["Synthetic tee 2", true],
    ]);
    expect(calls[1].params.get("filter_by")).toBeNull();
  });
});

describe("merchant_search", () => {
  it("sends a 6,000-character V4 cursor unchanged in the next browse POST", async () => {
    const cursor = "Az0-_9".repeat(1000);
    const { call, calls } = setup({
      "/browse": request => request.body ? browseResponse([card(13)]) : browseResponse(cards(1, 12), { cursor }),
    });
    const args = { query: "black & white tee" };
    const first = await call("merchant_search", args);
    expect(first.next).toBeDefined();
    const second = await call("merchant_search", { ...args, cursor: first.next });
    expect(second).toMatchObject({ products: [{ position: 13, id: "g-13" }] });
    expect(calls[1]).toMatchObject({
      method: "POST",
      url: `${API}/v4/synthetic-store/browse`,
      headers: { [AGENT_TOOL_HEADER]: "merchant_search", "content-type": "application/json" },
      body: { market: "se", locale: "sv-SE", ...args, filter_by: "in_stock:=true", include: [], limit: 48, cursor },
    });
  });

  it("returns at most 12 of the store's search results in its order, with the query sent to V4's browse", async () => {
    const { call, calls } = setup({ "/browse": () => browseResponse(cards(1, 48), { keyword_matched: true }) });
    const result = await call("merchant_search", { query: "black & white tee" });
    expect(calls[0].params.get("query")).toBe("black & white tee");
    expect(calls[0].params.get("include")).toBe("");
    expect(calls[0].params.get("listing")).toBeNull();
    expect(result.products).toHaveLength(12);
    expect(result.order_meaning).toContain("in the order the store's search ranks them");
  });

  it("says when no product matched the words and the list is the closest in meaning", async () => {
    const { call } = setup({ "/browse": () => browseResponse(cards(1, 2), { keyword_matched: false }) });
    const result = await call("merchant_search", { query: "zzz" });
    expect(result.order_meaning).toContain('No product matched the words of "zzz"');
  });
});

describe("merchant_get_product", () => {
  it("returns the one product with its in-stock sizes at position 1", async () => {
    const { call, calls } = setup({ "/products": () => productsResponse([card(7)]) });
    const result = await call("merchant_get_product", { product_id: "g-7" });
    expect(calls[0].params.get("ids")).toBe("g-7");
    expect(result.products).toEqual([
      { position: 1, id: "g-7", title: "Synthetic tee 7", url: `${ORIGIN}/products/synthetic-tee-7`, price: 107, currency: "SEK", in_stock: true, sizes_in_stock: ["S"] },
    ]);
  });

  it("says so, with no products, when the store has no such product", async () => {
    const { call } = setup({ "/products": () => productsResponse([], ["g-404"]) });
    const result = await call("merchant_get_product", { product_id: "g-404" });
    expect(result).toEqual({ order_meaning: expect.stringContaining('no product with the id "g-404"'), products: [] });
  });
});

describe("merchant_goes_with", () => {
  it("reads the store's recommendation types once, prefers a pairing surface, and anchors it on the product", async () => {
    const { call, calls } = setup({
      "/context": () => contextResponse,
      "/recommendations": () => recommendationsResponse(cards(20, 60), "g-7"),
    });
    const first = await call("merchant_goes_with", { product_id: "g-7" });
    await call("merchant_goes_with", { product_id: "g-8" });
    expect(calls.map(recorded => recorded.path)).toEqual(["/context", "/recommendations", "/recommendations"]);
    expect(calls[0].params.get("market")).toBeNull();
    expect(calls[1].params.get("type")).toBe("cross_sell");
    expect(calls[1].params.get("anchor")).toBe("product:g-7");
    expect(first.products).toHaveLength(12);
    expect(first.products[0].title).toBe("Synthetic tee 20");
    expect(first.order_meaning).toContain('"cross_sell" recommendations');
  });

  it("never lists the anchor product itself, also when the agent named it by a variant id", async () => {
    const { call } = setup({ "/context": () => contextResponse, "/recommendations": () => recommendationsResponse([card(7), card(8)], "g-7") });
    expect((await call("merchant_goes_with", { product_id: "g-7" })).products.map(product => product.id)).toEqual(["g-8"]);
    expect((await call("merchant_goes_with", { product_id: "v-7-s" })).products.map(product => product.id)).toEqual(["g-8"]);
  });

  it("says the call was cancelled when the agent aborts it", async () => {
    const controller = new AbortController();
    const fetch = jest.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))));
    const tools = createHeadlessTools({ merchant: "synthetic-store", market: "se", apiBase: API, origin: ORIGIN, fetch: fetch as unknown as typeof globalThis.fetch });
    const pending = wrapExecute(tools.find(tool => tool.name === "merchant_get_product")!)({ product_id: "g-1" }, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ error: "tool_failed", message: "The call was cancelled." });
  });

  it("returns no products and says why when the store has no surface that takes a product", async () => {
    const { call, calls } = setup({ "/context": () => ({ ...contextResponse, recommendation_types: [{ type: "recently_viewed", inputs: ["recent_views"] }] }) });
    const result = await call("merchant_goes_with", { product_id: "g-7" });
    expect(result).toEqual({ order_meaning: expect.stringContaining("no product recommendations"), products: [] });
    expect(calls.map(recorded => recorded.path)).toEqual(["/context"]);
  });

  it("returns no products when the store could not resolve the product", async () => {
    const { call } = setup({ "/context": () => contextResponse, "/recommendations": () => recommendationsResponse(cards(1, 5)) });
    const result = await call("merchant_goes_with", { product_id: "g-unknown" });
    expect(result.products).toEqual([]);
    expect(result.order_meaning).toContain("could not find the product");
  });
});

describe("truthful signals", () => {
  it("emits new_in, bestseller and marked_down only from V4's badges and compare-at price", async () => {
    const products = [
      card(1, { badges: ["new"] }),
      card(2, { badges: ["best_seller", "trending", "low_stock"] }),
      card(3, { price: { amount: 80, compare_at: 120 } }),
      card(4, { badges: ["sale"] }),
      card(5),
      card(6, { price: { amount: 80, compare_at: 80 } }),
    ];
    const { call } = setup({ "/browse": () => browseResponse(products) });
    const result = await call("merchant_browse_collection", { collection_id: "l" });
    expect(result.products.map(product => product.signals)).toEqual([["new_in"], ["bestseller"], ["marked_down"], ["marked_down"], undefined, undefined]);
    expect(result.products[2].compare_at).toBe(120);
    expect("compare_at" in result.products[5]).toBe(false);
  });

  it("bases marked_down on the size's own price when a size limit swaps it in, not on the card's sale badge", async () => {
    const onSale = card(1, {
      badges: ["sale"],
      price: { amount: 80, compare_at: 120 },
      variants: [
        { product_id: "v-1-s", size: "S", in_stock: true, price: { amount: 120 } },
        { product_id: "v-1-m", size: "M", in_stock: true, price: { amount: 70, compare_at: 120 } },
        { product_id: "v-1-l", size: "L", in_stock: true },
      ],
    });
    const { call } = setup({ "/browse": () => browseResponse([onSale]) });
    const fullPrice = await call("merchant_browse_collection", { collection_id: "l", size: "S" });
    expect(fullPrice.products[0]).toMatchObject({ price: 120 });
    expect(fullPrice.products[0].signals).toBeUndefined();
    expect("compare_at" in fullPrice.products[0]).toBe(false);
    const reduced = await call("merchant_browse_collection", { collection_id: "l", size: "M" });
    expect(reduced.products[0]).toMatchObject({ price: 70, compare_at: 120, signals: ["marked_down"] });
    // A size with no price of its own is sold at the card's price, so the card's badge still applies.
    const cardPrice = await call("merchant_browse_collection", { collection_id: "l", size: "L" });
    expect(cardPrice.products[0]).toMatchObject({ price: 80, compare_at: 120, signals: ["marked_down"] });
  });

  it("never claims a product is pinned: V4 does not say so", async () => {
    const { call } = setup({ "/browse": () => browseResponse(cards(1, 12, () => ({ badges: ["new", "best_seller", "sale"] }))) });
    const result = await call("merchant_browse_collection", { collection_id: "l" });
    expect(JSON.stringify(result)).not.toMatch(/pinned/i);
  });

  it("leaves sizes_in_stock out when the product's variants carry no size", async () => {
    const { call } = setup({ "/products": () => productsResponse([card(1, { variants: [{ product_id: "v-1", in_stock: true }] })]) });
    const result = await call("merchant_get_product", { product_id: "g-1" });
    expect("sizes_in_stock" in result.products[0]).toBe(false);
  });

  it("lists only the card's own colourway sizes, not another colourway's", async () => {
    const twoColours = card(1, {
      variants: [
        { product_id: "v-1-s", size: "S", in_stock: false },
        { product_id: "v-1-m", size: "M", in_stock: true },
        { product_id: "v-other-l", size: "L", in_stock: true, group_id: "g-other" },
      ],
    });
    const { call } = setup({ "/products": () => productsResponse([twoColours]) });
    const result = await call("merchant_get_product", { product_id: "g-1" });
    expect(result.products[0].sizes_in_stock).toEqual(["M"]);
  });
});

describe("links on the merchant's own domain", () => {
  it("joins relative paths to the page's origin and keeps only the path of an absolute or protocol-relative link", async () => {
    const products = [
      card(1, { slug: "products/no-leading-slash" }),
      card(2, { slug: "https://cdn.elsewhere.example/products/x?variant=1" }),
      card(3, { slug: "//evil.example/steal" }),
      card(4, { slug: "javascript:alert(1)" }),
    ];
    const { call } = setup({ "/browse": () => browseResponse(products) });
    const result = await call("merchant_browse_collection", { collection_id: "l" });
    expect(result.products.map(product => product.url)).toEqual([
      `${ORIGIN}/products/no-leading-slash`,
      `${ORIGIN}/products/x?variant=1`,
      `${ORIGIN}/steal`,
      `${ORIGIN}/alert(1)`,
    ]);
  });

  it("uses the page's own location.origin when no origin is configured", async () => {
    const { call } = setup({ "/products": () => productsResponse([card(1)]) }, { origin: undefined });
    const result = await call("merchant_get_product", { product_id: "g-1" });
    expect(result.products[0].url).toBe(`${location.origin}/products/synthetic-tee-1`);
  });

  it("reads the merchant, market and locale live, so a changed market is used on the next call", async () => {
    let market = "se";
    const { call, calls } = setup({ "/products": () => productsResponse([card(1)]) }, { market: () => market, locale: () => undefined });
    await call("merchant_get_product", { product_id: "g-1" });
    market = "no";
    await call("merchant_get_product", { product_id: "g-1" });
    expect(calls.map(recorded => recorded.params.get("market"))).toEqual(["se", "no"]);
    expect(calls[0].params.get("locale")).toBeNull();
  });
});

function listingHeader(id: string, title: string) {
  return { id, title, type: "category", show_in_breadcrumbs: true, breadcrumbs: [], quick_links: [], images: [], content_blocks: [] };
}

export type { AgentToolDefinition };
