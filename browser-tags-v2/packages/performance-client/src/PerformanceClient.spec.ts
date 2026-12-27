import { randomUUID, webcrypto } from "node:crypto";

Object.defineProperty(crypto, "randomUUID", { configurable: true, value: randomUUID });

const depict_click = jest.fn();
const onexists = jest.fn();
const set_event_api = jest.fn();
const get_event_api = jest.fn(() => "v3");
const queue_native_events = jest.fn((_merchant: string, _events: unknown[]) => true as boolean | undefined);
const foolproof_send_beacon = jest.fn();
const native_purchase_event = jest.fn();

jest.mock(
  "@depict-ai/utilishared",
  () => ({
    base_url: "https://api.depict.ai",
    catchify: (fn: unknown) => fn,
    depict_click,
    derror: jest.fn(),
    dlog: jest.fn(),
    foolproof_send_beacon,
    get_session_id: () => "session-1",
    get_tracking_event_context_data: () => ({
      session_id: "session-1",
      url: "u",
      document_width: 1,
      document_referrer: "",
    }),
    impression_track_element: jest.fn(),
    instant_exec_on_suspect_history_change: new Set(),
    observer: { onexists },
    send_depict_unfiltered: jest.fn(),
    set_event_transport: jest.fn(),
    set_event_api,
    get_event_api,
    native_purchase_event: (...args: unknown[]) => native_purchase_event(...args),
    queue_native_events,
    when_analytics_consented: (send: () => void) => send(),
    set_analytics_consent: jest.fn(),
  }),
  { virtual: true }
);
jest.mock("./setup_dpq", () => ({ setup_dpq: jest.fn() }));

import { PerformanceClient } from "./PerformanceClient";
import { ProductCardType } from "./types";

const purchase = {
  transaction_id: "order-1",
  currency: "SEK",
  items: [{ item_id: "SKU-1", price: 99, quantity: 2 }],
};
const native_event = { event_id: "random", type: "purchase" };

function client(options = {}) {
  delete (globalThis as { depict?: unknown }).depict;
  return new PerformanceClient("depictcentra", { auto_observe: false, market: "se", ...options });
}

beforeEach(() => {
  jest.clearAllMocks();
  get_event_api.mockReturnValue("v3");
  queue_native_events.mockReturnValue(true);
  native_purchase_event.mockReturnValue(native_event);
});

function observedSearchCard() {
  const card = document.createElement("div");
  card.setAttribute("data-search-result-id", "A");
  client({ auto_observe: true });
  const [, observe] = onexists.mock.calls.find(([selector]) => selector === "[data-search-result-id]")!;
  observe({ element: card });
  return card;
}

it("reports the reused card's id before a shop click handler changes it again", () => {
  const card = observedSearchCard();
  const link = document.createElement("a");
  card.append(link);
  card.setAttribute("data-search-result-id", "B");
  link.addEventListener("click", () => card.setAttribute("data-search-result-id", "C"));

  link.click();

  expect(depict_click).toHaveBeenCalledTimes(1);
  expect(depict_click).toHaveBeenCalledWith(expect.objectContaining({ search_result_id: "B" }));
});

it("skips a click after the shop removes the card's marker", () => {
  const card = observedSearchCard();
  card.removeAttribute("data-search-result-id");

  card.click();

  expect(depict_click).not.toHaveBeenCalled();
});

it("uses the manual id for both clicks when tracking starts during the first click", () => {
  const card = document.createElement("div");
  const link = document.createElement("a");
  card.append(link);
  const performanceClient = client();
  const startTracking = () => performanceClient.trackProductCard(card, "manual", ProductCardType.SearchResult);
  link.addEventListener("click", startTracking, { once: true });

  link.click();
  link.click();

  expect(depict_click.mock.calls.map(([event]) => event.search_result_id)).toEqual(["manual", "manual"]);
});

it("sets the event API from the api option, and leaves it alone without one", () => {
  client();
  expect(set_event_api).not.toHaveBeenCalled();
  client({ api: "v4" });
  expect(set_event_api).toHaveBeenCalledWith("v4");
});

it("sends purchases to /v2/create-events on v3", () => {
  client().sendPurchaseEvent(purchase);
  expect(queue_native_events).not.toHaveBeenCalled();
  expect(foolproof_send_beacon).toHaveBeenCalledWith("https://api.depict.ai/v2/create-events", {
    tenant: "depictcentra",
    market: "se",
    events: [
      {
        event_type: "purchase",
        session_id: "session-1",
        transaction_id: "order-1",
        currency: "SEK",
        products: [{ sku: "SKU-1", price: 99, quantity: 2 }],
      },
    ],
  });
});

it("sends purchases as a native event on v4", () => {
  get_event_api.mockReturnValue("v4");
  client().sendPurchaseEvent(purchase);
  expect(native_purchase_event).toHaveBeenCalledWith(
    {
      event_id: expect.any(String),
      market: "se",
      session_id: "session-1",
      transaction_id: "order-1",
      currency: "SEK",
      items: [{ sku: "SKU-1", price: 99, quantity: 2 }],
    },
    expect.stringMatching(/Z$/)
  );
  expect(queue_native_events).toHaveBeenCalledWith("depictcentra", [native_event]);
  expect(foolproof_send_beacon).not.toHaveBeenCalled();
});

it("keeps purchase ids secure with native UUIDs or random bytes when Math.random repeats", () => {
  const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const getRandomValues = webcrypto.getRandomValues.bind(webcrypto);
  try {
    get_event_api.mockReturnValue("v4");
    const performanceClient = client();
    for (const runtime of [{ randomUUID, getRandomValues }, { getRandomValues }, undefined]) {
      Object.defineProperty(globalThis, "crypto", { configurable: true, value: runtime });
      if (!runtime) {
        expect(() => performanceClient.sendPurchaseEvent(purchase)).not.toThrow();
        expect(foolproof_send_beacon).toHaveBeenCalledTimes(1);
        continue;
      }
      native_purchase_event.mockClear();
      performanceClient.sendPurchaseEvent(purchase);
      performanceClient.sendPurchaseEvent(purchase);
      const eventIds = native_purchase_event.mock.calls.map(([event]) => event.event_id);
      expect(new Set(eventIds).size).toBe(2);
      for (const eventId of eventIds)
        expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    }
  } finally {
    Object.defineProperty(globalThis, "crypto", originalCrypto);
    random.mockRestore();
  }
});

it.each([
  ["the contract can't take it", () => native_purchase_event.mockReturnValue(undefined)],
  ["V4 refuses the merchant", () => queue_native_events.mockReturnValue(false)],
])("keeps a purchase on v3 when %s", (_, arrange) => {
  get_event_api.mockReturnValue("v4");
  arrange();
  client().sendPurchaseEvent(purchase);
  expect(foolproof_send_beacon).toHaveBeenCalledTimes(1);
});
