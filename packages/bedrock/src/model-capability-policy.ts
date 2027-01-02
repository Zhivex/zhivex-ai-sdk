// Private copy shared by the provider adapters. Edit every copy together;
// scripts/ci/model-capability-policy.test.ts keeps them identical. Move this
// module to @zhivex-ai/core/provider once adapters can require that release.
import {
  ConfigurationError,
  UnsupportedFeatureError,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ProviderOptions
} from "@zhivex-ai/core/provider";

type AgentCapabilities = NonNullable<ModelCapabilities["agentCapabilities"]>;
type UnknownModelPolicy = "conservative" | "legacy";

/** The single switch for adapters that use this module. */
const DEFAULT_UNKNOWN_MODEL_POLICY: UnknownModelPolicy = "legacy";

export type ModelCapabilityDeclaration = Omit<Partial<ModelCapabilities>, "agentCapabilities"> & {
  agentCapabilities?: Partial<AgentCapabilities>;
};

export interface ModelCapabilityPolicyOptions {
  /**
   * Capabilities for unrecognized language model IDs. `"legacy"` (default) keeps the
   * adapter's historical assumptions. `"conservative"` advertises text and streaming only.
   */
  unknownModelCapabilities?: "conservative" | "legacy";
  /**
   * Explicit capability declarations keyed by exact model ID. They apply under either policy
   * and can enable only features this adapter implements for that model.
   */
  modelCapabilities?: Record<string, ModelCapabilityDeclaration>;
  /** Warn once per unrecognized model ID that has no declaration. Defaults to `false`. */
  warnOnUnknownModel?: boolean;
}

export type ExtensibleCapability =
  "tools" | "structuredOutput" | "jsonMode" | "toolChoice" | "parallelToolCalls" |
  "vision" | "files" | "audioInput" | "reasoning";

interface PolicyHooks<T extends ProviderOptions> {
  /** Features whose request mapping works for this ID even when the adapter does not advertise them. */
  extensible?: (modelId: string) => readonly ExtensibleCapability[];
  /** For hosts where the requested name and the underlying model differ. */
  route?: (modelId: string, providerOptions?: T) => { id: string; declared?: ModelCapabilityDeclaration };
  /** Whether `route` supplies declarations outside `modelCapabilities`. */
  hasRouteDeclarations?: boolean;
}

type Fields = Record<string, unknown>;
type Resolved = { capabilities: ModelCapabilities; blocked: (flag: ExtensibleCapability | "streaming") => boolean; declared?: ModelCapabilityDeclaration };

const preserved = new Set(["streaming", "preserveStreamPartOrder"]);
const reasoningLists = ["reasoningEfforts", "reasoningModes", "reasoningContexts"] as const;
const tiers = ["tier-a", "tier-b", "tier-c"];

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const field = (value: unknown, key: string): unknown => isRecord(value) ? value[key] : undefined;

const defined = (value: object | undefined): Fields =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([, entry]) => entry !== undefined));

const disableFlags = (value: object): Fields =>
  Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    [key, typeof entry === "boolean" && !preserved.has(key) ? false : entry]));

const conservative = (base: ModelCapabilities, declared: ModelCapabilityDeclaration | undefined): ModelCapabilities => {
  const next = disableFlags(base) as unknown as ModelCapabilities;
  if (base.hostedTools) next.hostedTools = [];
  if (base.inputMediaTypes) next.inputMediaTypes = [];
  if (!declared?.reasoning) for (const key of reasoningLists) delete next[key];
  if (base.agentCapabilities) {
    next.agentCapabilities = { ...disableFlags(base.agentCapabilities), supportTier: "tier-c" } as unknown as AgentCapabilities;
  }
  return next;
};

