import { randomUUID } from "node:crypto"; // Node 18 has no global Web Crypto.
import { isHostedToolDefinition } from "@zhivex-ai/core/provider";
import type { ModelGenerateInput, StreamEvent } from "@zhivex-ai/core/contracts";
import { createGroundingCollector } from "./grounding.js";
import { assertCurrentGeminiGenerateInput, generationConfig, modelCapabilities } from "./model-profiles.js";
import { createGeminiSearchUsage } from "./search-usage.js";
import { createGenerateContentModel, type GenerateContentModelOptions, type GenerateContentStreamObserver } from "./transport.js";

const searchesWeb = (input: ModelGenerateInput) => Object.values(input.tools ?? {})
  .some(t => isHostedToolDefinition(t) && ["googleSearch", "google_search"].includes(t.type));

const isGrounded = (response: any) => response.candidates?.[0]?.groundingMetadata !== undefined;

const providerData = (data: any): StreamEvent => ({ type: "provider-data", provider: "gemini", data });

/** Search metering and grounding snapshots for one stream. */
const observeSearch = (modelId: string, searchEnabled: boolean): GenerateContentStreamObserver => {
  let meter = createGeminiSearchUsage(modelId, randomUUID());
  let previousUsage = "";
  const collectGrounding = createGroundingCollector();
  return {
    start() {
      if (!searchEnabled) return [];
      const data = meter();
      previousUsage = JSON.stringify(data);
      return [providerData(data)];
    },
    *chunk(json) {
      const candidate = json.candidates?.[0];
      if (searchEnabled || isGrounded(json)) {
        const data = meter(json);
        const key = JSON.stringify(data);
        if (key !== previousUsage) { previousUsage = key; yield providerData(data); }
      }
      const grounding = collectGrounding(candidate?.groundingMetadata, candidate?.index ?? 0);
      if (grounding) yield providerData(grounding);
    },
    *segmentEnd(segment) {
      if (searchEnabled || isGrounded(segment)) yield providerData(meter(segment));
      meter = createGeminiSearchUsage(modelId, randomUUID());
      previousUsage = "";
    }
  };
};

export const createGeminiLanguageModel = <T extends Record<string, unknown>>(
  modelId: string,
  send: GenerateContentModelOptions<T>["send"],
  store: (options: Record<string, unknown> | undefined) => boolean
) => createGenerateContentModel<T>({
  provider: "gemini",
  modelId,
  capabilities: { ...modelCapabilities(modelId), hostedTools: [
    { route: "generate-content", tool: "google_search", limit: "unverified", metering: "derived" },
    { route: "interactions", tool: "google_search", limit: "unverified", metering: "unverified" }
  ] },
  send,
  policy: {
    responsePolicy: "immediate",
    validate: (input) => assertCurrentGeminiGenerateInput("gemini", modelId, input),
    generationConfig: (input) => generationConfig(modelId, input),
    bodyFields: (input) => ({ store: store(input.providerOptions) }),
    resultParts: (input, segments) => {
      const searchEnabled = searchesWeb(input);
      return segments
        .filter((segment) => searchEnabled || isGrounded(segment))
        .map((segment) => ({ type: "provider-data", provider: "gemini", data: createGeminiSearchUsage(modelId, randomUUID())(segment) }));
    },
    observeStream: (input) => observeSearch(modelId, searchesWeb(input))
  }
});
