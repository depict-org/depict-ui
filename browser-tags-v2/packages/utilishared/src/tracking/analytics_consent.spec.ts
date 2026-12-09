/** @jest-environment jsdom */

import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

Object.defineProperty(crypto, "randomUUID", { configurable: true, value: randomUUID });

jest.mock("../logging/error", () => ({ ...jest.requireActual("../logging/error"), report: jest.fn() }));
jest.mock("../logging/dlog", () => ({ dlog: jest.fn(), dwarn: jest.fn() }));
jest.mock("../logging/sentry_instance", () => ({ Sentry: { withScope: jest.fn() } }));

const DAY_MS = 24 * 60 * 60 * 1000;
let consent: typeof import("./analytics_consent");
let tracking: typeof import("./depict_tracking");
let transmission: typeof import("./depict_transmission");
let queue: typeof import("./event_queue");
let fetch_mock: jest.Mock;
let beacon_mock: jest.Mock;
let socket_mock: jest.Mock;
let window_listeners: jest.SpyInstance;
let document_listeners: jest.SpyInstance;
const original_fetch = globalThis.fetch;
const original_socket = globalThis.WebSocket;
const original_env = process.env;

function clear_cookies() {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

function sent_events(request = 0) {
  return JSON.parse(fetch_mock.mock.calls[request][1].body);
}

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  process.env = { ...original_env, DEPICT: "true" };
  localStorage.clear();
  clear_cookies();
  fetch_mock = jest.fn().mockResolvedValue({ status: 200 });
  beacon_mock = jest.fn().mockReturnValue(true);
  socket_mock = jest.fn(() => ({ readyState: 1, addEventListener: jest.fn(), send: jest.fn() }));
  globalThis.fetch = fetch_mock;
  globalThis.WebSocket = socket_mock as unknown as typeof WebSocket;
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon_mock });
  window_listeners = jest.spyOn(window, "addEventListener");
  document_listeners = jest.spyOn(document, "addEventListener");
  consent = require("./analytics_consent");
  tracking = require("./depict_tracking");
  transmission = require("./depict_transmission");
  queue = require("./event_queue");
});

afterEach(() => {
  for (const [event, listener] of window_listeners.mock.calls) window.removeEventListener(event, listener);
  for (const [event, listener] of document_listeners.mock.calls) document.removeEventListener(event, listener);
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
  globalThis.fetch = original_fetch;
  globalThis.WebSocket = original_socket;
  process.env = original_env;
  const win = window as any;
  delete win.Cookiebot;
  delete win.OnetrustActiveGroups;
  delete win.OneTrust;
});

describe("nothing is sent or stored without consent", () => {
  it.each([
    ["refused", false, true],
    ["unanswered", null, true],
    ["unknown", undefined, false],
  ] as const)("%s", (_, answer, wipes) => {
    const seeded = { _dep_id: "old-id", _dep_id_created: String(Date.now()), depict_attribution_p1: "rec-1" };
    Object.assign(localStorage, seeded);
    document.cookie = "_vaI=voyado-id; path=/";
    require("../utilities/voyado").use_voyado_id();
    if (answer !== undefined) consent.set_analytics_consent(answer);

    queue.set_event_transport("both");
    queue.queue_events([{ type: "click", tenant: "depictcentra", market: "se" }]);
    queue.queue_native_events("depictcentra", [{ type: "click" } as any]);
    expect(transmission.foolproof_send_beacon("https://api.depict.ai/v2/create-events", { events: [] })).toBe(false);
    expect(tracking.get_session_id()).toBe("");
    expect(tracking.consented_session_id("merchant-id")).toBe("");

    const link = document.createElement("a");
    require("./add_to_cart_through_recbar_tracker").bind_tracking_to_link(link, "p2", "rec-2");
    link.click();
    jest.advanceTimersByTime(1000);

    expect(fetch_mock).not.toHaveBeenCalled();
    expect(beacon_mock).not.toHaveBeenCalled();
    expect(socket_mock).not.toHaveBeenCalled();
    expect(localStorage.getItem("depict_attribution_p2")).toBeNull();
    for (const [key, value] of Object.entries(seeded)) {
      expect(localStorage.getItem(key)).toBe(wipes ? null : value);
    }
  });
});

