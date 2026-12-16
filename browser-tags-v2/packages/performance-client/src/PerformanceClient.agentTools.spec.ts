const startAgentTools = jest.fn((_options: unknown) => Promise.resolve({ registered: false, reason: "no_api" }));

jest.mock("@depict-ai/agent-tools", () => ({ startAgentTools: (options: unknown) => startAgentTools(options) }));
jest.mock(
  "@depict-ai/utilishared",
  () => ({
    base_url: "https://api.depict.ai",
    catchify: (fn: unknown) => fn,
    dlog: jest.fn(),
    derror: jest.fn(),
    instant_exec_on_suspect_history_change: new Set(),
    observer: { onexists: jest.fn() },
    set_event_transport: jest.fn(),
    set_event_api: jest.fn(),
    get_event_api: () => "v3",
  }),
  { virtual: true }
);
jest.mock("./setup_dpq", () => ({ setup_dpq: jest.fn() }));

import { PerformanceClient } from "./PerformanceClient";

function client(options: ConstructorParameters<typeof PerformanceClient>[1] = {}) {
  delete (globalThis as { depict?: unknown }).depict;
  return new PerformanceClient("synthetic-store", { auto_observe: false, market: "se", ...options });
}

beforeEach(() => startAgentTools.mockClear());

describe("DPC page tools (WebMCP) carrier", () => {
  it("starts no page tools when the agentTools option is absent", () => {
    client();
    expect(startAgentTools).not.toHaveBeenCalled();
  });

  it("starts no page tools when agentTools.enabled is false or not exactly true", () => {
    client({ agentTools: { enabled: false } });
    client({ agentTools: { enabled: "true" as unknown as boolean } });
    expect(startAgentTools).not.toHaveBeenCalled();
  });

  it("starts the page tools for this client's merchant and live market when agentTools.enabled is true", () => {
    const dpc = client({ agentTools: { enabled: true, wording: "b" } });
    expect(startAgentTools).toHaveBeenCalledTimes(1);
    const options = startAgentTools.mock.calls[0][0] as { merchant: () => string; market: () => string; settings: unknown };
    expect(options.settings).toEqual({ enabled: true, wording: "b" });
    expect(options.merchant()).toBe("synthetic-store");
    expect(options.market()).toBe("se");
    dpc.market = "no";
    expect(options.market()).toBe("no");
  });
});
