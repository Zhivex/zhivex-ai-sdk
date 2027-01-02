// Copy of packages/core/src/reasoning-reader.ts for @zhivex-ai/core 1.44. Import it from core once that release is the minimum.
/**
 * Reads the reasoning shapes that 1.x adapters store in `provider-data`.
 * This module has no imports and never mutates its input.
 */

/** Normalized view of one reasoning block. Opaque signatures and ciphertext are never included. */
export interface ReasoningContent {
  provider: string;
  /** Readable reasoning. Empty when the provider withheld it. */
  text: string;
  /** `"redacted"` means the provider returned only opaque or encrypted reasoning. */
  kind: "text" | "summary" | "redacted";
  /** Provider-issued block id, when present. */
  id?: string;
}

/** A reasoning block read from a message, anchored at its first source part. */
export interface ReasoningBlock extends ReasoningContent {
  /** Index of the first source part inside the message. */
  partIndex: number;
}

/** Any content part, stream event, or UI chunk. Only `provider-data` carries reasoning. */
export interface ReasoningSource {
  type: string;
  provider?: unknown;
  data?: unknown;
}

export interface ReasoningReader {
  /**
   * Returns the reasoning added by this part or event. Pass every event of the
   * stream so step boundaries reset duplicate tracking.
   */
  read(source: ReasoningSource): ReasoningContent | undefined;
}

type Data = Record<string, unknown>;

interface Fragment extends ReasoningContent {
  /** `"delta"` fragments may be repeated by a later `"snapshot"`. */
  form: "delta" | "snapshot" | "block";
  /** Starts a new block even when the previous fragment came from the same provider. */
  starts?: boolean;
  key?: string;
  nested?: boolean;
}

const isData = (value: unknown): value is Data =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string => typeof value === "string" ? value : "";

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

const joinTexts = (value: unknown): string => {
  if (typeof value === "string") return value;
  const entries = isData(value) ? [value] : list(value);
  const texts: string[] = [];
  for (const entry of entries) {
    const text = isData(entry) ? str(entry.text) : str(entry);
    if (text) texts.push(text);
  }
  return texts.join("\n\n");
};

const isThoughtDelta = (type: string) => type === "thought_summary" || type === "thought_signature";

const isReasoningItem = (item: unknown): item is Data =>
  isData(item) && (item.type === "reasoning" || item.type === "thought");

const fragment = (
  provider: string,
  text: string,
  form: Fragment["form"],
  extra: { summary?: boolean; opaque?: boolean; id?: string; starts?: boolean; key?: string; nested?: boolean } = {}
): Fragment => {
  const result: Fragment = {
    provider,
    text,
    kind: !text && extra.opaque ? "redacted" : extra.summary ? "summary" : "text",
    form
  };
  if (extra.id) result.id = extra.id;
  if (extra.starts) result.starts = true;
  if (extra.key) result.key = extra.key;
  if (extra.nested) result.nested = true;
  return result;
};

const readItem = (provider: string, item: Data, nested: boolean): Fragment => {
  const content = joinTexts(item.content);
  const summary = joinTexts(item.summary);
  const text = content || summary || str(item.text);
  const id = str(item.id);
  return fragment(provider, text, "snapshot", {
    summary: !content && Boolean(summary),
    opaque: !text,
    id,
    starts: true,
    key: id ? `id:${id}` : `body:${text}\0${str(item.encrypted_content)}${str(item.signature)}`,
    nested
  });
};

const readItems = (provider: string, items: unknown): Fragment[] => {
  const fragments: Fragment[] = [];
  for (const item of list(items)) if (isReasoningItem(item)) fragments.push(readItem(provider, item, true));
  return fragments;
};

const unwrapThinkTags = (content: string): string => {
  const trimmed = content.trim();
  return trimmed.startsWith("<think>") && trimmed.endsWith("</think>")
    ? trimmed.slice(7, -8).trim()
    : trimmed;
};