describe("kept events go out at the yes with the id minted then, and never after a refusal", () => {
  it("sends a kept click once consent is granted, with the id minted at the yes", () => {
    tracking.depict_click({ tenant: "depictcentra", market: "se" });
    expect(fetch_mock).not.toHaveBeenCalled();
    expect(localStorage.getItem("_dep_id")).toBeNull();

    consent.set_analytics_consent(true);
    expect(fetch_mock).toHaveBeenCalledTimes(1);
    const [event] = sent_events();
    expect(event.session_id).toBeTruthy();
    expect(event.session_id).toBe(localStorage.getItem("_dep_id"));
  });

  it("drops kept events on a refusal, even if a yes follows", () => {
    tracking.depict_click({ tenant: "depictcentra", market: "se" });
    consent.set_analytics_consent(false);
    consent.set_analytics_consent(true);
    jest.advanceTimersByTime(1000);
    expect(fetch_mock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Cookiebot",
      () => ((window as any).Cookiebot = { consent: { statistics: false }, hasResponse: false }),
      () => ((window as any).Cookiebot.consent.statistics = true),
      "CookiebotOnAccept",
    ],
    [
      "OneTrust",
      () => ((window as any).OnetrustActiveGroups = ",C0001,"),
      () => ((window as any).OnetrustActiveGroups = ",C0001,C0002,"),
      "OneTrustGroupsUpdated",
    ],
  ])("follows %s", (_, set_up_tool, accept, event_name) => {
    set_up_tool();
    tracking.depict_click({ tenant: "depictcentra", market: "se" });
    expect(fetch_mock).not.toHaveBeenCalled();

    accept();
    window.dispatchEvent(new Event(event_name));
    expect(fetch_mock).toHaveBeenCalledTimes(1);
  });
});

describe("a withdrawal stops sends that already passed the gate", () => {
  async function settle() {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  }

  beforeEach(() => consent.set_analytics_consent(true));

  it("drops a batched impression waiting for the 250 ms timer", () => {
    queue.queue_events([{ type: "element_visible", session_id: "s1" }]);
    consent.set_analytics_consent(false);
    jest.advanceTimersByTime(250);
    expect(fetch_mock).not.toHaveBeenCalled();
  });

  it("drops a batched impression flushed on pagehide", () => {
    queue.queue_events([{ type: "element_visible", session_id: "s1" }]);
    consent.set_analytics_consent(false);
    window.dispatchEvent(new Event("pagehide"));
    expect(fetch_mock).not.toHaveBeenCalled();
  });

  it("does not retry a failed request", async () => {
    fetch_mock.mockRejectedValueOnce(new Error("offline"));
    queue.queue_events([{ type: "click", session_id: "s1" }]);
    expect(fetch_mock).toHaveBeenCalledTimes(1);
    consent.set_analytics_consent(false);
    await settle();
    expect(fetch_mock).toHaveBeenCalledTimes(1);
    expect(beacon_mock).not.toHaveBeenCalled();
  });

  it("does not fall back to a beacon when the retry fails after the withdrawal", async () => {
    let fail_retry!: (error: Error) => void;
    fetch_mock
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(new Promise((_, reject) => (fail_retry = reject)));
    queue.queue_events([{ type: "click", session_id: "s1" }]);
    await settle();
    expect(fetch_mock).toHaveBeenCalledTimes(2);
    consent.set_analytics_consent(false);
    fail_retry(new Error("offline"));
    await settle();
    expect(beacon_mock).not.toHaveBeenCalled();
  });

  it("stops the canary socket from resending an unacknowledged event", async () => {
    const socket_send = jest.fn();
    socket_mock.mockImplementation(() => ({ readyState: 1, addEventListener: jest.fn(), send: socket_send }));
    queue.set_event_transport("both");
    queue.queue_events([{ type: "click", session_id: "s1" }]);
    await settle();
    expect(socket_send).toHaveBeenCalledTimes(1);
    consent.set_analytics_consent(false);
    for (let second = 0; second < 30; second++) {
      jest.advanceTimersByTime(1000);
      await settle();
    }
    expect(socket_send).toHaveBeenCalledTimes(1);
  });
});

