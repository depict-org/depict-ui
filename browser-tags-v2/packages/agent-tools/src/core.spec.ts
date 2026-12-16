import {
  AGENT_TOOL_HEADER,
  type AgentToolDefinition,
  agentToolHeaders,
  detectToolApi,
  isValidToolHeaderValue,
  isValidToolName,
  normaliseArguments,
  PAGE_TOOL_NAMES,
  parseAgentToolsSettings,
  registerAgentTools,
  registerAll,
  selectTools,
  validateTools,
  wrapExecute,
} from "./core";

type Registration = { tool: any; options: { signal: AbortSignal } };

/** A fake page-tools API that records registrations and can be told to fail on the nth one. */
function fakeRegistry({ failOn, rejectAsync }: { failOn?: number; rejectAsync?: boolean } = {}) {
  const registrations: Registration[] = [];
  const registry = {
    registerTool: jest.fn((tool: any, options: { signal: AbortSignal }) => {
      registrations.push({ tool, options });
      if (failOn === registrations.length) {
        const error = new Error(`browser refused ${tool.name}`);
        if (rejectAsync) return Promise.reject(error);
        throw error;
      }
      return Promise.resolve(undefined);
    }),
  };
  return { registry, registrations };
}

function makeTool(name: string, execute: AgentToolDefinition["execute"] = args => ({ echoed: args })): AgentToolDefinition {
  return {
    name,
    description: `Synthetic test tool ${name}.`,
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    execute,
  };
}

const fiveTools = () => PAGE_TOOL_NAMES.map(name => makeTool(name));

describe("browser support detection", () => {
  it("does nothing and reports no_api when the browser has no page-tools API", async () => {
    const execute = jest.fn();
    const result = await registerAll([makeTool("merchant_search", execute)], { scope: { document: {}, navigator: {} } });
    expect(result).toEqual({ registered: false, reason: "no_api" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("does nothing in plain jsdom, which has no document.modelContext", async () => {
    expect(detectToolApi()).toBeUndefined();
    await expect(registerAll(fiveTools())).resolves.toEqual({ registered: false, reason: "no_api" });
  });

  it("ignores a modelContext whose registerTool is not a function", () => {
    expect(detectToolApi({ document: { modelContext: { registerTool: "nope" } } })).toBeUndefined();
  });

  it("prefers document.modelContext over navigator.modelContext and window.toolManager", () => {
    const scope = {
      document: { modelContext: fakeRegistry().registry },
      navigator: { modelContext: fakeRegistry().registry },
      toolManager: fakeRegistry().registry,
    };
    expect(detectToolApi(scope)?.kind).toBe("document.modelContext");
    expect(detectToolApi({ navigator: scope.navigator, toolManager: scope.toolManager })?.kind).toBe("navigator.modelContext");
    expect(detectToolApi({ toolManager: scope.toolManager })?.kind).toBe("window.toolManager");
  });
});

describe("flat registration on document.modelContext", () => {
  it("registers each tool as a flat object with a read-only annotation and its own abort signal", async () => {
    const { registry, registrations } = fakeRegistry();
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } } });

    expect(result).toMatchObject({ registered: true, api: "document.modelContext", names: [...PAGE_TOOL_NAMES] });
    expect(registrations).toHaveLength(5);
    for (const { tool, options } of registrations) {
      expect(Object.keys(tool).sort()).toEqual(["annotations", "description", "execute", "inputSchema", "name"]);
      expect(tool.annotations).toEqual({ readOnlyHint: true });
      expect(typeof tool.description).toBe("string");
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(options.signal.aborted).toBe(false);
    }
    expect(new Set(registrations.map(r => r.options.signal)).size).toBe(5);
  });

  it("works against the real document global when the browser exposes document.modelContext", async () => {
    const { registry } = fakeRegistry();
    (document as any).modelContext = registry;
    try {
      const result = await registerAll([makeTool("merchant_search")]);
      expect(result).toMatchObject({ registered: true, api: "document.modelContext" });
      expect(registry.registerTool).toHaveBeenCalledTimes(1);
    } finally {
      delete (document as any).modelContext;
    }
  });

  it("calls registerTool with the registry as this, so native methods keep their receiver", async () => {
    const seenThis: unknown[] = [];
    const registry = {
      registerTool(this: unknown) {
        seenThis.push(this);
      },
    };
    await registerAll([makeTool("merchant_search")], { scope: { document: { modelContext: registry } } });
    expect(seenThis).toEqual([registry]);
  });

  it("uses wording b when asked and falls back to wording a otherwise", async () => {
    const tool: AgentToolDefinition = { ...makeTool("merchant_search"), description: { a: "Wording A.", b: "Wording B." } };
    const first = fakeRegistry();
    await registerAll([tool], { scope: { document: { modelContext: first.registry } }, wording: "b" });
    expect(first.registrations[0].tool.description).toBe("Wording B.");
    const second = fakeRegistry();
    await registerAll([tool], { scope: { document: { modelContext: second.registry } } });
    expect(second.registrations[0].tool.description).toBe("Wording A.");
  });
});

