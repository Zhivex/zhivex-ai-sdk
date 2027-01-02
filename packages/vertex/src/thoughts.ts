import type { ModelGenerateInput, ModelMessage } from "@zhivex-ai/core/contracts";

type Part = ModelMessage["parts"][number];
type ReasoningPart = Extract<Part, { type: "provider-data" }>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** True when the caller asked for thought summaries. */
export const requestsThoughts = (input: Pick<ModelGenerateInput, "reasoning" | "providerOptions">): boolean => {
  if (input.reasoning?.includeThoughts !== undefined) return input.reasoning.includeThoughts === true;
  // Only this alias survives beside the adapter's own `generationConfig`.
  const config = record(input.providerOptions?.generation_config);
  const thinking = record(config.thinking_config ?? config.thinkingConfig);
  return (thinking.include_thoughts ?? thinking.includeThoughts) === true;
};

/** Older Gemini models and non-thinking variants reject `thinkingConfig`. */
export const forwardsThoughtRequest = (modelId: string, thinkingLevels: boolean): boolean =>
  thinkingLevels || (/^gemini-2\.5-/.test(modelId) && !/-(?:image|tts)/.test(modelId));

export const thoughtPart = (provider: string, text: string): ReasoningPart => ({
  type: "provider-data", provider, data: { type: "reasoning_summary", reasoningContent: text }
});

/** Thought summaries, including masked copies, are display-only and are never replayed. */
export const isThoughtPart = (part: Part): boolean => {
  if (part.type !== "provider-data" || (part.provider !== "gemini" && part.provider !== "vertex")) return false;
  const type = record(part.data).type;
  return type === "reasoning_summary" || type === "reasoning_content";
};

/** Removes thoughts from replayed history, along with assistant turns left empty. */
export const withoutThoughts = (messages: ModelMessage[]): ModelMessage[] =>
  dropParts(messages, isThoughtPart, true);

const dropParts = (messages: ModelMessage[], drop: (part: Part) => boolean, dropEmpty: boolean): ModelMessage[] =>
  messages.flatMap((message) => {
    const parts = message.parts.filter((part) => !drop(part));
    // Hiding reasoning can leave a thought-only turn with no parts at all.
    if (!parts.length && (message.parts.length || (dropEmpty && message.role === "assistant"))) return [];
    return [parts.length === message.parts.length ? message : { ...message, parts }];
  });

/** Maps response parts, keeping their original indexes for fallback tool IDs. */
export const mapResponseParts = (
  parts: any[] | undefined,
  options: { provider: string; longDecode: boolean; keepThoughts: boolean },
  map: (part: any, index: number) => Part
): Part[] => (parts ?? []).flatMap((part: any, index: number): Part[] => {
  if (part.thought && !part.functionCall) {
    // Thought images are intermediate drafts and are always dropped.
    return options.keepThoughts && typeof part.text === "string" && part.text ? [thoughtPart(options.provider, part.text)] : [];
  }
  if (options.longDecode && part.text === "") return [];
  return [map(part, index)];
});

/** Partner routes on Vertex keep their own `reasoning_content` history. */
export const withoutThoughtSummaries = (messages: ModelMessage[]): ModelMessage[] =>
  dropParts(messages, (part) => part.type === "provider-data" && isThoughtPart(part) &&
    (part.provider === "gemini" || record(part.data).type === "reasoning_summary"), false);
