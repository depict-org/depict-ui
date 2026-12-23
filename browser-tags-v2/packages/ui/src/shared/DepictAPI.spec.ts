import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { get_analytics_consent, report, set_analytics_consent } from "@depict-ai/utilishared";
import { DepictAPI, GetListingOptions } from "./DepictAPI";
import { NativeDepictAPI } from "./native_v4/NativeDepictAPI";
import * as IdTypes from "../category_listing/IdTypes";

jest.mock("@depict-ai/utilishared", () => ({
  ...jest.requireActual<typeof import("@depict-ai/utilishared")>("@depict-ai/utilishared"),
  report: jest.fn(),
}));

// DepictAPI's network step is overridable (request_raw_, for NativeDepictAPI). These pin what the v3 default sends.

let fetch_mock: jest.Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const base = { merchant: "demo", market: "se", locale: "sv_SE", session_id: "s1" };

beforeEach(() => {
  fetch_mock = jest.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
  globalThis.fetch = fetch_mock as unknown as typeof fetch;
  set_analytics_consent(true);
});

describe("DepictAPI (v3)", () => {
  it("POSTs a search to /v3/search/results with the request as its body", async () => {
    fetch_mock.mockResolvedValueOnce(
      json({ n_hits: 1, displays: [{ variant_index: 0, variant_displays: [{}] }], search_request_id: "r" })
    );
    const result = await new DepictAPI({}).query({ ...base, query: "v3 search" });
    const [url, init] = fetch_mock.mock.calls[0];
    expect(String(url)).toMatch(/^https:\/\/api\.depict\.ai\/v3\/search\/results\?/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ ...base, query: "v3 search" });
    expect(result.n_hits).toBe(1);
  });

  it("GETs a listing header with the request in the query string", async () => {
    fetch_mock.mockResolvedValueOnce(
      json({ listing_id: "l1", title: "T", ancestors: [], siblings: [], children: [], content_blocks: [] })
    );
    const result = await new DepictAPI({}).get_listing({
      ...base,
      id_to_query_for_: "19",
      id_type_: IdTypes.EXTERNAL_ID,
    });
    const [url, init] = fetch_mock.mock.calls[0];
    expect(String(url)).toMatch(/^https:\/\/api\.depict\.ai\/v3\/listings\/external_id\/19\?.*merchant=demo/);
    expect(init?.method).toBe("GET");
    expect(result).toMatchObject({ listing_id: "l1", breadcrumbs: [], quick_links: [] });
  });

  it("serves the fallback response on a non-200", async () => {
    fetch_mock.mockResolvedValue(json({ detail: "bad" }, 422));
    const result = await new DepictAPI({}).query({ ...base, query: "v3 failing" });
    expect(result).toMatchObject({ failed: true, n_hits: 0, displays: [] });
  });

  it("GETs suggestions from /v3/search/suggestions", async () => {
    fetch_mock.mockResolvedValueOnce(json({ suggestions_request_id: "r", suggestions: [] }));
    const result = await new DepictAPI({}).suggest({ ...base, query: "sh" });
    expect(String(fetch_mock.mock.calls[0][0])).toMatch(
      /^https:\/\/api\.depict\.ai\/v3\/search\/suggestions\?.*query=sh/
    );
    expect(result).toEqual({ suggestions_request_id: "r", suggestions: [] });
  });
});

it("returns the failed listing fallback and reports one warning per call with a missing listing id", async () => {
  const report_mock = jest.mocked(report);
  fetch_mock.mockResolvedValue(json({}, 400));
  const missing_ids = [
    [undefined, "undefined"],
    [null, "null"],
    ["", "an empty string"],
    ["undefined", 'the literal string "undefined"'],
    ["null", 'the literal string "null"'],
  ] as const;

  const console_error = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const API of [NativeDepictAPI, DepictAPI]) {
      const api = new API({});
      for (const [missing_id, description] of missing_ids) {
        const request: GetListingOptions = {
          ...base,
          id_type_: IdTypes.LISTING_ID,
          id_to_query_for_: missing_id as unknown as string,
        };
        report_mock.mockClear();
        expect(await api.get_listing(request)).toEqual({
          listing_id: "",
          listing_type: "category",
          title: "",
          slug: "",
          show_in_breadcrumbs: false,
          show_in_quicklinks: false,
          breadcrumbs: [],
          quick_links: [],
          image_urls: [],
          failed: true,
          content_blocks: [],
        });
        expect(fetch_mock).not.toHaveBeenCalled();
        expect(report_mock).toHaveBeenCalledTimes(1);
        expect(report_mock).toHaveBeenCalledWith(
          new Error(
            `The SDK tried to load the listing header, but the page supplied ${description} as its listing ID. The SDK sent no request and returned the empty listing fallback.`
          ),
          "warning",
          { merchant: base.merchant }
        );

        report_mock.mockClear();
        expect(
          await api.get_listing_products({ ...request, currentListingForTransformer_: Promise.resolve({} as never) })
        ).toEqual({
          n_hits: 0,
          displays: [],
          sorts: [],
          filters: [],
          product_listing_request_id: "error",
          failed: true,
        });
        expect(fetch_mock).not.toHaveBeenCalled();
        expect(report_mock).toHaveBeenCalledTimes(1);
        expect(report_mock).toHaveBeenCalledWith(
          new Error(
            `The SDK tried to load the products for a listing, but the page supplied ${description} as its listing ID. The SDK sent no request and returned the empty listing fallback.`
          ),
          "warning",
          { merchant: base.merchant }
        );
      }
    }

    report_mock.mockClear();
    fetch_mock.mockResolvedValueOnce(
      json({ n_hits: 0, displays: [], sorts: [], filters: [], product_listing_request_id: "r" })
    );
    const result = await new DepictAPI({}).get_listing_products({
      ...base,
      id_type_: IdTypes.LISTING_ID,
      id_to_query_for_: "l1",
      currentListingForTransformer_: Promise.resolve({} as never),
    });
    expect(result.product_listing_request_id).toBe("r");
    expect(fetch_mock).toHaveBeenCalledTimes(1);
    expect(report_mock).not.toHaveBeenCalled();
    expect(console_error).not.toHaveBeenCalled();
  } finally {
    console_error.mockRestore();
  }
});