/** Returns undefined when the payload holds no reasoning. */
const parse = (source: ReasoningSource): Fragment[] | undefined => {
  if (!isData(source) || source.type !== "provider-data" || !isData(source.data)) return undefined;
  const provider = str(source.provider);
  const data = source.data;
  const type = str(data.type);

  switch (type) {
    case "reasoning_content":
      if (isData(data.reasoningText) || data.redactedContent !== undefined || data.replay === true) {
        const text = isData(data.reasoningText) ? str(data.reasoningText.text) : "";
        return [fragment(provider, text, "snapshot", { opaque: true, starts: true })];
      }
      return [fragment(provider, str(data.reasoningContent) || str(data.reasoning_content), "delta")];
    case "reasoning_summary":
      return [fragment(provider, str(data.reasoningContent) || str(data.text), "delta", { summary: true })];
    case "reasoning_delta":
      return [fragment(provider, str(data.text), "delta")];
    case "thinking":
      // A signed block opens a new span. Unsigned blocks are plain fragments.
      return "signature" in data
        ? [fragment(provider, str(data.thinking), "block", { starts: true, opaque: Boolean(str(data.signature)) })]
        : [fragment(provider, str(data.thinking), "block")];
    case "thinking_delta":
      return [fragment(provider, str(data.thinking), "block")];
    case "signature_delta":
      return [fragment(provider, "", "block")];
    case "redacted_thinking":
    case "encrypted_content":
      return [fragment(provider, "", "block", { opaque: true, starts: type === "redacted_thinking" })];
    case "vertex_inline_thinking":
      return [fragment(provider, unwrapThinkTags(str(data.content)), "block", { starts: true })];
    case "reasoning":
    case "thought":
      return [readItem(provider, data, false)];
    case "responses_output": {
      const items = readItems(provider, data.items);
      return items.length ? items : undefined;
    }
    case "ui-part": {
      const part = isData(data.part) ? data.part : undefined;
      if (part?.type === "reasoning") return [fragment(provider, str(part.text), "block", { starts: true })];
      if (part?.type === "reasoning-file") return [fragment(provider, "", "block", { opaque: true, starts: true })];
      return undefined;
    }
  }

  if (isData(data.step) && data.step.type === "thought") {
    const step = readItem(provider, data.step, false);
    // Later deltas extend the step that was just opened.
    return [{ ...step, form: "delta", kind: "summary", key: undefined }];
  }
  if (isData(data.delta) && isThoughtDelta(str(data.delta.type))) {
    const text = joinTexts(data.delta.content) || str(data.delta.text);
    return [fragment(provider, text, "delta", { summary: true })];
  }
  const container = isData(data.interaction) ? data.interaction : data;
  if (typeof data.event_type === "string" || type.startsWith("interaction.") || container !== data) {
    const items = [...readItems(provider, container.steps), ...readItems(provider, container.outputs)];
    return items.length ? items : undefined;
  }
  return undefined;
};

const publicContent = (value: Fragment): ReasoningContent => {
  const content: ReasoningContent = { provider: value.provider, text: value.text, kind: value.kind };
  if (value.id) content.id = value.id;
  return content;
};

const stepBoundaries = new Set(["finish", "agent-step-start", "agent-step-finish", "tool-result", "error"]);

interface Tracker {
  /** Undefined when the source holds no reasoning; an empty list when it only repeats earlier reasoning. */
  accept(source: ReasoningSource): Fragment[] | undefined;
}

const createTracker = (): Tracker => {
  const seen = new Set<string>();
  const streamed = new Set<string>();
  const standalone = new Set<string>();
  return {
    accept(source) {
      if (isData(source) && stepBoundaries.has(source.type)) {
        seen.clear();
        streamed.clear();
        standalone.clear();
        return undefined;
      }
      const fragments = parse(source);
      if (!fragments) return undefined;
      const accepted: Fragment[] = [];
      for (const item of fragments) {
        if (item.form === "delta") {
          if (item.text) streamed.add(item.provider);
          accepted.push(item);
          continue;
        }
        if (item.form === "snapshot") {
          const key = item.key ? `${item.provider}\0${item.key}` : undefined;
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          // A container repeats the standalone items emitted before it.
          if (item.nested && !item.id && standalone.has(item.provider)) continue;
          if (!item.nested) standalone.add(item.provider);
          if (streamed.has(item.provider)) {
            // A block without an id closes its own fragments. Identified items may all arrive at the end.
            if (!item.key) streamed.delete(item.provider);
            continue;
          }
        }
        accepted.push(item);
      }
      return accepted;
    }
  };
};