describe("flat registration on navigator.modelContext", () => {
  it("registers the same flat tool shape when only navigator.modelContext exists", async () => {
    const { registry, registrations } = fakeRegistry();
    const result = await registerAll(fiveTools(), { scope: { navigator: { modelContext: registry } } });
    expect(result).toMatchObject({ registered: true, api: "navigator.modelContext" });
    expect(registrations).toHaveLength(5);
    expect(registrations[0].tool).toMatchObject({ name: "merchant_list_collections", annotations: { readOnlyHint: true } });
    expect(typeof registrations[0].tool.description).toBe("string");
  });
});

describe("nested registration on window.toolManager", () => {
  it("puts the description under naturalLanguageProperties and keeps the read-only annotation", async () => {
    const { registry, registrations } = fakeRegistry();
    const tool = { ...makeTool("merchant_browse_collection"), title: "Browse a collection" };
    const result = await registerAll([tool], { scope: { toolManager: registry } });

    expect(result).toMatchObject({ registered: true, api: "window.toolManager", names: ["merchant_browse_collection"] });
    const registered = registrations[0].tool;
    expect(registered.name).toBe("merchant_browse_collection");
    expect(registered.description).toBeUndefined();
    expect(registered.naturalLanguageProperties).toEqual({
      title: "Browse a collection",
      description: "Synthetic test tool merchant_browse_collection.",
    });
    expect(registered.annotations).toEqual({ readOnlyHint: true });
    expect(registrations[0].options.signal).toBeInstanceOf(AbortSignal);
  });

  it("nested tools still accept string arguments through execute", async () => {
    const { registry, registrations } = fakeRegistry();
    await registerAll([makeTool("merchant_search")], { scope: { toolManager: registry } });
    await expect(registrations[0].tool.execute('{"query":"socks"}')).resolves.toEqual({ echoed: { query: "socks" } });
  });
});

describe("all-or-none registration", () => {
  it("withdraws the first two tools and reports failure when the 3rd of 5 registrations throws", async () => {
    const { registry, registrations } = fakeRegistry({ failOn: 3 });
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } } });

    expect(result).toMatchObject({ registered: false, reason: "registration_failed" });
    expect(result.registered === false && result.errors?.[0]).toContain("merchant_search");
    expect(registrations).toHaveLength(3);
    expect(registrations.map(r => r.options.signal.aborted)).toEqual([true, true, true]);
  });

  it("withdraws the first two tools when the 3rd registration rejects asynchronously", async () => {
    const { registry, registrations } = fakeRegistry({ failOn: 3, rejectAsync: true });
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } } });
    expect(result).toMatchObject({ registered: false, reason: "registration_failed" });
    expect(registrations).toHaveLength(3);
    expect(registrations.every(r => r.options.signal.aborted)).toBe(true);
  });

  it("registers nothing when the caller's signal is already aborted", async () => {
    const { registry } = fakeRegistry();
    const parent = new AbortController();
    parent.abort();
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } }, signal: parent.signal });
    expect(result).toEqual({ registered: false, reason: "aborted" });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });
});

