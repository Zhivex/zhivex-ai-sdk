import type { ContentPart, JsonValue, UIMessage } from "@zhivex-ai/core";
import { getReasoning, getReasoningText, stripReasoningData, type ReasoningBlock } from "./reasoning-reader.js";

export type { ReasoningBlock };

/** Reasoning blocks of a chat message, with streamed fragments merged. */
export const getMessageReasoning = (message: Pick<UIMessage, "parts">): ReasoningBlock[] => getReasoning(message);

/** Readable reasoning of a chat message, or an empty string. */
export const getMessageReasoningText = (message: Pick<UIMessage, "parts">): string => getReasoningText(message);

/** Returns a copy of the message without reasoning. Other provider data is kept. */
export const withoutMessageReasoning = <T extends Pick<UIMessage, "parts">>(message: T): T => {
  let changed = false;
  const parts: ContentPart[] = [];
  for (const part of message.parts) {
    if (part.type !== "provider-data") {
      parts.push(part);
      continue;
    }
    const data = stripReasoningData(part.data);
    if (data === part.data) {
      parts.push(part);
      continue;
    }
    changed = true;
    if (data !== undefined) parts.push({ ...part, data: data as JsonValue });
  }
  return changed ? { ...message, parts } : message;
};