const resolve = (
  label: string,
  base: ModelCapabilities,
  restricted: boolean,
  declared: ModelCapabilityDeclaration | undefined,
  extensible: readonly string[]
): Resolved => {
  const start = restricted ? conservative(base, declared) : base;
  if (!declared) return { capabilities: start, blocked: flag => base[flag] && !start[flag] };

  const fail = (name: string): never => {
    throw new ConfigurationError(`Model "${label}" cannot declare "${name}": this adapter does not implement it for that model.`);
  };
  const merge = (prefix: string, ceiling: Fields, from: Fields, values: Fields): Fields => {
    for (const [key, value] of Object.entries(values)) {
      if (value === true && ceiling[key] !== true && !extensible.includes(prefix + key)) fail(prefix + key);
    }
    return { ...from, ...values };
  };

  const { agentCapabilities, sampling, ...rest } = declared;
  const values = defined(rest);
  if (values.toolHistory !== undefined && values.toolHistory !== base.toolHistory) fail("toolHistory");
  for (const key of reasoningLists) {
    const list = declared[key] as string[] | undefined;
    const ceiling = base[key] as string[] | undefined;
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new ConfigurationError(`Model "${label}" must declare "${key}" as an array.`);
    if (list.some(item => ceiling ? !ceiling.includes(item) : key !== "reasoningEfforts")) fail(key);
    values[key] = [...list];
  }
  const capabilities = merge("", base as unknown as Fields, start as unknown as Fields, values) as unknown as ModelCapabilities;
  if (sampling) capabilities.sampling = merge("sampling.", defined(base.sampling), defined(start.sampling), defined(sampling));
  if (agentCapabilities) {
    if (!base.agentCapabilities) fail("agentCapabilities");
    const tier = agentCapabilities.supportTier;
    if (tier !== undefined && tiers.indexOf(tier) < tiers.indexOf(base.agentCapabilities!.supportTier)) fail("agentCapabilities.supportTier");
    capabilities.agentCapabilities = merge("agentCapabilities.", defined(base.agentCapabilities),
      defined(start.agentCapabilities), defined(agentCapabilities)) as unknown as AgentCapabilities;
  }
  return { capabilities, declared, blocked: flag => !capabilities[flag] && (base[flag] || declared[flag] === false) };
};

const assertSupported = (label: string, { capabilities, blocked, declared }: Resolved, input: ModelGenerateInput) => {
  const raw: Fields = input.providerOptions ?? {};
  const parts = input.messages.flatMap(message => message.parts.map(part => ({ role: message.role, type: part.type })));
  const has = (...types: string[]) => parts.some(part => types.includes(part.type));
  const formats = [field(raw.response_format, "type"), field(field(raw.text, "format"), "type"), field(field(raw.output_config, "format"), "type")];
  const checks: Array<[ExtensibleCapability, () => boolean]> = [
    ["tools", () => Object.keys(input.tools ?? {}).length > 0 || has("tool-call", "tool-result")],
    ["toolChoice", () => input.toolChoice !== undefined || raw.tool_choice !== undefined],
    ["parallelToolCalls", () => raw.parallel_tool_calls === true],
    ["vision", () => has("image")],
    ["files", () => has("file")],
    ["audioInput", () => parts.some(part => part.type === "audio" && part.role !== "assistant")],
    ["structuredOutput", () => input.structuredOutput?.mode === "native" || formats.includes("json_schema") || isRecord(raw.format)],
    ["jsonMode", () => formats.includes("json_object") || raw.format === "json"],
    ["reasoning", () => input.reasoning !== undefined]
  ];
  for (const [flag, used] of checks) {
    if (blocked(flag) && used()) {
      throw new UnsupportedFeatureError(`Model "${label}" has no declared "${flag}" support. Declare verified features in modelCapabilities.`);
    }
  }
  const requested = { reasoningEfforts: input.reasoning?.effort, reasoningModes: input.reasoning?.mode, reasoningContexts: input.reasoning?.context };
  for (const key of reasoningLists) {
    const value = requested[key];
    if (value !== undefined && declared?.[key] && !(capabilities[key] as string[]).includes(value)) {
      throw new UnsupportedFeatureError(`Model "${label}" does not declare "${value}" in "${key}".`);
    }
  }
};

