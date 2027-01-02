import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ConfigurationError, generateObject, generateText, streamText, tool, UnsupportedFeatureError,
  type LanguageModel, type ModelCapabilities, type ModelGenerateInput, type ModelMessage
} from "../../packages/core/src/index.js";
import { defaultModelCatalog } from "../../packages/sdk/src/catalog.js";
import { createAzureOpenAI } from "../../packages/azure-openai/src/index.js";
import { createOllama } from "../../packages/ollama/src/index.js";
import { createVertex } from "../../packages/vertex/src/index.js";
import type * as Policy from "../../packages/ollama/src/model-capability-policy.js";
import { contractRouteNames, contractRoutes, type ContractRouteName } from "./adapter-contract/manifest.js";
import type { Turn } from "./adapter-contract/protocols.js";
import { createContractAdapter, createTransport } from "./adapter-contract/transport.js";

const packagesDir = path.resolve(import.meta.dirname, "../../packages");
const copyPath = (name: string) => path.join(packagesDir, name, "src/model-capability-policy.ts");
const copies = readdirSync(packagesDir).filter(name => existsSync(copyPath(name))).sort();
const routes = contractRouteNames.filter(name => !["openai", "openrouter", "minimax"].includes(name));
const providerOf = (name: ContractRouteName) => contractRoutes[name].packageName.replace("@zhivex-ai/", "");

const unknown = "future-model-x";
const conservative = { unknownModelCapabilities: "conservative" } as const;
const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const hello: Turn = { kind: "text", chunks: ["hello ", "policy"] };
const call: Turn = { kind: "tool", id: "call_1", name: "lookup", input: { city: "Madrid" } };
const tools = () => ({
  lookup: tool({ name: "lookup", schema: z.object({ city: z.string() }), execute: ({ city }) => ({ city }) })
});
const offline = (async () => { throw new Error("Unexpected network call."); }) as unknown as typeof fetch;
const flags = ["tools", "structuredOutput", "jsonMode", "toolChoice", "parallelToolCalls", "vision", "files", "audioInput", "reasoning", "webSearch"] as const;

const spyWarn = () => vi.spyOn(console, "warn").mockImplementation(() => {});
const policyWarnings = (warn: ReturnType<typeof spyWarn>) =>
  warn.mock.calls.map(([message]) => String(message)).filter(message => message.includes("capability policy"));

afterEach(() => vi.restoreAllMocks());

describe("shared model capability policy", () => {
  it("ships an identical copy in every adapter that used to assume capabilities", () => {
    expect(copies).toEqual([...new Set(routes.map(providerOf))].sort());
    expect(copies).toHaveLength(12);
    const canonical = readFileSync(copyPath("ollama"), "utf8");
    for (const name of copies) expect(readFileSync(copyPath(name), "utf8"), name).toBe(canonical);
  });
});

