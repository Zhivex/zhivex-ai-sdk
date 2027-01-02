---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/gateway": minor
"@zhivex-ai/agents": minor
---

Infer the type of `result.output` in `generateText()` and `streamText()`, and in the gateway's `generate()` and `streamText()`, from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, agent `outputSchema` and `contextSchema`, and the gateway's object methods. Core wraps each validator in a Zod schema, so existing schema types are unchanged. Validators that do not provide JSON Schema take a `jsonSchema` option (`outputJsonSchema` on agents). Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.
