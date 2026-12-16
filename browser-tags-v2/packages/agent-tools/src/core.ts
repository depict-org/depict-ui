/**
 * Depict page tools (WebMCP): the framework-free registration core.
 *
 * CANONICAL COPY. This file lives in depict-ui at
 * browser-tags-v2/packages/agent-tools/src/core.ts. The depict monorepo copies it verbatim to
 * theme-static/src/agentTools/core.ts (that copy's header names the source commit). Change it
 * here first, then copy it across, so the two never drift.
 *
 * Keep this file self-contained: no imports, no framework, no other Depict package.
 *
 * What it does:
 * - Detects which page-tools API the browser offers, and does nothing when there is none.
 *   1. document.modelContext.registerTool(tool, { signal })   (current Chrome and ChatGPT docs, flat tool)
 *   2. navigator.modelContext.registerTool(tool, { signal })  (older Chrome builds, same flat tool)
 *   3. window.toolManager.registerTool(tool, { signal })      (spec draft of 14 Dec 2026, nested
 *      naturalLanguageProperties; modelled from the draft and feature-detected, so a later change
 *      to that shape only touches toNestedTool below)
 * - Validates names (1 to 128 chars of [A-Za-z0-9_.-]) and rejects duplicates within a set.
 * - Registers a whole set or none: if one registration fails, every tool registered so far is
 *   withdrawn by aborting its signal.
 * - Accepts tool arguments as an object (Chrome 155+) or a JSON string (earlier builds) and always
 *   returns a JSON-serialisable result.
 * - Marks every tool read-only.
 */

/** Request header every Depict API call made by a page tool carries, naming the tool. */
export const AGENT_TOOL_HEADER = "x-depict-agent-tool";

/** The five page tools in the interface contract. Shopify registers a subset. */
export const PAGE_TOOL_NAMES = [
  "merchant_list_collections",
  "merchant_browse_collection",
  "merchant_search",
  "merchant_get_product",
  "merchant_goes_with",
] as const;
export type PageToolName = (typeof PAGE_TOOL_NAMES)[number];