/** Core warns that unsupported sampling options are ignored but still forwards them. */
const withoutDisabledSampling = <I extends ModelGenerateInput>({ declared }: Resolved, input: I): I => {
  const disabled = (["topP", "seed", "stopSequences"] as const)
    .filter(key => declared?.sampling?.[key] === false && input[key] !== undefined);
  if (!disabled.length) return input;
  const next = { ...input };
  for (const key of disabled) delete next[key];
  return next;
};

/**
 * Wraps a language model factory with the shared unknown-model policy. The adapter
 * instance keeps its own profile; the wrapper advertises and enforces the resolved one.
 * `create` receives the declaration so an adapter can widen its own profile.
 */
export const withModelCapabilityPolicy = <T extends ProviderOptions>(
  options: ModelCapabilityPolicyOptions,
  isKnownModel: (modelId: string) => boolean,
  create: (modelId: string, declared?: ModelCapabilityDeclaration) => LanguageModel<T>,
  hooks: PolicyHooks<T> = {}
): ((modelId: string) => LanguageModel<T>) => {
  const policy = options.unknownModelCapabilities ?? DEFAULT_UNKNOWN_MODEL_POLICY;
  if (policy !== "conservative" && policy !== "legacy") {
    throw new ConfigurationError('unknownModelCapabilities must be "conservative" or "legacy".');
  }
  const warn = options.warnOnUnknownModel ?? false;
  if (typeof warn !== "boolean") throw new ConfigurationError("warnOnUnknownModel must be a boolean.");
  const declarations = options.modelCapabilities ?? {};
  if (!isRecord(declarations) || !Object.values(declarations).every(isRecord)) {
    throw new ConfigurationError("modelCapabilities must map model IDs to capability objects.");
  }
  if (policy === "legacy" && !warn && !hooks.hasRouteDeclarations && Object.keys(declarations).length === 0) {
    return modelId => create(modelId);
  }
  const warned = new Set<string>();

  return modelId => {
    const routeFor = (providerOptions?: T) => hooks.route
      ? hooks.route(modelId, providerOptions)
      : { id: modelId, declared: Object.hasOwn(declarations, modelId) ? declarations[modelId] : undefined };
    const initial = routeFor();
    const model = create(modelId, initial.declared);
    const label = `${model.provider}/${modelId}`;

    const resolveFor = (route: { id: string; declared?: ModelCapabilityDeclaration }, base: ModelCapabilities): Resolved | undefined => {
      const known = isKnownModel(route.id);
      if (!known && warn && !route.declared && !warned.has(route.id)) {
        warned.add(route.id);
        console.warn(`Model "${label}" is not recognized by this adapter and uses the "${policy}" capability policy. Declare verified features in modelCapabilities.`);
      }
      const restricted = !known && policy === "conservative";
      if (!restricted && !route.declared) return undefined;
      return resolve(label, base, restricted, route.declared, hooks.extensible?.(route.id) ?? []);
    };

    const fixed = resolveFor(initial, model.capabilities);
    if (!fixed && !hooks.route) return model;
    const perCall = (input: Pick<ModelGenerateInput<T>, "providerOptions">) => hooks.route && model.resolveCapabilities
      ? resolveFor(routeFor(input.providerOptions), model.resolveCapabilities(input))
      : fixed;
    const prepare = (input: ModelGenerateInput<T>, stream = false) => {
      const resolved = perCall(input);
      if (!resolved) return input;
      assertSupported(label, resolved, input);
      if (stream && resolved.blocked("streaming")) {
        throw new UnsupportedFeatureError(`Model "${label}" has no declared "streaming" support.`);
      }
      return withoutDisabledSampling(resolved, input);
    };

    return {
      provider: model.provider,
      modelId: model.modelId,
      capabilities: fixed?.capabilities ?? model.capabilities,
      ...(model.resolveCapabilities
        ? { resolveCapabilities: (input: Pick<ModelGenerateInput<T>, "providerOptions">) =>
            perCall(input)?.capabilities ?? model.resolveCapabilities!(input) }
        : {}),
      generate: async input => model.generate(prepare(input)),
      ...(model.stream
        ? { stream: async (input: ModelGenerateInput<T>) => model.stream!(prepare(input, true)) }
        : {})
    };
  };
};
