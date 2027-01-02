import { ValidationError } from "./errors.js";
import { createBrandedSchema, isJsonSchema, type JsonSchemaFailure, type JsonSchemaSuccess, type JsonSchemaType } from "./json-schema.js";
import type { StandardSchemaIssue, StandardSchemaResult, StandardSchemaV1 } from "./types/schema.js";

type Parsed<T = any> = JsonSchemaSuccess<T> | JsonSchemaFailure;
type Props = StandardSchemaV1["~standard"];

// A registered symbol keeps asynchronous validation working across copies of core.
const ASYNC_PARSE = Symbol.for("@zhivex-ai/core/async-parse");
type AsyncParse = (data: unknown) => Parsed | Promise<Parsed>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Zod schemas also implement Standard Schema and keep their existing path. */
export const isStandardSchema = (value: unknown): value is StandardSchemaV1 => {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return false;
  const candidate = value as { _zod?: unknown; _def?: unknown; safeParse?: unknown; "~standard"?: Partial<Props> };
  if (candidate._zod !== undefined || isJsonSchema(value)) return false;
  if (candidate._def !== undefined && typeof candidate.safeParse === "function") return false;
  return typeof candidate["~standard"]?.validate === "function";
};

const issuePath = (issue: StandardSchemaIssue) => (issue.path ?? [])
  .map(segment => typeof segment === "object" && segment !== null ? segment.key : segment)
  .filter((key): key is string | number => typeof key === "string" || typeof key === "number");

const toParsed = (result: StandardSchemaResult<unknown>): Parsed => {
  if (!result.issues) return { success: true, data: result.value };
  return {
    success: false,
    error: {
      message: result.issues.map(issue => {
        const path = issuePath(issue).join(".");
        return path ? `${path}: ${issue.message}` : issue.message;
      }).join("; "),
      issues: result.issues.map(issue => ({ code: "custom", path: issuePath(issue) }))
    }
  };
};

const isPromise = <T>(value: T | Promise<T>): value is Promise<T> =>
  typeof (value as Promise<T> | undefined)?.then === "function";

const convert = (props: Props, explicit: unknown): Record<string, unknown> => {
  if (explicit !== undefined) {
    if (!isRecord(explicit)) throw new ValidationError('"jsonSchema" must be a JSON Schema object.');
    return explicit;
  }
  const converter = props.jsonSchema;
  if (typeof converter?.input !== "function") {
    throw new ValidationError(
      `Standard Schema from "${String(props.vendor)}" does not provide JSON Schema. Use a schema that implements Standard JSON Schema or pass "jsonSchema".`
    );
  }
  let converted: unknown;
  try {
    try {
      converted = converter.input({ target: "draft-07" });
    } catch {
      converted = converter.input({ target: "draft-2020-12" });
    }
  } catch (error) {
    throw new ValidationError("Standard Schema cannot be represented as JSON Schema.", { cause: error });
  }
  if (!isRecord(converted)) throw new ValidationError("Standard Schema cannot be represented as JSON Schema.");
  // Some converters attach their validator to the document.
  const { "~standard": _validator, ...document } = converted;
  return document;
};

/** Wrap a Standard Schema in the shape the generation loop and adapters already read. */
export const adaptStandardSchema = (schema: StandardSchemaV1, jsonSchema?: Record<string, unknown>): JsonSchemaType<any> => {
  const props = schema["~standard"];
  const parse: AsyncParse = (data) => {
    const result = props.validate(data);
    return isPromise(result) ? Promise.resolve(result).then(toParsed) : toParsed(result);
  };
  const adapted = createBrandedSchema<any>(convert(props, jsonSchema), data => {
    const result = parse(data);
    if (!isPromise(result)) return result;
    result.catch(() => undefined);
    throw new ValidationError("This Standard Schema validates asynchronously, which this caller does not support.");
  });
  Object.defineProperty(adapted, ASYNC_PARSE, { value: parse });
  return adapted;
};

/** Returns a plain result for synchronous schemas so existing timing is unchanged. */
export const parseSchema = (schema: { safeParse(data: unknown): any }, data: unknown): Parsed | Promise<Parsed> => {
  const parse = (schema as { [ASYNC_PARSE]?: AsyncParse })[ASYNC_PARSE];
  return parse ? parse(data) : schema.safeParse(data);
};

export const isPendingParse = isPromise;

/** Applies `next` immediately for synchronous results. */
export const mapParsed = <T, R>(value: T | Promise<T>, next: (value: T) => R): R | Promise<R> =>
  isPromise(value) ? Promise.resolve(value).then(next) : next(value);

export const isAdaptedSchema = (schema: unknown): boolean =>
  isJsonSchema(schema) && typeof (schema as { [ASYNC_PARSE]?: AsyncParse })[ASYNC_PARSE] === "function";
