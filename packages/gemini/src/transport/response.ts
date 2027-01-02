import { normalizeFinishReason } from "@zhivex-ai/core/provider";
import type { FinishReason, GroundedGenerateResult, ModelMessage } from "@zhivex-ai/core/contracts";
import { mapResponseParts } from "./thoughts.js";

export interface GenerateContentResponseOptions {
  /** Provider recorded on thought summaries. */
  provider?: string;
  /** Keeps thought signatures on text parts and drops empty text. */
  longDecode?: boolean;
  /** Keeps thought summaries as `provider-data`. They are dropped by default. */
  keepThoughts?: boolean;
}

/** Maps one GenerateContent candidate to an assistant message. */
export const parseGenerateContentMessage = (candidate: any, options: GenerateContentResponseOptions = {}): ModelMessage => {
  const { provider = "gemini", longDecode = false, keepThoughts = false } = options;
  return {
    role: "assistant",
    parts: mapResponseParts(candidate?.content?.parts, { provider, longDecode, keepThoughts }, (part: any, index: number): ModelMessage["parts"][number] => {
      if (part.text) {
        return { type: "text", text: part.text,
          ...(longDecode && typeof part.thoughtSignature === "string"
            ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } } : {})
        } as const;
      }
      if (part.functionCall) {
        return {
          type: "tool-call" as const,
          toolCall: {
            id: part.functionCall.id ?? `${part.functionCall.name}-${index}`,
            name: part.functionCall.name,
            input: part.functionCall.args ?? {},
            ...(typeof part.thoughtSignature === "string"
              ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } }
              : {})
          }
        };
      }
      if (part.inlineData?.data && String(part.inlineData.mimeType ?? "").startsWith("image/")) {
        return { type: "image", image: part.inlineData.data, mediaType: part.inlineData.mimeType } as const;
      }
      return { type: "text", text: JSON.stringify(part) } as const;
    })
  };
};

/** Extracts web sources from a candidate's grounding metadata. */
export const extractGenerateContentSources = (candidate: any): GroundedGenerateResult["sources"] =>
  (candidate?.groundingMetadata?.groundingChunks ?? [])
    .map((chunk: any) => ({
      title: chunk.web?.title,
      url: chunk.web?.uri,
      snippet: chunk.web?.snippet,
      providerMetadata: chunk
    }))
    .filter((source: GroundedGenerateResult["sources"][number]) => typeof source.url === "string");

export const messageText = (message: ModelMessage) => message.parts
  .filter((part) => part.type === "text")
  .map((part) => part.text)
  .join("");

// Candidate finish reasons for content that a safety, recitation or policy filter withheld.
const blockedReasons = new Set([
  "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION", "MODEL_ARMOR", "ESCALATION"
]);

export const isBlockedFinishReason = (reason: unknown): boolean => typeof reason === "string" && blockedReasons.has(reason);

/** The reason a prompt was blocked. Gemini and Vertex spell the unspecified value differently. */
export const promptBlockReason = (json: any): string | undefined => {
  const reason = json?.promptFeedback?.blockReason;
  return typeof reason === "string" && reason && reason !== "BLOCK_REASON_UNSPECIFIED" && reason !== "BLOCKED_REASON_UNSPECIFIED"
    ? reason : undefined;
};

// GenerateContent reports a normal stop for tool calls. Keep truncation and filtering reasons intact.
export const toolAwareFinishReason = (reason: string | undefined, hasToolCalls: boolean): FinishReason | undefined => {
  if (isBlockedFinishReason(reason)) return "content-filter";
  const normalized = normalizeFinishReason(reason);
  return hasToolCalls && normalized === "stop" ? "tool-calls" as const : normalized;
};

/**
 * Normalizes the outcome of one GenerateContent response. A blocked prompt
 * (`promptFeedback.blockReason`) and filtered candidates map to `"content-filter"`.
 */
export const normalizeGenerateContentFinish = (
  json: any,
  options: { hasToolCalls?: boolean } = {}
): { finishReason: FinishReason | undefined; providerFinishReason: string | undefined } => {
  const blocked = promptBlockReason(json);
  if (blocked) return { finishReason: "content-filter", providerFinishReason: blocked };
  const reason = json?.candidates?.[0]?.finishReason;
  return { finishReason: toolAwareFinishReason(reason, options.hasToolCalls ?? false), providerFinishReason: reason };
};
