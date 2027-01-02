import { describe, expect, it } from "vitest";
import { createModelCatalog, defaultModelCatalog, type ModelCatalogModelType } from "../src/index.js";
import type { ModelCatalogModelType as SubpathModelType } from "../src/catalog.js";

describe("SDK catalog model type", () => {
  it.each<[string, string, ModelCatalogModelType]>([
    ["openai", "gpt-5.6", "text"],
    ["openai", "gpt-realtime-2.1", "realtime"],
    ["azure-openai", "text-embedding-3-small", "embedding"],
    ["azure-openai", "gpt-4o-mini-tts", "speech"],
    ["azure-openai", "gpt-4o-mini-transcribe", "transcription"],
    ["gemini", "gemini-decision-1", "decision"],
    ["gemini", "gemini-omni-1.2-flash", "video"],
    ["openrouter", "google/gemini-nano-banana-2.1", "image"],
    ["openrouter", "google/lyria-4", "music"],
    ["qwen", "qwen3-rerank", "rerank"],
    ["qwen", "happyoyster-1.0-acting", "other"]
  ])("classifies %s/%s as %s", (provider, modelId, modelType) => {
    expect(defaultModelCatalog.find(provider, modelId)?.modelType).toBe(modelType);
  });

  it("round-trips the default inventory through a custom catalog", () => {
    const entries = defaultModelCatalog.list();
    const text: SubpathModelType = "text";
    expect(entries.some(entry => entry.modelType === text)).toBe(true);
    expect(createModelCatalog(entries).list()).toEqual(entries);
  });
});
