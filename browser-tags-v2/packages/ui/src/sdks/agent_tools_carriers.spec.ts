const startAgentTools = jest.fn((_options: unknown) => Promise.resolve({ registered: false, reason: "no_api" }));
jest.mock("@depict-ai/agent-tools", () => ({ startAgentTools: (options: unknown) => startAgentTools(options) }));
// Some UI modules import the `latest` build and others the ES10 one; one copy per test run keeps utilishared's guard quiet.
jest.mock("@depict-ai/utilishared/latest", () => jest.requireActual("@depict-ai/utilishared"));

import { createRoot } from "solid-js";
import { DepictCategory } from "./category_listing";
import { DepictSearch } from "./search";
import { backIconSymbol, modalVersionSymbol } from "../search/helper_functions/modalVersionSymbol";

type StartOptions = { merchant: () => string; market: () => string; locale: () => string | undefined; settings: unknown };

const fakeApi = {} as never;
const localization = { backend_locale_: "sv-SE" } as never;
const fakeModal = Object.assign(() => null, { [modalVersionSymbol]: 2, [backIconSymbol]: () => null }) as never;

let key = 0;
function category(agentTools?: unknown) {
  return createRoot(() => new DepictCategory({ api: fakeApi, merchant: "synthetic-store", market: "se", localization, unique_instance_key_for_state: `c${key++}`, agentTools } as never));
}
function search(agentTools?: unknown) {
  return createRoot(
    () =>
      new DepictSearch({
        api: fakeApi,
        merchant: "synthetic-store",
        market: "se",
        localization,
        searchModalComponent: fakeModal,
        unique_instance_key_for_state: `s${key++}`,
        agentTools,
      } as never)
  );
}

beforeEach(() => startAgentTools.mockClear());

describe.each([
  ["DepictCategory", category],
  ["DepictSearch", search],
])("%s page tools (WebMCP) carrier", (_name, make) => {
  it("starts no page tools without the agentTools option", () => {
    make();
    expect(startAgentTools).not.toHaveBeenCalled();
  });

  it("starts no page tools when agentTools.enabled is not exactly true", () => {
    make({ enabled: false });
    make({ enabled: "true" });
    expect(startAgentTools).not.toHaveBeenCalled();
  });

  it("starts the page tools with the instance's live merchant, market and locale when agentTools.enabled is true", () => {
    const instance = make({ enabled: true, tools: ["merchant_search"] }) as { market: string };
    expect(startAgentTools).toHaveBeenCalledTimes(1);
    const options = startAgentTools.mock.calls[0][0] as StartOptions;
    expect(options.settings).toEqual({ enabled: true, tools: ["merchant_search"] });
    expect([options.merchant(), options.market(), options.locale()]).toEqual(["synthetic-store", "se", "sv-SE"]);
    instance.market = "no";
    expect(options.market()).toBe("no");
  });

  it("does not keep agentTools as a property on the instance", () => {
    expect("agentTools" in (make({ enabled: false }) as object)).toBe(false);
  });
});
