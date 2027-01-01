import {
  ConflictError, GuardrailTriggeredError, ProviderHTTPError, ProviderToolCallError, ValidationError
} from "@zhivex-ai/core/generation";

/**
 * Recognizes core errors created by any installed copy of `@zhivex-ai/core`.
 * The checks live here so they also work when the gateway resolves an older
 * core whose `instanceof` is limited to its own copy.
 */
const ERROR_BRAND = Symbol.for("@zhivex-ai/core/error-class");
const MAX_PROTOTYPE_DEPTH = 32;

type ErrorFields = Record<string, unknown>;

const ownValue = (target: object, key: PropertyKey): unknown => Object.getOwnPropertyDescriptor(target, key)?.value;

const isCoreError = (
  value: unknown,
  errorClass: abstract new (...args: never[]) => Error,
  id: string,
  legacy: (fields: ErrorFields, names: ReadonlySet<unknown>) => boolean
): boolean => {
  if (value instanceof errorClass) return true;
  if (typeof value !== "object" || value === null) return false;
  try {
    const names = new Set<unknown>();
    let branded = false;
    let prototype: object | null = Object.getPrototypeOf(value);
    for (let depth = 0; prototype && depth < MAX_PROTOTYPE_DEPTH; depth += 1) {
      const brand = ownValue(prototype, ERROR_BRAND);
      if (typeof brand === "string") {
        if (brand === id) return true;
        branded = true;
      } else if (!branded) {
        const constructor = ownValue(prototype, "constructor");
        if (typeof constructor === "function") names.add(constructor.name);
      }
      prototype = Object.getPrototypeOf(prototype);
    }
    if (branded) return false;
    if (!(value instanceof Error) && Object.prototype.toString.call(value) !== "[object Error]") return false;
    const fields = value as ErrorFields;
    names.add(fields.name);
    return legacy(fields, names);
  } catch {
    return false;
  }
};

export const isProviderToolCallError = (value: unknown): value is ProviderToolCallError =>
  isCoreError(value, ProviderToolCallError, "ProviderToolCallError",
    // Fail closed: the category alone is enough to apply the replay restrictions.
    fields => fields.category === "provider-tool-call");

export const isProviderHTTPError = (value: unknown): value is ProviderHTTPError =>
  isCoreError(value, ProviderHTTPError, "ProviderHTTPError",
    (fields, names) => names.has("ProviderHTTPError") && typeof fields.status === "number");

export const isNonRetryableCoreError = (value: unknown): value is Error =>
  isCoreError(value, ValidationError, "ValidationError", (fields, names) =>
    (names.has("ValidationError") && names.has("ZhivexAIError")) ||
    (names.has("ToolNotRegisteredError") && fields.code === "TOOL_NOT_REGISTERED")) ||
  isCoreError(value, ConflictError, "ConflictError", (_fields, names) =>
    names.has("ConflictError") && names.has("ZhivexAIError")) ||
  isCoreError(value, GuardrailTriggeredError, "GuardrailTriggeredError", (fields, names) =>
    names.has("GuardrailTriggeredError") &&
    (fields.stage === "input" || fields.stage === "output" || fields.stage === "tool-input" || fields.stage === "tool-output"));