describe("the id lives 13 months from its creation", () => {
  beforeEach(() => consent.set_analytics_consent(true));

  it("keeps an id for 13 months without extending it, then replaces it", () => {
    const minted_at = new Date("2026-01-01T00:00:00Z").getTime();
    jest.setSystemTime(minted_at);
    const id = tracking.get_session_id();
    expect(localStorage.getItem("_dep_id_created")).toBe(String(minted_at));

    jest.setSystemTime(minted_at + DAY_MS);
    expect(tracking.get_session_id()).toBe(id);
    expect(localStorage.getItem("_dep_id_created")).toBe(String(minted_at));

    jest.setSystemTime(minted_at + 396 * DAY_MS);
    expect(tracking.get_session_id()).not.toBe(id);
  });

  it("replaces an id stored without a creation time", () => {
    localStorage.setItem("_dep_id", "old-id");
    expect(tracking.get_session_id()).not.toBe("old-id");
    expect(Number(localStorage.getItem("_dep_id_created"))).toBeGreaterThan(0);
  });

  it("uses Depict's id when use_voyado_id() finds no _vaI cookie", () => {
    require("../utilities/voyado").use_voyado_id();
    expect(tracking.get_session_id()).toBe(localStorage.getItem("_dep_id"));
    expect(localStorage.getItem("_dep_id")).toBeTruthy();
  });

  it("expires an old path-less cookie from a parent folder and wipes the cookies on a refusal", () => {
    window.history.pushState({}, "", "/a/b/c");
    const storage = Object.getOwnPropertyDescriptor(window, "localStorage")!;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      document.cookie = "_dep_id=old-id; path=/a/b";
      const id = tracking.get_session_id();
      expect(id).not.toBe("old-id");
      expect(document.cookie.match(/_dep_id=/g)).toHaveLength(1);
      expect(tracking.get_session_id()).toBe(id);
      consent.set_analytics_consent(false);
      expect(document.cookie).toBe("");
    } finally {
      Object.defineProperty(window, "localStorage", storage);
      window.history.pushState({}, "", "/");
    }
  });

  it("writes the cookie with path=/ and a 13-month expiry when localStorage throws", () => {
    const now = new Date("2026-01-01T00:00:00Z").getTime();
    jest.setSystemTime(now);
    const storage = Object.getOwnPropertyDescriptor(window, "localStorage")!;
    const cookie_writes = jest.spyOn(Document.prototype, "cookie", "set");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      const id = tracking.get_session_id();
      expect(id).toBeTruthy();
      expect(cookie_writes.mock.calls.map(([cookie]) => cookie)).toContain(
        `_dep_id=${id}; expires=${new Date(now + 395 * DAY_MS).toUTCString()}; path=/`
      );
    } finally {
      Object.defineProperty(window, "localStorage", storage);
    }
  });
});

describe("every file that can reach the network is on the list", () => {
  const NETWORK_CALL = /fetch\(|fetch_retry\(|sendBeacon\(|new WebSocket\(|XMLHttpRequest|new Image\(/;
  const GATED_SENDER = "sends tracking only inside when_analytics_consented";
  const CONSENTED_ID = "sends session_id only through consented_session_id";
  const NO_ID = "sends no session id and no tracking event";
  const KNOWN: Record<string, string> = {
    "utilishared/src/tracking/event_queue.ts": GATED_SENDER,
    "utilishared/src/tracking/depict_transmission.ts": GATED_SENDER,
    "utilishared/src/tracking/strongwilled_ws_client.ts": "used only by the gated canary in event_queue.ts",
    "ui/src/shared/DepictAPI.tsx": CONSENTED_ID,
    "ui/src/sdks/fetchDepictRecommendations.ts": CONSENTED_ID,
    "ui/src/shared/components/ShopTheLook/ShopTheLookButton.tsx": CONSENTED_ID,
    "ui/src/shared/components/ShopTheLook/ShopTheLookImage.tsx": NO_ID,
    "ui/src/sdks/LooksSliderOrGrid.tsx": NO_ID,
    "ui/src/category_listing/helpers/get_listings.tsx": NO_ID,
    "ui/src/shared/native_v4/http.ts": NO_ID,
    "ui/src/shared/components/shopify/ResponsiveImg.tsx": NO_ID,
    "utilishared/src/utilities/fetch_retry.ts": NO_ID,
    "utilishared/src/utilities/rp_tools.ts": NO_ID,
    "utilishared/src/utilities/xhr-replace.ts": NO_ID,
    "utilishared/src/utilities/external_apis/shopify.ts": NO_ID,
    "utilishared/src/rendering/slider_buttons1.ts": NO_ID,
    "utilishared/src/deprecated/wpf.ts": NO_ID,
    "utilishared/src/deprecated/slider.ts": NO_ID,
  };

  function* source_files(dir: string): Generator<string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) yield* source_files(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.(spec|test)\.tsx?$/.test(entry.name)) yield path;
    }
  }

  it("matches the reviewed list", () => {
    const packages = join(__dirname, "../../..");
    const found = readdirSync(packages, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .flatMap(entry => {
        try {
          return [...source_files(join(packages, entry.name, "src"))];
        } catch {
          return [];
        }
      })
      .filter(path => NETWORK_CALL.test(readFileSync(path, "utf8")))
      .map(path => relative(packages, path));
    // A new file here needs a reason: either it goes through the consent gate, or it carries no id and no event.
    expect(found.sort()).toEqual(Object.keys(KNOWN).sort());
  });
});
