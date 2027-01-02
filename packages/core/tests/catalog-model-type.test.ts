import { describe, expect, it } from "vitest";
import { createModelCatalog, defaultModelCatalog, type ModelCatalogEntry, type ModelCatalogModelType } from "../src/catalog.js";

const modelTypes: ModelCatalogModelType[] = [
  "text", "embedding", "rerank", "image", "video", "speech", "transcription", "music", "realtime", "decision", "other"
];

describe("catalog model type", () => {
  it.each(modelTypes)("preserves %s through lookups and defensive copies", modelType => {
    const catalog = createModelCatalog([{ provider: "test", modelId: "model", aliases: ["alias"], modelType }]);
    expect(catalog.find("test", "alias")?.modelType).toBe(modelType);
    catalog.list()[0]!.modelType = "other";
    expect(catalog.find("test", "model")?.modelType).toBe(modelType);
  });

  it("stays optional and leaves the frozen core snapshot unclassified", () => {
    const catalog = createModelCatalog([{ provider: "test", modelId: "model" }]);
    expect(catalog.find("test", "model")).toEqual({ provider: "test", modelId: "model" });
    expect(defaultModelCatalog.list().some(entry => "modelType" in entry)).toBe(false);
  });

  it.each(["chat", "", "constructor", null, 1])("rejects unsupported value %j", modelType => {
    const entry = { provider: "test", modelId: "model", modelType } as unknown as ModelCatalogEntry;
    expect(() => createModelCatalog([entry])).toThrow("entries[0].modelType is not supported");
  });
});