describe.each(routes)("%s unknown models", name => {
  const adapter = (extra: object = {}, fetchImpl: typeof fetch = offline) => createContractAdapter(name, fetchImpl, extra);

  it("keeps the historical capabilities by default and stays silent", () => {
    const warn = spyWarn();
    const capabilities = adapter()(unknown).capabilities;
    expect(capabilities.tools).toBe(true);
    expect(adapter({ unknownModelCapabilities: "legacy" })(unknown).capabilities).toEqual(capabilities);
    expect(adapter({ modelCapabilities: { other: { tools: false } } })(unknown).capabilities).toEqual(capabilities);
    expect(policyWarnings(warn)).toEqual([]);
  });

  it("recognizes every catalogued text model", () => {
    const warn = spyWarn();
    const legacy = adapter();
    const strict = adapter({ ...conservative, warnOnUnknownModel: true });
    for (const entry of defaultModelCatalog.list()) {
      if (entry.provider !== providerOf(name) || entry.modelType !== "text") continue;
      // "claude-mythos-class" is a catalog search alias, not an API model ID.
      for (const id of [entry.modelId, ...(entry.aliases ?? []).filter(alias => alias !== "claude-mythos-class")]) {
        expect(strict(id).capabilities, id).toEqual(legacy(id).capabilities);
      }
    }
    expect(strict(contractRoutes[name].modelId).capabilities).toEqual(legacy(contractRoutes[name].modelId).capabilities);
    expect(policyWarnings(warn)).toEqual([]);
  });

  it("limits unknown models to text under the conservative policy", async () => {
    const transport = createTransport([hello, hello, { kind: "text", chunks: ['{"city":"Madrid"}'] }]);
    const model = adapter(conservative, transport.fetch)(unknown);
    expect(model.modelId).toBe(unknown);
    for (const flag of flags) expect(model.capabilities[flag], flag).toBe(false);
    expect(model.capabilities.reasoningEfforts).toBeUndefined();
    expect(model.capabilities.agentCapabilities).toMatchObject({ supportTier: "tier-c", toolChoiceNone: false });
    expect(model.capabilities.agentCapabilities?.durableAgent ?? false).toBe(false);

    await expect(generateText({ model, prompt: "hi", tools: tools() })).rejects.toBeInstanceOf(UnsupportedFeatureError);
    await expect(model.generate({ messages, tools: tools() })).rejects.toThrow(/no declared "tools"/);
    await expect(model.stream!({ messages, tools: tools() })).rejects.toThrow(/no declared "tools"/);
    expect(transport.requests).toHaveLength(0);

    expect((await generateText({ model, prompt: "hi" })).text).toBe("hello policy");
    expect((await streamText({ model, prompt: "hi" }).collect()).text).toBe("hello policy");
    const object = await generateObject({ model, prompt: "hi", schema: z.object({ city: z.string() }) });
    expect(object.objectMode).toBe("prompted");
  });

  it("restores declared features", async () => {
    const transport = createTransport([call, hello]);
    const model = adapter({ ...conservative, modelCapabilities: { [unknown]: { tools: true } } }, transport.fetch)(unknown);
    expect(model.capabilities).toMatchObject({ tools: true, vision: false });
    const result = await generateText({ model, prompt: "hi", tools: tools(), maxSteps: 2 });
    expect(result.text).toBe("hello policy");
    expect(transport.requests).toHaveLength(2);
  });

  it("narrows known models and rejects features the adapter lacks", () => {
    const id = contractRoutes[name].modelId;
    expect(adapter({ modelCapabilities: { [id]: { tools: false } } })(id).capabilities.tools).toBe(false);
    expect(() => adapter({ modelCapabilities: { [id]: { musicGeneration: true } } })(id)).toThrow(ConfigurationError);
  });

  it("warns once per undeclared unknown model when asked", () => {
    const warn = spyWarn();
    const provider = adapter({ warnOnUnknownModel: true, modelCapabilities: { declared: {} } });
    expect(provider(unknown).capabilities.tools).toBe(true);
    provider(unknown);
    provider("declared");
    provider(contractRoutes[name].modelId);
    expect(policyWarnings(warn)).toHaveLength(1);
    expect(policyWarnings(warn)[0]).toContain(`/${unknown}"`);
  });
});

