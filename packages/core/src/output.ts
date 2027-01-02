import { callModel } from "./call-capabilities.js";
import type { ZodTypeAny } from "zod";

import { ParseError, UnsupportedFeatureError, ValidationError } from "./errors.js";
import { isJsonSchema, type JsonSchemaType } from "./json-schema.js";
import { createTextMessage } from "./messages.js";
import { adaptStandardSchema, isStandardSchema, mapParsed, parseSchema } from "./standard-schema.js";
import { createStructuredOutputPrompt } from "./structured-output-prompt.js";
import type { GenerateTextOptions, InferStandardSchemaOutput, LanguageModel, ModelMessage, StandardSchemaV1, StructuredOutputMode } from "./types.js";

export interface TextOutputSpec {
  readonly type: "text";
}

export interface ObjectOutputSpec<TSchema extends ZodTypeAny | JsonSchemaType<any> = ZodTypeAny> {
  readonly type: "object";
  readonly schema: TSchema;
  readonly name?: string;
  readonly description?: string;
  readonly mode?: StructuredOutputMode;
}

export type GenerateOutputSpec = TextOutputSpec | ObjectOutputSpec<ZodTypeAny | JsonSchemaType<any>>;

interface ObjectOutputOptions {
  name?: string;
  description?: string;
  mode?: StructuredOutputMode;
}

function objectOutput<TSchema extends ZodTypeAny>(spec: {
  schema: TSchema;
  name?: string;
  description?: string;
  mode?: StructuredOutputMode;
}): ObjectOutputSpec<TSchema>;
function objectOutput<TSchema extends StandardSchemaV1<any, any>>(spec: ObjectOutputOptions & {
  schema: TSchema;
  /** JSON Schema sent to the model. Required when the schema does not implement Standard JSON Schema. */
  jsonSchema?: Record<string, unknown>;
}): ObjectOutputSpec<JsonSchemaType<InferStandardSchemaOutput<TSchema>>>;
// Repeated so Parameters<> and ReturnType<> keep describing the Zod signature.
function objectOutput<TSchema extends ZodTypeAny>(spec: ObjectOutputOptions & { schema: TSchema }): ObjectOutputSpec<TSchema>;
function objectOutput(spec: ObjectOutputOptions & { schema: any; jsonSchema?: Record<string, unknown> }): ObjectOutputSpec<any> {
  const standard = isStandardSchema(spec?.schema);
  if (!standard && (!spec?.schema || isJsonSchema(spec.schema) || typeof spec.schema.safeParse !== "function")) {
    throw new ValidationError("Output.object requires a Zod schema or a Standard Schema. Use jsonSchema() on tools.");
  }
  return {
    type: "object",
    schema: standard ? adaptStandardSchema(spec.schema, spec.jsonSchema) : spec.schema,
    ...(spec.name !== undefined ? { name: spec.name } : {}),
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    ...(spec.mode !== undefined ? { mode: spec.mode } : {})
  };
}

/**
 * Structured output for `generateText` and `streamText`. Tools may be passed
 * in the same call. `generateObject` remains available for the previous shape.
 */
export const Output = {
  text(): TextOutputSpec {
    return { type: "text" };
  },
  object: objectOutput
};

type OutputCarrier = GenerateTextOptions<LanguageModel, any> & { model: LanguageModel };

// Adapters convert every schema with toolInputJsonSchema(), which accepts adapted schemas.
const adapterSchema = (schema: ZodTypeAny | JsonSchemaType<any>) => schema as ZodTypeAny;

/** Defer output mode selection when the step hook can replace the model. */
export const applyOutputSpec = <T extends OutputCarrier>(options: T): T => {
  const output = options.output as GenerateOutputSpec | undefined;
  if (!output) return options;
  if (output.type === "text") return options;
  if (options.structuredOutput) {
    throw new ValidationError('Pass either "output" or "structuredOutput", but not both.');
  }
  const requested = output.mode ?? "auto";
  if (options.prepareStep) {
    return { ...options, structuredOutput: {
      schema: adapterSchema(output.schema), mode: requested, name: output.name, description: output.description
    } };
  }
  const native = callModel(options.model, options.providerOptions).capabilities.structuredOutput === true;
  const objectMode = requested === "auto" ? (native ? "native" : "prompted") : requested;
  if (objectMode === "native" && !native) {
    throw new UnsupportedFeatureError("Model does not support native structured output.");
  }
  const next: T = { ...options };
  if (objectMode === "prompted") {
    const instruction = createStructuredOutputPrompt(output.schema, {
      name: output.name,
      description: output.description
    });
    if (options.messages !== undefined) {
      next.messages = [...options.messages, createTextMessage("system", instruction)];
    } else if (options.prompt !== undefined) {
      next.prompt = `${options.prompt}\n\n${instruction}`;
    } else {
      next.system = options.system ? `${options.system}\n\n${instruction}` : instruction;
    }
  } else {
    next.structuredOutput = {
      schema: adapterSchema(output.schema),
      mode: "native",
      name: output.name,
      description: output.description
    };
  }
  return next;
};

export const readObjectOutput = (output: GenerateOutputSpec, text: string): unknown => {
  if (output.type !== "object") return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ParseError("Model response is not valid JSON.", { cause: error });
  }
  return mapParsed(parseSchema(output.schema, parsed), (result): unknown => {
    if (!result.success) {
      throw new ValidationError(`Structured output validation failed: ${result.error.message}`);
    }
    return result.data;
  });
};
