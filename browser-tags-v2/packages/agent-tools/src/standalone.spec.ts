import { stopAgentTools } from "./start";
import { boot, buildTimeOriginTrialToken, findOwnScript, injectOriginTrialToken, readScriptTag } from "./standalone";

const TOKEN = "AnSyntheticOriginTrialTokenForTestsOnly0123456789+/abc==";

function addScriptTag(attributes: Record<string, string>) {
  const script = document.createElement("script");
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  document.body.appendChild(script);
  return script;
}

function fakeModelContext() {
  const registerTool = jest.fn((_tool: { name: string }, _options: { signal: AbortSignal }) => Promise.resolve());
  Object.defineProperty(document, "modelContext", { configurable: true, value: { registerTool } });
  return registerTool;
}

const originTrialMetas = () => document.querySelectorAll('meta[http-equiv="origin-trial"]');

afterEach(() => {
  stopAgentTools();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete (document as { modelContext?: unknown }).modelContext;
  delete process.env.DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN;
});

describe("standalone script settings from its script tag", () => {
  it("reads merchant, market, locale, API base and the data-agent-tools JSON", () => {
    const script = addScriptTag({
      "data-merchant": "synthetic-store",
      "data-market": "se",
      "data-locale": "sv-SE",
      "data-api-base": "https://api.example",
      "data-agent-tools": '{"enabled":true,"wording":"b"}',
    });
    expect(readScriptTag(script)).toEqual({
      merchant: "synthetic-store",
      market: "se",
      locale: "sv-SE",
      apiBase: "https://api.example",
      agentTools: '{"enabled":true,"wording":"b"}',
    });
    expect(findOwnScript()).toBe(script);
  });

  it("registers all five tools when the tag switches them on", async () => {
    const registerTool = fakeModelContext();
    addScriptTag({ "data-merchant": "synthetic-store", "data-market": "se", "data-agent-tools": '{"enabled":true}' });
    await expect(boot()).resolves.toMatchObject({ registered: true, api: "document.modelContext" });
    expect(registerTool).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["no data-agent-tools attribute", { "data-merchant": "synthetic-store", "data-market": "se" }],
    ["enabled false", { "data-merchant": "synthetic-store", "data-market": "se", "data-agent-tools": '{"enabled":false}' }],
    ["malformed JSON", { "data-merchant": "synthetic-store", "data-market": "se", "data-agent-tools": "enabled" }],
    ["no merchant", { "data-market": "se", "data-agent-tools": '{"enabled":true}' }],
  ])("registers nothing and adds no origin-trial tag with %s", async (_label, attributes) => {
    process.env.DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN = TOKEN;
    const registerTool = fakeModelContext();
    addScriptTag(attributes);
    await expect(boot()).resolves.toEqual({ registered: false, reason: "disabled" });
    expect(registerTool).not.toHaveBeenCalled();
    expect(originTrialMetas()).toHaveLength(0);
  });
});

describe("the build-time origin-trial token", () => {
  it("is empty by default, so no origin-trial tag is added", async () => {
    expect(buildTimeOriginTrialToken()).toBe("");
    fakeModelContext();
    addScriptTag({ "data-merchant": "synthetic-store", "data-market": "se", "data-agent-tools": '{"enabled":true}' });
    await boot();
    expect(originTrialMetas()).toHaveLength(0);
  });

  it("adds one <meta http-equiv=origin-trial> when the build set a token and the tools are on", async () => {
    process.env.DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN = TOKEN;
    fakeModelContext();
    addScriptTag({ "data-merchant": "synthetic-store", "data-market": "se", "data-agent-tools": '{"enabled":true}' });
    await boot();
    const metas = originTrialMetas();
    expect(metas).toHaveLength(1);
    expect(metas[0].getAttribute("content")).toBe(TOKEN);
    expect(injectOriginTrialToken(TOKEN)).toBe(false);
    expect(originTrialMetas()).toHaveLength(1);
  });

  it("refuses a malformed token", () => {
    expect(injectOriginTrialToken('"><script>alert(1)</script>')).toBe(false);
    expect(originTrialMetas()).toHaveLength(0);
  });
});