describe("adapter-specific declarations", () => {
  const declare = (name: ContractRouteName, id: string, declared: Policy.ModelCapabilityDeclaration, fetchImpl: typeof fetch = offline) =>
    createContractAdapter(name, fetchImpl, { ...conservative, modelCapabilities: { [id]: declared } })(id);

  it("maps declared reasoning for Ollama, Kimi and Qwen", async () => {
    for (const name of ["ollama", "kimi", "qwen"] as const) {
      const transport = createTransport([hello]);
      const model = declare(name, unknown, { reasoning: true, reasoningEfforts: ["high"] }, transport.fetch);
      await generateText({ model, prompt: "hi", reasoning: { effort: "high" } });
      expect(transport.requests[0]!.raw, name).toMatch(/think|reasoning/);
      await expect(model.generate({ messages, reasoning: { effort: "low" } })).rejects.toThrow(/reasoningEfforts/);
    }
  });

  it("accepts Ollama tags of known library models only", () => {
    const ollama = createOllama({ fetch: offline, ...conservative });
    expect(ollama("qwen3:8b").capabilities.tools).toBe(true);
    expect(ollama("llama3.2:latest").capabilities.tools).toBe(true);
    expect(ollama("someone/qwen3:8b").capabilities.tools).toBe(false);
    expect(ollama("my-qwen3").capabilities.tools).toBe(false);
  });

  it("sends declared native structured output on Anthropic", async () => {
    const transport = createTransport([{ kind: "text", chunks: ['{"city":"Madrid"}'] }]);
    const model = declare("anthropic", unknown, { structuredOutput: true }, transport.fetch);
    const result = await generateObject({ model, prompt: "hi", schema: z.object({ city: z.string() }), mode: "native" });
    expect(result.objectMode).toBe("native");
  });

  it("sends declared image input on Qwen", async () => {
    const transport = createTransport([hello]);
    const model = declare("qwen", unknown, { vision: true }, transport.fetch);
    await generateText({ model, messages: [{ role: "user", parts: [{ type: "image", image: "https://example.com/a.png" }] }] });
    expect(transport.requests[0]!.raw).toContain("https://example.com/a.png");
  });

  it("forwards declared features to Vertex partner chat", async () => {
    const id = "meta/llama-9-maas";
    const transport = createTransport([call, hello]);
    const vertex = createVertex({
      projectId: "p", accessToken: "t", location: "global", fetch: transport.fetch,
      ...conservative, modelCapabilities: { [id]: { tools: true } }
    });
    expect((await generateText({ model: vertex(id), prompt: "hi", tools: tools(), maxSteps: 2 })).text).toBe("hello policy");
    expect(vertex.chatModel(id).capabilities.tools).toBe(true);
    expect(vertex("claude-future-9").capabilities.tools).toBe(false);
    expect(vertex.chatModel(id, { endpoint: "123", capabilities: { vision: true } }).capabilities).toMatchObject({ vision: true, tools: false });
    expect(() => vertex.chatModel(id, { capabilities: { tools: true } })).toThrow(ConfigurationError);
  });

  it("resolves Azure deployments and per-call base models", async () => {
    spyWarn();
    const transport = createTransport([hello]);
    const azure = createAzureOpenAI({
      apiKey: "t", endpoint: "https://example.openai.azure.com", fetch: transport.fetch, ...conservative,
      deployments: { mapped: { model: "gpt-4o" }, tuned: { model: "gpt-4o", capabilities: { vision: false, agentCapabilities: { remoteMcp: false } } } },
      modelCapabilities: { "gpt-4o": { agentCapabilities: { codeExecution: false }, sampling: { seed: false } }, tuned: { sampling: { topP: false } } }
    });
    expect(azure("mapped").capabilities).toMatchObject({ tools: true, vision: true, agentCapabilities: { codeExecution: false } });
    expect(azure("tuned").capabilities).toMatchObject({
      vision: false, sampling: { seed: false, topP: false }, agentCapabilities: { codeExecution: false, remoteMcp: false }
    });
    const opaque = azure("opaque");
    expect(opaque.capabilities.tools).toBe(false);
    expect(opaque.resolveCapabilities!({})).toMatchObject({ tools: false });
    expect(opaque.resolveCapabilities!({ providerOptions: { baseModel: "gpt-4.1" } }).tools).toBe(true);
    await generateText({ model: opaque, prompt: "hi", tools: tools(), providerOptions: { baseModel: "gpt-4.1" } });
    expect(transport.requests).toHaveLength(1);

    const legacy = createAzureOpenAI({
      apiKey: "t", endpoint: "https://example.openai.azure.com", fetch: offline,
      deployments: { tuned: { model: "custom", capabilities: { tools: false } } }
    });
    expect(legacy("tuned").capabilities).toMatchObject({ tools: false, vision: true });
    expect(legacy("other").resolveCapabilities!({})).toEqual(legacy("other").capabilities);
  });
});

