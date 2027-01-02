import { createModelCatalog } from "@zhivex-ai/core/catalog";

import { defaultModelCatalogFragments } from "./catalog/fragments.js";
import { snapshotMetadata, type ModelCatalogProviderSnapshotMetadata } from "./catalog/fragment.js";

export type { ModelCatalogProviderSnapshotMetadata } from "./catalog/fragment.js";

/** Provider-scoped provenance for the release-managed default inventory. */
export const listDefaultModelCatalogFragments = (): ModelCatalogProviderSnapshotMetadata[] =>
  defaultModelCatalogFragments.map(snapshotMetadata);

const snapshotVersion = "2027-01-01";

/**
 * Release-managed model inventory owned by @zhivex-ai/sdk.
 *
 * Provider fragments can evolve independently while consumers retain one
 * immutable catalog view. Update a fragment, its provenance metadata, docs,
 * tests, and changeset together.
 */
export const defaultModelCatalog = createModelCatalog(
  defaultModelCatalogFragments.flatMap((fragment) => fragment.entries),
  {
    snapshotVersion,
    publishedAt: `${snapshotVersion}T00:00:00.000Z`,
    policy: {
      data: "rolling",
      updates: "package-release"
    },
    pricing: {
      version: snapshotVersion,
      currency: "USD",
      unit: "per_1k_tokens",
      effectiveAt: snapshotVersion,
      source: "zhivex-ai-sdk-default-catalog"
    }
  }
);

export { recommendAuxiliaryModel } from "@zhivex-ai/core/catalog";
export type { AuxiliaryModelRoute, RecommendAuxiliaryModelOptions, AuxiliaryModelRecommendationCandidate, AuxiliaryModelRecommendationResult, ModelCatalogDatumEvidence, ModelCatalogContextWindowType, ModelCatalogModelType, ModelCatalogEvidenceField, ModelCatalogCompactionEvidence } from "@zhivex-ai/core/catalog";