describe("the listing products request and analytics consent", () => {
  const listing_request = {
    ...base,
    id_type_: IdTypes.LISTING_ID,
    id_to_query_for_: "l1",
    currentListingForTransformer_: Promise.resolve({} as never),
  } as const;
  const listing_response = (request_id: string) =>
    json({ n_hits: 0, displays: [], sorts: [], filters: [], product_listing_request_id: request_id });
  const sent_body = (call_index: number) => JSON.parse(String(fetch_mock.mock.calls[call_index][1]?.body));

  it("says consent is granted and sends the session id only when analytics consent is granted", async () => {
    // undefined is the state before the merchant ever answers ("unknown"), which the public signature doesn't offer.
    const answers = [
      [true, "granted"],
      [false, "refused"],
      [null, "unanswered"],
      [undefined, "unknown"],
    ] as const;
    for (const [index, [answer, state]] of answers.entries()) {
      set_analytics_consent(answer as boolean | null);
      expect(get_analytics_consent()).toBe(state);
      fetch_mock.mockResolvedValueOnce(listing_response(state));
      await new DepictAPI({}).get_listing_products(listing_request);
      const body = sent_body(index);
      if (state === "granted") {
        expect(body).toMatchObject({ analytics_consent: "granted", session_id: "s1" });
      } else {
        expect(body).not.toHaveProperty("analytics_consent");
        expect(body).not.toHaveProperty("session_id");
      }
    }
  });

  it("does not serve a response fetched before consent to a request made after it", async () => {
    const api = new DepictAPI({});
    set_analytics_consent(false);
    fetch_mock.mockResolvedValueOnce(listing_response("before consent"));
    const before = await api.get_listing_products(listing_request);
    set_analytics_consent(true);
    fetch_mock.mockResolvedValueOnce(listing_response("after consent"));
    const after = await api.get_listing_products(listing_request);
    expect(fetch_mock).toHaveBeenCalledTimes(2);
    expect(before.product_listing_request_id).toBe("before consent");
    expect(after.product_listing_request_id).toBe("after consent");
  });
});

it("sends neither the session id nor analytics_consent when consent is withdrawn while metadata is loading", async () => {
  let resolve_metadata!: (metadata: { [k: string]: string }) => void;
  const api = new DepictAPI({ get_metadata: () => new Promise(resolve => (resolve_metadata = resolve)) });
  fetch_mock.mockResolvedValueOnce(
    json({ n_hits: 0, displays: [], sorts: [], filters: [], product_listing_request_id: "r" })
  );
  const pending = api.get_listing_products({
    ...base,
    id_type_: IdTypes.LISTING_ID,
    id_to_query_for_: "l1",
    currentListingForTransformer_: Promise.resolve({} as never),
  });
  set_analytics_consent(false);
  resolve_metadata({ source: "test" });
  await pending;
  const body = JSON.parse(String(fetch_mock.mock.calls[0][1]?.body));
  expect(body).not.toHaveProperty("analytics_consent");
  expect(body).not.toHaveProperty("session_id");
});

it("retries a failed listing request without the session id or analytics_consent once consent is withdrawn, and does not cache that answer for consent", async () => {
  const listing_request = {
    ...base,
    id_type_: IdTypes.LISTING_ID,
    id_to_query_for_: "l1",
    currentListingForTransformer_: Promise.resolve({} as never),
  } as const;
  const listing_response = (request_id: string) =>
    json({ n_hits: 0, displays: [], sorts: [], filters: [], product_listing_request_id: request_id });
  fetch_mock.mockResolvedValueOnce(new Response("down", { status: 503 }));
  fetch_mock.mockResolvedValueOnce(listing_response("without consent"));
  fetch_mock.mockResolvedValueOnce(listing_response("with consent"));
  const api = new DepictAPI({});
  const pending = api.get_listing_products(listing_request);
  // The first attempt answers 503 and the retry waits about 100 ms; consent is withdrawn during that wait.
  await new Promise(resolve => setTimeout(resolve, 20));
  set_analytics_consent(false);
  await pending;
  const [first_body, retry_body] = fetch_mock.mock.calls.map(call => JSON.parse(String(call[1]?.body)));
  expect(first_body).toMatchObject({ analytics_consent: "granted", session_id: "s1" });
  expect(retry_body).toEqual({ merchant: base.merchant, market: base.market, locale: base.locale });

  // The shopper allows analytics again and the merchant's session id is the same, so the request equals the first one.
  set_analytics_consent(true);
  const again = await api.get_listing_products(listing_request);
  expect(fetch_mock).toHaveBeenCalledTimes(3);
  expect(again.product_listing_request_id).toBe("with consent");
});
