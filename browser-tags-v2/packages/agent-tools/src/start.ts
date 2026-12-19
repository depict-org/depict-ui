/**
 * The one entry point every headless carrier (the tracking client, the UI SDK, the standalone script) calls. It does
 * nothing unless the merchant's settings say `enabled: true`, and registers the five tools at most once per page,
 * however many carriers (or copies of this package bundled into them) ask.
 */
import { type AgentToolsSettings, parseAgentToolsSettings, registerAgentTools, type RegisterResult, type ToolApiScope } from "./core";
import { createHeadlessTools } from "./tools";
import type { HeadlessToolsConfig } from "./v4";

export interface StartAgentToolsOptions extends HeadlessToolsConfig {
  /** The merchant's settings: an object, or the JSON text of a data attribute. Anything but `enabled: true` is off. */
  settings: AgentToolsSettings | string | null | undefined;
  /** Where to look for the browser's page-tools API. Defaults to the page. */
  scope?: ToolApiScope;
}

export type StartAgentToolsResult = RegisterResult | { registered: false; reason: "no_page" };

/** Shared by every copy of this package on the page, so DPC and the UI SDK never register the set twice. */
const STATE_KEY = Symbol.for("depict.agent_tools");

interface PageState {
  promise: Promise<StartAgentToolsResult>;
  controller: AbortController;
}

const holder = () => globalThis as unknown as { [STATE_KEY]?: PageState };

/**
 * Registers the headless tools when the settings switch them on. Resolves to what happened; never throws. A second call
 * while a set is registered (or registering) returns the first call's result.
 */
export function startAgentTools(options: StartAgentToolsOptions): Promise<StartAgentToolsResult> {
  const settings = parseAgentToolsSettings(options.settings);
  if (settings.enabled !== true) return Promise.resolve({ registered: false, reason: "disabled" });
  if (typeof document === "undefined" || typeof window === "undefined") return Promise.resolve({ registered: false, reason: "no_page" });

  const existing = holder()[STATE_KEY];
  if (existing) return existing.promise;

  const controller = new AbortController();
  const state: PageState = {
    controller,
    promise: registerAgentTools(createHeadlessTools(options), settings, { scope: options.scope, signal: controller.signal })
      .catch((): StartAgentToolsResult => ({ registered: false, reason: "registration_failed" }))
      .then(result => {
        // Nothing registered: forget this attempt so a later carrier (or a later call) may try again.
        if (!result.registered && holder()[STATE_KEY] === state) delete holder()[STATE_KEY];
        return result;
      }),
  };
  holder()[STATE_KEY] = state;
  return state.promise;
}

/** Withdraws the tools this page registered, if any. */
export function stopAgentTools(): void {
  const state = holder()[STATE_KEY];
  if (!state) return;
  delete holder()[STATE_KEY];
  state.controller.abort();
}
