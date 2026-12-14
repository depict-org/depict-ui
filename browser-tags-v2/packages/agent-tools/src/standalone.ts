/**
 * The standalone page-tools script, for headless stores that load neither the tracking client nor the UI SDK:
 *
 *   <script src=".../agent-tools.js" async
 *     data-merchant="your-merchant" data-market="se" data-locale="sv-SE"
 *     data-agent-tools='{"enabled":true}'></script>
 *
 * It reads its settings from its own script tag and does nothing unless data-agent-tools says `"enabled": true`.
 * An origin-trial token for Chrome can be set at build time (DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN); it is empty by
 * default, and when set the script adds `<meta http-equiv="origin-trial">` before it registers anything. The token only
 * counts when this script is served from the origin the token was issued for.
 */
import { parseAgentToolsSettings } from "./core";
import { startAgentTools, type StartAgentToolsResult } from "./start";

declare const process: { env: { [key: string]: string | undefined } };

/** The build-time token; an empty string unless the build set one. */
export function buildTimeOriginTrialToken(): string {
  try {
    return process.env.DEPICT_AGENT_TOOLS_ORIGIN_TRIAL_TOKEN || "";
  } catch {
    // No `process` in the browser and the bundler did not inline the value: no token.
    return "";
  }
}

const TOKEN_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Adds the origin-trial meta tag once; does nothing for an empty or malformed token. Returns whether it added one. */
export function injectOriginTrialToken(token: string, doc: Document = document): boolean {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 4096 || !TOKEN_PATTERN.test(trimmed)) return false;
  const existing = Array.from(doc.querySelectorAll('meta[http-equiv="origin-trial"]'));
  if (existing.some(meta => meta.getAttribute("content") === trimmed)) return false;
  const meta = doc.createElement("meta");
  meta.httpEquiv = "origin-trial";
  meta.content = trimmed;
  (doc.head || doc.documentElement).appendChild(meta);
  return true;
}

export interface ScriptTagSettings {
  merchant?: string;
  market?: string;
  locale?: string;
  apiBase?: string;
  /** The raw data-agent-tools text; parsed (and anything malformed treated as off) by the core. */
  agentTools?: string;
}

export function readScriptTag(script: Element | null | undefined): ScriptTagSettings {
  if (!script) return {};
  const attribute = (name: string) => {
    const value = script.getAttribute(name);
    return value === null || value.trim() === "" ? undefined : value.trim();
  };
  return {
    merchant: attribute("data-merchant"),
    market: attribute("data-market"),
    locale: attribute("data-locale"),
    apiBase: attribute("data-api-base"),
    agentTools: attribute("data-agent-tools"),
  };
}

/** This script's own tag: document.currentScript while it runs, else the tag that names data-agent-tools. */
export function findOwnScript(doc: Document = document): Element | null {
  const current = doc.currentScript;
  if (current && current.hasAttribute("data-agent-tools")) return current;
  return doc.querySelector("script[data-agent-tools]");
}

/** Starts the tools with the tag's settings; nothing happens unless the tag names a merchant, a market and `enabled: true`. */
export function runStandalone(script: Element | null | undefined): Promise<StartAgentToolsResult> {
  const tag = readScriptTag(script);
  if (!tag.merchant || !tag.market || parseAgentToolsSettings(tag.agentTools).enabled !== true) {
    return Promise.resolve({ registered: false, reason: "disabled" });
  }
  return startAgentTools({ merchant: tag.merchant, market: tag.market, locale: tag.locale, apiBase: tag.apiBase, settings: tag.agentTools });
}

/** Runs once when the bundle loads in a page: settings first, so a store that has not switched the tools on gets no meta tag and no requests. */
export function boot(doc: Document = document): Promise<StartAgentToolsResult> {
  const script = findOwnScript(doc);
  const tag = readScriptTag(script);
  if (!tag.merchant || !tag.market || parseAgentToolsSettings(tag.agentTools).enabled !== true) {
    return Promise.resolve({ registered: false, reason: "disabled" });
  }
  injectOriginTrialToken(buildTimeOriginTrialToken(), doc);
  return runStandalone(script);
}

if (typeof document !== "undefined") {
  void boot(document);
}
