# ADR 0001: Explicit, instance-local model resolver

- Status: Accepted; amended on 2027-01-02 for the opt-in process registry
- Date: 2026-08-23
- Scope: `@zhivex-ai/core` and `@zhivex-ai/sdk`

## Context

Applications migrating from string-based model APIs need the ergonomics of
`provider/model`, but Zhivex already has provider factories, `LanguageModel`,
`ProviderAdapter`, and an immutable `ModelCatalog`. A new global registry or
runtime would duplicate those contracts, hide credential selection, and make
tests order-dependent.

The sections from Decision through Verification record the original decision.
[Amendment: opt-in process registry](#amendment-opt-in-process-registry)
describes the later `registerModelProvider()` API.

## Decision

Add `createModelResolver()` as a Beta API with these constraints:

- every resolver receives an explicit immutable catalog;
- every resolver receives exactly one source: an adapter map or configured
  backend;
- explicit IDs use `provider/model`, splitting only on the first slash;
- application aliases are simple, non-slash names stored in an array so
  collisions are detectable;
- unknown identities fail with `ModelResolutionError` before a source factory
  is called;
- `resolve()` returns the existing `LanguageModel` plus immutable identity,
  capability, catalog, and pricing metadata;
- `model()` is only a convenience projection for existing runtime APIs;
- factories remain supported and canonical;
- no mutable singleton, credential discovery, endpoint selection, routing, or
  fallback is introduced.

## Consequences

Applications get a low-boilerplate string path while retaining explicit
composition and a one-line rollback to direct factories. Catalog snapshots make
unknown-model behavior deterministic and provide budget metadata. A gateway can
be integrated without becoming a dependency or default.

The first Beta contract is intentionally language-model-only. Other model kinds,
capability requirements, asynchronous backends, and alias namespaces require
separate evidence before expanding the surface.

## Rejected alternatives

- **Process-global registry:** rejected because configuration could leak across
  applications and tests. The amendment below later allowed a limited, opt-in
  registry.
- **Environment-driven provider discovery:** rejected because it couples model
  identity to secret presence and makes failures non-deterministic.
- **Resolver-owned network client:** rejected because it would create a second
  runtime and choose a backend implicitly.
- **Reuse `@zhivex-ai/gateway` routing as identity lookup:** rejected because
  resolution and routing/fallback have different responsibilities.
- **Alias object map:** rejected because duplicate keys are overwritten by
  JavaScript before collisions can be reported.

## Verification

The Beta contract requires unit coverage for valid IDs, catalog aliases,
application aliases, collisions, typed preflight errors, adapter/backend modes,
metadata immutability, concurrent registry isolation, direct-factory behavior,
public type snapshots, and an installed-package entrypoint smoke.

## Amendment: opt-in process registry

- Date: 2027-01-02
- Records behavior added on 2026-10-19 in
  [#189](https://github.com/Zhivex/zhivex-ai-sdk/pull/189).

`createModelResolver()` is now Stable and exported from `@zhivex-ai/sdk`. The
`@zhivex-ai/sdk/beta` export is a deprecated alias. Every constraint listed in
the original decision still applies to it.

`generateText()`, `streamText()`, `generateObject()`, and `streamObject()` also
accept a `"provider/model"` string as `model`, and `prepareStep` can return one.
To support that call style without passing a resolver to each call, core added
`registerModelProvider()`, a process-level registry. This is a limited exception
to the alternative rejected above.

### How the registry works

- The registry starts empty. Importing a package registers nothing. An entry
  exists only after `registerModelProvider(adapter)` or
  `openaiCompatible({ register: true })`.
- A call-level `modelResolver` always wins. When it is present, the registry is
  not consulted, even if the resolver fails.
- Identifiers use `provider/model` and split on the first slash. The registry
  has no aliases.
- An unregistered provider throws `ModelResolutionError` with
  `unknown_provider` before any model call. There is no fallback provider.
- The registry does not check a catalog. It passes the model ID to the
  registered adapter, whose own policy decides how unknown models behave.
- Registering the same provider name again replaces the earlier adapter.
- `clearRegisteredModelProviders()` removes every entry.

### What stays unchanged

Direct provider factories remain canonical. Neither path discovers credentials,
selects endpoints, routes, or falls back. The other rejected alternatives still
apply.

### Consequences and guidance

The registry shares configuration across everything that uses the same copy of
`@zhivex-ai/core` in a process, which is the risk the original decision named.
A second installed copy of core has its own registry.

- Prefer `createModelResolver()` passed as `modelResolver` in libraries,
  multi-tenant services, and applications that need catalog checks or aliases.
- Use the registry in application startup code when one set of providers serves
  the whole process.
- Libraries should not register providers. Tests that use the registry should
  call `clearRegisteredModelProviders()` after each case.
