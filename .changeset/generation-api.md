---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": patch
---

Infer the type of `result.output` in `generateText()` and `streamText()` from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, and `dynamicTool()`, with a `jsonSchema` option for validators that do not provide JSON Schema. `GenerateOutputOption.schema` and `GenerateOutputSpec` now also include the adapted schema type. Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.
