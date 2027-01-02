import { ConfigurationError, UnsupportedFeatureError, isHostedToolDefinition, toolInputJsonSchema } from "@zhivex-ai/core/provider";
import type { JsonValue, ModelCapabilities, ModelGenerateInput, ModelMessage, ProviderOptions } from "@zhivex-ai/core/contracts";
import {
  createGenerateContentModel, mapGenerateContentMessages, mapGenerateContentThinking, mapGenerateContentTools,
  toGenerateContentSchema, type GenerateContentModelOptions, type GenerateContentToolOptions
} from "@zhivex-ai/gemini/transport";

const mapGoogleMapsRetrievalConfig = (tools: ModelGenerateInput["tools"]) => {
  const mapsTool = Object.values(tools ?? {})
    .filter(isHostedToolDefinition)
    .find((tool) => tool.type === "googleMaps");
  if (!mapsTool || !mapsTool.config || typeof mapsTool.config !== "object" || Array.isArray(mapsTool.config)) {
    return undefined;
  }

  const config = mapsTool.config as Record<string, JsonValue>;
  const latitude = config.latitude;
  const longitude = config.longitude;
  if (latitude === undefined && longitude === undefined) {
    return undefined;
  }
  if (typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new ConfigurationError('Provider "vertex" Google Maps grounding requires finite latitude in [-90, 90] and longitude in [-180, 180].');
  }

  return {
    latLng: {
      latitude,
      longitude
    }
  };
};

const toolOptions: GenerateContentToolOptions = {
  provider: "vertex",
  mapHostedTool: (tool) => {
    if (tool.type !== "googleMaps") return undefined;
    const config =
      tool.config && typeof tool.config === "object" && !Array.isArray(tool.config)
        ? { ...(tool.config as Record<string, JsonValue>) }
        : {};
    if (config.enableWidget !== undefined && typeof config.enableWidget !== "boolean") {
      throw new ConfigurationError("Vertex Google Maps enableWidget must be boolean.");
    }
    delete config.latitude;
    delete config.longitude;
    return { googleMaps: config };
  },
  retrievalConfig: mapGoogleMapsRetrievalConfig
};

export const mapMessages = (messages: ModelMessage[], longDecode = false) =>
  mapGenerateContentMessages(messages, { longDecode, provider: "vertex" });

export const mapTools = (tools: ModelGenerateInput["tools"]) => mapGenerateContentTools(tools, toolOptions);

export const vertexGenerationConfig = (modelId: string, input: ModelGenerateInput, supportsXhigh: boolean) => ({
  temperature: input.temperature,
  maxOutputTokens: input.maxTokens,
  ...(input.reasoning
    ? {
        thinkingConfig: mapGenerateContentThinking(modelId, input.reasoning, {
          provider: "vertex",
          supportsXhigh,
          assertEffort: (effort) => {
            if (effort === "minimal" && ["gemini-3.8-flash", "gemini-3.7-flash"].includes(modelId)) {
              throw new UnsupportedFeatureError(
                'Provider "vertex" does not support "reasoning.effort=minimal" for Gemini 3.7 Flash.'
              );
            }
          }
        })
      }
    : {}),
  ...(input.structuredOutput?.mode === "native"
    ? {
        responseMimeType: "application/json",
        responseSchema: toGenerateContentSchema(toolInputJsonSchema(input.structuredOutput.schema))
      }
    : {})
});

export const createVertexGenerateContentModel = <T extends ProviderOptions>(options: {
  modelId: string;
  capabilities: ModelCapabilities;
  send: GenerateContentModelOptions<T>["send"];
  validate: (input: ModelGenerateInput<T>) => void;
  generationConfig: (input: ModelGenerateInput<T>) => Record<string, unknown>;
}) => createGenerateContentModel<T>({
  provider: "vertex",
  modelId: options.modelId,
  capabilities: options.capabilities,
  send: options.send,
  policy: {
    responsePolicy: "validated",
    validate: options.validate,
    generationConfig: options.generationConfig,
    mapHostedTool: toolOptions.mapHostedTool,
    retrievalConfig: toolOptions.retrievalConfig
  }
});
