import { Agent, createAgent, runAgent, type AgentDefinition, type AgentRunOutput } from "../../../src/index.js";
import { z } from "zod";
import {
  Output, dynamicTool, generateObject, generateText, jsonSchema, streamObject, streamText, tool,
  type GenerateObjectOptions, type GenerateObjectOutput, type GenerateOutputSpec, type GenerateTextOptions,
  type GenerateTextOutput, type LanguageModel, type ObjectOutputSpec, type StandardSchemaV1, type StreamTextResult
} from "../../../src/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const expectType = <T extends true>() => undefined as unknown as T;

declare const model: LanguageModel;
declare const flag: boolean;
const prompt = "go";
const zodSchema = z.object({ id: z.string() });
type Value = { id: string };
declare const standard: StandardSchemaV1<{ id: string | number }, Value>;
declare const callable: ((input: unknown) => Value) & StandardSchemaV1<{ id: string }, Value>;

// Inference.

const plain = await generateText({ model, prompt });
expectType<Equal<typeof plain.output, unknown>>();
const text = await generateText({ model, prompt, output: Output.text() });
expectType<Equal<typeof text.output, string | undefined>>();
const object = await generateText({ model, prompt, output: Output.object({ schema: zodSchema }) });
expectType<Equal<typeof object.output, Value | undefined>>();
const streamed = await streamText({ model: "a/b", prompt, output: Output.object({ schema: zodSchema }) }).collect();
expectType<Equal<typeof streamed.output, Value | undefined>>();
const withHooks = await generateText({
  model, prompt, output: Output.object({ schema: zodSchema }),
  toolContext: { context: { user: "u" } },
  prepareStep: ({ step }) => (step > 1 ? { toolChoice: "none" } : undefined),
  toolApprovalPolicy: () => true
});
expectType<Equal<typeof withHooks.output, Value | undefined>>();
const either = await generateText({ model, prompt, output: flag ? Output.text() : Output.object({ schema: zodSchema }) });
expectType<Equal<typeof either.output, string | Value | undefined>>();
const maybe = await generateText({ model, prompt, output: flag ? Output.text() : undefined });
expectType<Equal<typeof maybe.output, string | undefined>>();

// Existing call sites.
declare const stored: GenerateTextOptions;
const fromStored = await generateText(stored);
expectType<Equal<typeof fromStored.output, unknown>>();
const explicit = await generateText<LanguageModel>({ model, prompt, output: Output.text() });
expectType<Equal<typeof explicit.output, unknown>>();
const widened: GenerateTextOutput = object;
const widenedStream: StreamTextResult = streamText({ model, prompt, output: Output.text() });
const generateRef: (options: GenerateTextOptions) => Promise<GenerateTextOutput> = generateText;
const streamRef: (options: GenerateTextOptions) => StreamTextResult = streamText;
const objectRef: (options: GenerateObjectOptions<typeof zodSchema>) => Promise<GenerateObjectOutput<typeof zodSchema>> = generateObject;
const streamObjectRef = streamObject<typeof zodSchema>;
const params: Parameters<typeof generateText>[0] = { model, prompt };
const spec: ObjectOutputSpec = Output.object({ schema: zodSchema });
declare const anySpec: GenerateOutputSpec;
const zodOptions: GenerateTextOptions = { model, prompt, output: spec };
const literalOptions: GenerateTextOptions = { model, prompt, output: { type: "object", schema: zodSchema } };
generateText({ ...stored, output: anySpec });
if (anySpec.type === "object") anySpec.schema.parse({});
stored.output?.schema?.parse({});
void [zodOptions, literalOptions];
const wrapper = <S extends z.ZodTypeAny>(schema: S): Promise<GenerateObjectOutput<S>> => generateObject({ model, prompt, schema });
const generic = <M extends LanguageModel>(options: GenerateTextOptions<M>) => generateText(options);
tool({ name: "a", schema: zodSchema, execute: ({ id }) => id });
tool({ name: "a", inputSchema: zodSchema, execute: () => null });
tool({ name: "a", schema: jsonSchema({ type: "object" }), execute: () => null });
tool<{ ok: boolean }>({ name: "a", schema: zodSchema, execute: () => ({ ok: true }) });
dynamicTool({ name: "a", inputSchema: zodSchema, execute: () => null });
// @ts-expect-error Unknown options are still rejected.
generateText({ model, prompt, unknownOption: true });
// @ts-expect-error jsonSchema() is only for tools.
Output.object({ schema: jsonSchema({}) });

const objectParams: Parameters<typeof generateObject>[0] = { model, prompt, schema: zodSchema };
const specParams: Parameters<typeof Output.object>[0] = { schema: zodSchema };
void [objectParams, specParams];

// Standard Schema.
const fromStandard = await generateText({ model, prompt, output: Output.object({ schema: standard }) });
expectType<Equal<typeof fromStandard.output, Value | undefined>>();
const fromCallable = await generateObject({ model, prompt, schema: callable, jsonSchema: { type: "object" } });
expectType<Equal<typeof fromCallable.object, Value>>();
const streamedStandard = await streamObject({ model, prompt, schema: standard }).collect();
expectType<Equal<typeof streamedStandard.object, Value>>();
const storedStandard: GenerateTextOptions = { model, prompt, output: Output.object({ schema: standard }) };
const lookup = tool({
  name: "lookup", schema: standard,
  execute: (input) => { expectType<Equal<typeof input, Value>>(); return { id: input.id }; }
});
generateText({ model, prompt, tools: { lookup } });
dynamicTool({ name: "a", inputSchema: standard, jsonSchema: { type: "object" }, execute: () => null });

void [widened, widenedStream, generateRef, streamRef, objectRef, streamObjectRef, params, spec, wrapper, generic, storedStandard];

// Agents.
type Input = { id: string | number };
const defined = createAgent({
  model, contextSchema: standard, outputSchema: standard, outputJsonSchema: { type: "object" },
  inputGuardrails: [({ context }) => { const id: string = context!.id; void id; }]
});
const ran = await runAgent(defined, { context: { id: 1 } });
expectType<Equal<typeof ran.finalOutput, Value | undefined>>();
// @ts-expect-error Context keeps the validator's input type.
runAgent(defined, { context: { id: true } });
const instance = new Agent({ model, contextSchema: standard, outputSchema: callable });
const instanceRun = await instance.run({ context: { id: 1 } });
expectType<Equal<typeof instanceRun.finalOutput, Value | undefined>>();
const mixed = createAgent({ model, contextSchema: zodSchema, outputSchema: standard });
const mixedRun = await runAgent(mixed, { context: { id: "a" } });
expectType<Equal<typeof mixedRun.finalOutput, Value | undefined>>();
const mixedBack = createAgent({ model, contextSchema: standard, outputSchema: zodSchema });
const mixedBackRun = await runAgent(mixedBack, { context: { id: 1 } });
expectType<Equal<typeof mixedBackRun.finalOutput, Value | undefined>>();
const zodAgent = createAgent({ model, outputSchema: zodSchema });
const zodRun: AgentRunOutput<Value> = await runAgent(zodAgent);
const agentParams: Parameters<typeof createAgent>[0] = { model, outputSchema: zodSchema };
const ctorParams: ConstructorParameters<typeof Agent>[0] = { model, outputSchema: zodSchema };
const anyAgent: AgentDefinition = defined;
new Agent<LanguageModel, Value, Value>({ model, outputSchema: zodSchema });
createAgent<LanguageModel, Value, Value>({ model, outputSchema: zodSchema });
void [zodRun, agentParams, ctorParams, anyAgent];
