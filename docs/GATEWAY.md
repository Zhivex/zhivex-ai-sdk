# Gateway routing

`@zhivex-ai/gateway` is the optional SDK-local routing and fallback package. It is separate from `@zhivex-ai/sdk` and from any hosted gateway API. Package setup and examples live in the [gateway guide](../packages/gateway/README.md).

## Gateway Routing

Set a primary model and ordered fallbacks. Each destination must support the requested operation and inputs. For example, `auto` can switch from native structured output to a schema prompt on the next compatible model. A request with images skips targets that lack vision support.

A fallback during an agent step keeps the same Core execution and completed tool results. Once a provider starts emitting events, failures propagate to the caller. Replay restrictions hold even when an adapter loads a different installed copy of `@zhivex-ai/core`. See [routing guarantees](../packages/gateway/README.md#routing-guarantees) for timeouts, retry limits, cancellation and cost controls.

## Generation options and custom providers

`GatewayRequest` forwards selected Core generation options: `topP`, `redaction`, `toolApprovalPolicy`, `stopWhen`, `prepareStep`, `output` and `streamBuffer`. The gateway keeps control of model selection, so `prepareStep` cannot switch to another model. Requests with hooks or active redaction bypass the exact cache. See [generation options](../packages/gateway/README.md#generation-options).

For long streams, set `streamBuffer: { replayOverflow: "drop-oldest" }` in `createGateway()` or on the request. The default still fails after 4,096 retained events. See [long streams](../packages/gateway/README.md#long-streams).

You can route to your own adapters under [custom provider IDs](../packages/gateway/README.md#custom-provider-ids) registered in `adapters` or `deployments`. Opt in with a type argument such as `createGateway<GatewayProviderId | "acme">(config)`; without it, provider IDs keep their closed union.

## More guides

- [Continue a tool conversation](../packages/gateway/README.md#continuing-canonical-tool-history) across providers with compatible history formats.
- [Configure production controls](../packages/gateway/README.md#production-controls) for admission, budgets, caching and routing policies.
- [Handle stream errors and cancellation](./reference/GENERATION.md#stream-retention-context-and-errors) and check [cache identity](./PERFORMANCE.md#cache-identity).
- [Pass inline images](./reference/MEDIA.md#inline-images) and [verify provider support](./maintainers/PROVIDER_SMOKE.md#inline-image-checks).