/** Per-merchant settings. Absent or anything but `enabled: true` means off. */
export interface AgentToolsSettings {
  enabled: boolean;
  /** When given, only these tool names are registered. */
  tools?: string[];
  /** Which description wording to show agents. Defaults to "a". */
  wording?: "a" | "b";
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** What a tool returns when it cannot answer. */
export interface AgentToolErrorResult {
  error: "invalid_arguments" | "tool_failed" | "unserialisable_result";
  message: string;
}

export type ToolArguments = { [key: string]: unknown };

export interface AgentToolContext {
  /** Aborted when the agent cancels the call or the tool is withdrawn. */
  signal?: AbortSignal;
}

/** A Depict tool, before it is adapted to whichever browser API is present. */
export interface AgentToolDefinition {
  name: string;
  /** Plain, factual text. A string, or one text per wording when the wording is under test. */
  description: string | { a: string; b: string };
  title?: string;
  /** JSON Schema for the arguments object. */
  inputSchema: JsonObject;
  execute: (args: ToolArguments, context: AgentToolContext) => unknown;
}

/** The annotations every Depict tool carries. */
export const READ_ONLY_ANNOTATIONS = Object.freeze({ readOnlyHint: true as const });

// ---------------------------------------------------------------------------------------------
// Browser API detection
// ---------------------------------------------------------------------------------------------

export type ToolApiKind = "document.modelContext" | "navigator.modelContext" | "window.toolManager";

type RegisterToolFn = (tool: object, options: { signal: AbortSignal }) => unknown;

interface DetectedToolApi {
  kind: ToolApiKind;
  register: RegisterToolFn;
}

/** Where to look for the APIs. Defaults to globalThis; tests pass a plain object. */
export interface ToolApiScope {
  document?: unknown;
  navigator?: unknown;
  toolManager?: unknown;
}

function registerFnOf(holder: unknown): RegisterToolFn | undefined {
  if (!holder || (typeof holder !== "object" && typeof holder !== "function")) return undefined;
  const register = (holder as { registerTool?: unknown }).registerTool;
  if (typeof register !== "function") return undefined;
  return (tool, options) => (register as (...args: unknown[]) => unknown).call(holder, tool, options);
}

function readProperty(holder: unknown, key: string): unknown {
  if (!holder || (typeof holder !== "object" && typeof holder !== "function")) return undefined;
  try {
    return (holder as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/**
 * Finds the page-tools API, preferring document.modelContext, then navigator.modelContext, then
 * window.toolManager. Returns undefined in browsers without one.
 */
export function detectToolApi(scope: ToolApiScope = globalThis as ToolApiScope): DetectedToolApi | undefined {
  const fromDocument = registerFnOf(readProperty(scope.document, "modelContext"));
  if (fromDocument) return { kind: "document.modelContext", register: fromDocument };
  const fromNavigator = registerFnOf(readProperty(scope.navigator, "modelContext"));
  if (fromNavigator) return { kind: "navigator.modelContext", register: fromNavigator };
  const fromToolManager = registerFnOf(scope.toolManager);
  if (fromToolManager) return { kind: "window.toolManager", register: fromToolManager };
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const TOOL_HEADER_VALUE_PATTERN = /^[a-z0-9_.-]{1,64}$/;

export function isValidToolName(name: unknown): name is string {
  return typeof name === "string" && TOOL_NAME_PATTERN.test(name);
}

/** True when the value may be sent in the x-depict-agent-tool header: at most 64 chars of [a-z0-9_.-]. */
export function isValidToolHeaderValue(value: unknown): value is string {
  return typeof value === "string" && TOOL_HEADER_VALUE_PATTERN.test(value);
}

/** The header to add to a Depict API call made by a tool; empty when the name is not a valid value. */
export function agentToolHeaders(toolName: string): Record<string, string> {
  return isValidToolHeaderValue(toolName) ? { [AGENT_TOOL_HEADER]: toolName } : {};
}

/** Returns one message per problem in the set; an empty list means the set can be registered. */
export function validateTools(tools: readonly AgentToolDefinition[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const tool of tools) {
    if (!isValidToolName(tool?.name)) {
      problems.push(`Invalid tool name ${JSON.stringify(tool?.name)}: use 1 to 128 characters of A-Z a-z 0-9 _ . -`);
      continue;
    }
    if (seen.has(tool.name)) problems.push(`Duplicate tool name "${tool.name}"`);
    seen.add(tool.name);
    if (typeof tool.execute !== "function") problems.push(`Tool "${tool.name}" has no execute function`);
    const descriptions = typeof tool.description === "string" ? [tool.description] : [tool.description?.a, tool.description?.b];
    if (descriptions.some(text => typeof text !== "string" || !text.trim())) {
      problems.push(`Tool "${tool.name}" has an empty description`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

/**
 * Reads settings from a data attribute string or an object. Anything malformed means off, including a `tools` that is
 * present but not a list of names.
 */
export function parseAgentToolsSettings(raw: unknown): AgentToolsSettings {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { enabled: false };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { enabled: false };
  const input = value as Record<string, unknown>;
  const settings: AgentToolsSettings = { enabled: input.enabled === true };
  if (input.tools !== undefined) {
    // A tools list that is present but not a list of names is malformed: fail closed rather than register every tool.
    if (!Array.isArray(input.tools) || !input.tools.every(name => typeof name === "string")) return { enabled: false };
    settings.tools = input.tools.slice();
  }
  if (input.wording === "a" || input.wording === "b") settings.wording = input.wording;
  return settings;
}

/** No tools unless settings.enabled is exactly true; only the listed tools when settings.tools is given. */
export function selectTools<T extends { name: string }>(tools: readonly T[], settings: AgentToolsSettings | null | undefined): T[] {
  if (!settings || settings.enabled !== true) return [];
  if (!Array.isArray(settings.tools)) return [...tools];
  const wanted = new Set(settings.tools);
  return tools.filter(tool => wanted.has(tool.name));
}

// ---------------------------------------------------------------------------------------------
// Arguments and results
// ---------------------------------------------------------------------------------------------

export type NormalisedArguments = { ok: true; args: ToolArguments } | { ok: false; result: AgentToolErrorResult };

/**
 * Chrome 155+ passes the arguments object; earlier builds pass a JSON string. Missing arguments
 * mean an empty object. Anything that is not a JSON object is refused with an error result.
 */
export function normaliseArguments(raw: unknown): NormalisedArguments {
  let value = raw;
  if (value === undefined || value === null || value === "") return { ok: true, args: {} };
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { ok: false, result: { error: "invalid_arguments", message: "Arguments must be a JSON object; the text given is not valid JSON." } };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const got = Array.isArray(value) ? "an array" : value === null ? "null" : `a ${typeof value}`;
    return { ok: false, result: { error: "invalid_arguments", message: `Arguments must be a JSON object, not ${got}.` } };
  }
  return { ok: true, args: value as ToolArguments };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "The tool could not answer.";
}

/** Makes a value safe to hand back to the browser: a plain JSON copy, or an error result. */
export function toJsonResult(value: unknown): JsonValue {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
  } catch {
    return { error: "unserialisable_result", message: "The tool produced a result that cannot be sent as JSON." };
  }
}

/** Wraps a tool's execute so it accepts either argument form and never throws to the browser. */
export function wrapExecute(tool: AgentToolDefinition) {
  return async (rawArguments: unknown, browserOptions?: unknown): Promise<JsonValue> => {
    const normalised = normaliseArguments(rawArguments);
    if (!normalised.ok) return toJsonResult(normalised.result);
    const signal = readProperty(browserOptions, "signal");
    const context: AgentToolContext = signal instanceof AbortSignal ? { signal } : {};
    try {
      return toJsonResult(await tool.execute(normalised.args, context));
    } catch (error) {
      const result: AgentToolErrorResult = { error: "tool_failed", message: errorMessage(error) };
      return toJsonResult(result);
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Adapting a tool to each browser API
// ---------------------------------------------------------------------------------------------

function describe(tool: AgentToolDefinition, wording: "a" | "b"): string {
  return typeof tool.description === "string" ? tool.description : tool.description[wording];
}

/** The flat form used by document.modelContext and navigator.modelContext. */
export function toFlatTool(tool: AgentToolDefinition, wording: "a" | "b" = "a") {
  return {
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: describe(tool, wording),
    inputSchema: tool.inputSchema,
    annotations: { ...READ_ONLY_ANNOTATIONS },
    execute: wrapExecute(tool),
  };
}

/**
 * The nested form of the 14 Dec 2026 spec draft (window.toolManager): the text an agent reads sits
 * under naturalLanguageProperties.
 */
export function toNestedTool(tool: AgentToolDefinition, wording: "a" | "b" = "a") {
  return {
    name: tool.name,
    naturalLanguageProperties: {
      ...(tool.title ? { title: tool.title } : {}),
      description: describe(tool, wording),
    },
    inputSchema: tool.inputSchema,
    annotations: { ...READ_ONLY_ANNOTATIONS },
    execute: wrapExecute(tool),
  };
}

// ---------------------------------------------------------------------------------------------
// Registering a set
// ---------------------------------------------------------------------------------------------

export interface RegisterOptions {
  /** Where to look for the browser API. Defaults to globalThis. */
  scope?: ToolApiScope;
  /** Description wording. Defaults to "a". */
  wording?: "a" | "b";
  /** Aborting this withdraws every registered tool. */
  signal?: AbortSignal;
}

export interface RegisteredToolSet {
  registered: true;
  api: ToolApiKind;
  names: string[];
  /** Withdraws every tool in the set by aborting its signal. Safe to call more than once. */
  unregister: () => void;
}

export interface NotRegistered {
  registered: false;
  reason: "no_api" | "disabled" | "no_tools" | "invalid_tools" | "registration_failed" | "aborted";
  errors?: string[];
}

export type RegisterResult = RegisteredToolSet | NotRegistered;

/**
 * Registers all tools or none. Without a page-tools API this does nothing and resolves to
 * { registered: false, reason: "no_api" }. If any registration throws or rejects, the tools
 * already registered are withdrawn and the result reports the failure.
 */
export async function registerAll(tools: readonly AgentToolDefinition[], options: RegisterOptions = {}): Promise<RegisterResult> {
  const api = detectToolApi(options.scope);
  if (!api) return { registered: false, reason: "no_api" };
  if (tools.length === 0) return { registered: false, reason: "no_tools" };
  const problems = validateTools(tools);
  if (problems.length) return { registered: false, reason: "invalid_tools", errors: problems };
  if (options.signal?.aborted) return { registered: false, reason: "aborted" };

  const wording = options.wording === "b" ? "b" : "a";
  const controllers: AbortController[] = [];
  const abortAll = () => {
    for (const controller of controllers) {
      if (!controller.signal.aborted) controller.abort();
    }
  };

  for (const tool of tools) {
    const controller = new AbortController();
    controllers.push(controller);
    const browserTool = api.kind === "window.toolManager" ? toNestedTool(tool, wording) : toFlatTool(tool, wording);
    try {
      await api.register(browserTool, { signal: controller.signal });
    } catch (error) {
      abortAll();
      return { registered: false, reason: "registration_failed", errors: [`Tool "${tool.name}": ${errorMessage(error)}`] };
    }
    if (options.signal?.aborted) {
      abortAll();
      return { registered: false, reason: "aborted" };
    }
  }

  options.signal?.addEventListener("abort", abortAll, { once: true });
  return {
    registered: true,
    api: api.kind,
    names: tools.map(tool => tool.name),
    unregister: () => {
      options.signal?.removeEventListener("abort", abortAll);
      abortAll();
    },
  };
}

/**
 * Registers the tools the merchant's settings switch on. Registers nothing unless
 * settings.enabled is exactly true.
 */
export async function registerAgentTools(
  tools: readonly AgentToolDefinition[],
  settings: AgentToolsSettings | null | undefined,
  options: Omit<RegisterOptions, "wording"> = {}
): Promise<RegisterResult> {
  if (!settings || settings.enabled !== true) return { registered: false, reason: "disabled" };
  const selected = selectTools(tools, settings);
  if (selected.length === 0) return { registered: false, reason: "no_tools" };
  return registerAll(selected, { ...options, wording: settings?.wording });
}
