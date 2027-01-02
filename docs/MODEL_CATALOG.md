# Stable Model Catalog Contract

`createModelCatalog()` and `defaultModelCatalog` provide a Stable lookup contract for model identity, aliases, recommendations, and optional token pricing. Stability applies to the catalog schema and lookup behavior. It does not mean that an upstream model list or price is permanent. The neutral contract and factory live in `@zhivex-ai/core`; the release-managed default inventory is owned by `@zhivex-ai/sdk` and is also available from `@zhivex-ai/sdk/catalog`.

## Immutable Snapshots

Every catalog captures an immutable snapshot when it is created. Mutating the input array, an input entry, a value returned by `find()`, a value returned by `list()`, or returned metadata does not change that snapshot.

Catalog creation fails closed for:

- empty or malformed provider/model identifiers;
- duplicate canonical IDs, aliases, or canonical/alias collisions within one provider;
- unknown entry fields or unsupported model type or recommendation values;
- negative, infinite, or non-numeric pricing;
- invalid long-context thresholds or multipliers; and
- inconsistent snapshot, update-policy, or pricing metadata.

Aliases are provider-scoped. The same identifier may exist under different providers, but it cannot resolve to multiple entries for one provider.

## Snapshot and Pricing Metadata

```ts
import { createModelCatalog } from "@zhivex-ai/sdk";

const catalog = createModelCatalog(entries, {
  snapshotVersion: "my-models-1",
  publishedAt: "2026-08-16T00:00:00.000Z",
  policy: { data: "pinned", updates: "never" },
  pricing: {
    version: "my-prices-1",
    currency: "USD",
    unit: "per_1k_tokens",
    effectiveAt: "2026-08-16",
    source: "application-rate-card"
  }
});
```

Custom catalogs default to pinned data. A rolling catalog must state whether it changes only when the catalog is replaced or when a new package is released.

The built-in `defaultModelCatalog` is an immutable rolling snapshot. Its entries, aliases, recommendations, and prices may be updated only in a package release, together with a new snapshot/pricing version and changelog entry. A mutable upstream alias is not remapped without explicit upstream evidence. Retired entries may be removed when the upstream provider removes them; reproducible routing and cost evaluation should use a recorded package version and the catalog metadata stored with the run.

The SDK inventory is assembled from provider-scoped fragments. Each fragment has its own revision, verification date, pricing effective date, provenance sources, and model count. Applications and release tooling can inspect that provenance without importing internal files:

```ts
import { listDefaultModelCatalogFragments } from "@zhivex-ai/sdk/catalog";

const openAI = listDefaultModelCatalogFragments().find(
  (fragment) => fragment.provider === "openai"
);
console.log(openAI?.verifiedAt, openAI?.modelCount);
```

The returned metadata and nested source arrays are immutable copies. Updating one provider requires changing only its fragment plus the unified snapshot version when the release inventory changes.

`@zhivex-ai/core` temporarily retains a deprecated compatibility export of its
previous default snapshot. New applications should import the SDK-owned default
or inject a custom catalog; the compatibility export is planned for removal in
the next major version. The two packages contain separate physical snapshots:
they are identical at the migration boundary, but the core copy is frozen.
Future inventory and pricing updates must change the provider fragment under
`packages/sdk/src/catalog/providers`, together with unified snapshot metadata when applicable, tests, documentation, and a release changeset. Consumers that keep importing the core
compatibility export will therefore not receive later catalog revisions.

Pricing metadata establishes currency, unit, and snapshot scope. Catalog prices are routing and cost-estimation inputs tied to that package snapshot, not an authoritative billing source; verify current upstream pricing before billing users. Entries without a snapshot estimate omit cost fields. Region-specific, batch, priority, provisioned-throughput, tool, storage, and other provider-specific charges are not implied unless the catalog metadata explicitly includes them.

The December 2026 snapshot uses standard rates for GPT-5.6 Sol and Gemini 4 Carbon and Argon. The Vertex Argon estimate is for the global endpoint. The Gemini API Argon model retires on December 15, but its API ID continues to route to Carbon at the same rates; that redirect does not apply to Vertex. The SDK records the Gemini API lifecycle without rewriting the requested model ID.

`longContextPricing` multiplies input, cached input, cache-write, and output rates after the request crosses `inputTokenThreshold`. The comparison is exclusive (`inputTokens > threshold`) unless `inputTokenThresholdInclusive` is `true`, which bills the threshold itself at the higher rate (`>=`). Omitting the flag preserves catalogs that already used the exclusive comparison. The xAI snapshot uses exclusive thresholds of 199,999 for Grok 4 and 255,999 for Grok 5 Beta. This preserves the inclusive tiers for integer token counts on older core releases.

The [Grok 5 Beta promotional rates](https://docs.grok.com/developers/pricing) are USD 1 per million input tokens, USD 0.10 per million cached input tokens, and USD 3 per million output tokens. All three rates double for the entire request at 256,000 prompt tokens. The catalog records the combined 576,000-token context window. The provider describes 128,000 output tokens as a configurable default, so the catalog leaves `maxOutputTokens` unset.

For [context limits and auxiliary model selection](./CATALOG_COMPACTION.md), check evidence on the individual entry. Use [durable compaction](./DURABLE_COMPACTION.md) to manage reservations and recovery during a run.

## Model Type

`modelType` is an optional field that names the primary purpose of an entry. Its values are `text`, `embedding`, `rerank`, `image`, `video`, `speech`, `transcription`, `music`, `realtime`, `decision` and `other`. A missing value means the entry is unclassified.

`text` covers models served through `languageModel`, including those that accept image or audio input. The other values follow the adapter surface that serves the model, so live transcription is `realtime`. `other` covers specialized models such as world models and document-only OCR endpoints.

```ts
import { defaultModelCatalog } from "@zhivex-ai/sdk/catalog";

const textModels = defaultModelCatalog.list().filter((entry) => entry.modelType === "text");
```

Every entry in the SDK default catalog sets `modelType`. The frozen core snapshot leaves it unset. Core releases before 1.44 reject the field as unknown, so remove it before passing these entries to `createModelCatalog()` from an older core.

## Capability Boundary

The catalog is metadata, not authenticated capability evidence. `recommendedFor` helps with routing heuristics, but provider capabilities, account entitlements, regional availability, preview access, and live behavior still require the provider adapter's validations and integration certification.

For `text` entries in the SDK default catalog, CI checks that the adapter can build the language model and declares the capability behind each `tools`, `reasoning` and `vision` recommendation. The `chat`, `speed` and `compaction` recommendations have no matching capability flag. Entries of other types are outside this check.

Adapters decide independently which model IDs they recognize. See [Unknown models](./reference/PROVIDERS.md#unknown-models) for the opt-in conservative policy and per-model declarations.
