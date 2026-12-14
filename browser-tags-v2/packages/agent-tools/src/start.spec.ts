import { PAGE_TOOL_NAMES } from "./core";
import { startAgentTools, stopAgentTools } from "./start";
import { API, browseResponse, cards, fakeV4, ORIGIN } from "./testing/fixtures";

function fakeBrowser({ refuseCall }: { refuseCall?: number } = {}) {
  const registered: { tool: any; signal: AbortSignal }[] = [];
  const registerTool = jest.fn((tool: any, options: { signal: AbortSignal }) => {
    registered.push({ tool, signal: options.signal });
    return registered.length === refuseCall ? Promise.reject(new Error("refused")) : Promise.resolve();
  });
  return { scope: { document: { modelContext: { registerTool } } }, registerTool, registered };
}

const base = { merchant: "synthetic-store", market: "se", apiBase: API, origin: ORIGIN };

afterEach(() => stopAgentTools());

describe("off unless the settings switch it on", () => {
  it.each([
    ["no settings", undefined],
    ["null settings", null],
    ["enabled false", { enabled: false }],
    ["enabled as the text true", { enabled: "true" }],
    ["malformed JSON text", "{enabled: true"],
    ["JSON text with enabled false", '{"enabled":false}'],
  ])("registers nothing and calls no API with %s", async (_label, settings) => {
    const browser = fakeBrowser();
    const v4 = fakeV4({});
    const result = await startAgentTools({ ...base, fetch: v4.fetch, settings: settings as never, scope: browser.scope });
    expect(result).toEqual({ registered: false, reason: "disabled" });
    expect(browser.registerTool).not.toHaveBeenCalled();
    expect(v4.fetch).not.toHaveBeenCalled();
  });

  it("does nothing in a browser without page tools, even when switched on", async () => {
    const v4 = fakeV4({});
    const result = await startAgentTools({ ...base, fetch: v4.fetch, settings: { enabled: true }, scope: { document: {}, navigator: {} } });
    expect(result).toEqual({ registered: false, reason: "no_api" });
    expect(v4.fetch).not.toHaveBeenCalled();
  });
});

describe("registering the headless set", () => {
  it("registers all five tools read-only with the chosen wording, and makes no API call until a tool runs", async () => {
    const browser = fakeBrowser();
    const v4 = fakeV4({ "/browse": () => browseResponse(cards(1, 30)) });
    const result = await startAgentTools({ ...base, fetch: v4.fetch, settings: { enabled: true, wording: "b" }, scope: browser.scope });
    expect(result).toMatchObject({ registered: true, api: "document.modelContext", names: [...PAGE_TOOL_NAMES] });
    expect(browser.registered.map(entry => entry.tool.name)).toEqual([...PAGE_TOOL_NAMES]);
    expect(browser.registered.every(entry => entry.tool.annotations.readOnlyHint === true)).toBe(true);
    expect(browser.registered[2].tool.description).toContain("Runs the store's own product search");
    expect(v4.fetch).not.toHaveBeenCalled();

    const search = browser.registered.find(entry => entry.tool.name === "merchant_search")!.tool;
    const answer = await search.execute('{"query":"tee"}');
    expect(answer.products).toHaveLength(12);
    expect(v4.fetch).toHaveBeenCalledTimes(1);
  });

  it("registers only the tools the settings list", async () => {
    const browser = fakeBrowser();
    await startAgentTools({ ...base, settings: { enabled: true, tools: ["merchant_search", "merchant_goes_with"] }, scope: browser.scope });
    expect(browser.registered.map(entry => entry.tool.name)).toEqual(["merchant_search", "merchant_goes_with"]);
  });

  it("registers the set once per page however many carriers ask", async () => {
    const browser = fakeBrowser();
    const [first, second] = await Promise.all([
      startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope }),
      startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope }),
    ]);
    expect(first).toBe(second);
    expect(browser.registerTool).toHaveBeenCalledTimes(5);
  });

  it("withdraws every tool when stopped, and can register again afterwards", async () => {
    const browser = fakeBrowser();
    await startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope });
    stopAgentTools();
    expect(browser.registered.every(entry => entry.signal.aborted)).toBe(true);
    await startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope });
    expect(browser.registerTool).toHaveBeenCalledTimes(10);
  });

  it("registers none when the browser refuses one, and lets a later call try again", async () => {
    const browser = fakeBrowser({ refuseCall: 2 });
    const result = await startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope });
    expect(result).toMatchObject({ registered: false, reason: "registration_failed" });
    expect(browser.registered[0].signal.aborted).toBe(true);
    const retry = await startAgentTools({ ...base, settings: { enabled: true }, scope: browser.scope });
    expect(retry).toMatchObject({ registered: true });
  });
});
