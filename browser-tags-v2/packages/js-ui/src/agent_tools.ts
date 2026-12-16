/**
 * Page tools (WebMCP) for AI agents, re-exported from the private agent-tools workspace package. Parcel bundles that
 * package into this one (`includeNodeModules` in package.json), and the types are declared here rather than re-exported,
 * so the published .d.ts files name no package that is not on npm. Keep them in step with agent-tools' own types; the
 * assignments below fail to compile if they drift apart.
 */
import { startAgentTools as startAgentToolsImpl, stopAgentTools as stopAgentToolsImpl } from "@depict-ai/agent-tools";

/** Per-merchant settings. Absent or anything but `enabled: true` means off. */
export interface AgentToolsSettings {
  enabled: boolean;
  /** When given, only these tool names are registered. */
  tools?: string[];
  /** Which description wording to show agents. Defaults to "a". */
  wording?: "a" | "b";
}

/** A value, or a function returning the current value. */
type Live<T> = T | (() => T);

export interface StartAgentToolsOptions {
  merchant: Live<string>;
  market: Live<string>;
  /** BCP 47 (`sv-SE`); `sv_SE` is tolerated. Absent means the market's default locale. */
  locale?: Live<string | undefined>;
  /** Defaults to https://api.depict.ai. */
  apiBase?: string;
  /** Product and collection links are put on this origin. Defaults to the page's own `location.origin`. */
  origin?: string;
  /** Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** The merchant's settings: an object, or the JSON text of a data attribute. Anything but `enabled: true` is off. */
  settings: AgentToolsSettings | string | null | undefined;
  /** Where to look for the browser's page-tools API. Defaults to the page. */
  scope?: { document?: unknown; navigator?: unknown; toolManager?: unknown };
}

export type StartAgentToolsResult =
  | {
      registered: true;
      api: "document.modelContext" | "navigator.modelContext" | "window.toolManager";
      names: string[];
      /** Withdraws every tool in the set. Safe to call more than once. */
      unregister: () => void;
    }
  | {
      registered: false;
      reason: "no_api" | "disabled" | "no_tools" | "invalid_tools" | "registration_failed" | "aborted" | "no_page";
      errors?: string[];
    };

/**
 * Registers Depict's read-only shopping tools with browsers that offer page tools (WebMCP) to AI agents. Does nothing
 * unless the settings say `enabled: true`, and registers the set at most once per page. Resolves to what happened.
 */
export const startAgentTools: (options: StartAgentToolsOptions) => Promise<StartAgentToolsResult> = startAgentToolsImpl;

/** Withdraws the tools this page registered, if any. */
export const stopAgentTools: () => void = stopAgentToolsImpl;
