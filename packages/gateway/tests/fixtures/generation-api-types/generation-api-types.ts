import { expectTypeOf } from "vitest";
import { z } from "zod";
import { Output, type ProviderAdapter, type StandardSchemaV1 } from "@zhivex-ai/core";
import {
  createGateway, type GatewayGenerateObjectRequest, type GatewayObjectResponse, type GatewayRequest, type GatewayResponse,
  type GatewayStreamTextResult
} from "../../../src/index.js";

declare const adapter: ProviderAdapter;
type Value = { ok: boolean };
const schema = z.object({ ok: z.boolean() });
declare const standard: StandardSchemaV1<Value>;
const request = { primary: { provider: "openai" as const, modelId: "m" }, messages: [{ role: "user" as const, content: "hi" }] };
const gateway = createGateway({ adapters: { openai: adapter } });

expectTypeOf((await gateway.generate(request)).output).toEqualTypeOf<unknown>();
const typed = await gateway.generate({ ...request, output: Output.object({ schema }) });
expectTypeOf(typed.output).toEqualTypeOf<Value | undefined>();
const streamed = await gateway.streamText({ ...request, output: Output.object({ schema: standard }) }).collect();
expectTypeOf(streamed.output).toEqualTypeOf<Value | undefined>();
expectTypeOf((await gateway.generateObject({ ...request, schema: standard })).object).toEqualTypeOf<Value>();
expectTypeOf((await gateway.streamObject({ ...request, schema: standard, jsonSchema: {} }).collect()).object).toEqualTypeOf<Value>();

const custom = createGateway<"acme">({ adapters: { acme: adapter } });
const customRequest = { ...request, primary: { provider: "acme" as const, modelId: "m" } };
const customResult = await custom.generate({ ...customRequest, output: Output.text() });
expectTypeOf(customResult.output).toEqualTypeOf<string | undefined>();
expectTypeOf(customResult.providerUsed).toEqualTypeOf<"acme">();
expectTypeOf((await custom.generateObject({ ...customRequest, schema: standard })).object).toEqualTypeOf<Value>();

// Existing call sites.
const widened: GatewayResponse = typed;
const stream: GatewayStreamTextResult = gateway.streamText({ ...request, output: Output.text() });
const generate: (request: GatewayRequest) => Promise<GatewayResponse> = gateway.generate;
const generateObject: (request: GatewayGenerateObjectRequest<typeof schema>) => Promise<GatewayObjectResponse<typeof schema>> = gateway.generateObject;
const params: Parameters<typeof gateway.generate>[0] = request;
const objectParams: Parameters<typeof gateway.generateObject>[0] = { ...request, schema };
const streamParams: Parameters<typeof gateway.streamObject>[0] = { ...request, schema };
const wrapper = <S extends z.ZodTypeAny>(s: S): Promise<GatewayObjectResponse<S>> => gateway.generateObject({ ...request, schema: s });
gateway.generateObject<typeof schema>({ ...request, schema });
// @ts-expect-error Unknown options are still rejected.
gateway.generate({ ...request, unknownOption: true });
void [widened, stream, generate, generateObject, params, objectParams, streamParams, wrapper];