// Each copy is exercised directly so coverage does not depend on one adapter's profile.
describe.each(copies)("%s policy copy", async name => {
  const { withModelCapabilityPolicy } = await import(copyPath(name)) as typeof Policy;
  const base: ModelCapabilities = {
    streaming: true, tools: true, structuredOutput: true, jsonMode: true, toolChoice: true, parallelToolCalls: true,
    vision: true, files: true, audioInput: true, audioOutput: false, embeddings: false, reasoning: true, webSearch: true,
    preserveStreamPartOrder: true, toolHistory: "json", inputMediaTypes: ["image/*"],
    hostedTools: [{ route: "r", tool: "t", limit: "supported", metering: "derived" }],
    reasoningEfforts: ["low", "high"], reasoningModes: ["standard"], sampling: { topP: true },
    agentCapabilities: {
      supportTier: "tier-b", toolChoiceNone: true, approvalRequests: false, hostedWebSearch: true, hostedFileSearch: false,
      remoteMcp: false, computerUse: false, codeExecution: false, toolsets: false
    }
  };
  const fake = (modelId: string, capabilities = base): LanguageModel => ({
    provider: "fake", modelId, capabilities,
    generate: async () => ({ messages: [], text: "ok" }),
    stream: async () => (async function* () { yield { type: "finish" as const }; })()
  });
  const build = (options: Policy.ModelCapabilityPolicyOptions, capabilities = base) =>
    withModelCapabilityPolicy(options, id => id === "known", id => fake(id, capabilities));
  const declaring = (declared: Policy.ModelCapabilityDeclaration, capabilities = base) =>
    build({ ...conservative, modelCapabilities: { m: declared } }, capabilities)("m");
  const part = (value: object): Partial<ModelGenerateInput> => ({ messages: [{ role: "user", parts: [value as any] }] });

  it("rejects invalid options", () => {
    for (const options of [{ unknownModelCapabilities: "x" }, { warnOnUnknownModel: 1 }, { modelCapabilities: [] }, { modelCapabilities: { m: true } }]) {
      expect(() => build(options as any)).toThrow(ConfigurationError);
    }
  });

  it("enforces every disabled feature", async () => {
    const model = build(conservative)("m");
    expect(model.capabilities).toMatchObject({ streaming: true, preserveStreamPartOrder: true, hostedTools: [], inputMediaTypes: [], sampling: { topP: true } });
    const cases: Array<[string, Partial<ModelGenerateInput>]> = [
      ["tools", part({ type: "tool-call" })], ["toolChoice", { toolChoice: "auto" }], ["toolChoice", { providerOptions: { tool_choice: "auto" } }],
      ["parallelToolCalls", { providerOptions: { parallel_tool_calls: true } }], ["vision", part({ type: "image" })],
      ["files", part({ type: "file" })], ["audioInput", part({ type: "audio" })],
      ["structuredOutput", { structuredOutput: { schema: z.object({}), mode: "native" } }],
      ["structuredOutput", { providerOptions: { text: { format: { type: "json_schema" } } } }],
      ["structuredOutput", { providerOptions: { format: {} } }],
      ["jsonMode", { providerOptions: { response_format: { type: "json_object" } } }], ["jsonMode", { providerOptions: { format: "json" } }],
      ["reasoning", { reasoning: { effort: "low" } }]
    ];
    for (const [flag, input] of cases) await expect(model.generate({ messages, ...input })).rejects.toThrow(`"${flag}"`);
    expect((await model.generate({ messages })).text).toBe("ok");
    expect(await model.stream!({ messages })).toBeDefined();
    await expect(declaring({ streaming: false }).stream!({ messages })).rejects.toThrow('"streaming"');
  });

  it("merges declarations within the adapter's limits", async () => {
    const model = declaring({
      reasoning: true, reasoningEfforts: ["high"], tools: undefined, sampling: { topP: false },
      agentCapabilities: { supportTier: "tier-c", hostedWebSearch: true }
    });
    expect(model.capabilities).toMatchObject({ reasoningEfforts: ["high"], reasoningModes: ["standard"], tools: false, sampling: { topP: false } });
    expect(declaring({ reasoning: true }).capabilities.reasoningEfforts).toEqual(["low", "high"]);
    await expect(model.generate({ messages, reasoning: { effort: "low" } })).rejects.toBeInstanceOf(UnsupportedFeatureError);
    const invalid: Policy.ModelCapabilityDeclaration[] = [
      { audioOutput: true }, { toolHistory: "native" }, { reasoningEfforts: ["max"] }, { reasoningEfforts: "high" as any },
      { reasoningContexts: ["auto"] }, { sampling: { seed: true } }, { agentCapabilities: { supportTier: "tier-a" } },
      { agentCapabilities: { remoteMcp: true } }
    ];
    for (const declared of invalid) expect(() => declaring(declared)).toThrow(ConfigurationError);
    expect(() => declaring({ agentCapabilities: {} }, { ...base, agentCapabilities: undefined })).toThrow(ConfigurationError);
    const widened = withModelCapabilityPolicy({ modelCapabilities: { m: { vision: true } } }, () => false,
      id => fake(id, { ...base, vision: false }), { extensible: () => ["vision"] });
    expect(widened("m").capabilities.vision).toBe(true);
  });

  it("drops sampling options that a declaration disables", async () => {
    const seen: ModelGenerateInput[] = [];
    const model = withModelCapabilityPolicy({ modelCapabilities: { m: { sampling: { seed: false, stopSequences: false } } } }, () => true, id => ({
      ...fake(id),
      generate: async (input: ModelGenerateInput) => { seen.push(input); return { messages: [], text: "ok" }; },
      stream: async (input: ModelGenerateInput) => { seen.push(input); return fake(id).stream!(input); }
    }))("m");
    const input = { messages, topP: 0.5, seed: 7, stopSequences: ["x"] };
    await model.generate(input);
    await model.stream!(input);
    expect(seen).toEqual([{ messages, topP: 0.5 }, { messages, topP: 0.5 }]);
    expect(input.seed).toBe(7);
  });

  it("warns and follows per-call routes", async () => {
    const warn = spyWarn();
    const factory = withModelCapabilityPolicy({ ...conservative, warnOnUnknownModel: true }, id => id === "known", id => ({
      ...fake(id), resolveCapabilities: () => base
    }), { route: (id, options) => ({ id: (options?.base as string) ?? id }) });
    const model = factory("m");
    expect(model.resolveCapabilities!({}).tools).toBe(false);
    expect(model.resolveCapabilities!({ providerOptions: { base: "known" } }).tools).toBe(true);
    expect((await model.generate({ messages, tools: tools(), providerOptions: { base: "known" } })).text).toBe("ok");
    expect(policyWarnings(warn)).toHaveLength(1);
    expect(build({})("m").capabilities).toBe(base);
    expect(build(conservative)("known").capabilities).toBe(base);
  });
});