/** Reads one part or event in isolation. Use `createReasoningReader()` for a sequence. */
export const readReasoning = (source: ReasoningSource): ReasoningContent | undefined => {
  const fragments = parse(source);
  return fragments ? combine(fragments) : undefined;
};

const combine = (fragments: Fragment[]): ReasoningContent | undefined => {
  const first = fragments[0];
  if (!first) return undefined;
  if (fragments.length === 1) return publicContent(first);
  const texts: string[] = [];
  for (const item of fragments) if (item.text) texts.push(item.text);
  const readable = fragments.find((item) => item.text) ?? first;
  return { provider: first.provider, text: texts.join("\n\n"), kind: readable.kind };
};

/** Stateful reader for streams. Drops reasoning that a provider repeats later in the same step. */
export const createReasoningReader = (): ReasoningReader => {
  const tracker = createTracker();
  return {
    read(source) {
      const fragments = tracker.accept(source);
      return fragments ? combine(fragments) : undefined;
    }
  };
};

/** Collects the reasoning blocks of one message, merging streamed fragments. */
export const getReasoning = (message: { parts: readonly ReasoningSource[] }): ReasoningBlock[] => {
  const tracker = createTracker();
  const blocks: ReasoningBlock[] = [];
  let open: ReasoningBlock | undefined;
  const parts = list(message?.parts) as ReasoningSource[];
  for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
    const part = parts[partIndex]!;
    const fragments = tracker.accept(part);
    if (!fragments) {
      // Unrelated provider data, such as interleaved log probabilities, does not split a block.
      if (!isData(part) || part.type !== "provider-data") open = undefined;
      continue;
    }
    for (const item of fragments) {
      if (open && open.provider === item.provider && !item.starts) {
        if (item.text) {
          if (!open.text) open.kind = item.kind;
          open.text += item.text;
        }
        continue;
      }
      open = { ...publicContent(item), partIndex };
      blocks.push(open);
      if (item.form === "snapshot") open = undefined;
    }
  }
  for (const block of blocks) if (!block.text) block.kind = "redacted";
  return blocks;
};

/** Joins the readable reasoning of one message or a list of messages. */
export const getReasoningText = (
  source: { parts: readonly ReasoningSource[] } | readonly { parts: readonly ReasoningSource[] }[]
): string => {
  const messages = (Array.isArray(source) ? source : [source]) as { parts: readonly ReasoningSource[] }[];
  const texts: string[] = [];
  for (const message of messages) {
    for (const block of getReasoning(message)) if (block.text) texts.push(block.text);
  }
  return texts.join("\n\n");
};

const withoutItems = (container: Data, field: string): Data => {
  const items = list(container[field]);
  return items.some(isReasoningItem)
    ? { ...container, [field]: items.filter((item) => !isReasoningItem(item)) }
    : container;
};

/**
 * Returns the payload with reasoning removed, or `undefined` when nothing is
 * left. Payloads without reasoning are returned unchanged.
 */
export const stripReasoningData = (data: unknown): unknown => {
  if (!isData(data)) return data;
  if (data.type === "logprobs" && isData(data.logprobs) && "reasoning_content" in data.logprobs) {
    const { reasoning_content: _removed, ...logprobs } = data.logprobs;
    return { ...data, logprobs };
  }
  if (!parse({ type: "provider-data", data })) return data;
  if (data.type === "responses_output") {
    const stripped = withoutItems(data, "items");
    return list(stripped.items).length ? stripped : undefined;
  }
  const strip = (container: Data) => withoutItems(withoutItems(container, "steps"), "outputs");
  if (isData(data.interaction)) return { ...data, interaction: strip(data.interaction) };
  if (typeof data.event_type === "string" || str(data.type).startsWith("interaction.")) {
    const stripped = strip(data);
    return stripped === data ? undefined : stripped;
  }
  return undefined;
};