describe("name validation", () => {
  it("accepts 1 to 128 characters of letters, digits, underscore, dot and hyphen", () => {
    expect(isValidToolName("a")).toBe(true);
    expect(isValidToolName("merchant_browse-collection.v2")).toBe(true);
    expect(isValidToolName("x".repeat(128))).toBe(true);
  });

  it("rejects empty, too long, spaced and non-ASCII names", () => {
    expect(isValidToolName("")).toBe(false);
    expect(isValidToolName("x".repeat(129))).toBe(false);
    expect(isValidToolName("merchant search")).toBe(false);
    expect(isValidToolName("merchant/search")).toBe(false);
    expect(isValidToolName("sök")).toBe(false);
    expect(isValidToolName(undefined)).toBe(false);
  });

  it("rejects a set with a duplicate name without calling registerTool", async () => {
    const { registry } = fakeRegistry();
    const result = await registerAll([makeTool("merchant_search"), makeTool("merchant_search")], {
      scope: { document: { modelContext: registry } },
    });
    expect(result).toMatchObject({ registered: false, reason: "invalid_tools" });
    expect(result.registered === false && result.errors).toEqual(['Duplicate tool name "merchant_search"']);
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("rejects a set with an invalid name without calling registerTool", async () => {
    const { registry } = fakeRegistry();
    const result = await registerAll([makeTool("merchant_search"), makeTool("bad name!")], {
      scope: { document: { modelContext: registry } },
    });
    expect(result).toMatchObject({ registered: false, reason: "invalid_tools" });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("rejects an empty description and a missing execute function", () => {
    const blank = { ...makeTool("merchant_search"), description: "  " };
    const noExecute = { ...makeTool("merchant_goes_with"), execute: undefined as any };
    expect(validateTools([blank, noExecute])).toEqual([
      'Tool "merchant_search" has an empty description',
      'Tool "merchant_goes_with" has no execute function',
    ]);
  });
});

describe("argument normalisation", () => {
  it("passes object arguments (Chrome 155 and later) straight to the tool", async () => {
    const execute = jest.fn(args => ({ got: args }));
    const result = await wrapExecute(makeTool("merchant_search", execute))({ query: "linen shirt", limit: 5 });
    expect(execute).toHaveBeenCalledWith({ query: "linen shirt", limit: 5 }, {});
    expect(result).toEqual({ got: { query: "linen shirt", limit: 5 } });
  });

  it("parses JSON string arguments (before Chrome 155) into an object", async () => {
    const execute = jest.fn(args => ({ got: args }));
    const result = await wrapExecute(makeTool("merchant_search", execute))('{"query":"linen shirt"}');
    expect(execute).toHaveBeenCalledWith({ query: "linen shirt" }, {});
    expect(result).toEqual({ got: { query: "linen shirt" } });
  });

  it("treats missing or empty-string arguments as an empty object", () => {
    expect(normaliseArguments(undefined)).toEqual({ ok: true, args: {} });
    expect(normaliseArguments(null)).toEqual({ ok: true, args: {} });
    expect(normaliseArguments("")).toEqual({ ok: true, args: {} });
  });

  it("returns a clear error result for a JSON string that is not an object, without running the tool", async () => {
    const execute = jest.fn();
    const run = wrapExecute(makeTool("merchant_search", execute));
    await expect(run("[1,2]")).resolves.toEqual({ error: "invalid_arguments", message: "Arguments must be a JSON object, not an array." });
    await expect(run("42")).resolves.toEqual({ error: "invalid_arguments", message: "Arguments must be a JSON object, not a number." });
    await expect(run("null")).resolves.toEqual({ error: "invalid_arguments", message: "Arguments must be a JSON object, not null." });
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns a clear error result for text that is not valid JSON", async () => {
    const result = await wrapExecute(makeTool("merchant_search"))("{query: socks");
    expect(result).toEqual({
      error: "invalid_arguments",
      message: "Arguments must be a JSON object; the text given is not valid JSON.",
    });
  });

  it("hands the browser's abort signal to the tool", async () => {
    const execute = jest.fn(() => "ok");
    const controller = new AbortController();
    await wrapExecute(makeTool("merchant_search", execute))({}, { signal: controller.signal });
    expect(execute).toHaveBeenCalledWith({}, { signal: controller.signal });
  });
});

describe("JSON-serialisable results", () => {
  it("returns a plain JSON copy of the tool's result", async () => {
    const result = await wrapExecute(makeTool("merchant_search", () => ({ when: new Date(0), skip: undefined, n: 1 })))({});
    expect(result).toEqual({ when: "1970-01-01T00:00:00.000Z", n: 1 });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("turns a thrown error into an error result instead of throwing to the browser", async () => {
    const result = await wrapExecute(
      makeTool("merchant_search", () => {
        throw new Error("V4 answered 503");
      })
    )({});
    expect(result).toEqual({ error: "tool_failed", message: "V4 answered 503" });
  });

  it("turns a result that cannot be serialised into an error result", async () => {
    const circular: any = {};
    circular.self = circular;
    const result = await wrapExecute(makeTool("merchant_search", () => circular))({});
    expect(result).toEqual({ error: "unserialisable_result", message: "The tool produced a result that cannot be sent as JSON." });
  });
});

describe("unregister", () => {
  it("aborts every tool's signal when unregister is called, and is safe to call twice", async () => {
    const { registry, registrations } = fakeRegistry();
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } } });
    if (!result.registered) throw new Error("expected registration");
    expect(registrations.some(r => r.options.signal.aborted)).toBe(false);
    result.unregister();
    expect(registrations.every(r => r.options.signal.aborted)).toBe(true);
    expect(() => result.unregister()).not.toThrow();
  });

  it("aborts every tool's signal when the caller's signal is aborted later", async () => {
    const { registry, registrations } = fakeRegistry();
    const parent = new AbortController();
    const result = await registerAll(fiveTools(), { scope: { document: { modelContext: registry } }, signal: parent.signal });
    expect(result.registered).toBe(true);
    parent.abort();
    expect(registrations.every(r => r.options.signal.aborted)).toBe(true);
  });
});

describe("settings switch", () => {
  const scopeWith = () => {
    const fake = fakeRegistry();
    return { ...fake, scope: { document: { modelContext: fake.registry } } };
  };

  it("registers nothing when settings are absent", async () => {
    const { registry, scope } = scopeWith();
    await expect(registerAgentTools(fiveTools(), undefined, { scope })).resolves.toEqual({ registered: false, reason: "disabled" });
    await expect(registerAgentTools(fiveTools(), null, { scope })).resolves.toEqual({ registered: false, reason: "disabled" });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("registers nothing when settings say enabled false", async () => {
    const { registry, scope } = scopeWith();
    await expect(registerAgentTools(fiveTools(), { enabled: false }, { scope })).resolves.toEqual({ registered: false, reason: "disabled" });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("registers nothing when enabled is truthy but not exactly true", async () => {
    const { registry, scope } = scopeWith();
    await registerAgentTools(fiveTools(), { enabled: "yes" as any }, { scope });
    await registerAgentTools(fiveTools(), parseAgentToolsSettings('{"enabled":"true"}'), { scope });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("registers all five tools when enabled without a tools list", async () => {
    const { registrations, scope } = scopeWith();
    const result = await registerAgentTools(fiveTools(), { enabled: true }, { scope });
    expect(result).toMatchObject({ registered: true, names: [...PAGE_TOOL_NAMES] });
    expect(registrations).toHaveLength(5);
  });

  it("registers only the listed subset when settings.tools is given", async () => {
    const { registrations, scope } = scopeWith();
    const result = await registerAgentTools(
      fiveTools(),
      { enabled: true, tools: ["merchant_browse_collection", "merchant_goes_with", "not_a_tool"] },
      { scope }
    );
    expect(result).toMatchObject({ registered: true, names: ["merchant_browse_collection", "merchant_goes_with"] });
    expect(registrations.map(r => r.tool.name)).toEqual(["merchant_browse_collection", "merchant_goes_with"]);
  });

  it("registers nothing when the tools list is empty", async () => {
    const { registry, scope } = scopeWith();
    await expect(registerAgentTools(fiveTools(), { enabled: true, tools: [] }, { scope })).resolves.toEqual({
      registered: false,
      reason: "no_tools",
    });
    expect(registry.registerTool).not.toHaveBeenCalled();
  });

  it("passes the settings wording through to the registered descriptions", async () => {
    const { registrations, scope } = scopeWith();
    const tool: AgentToolDefinition = { ...makeTool("merchant_search"), description: { a: "Wording A.", b: "Wording B." } };
    await registerAgentTools([tool], { enabled: true, wording: "b" }, { scope });
    expect(registrations[0].tool.description).toBe("Wording B.");
  });

  it("selectTools returns no tools unless enabled is true, and only the listed ones when a list is given", () => {
    const tools = fiveTools();
    expect(selectTools(tools, undefined)).toEqual([]);
    expect(selectTools(tools, { enabled: false, tools: ["merchant_search"] })).toEqual([]);
    expect(selectTools(tools, { enabled: true }).map(t => t.name)).toEqual([...PAGE_TOOL_NAMES]);
    expect(selectTools(tools, { enabled: true, tools: ["merchant_search"] }).map(t => t.name)).toEqual(["merchant_search"]);
  });

  it("parses settings from a data attribute and treats malformed input as off", () => {
    expect(parseAgentToolsSettings('{"enabled":true,"tools":["merchant_search"],"wording":"b"}')).toEqual({
      enabled: true,
      tools: ["merchant_search"],
      wording: "b",
    });
    expect(parseAgentToolsSettings('{"enabled":true,"wording":"c"}')).toEqual({ enabled: true });
    expect(parseAgentToolsSettings("not json")).toEqual({ enabled: false });
    expect(parseAgentToolsSettings("[true]")).toEqual({ enabled: false });
    expect(parseAgentToolsSettings(undefined)).toEqual({ enabled: false });
    expect(parseAgentToolsSettings("")).toEqual({ enabled: false });
  });

  it("fails closed when tools is present but is not a list of tool names", () => {
    for (const tools of ['"merchant_search"', "{}", "null", "3", "true", '["merchant_search",3]', '[null]', '[["merchant_search"]]']) {
      expect(parseAgentToolsSettings(`{"enabled":true,"tools":${tools}}`)).toEqual({ enabled: false });
    }
    expect(parseAgentToolsSettings({ enabled: true, tools: "merchant_search" })).toEqual({ enabled: false });
    expect(parseAgentToolsSettings('{"enabled":true,"tools":[]}')).toEqual({ enabled: true, tools: [] });
  });
});

describe("tool-call header", () => {
  it("names the header x-depict-agent-tool", () => {
    expect(AGENT_TOOL_HEADER).toBe("x-depict-agent-tool");
  });

  it("accepts at most 64 characters of lowercase letters, digits, underscore, dot and hyphen", () => {
    for (const name of PAGE_TOOL_NAMES) expect(isValidToolHeaderValue(name)).toBe(true);
    expect(isValidToolHeaderValue("x".repeat(64))).toBe(true);
    expect(isValidToolHeaderValue("x".repeat(65))).toBe(false);
    expect(isValidToolHeaderValue("")).toBe(false);
    expect(isValidToolHeaderValue("Merchant_Search")).toBe(false);
    expect(isValidToolHeaderValue("merchant search")).toBe(false);
    expect(isValidToolHeaderValue("merchant_search\r\nx-evil: 1")).toBe(false);
  });

  it("builds the header for a valid tool name and nothing for an invalid one", () => {
    expect(agentToolHeaders("merchant_browse_collection")).toEqual({ "x-depict-agent-tool": "merchant_browse_collection" });
    expect(agentToolHeaders("Not Valid")).toEqual({});
  });
});
