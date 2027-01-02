import type { ModelMessage } from "@zhivex-ai/core/contracts";

/** Partner routes on Vertex keep their own `reasoning_content` history. */
export const withoutThoughtSummaries = (messages: ModelMessage[]): ModelMessage[] =>
  messages.flatMap((message) => {
    const parts = message.parts.filter((part) => {
      if (part.type !== "provider-data") return true;
      const type = part.data && typeof part.data === "object" && !Array.isArray(part.data) ? (part.data as Record<string, unknown>).type : undefined;
      if (part.provider === "gemini") return type !== "reasoning_summary" && type !== "reasoning_content";
      return part.provider !== "vertex" || type !== "reasoning_summary";
    });
    if (!parts.length && message.parts.length) return [];
    return [parts.length === message.parts.length ? message : { ...message, parts }];
  });
