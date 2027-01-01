/**
 * Cross-copy identity for core error classes.
 *
 * Each registered prototype carries a stable id under a global symbol, so
 * `instanceof` recognizes errors created by another installed copy of
 * `@zhivex-ai/core`. The key and ids are a compatibility contract shared with
 * `@zhivex-ai/gateway` and future core versions.
 */
const ERROR_BRAND = Symbol.for("@zhivex-ai/core/error-class");
const MAX_PROTOTYPE_DEPTH = 32;

type ErrorFields = Record<string, unknown>;
type FieldCheck = (fields: ErrorFields) => boolean;

interface ErrorIdentity {
  id: string;
  ancestors: string[];
  /** Distinctive fields accepted, together with `name`, for copies without a brand. */
  fields?: FieldCheck;
}

const identities = new Map<unknown, ErrorIdentity>();

const ownValue = (target: object, key: PropertyKey): unknown => Object.getOwnPropertyDescriptor(target, key)?.value;

const isErrorLike = (value: object) =>
  value instanceof Error || Object.prototype.toString.call(value) === "[object Error]";

const matchesForeignError = (identity: ErrorIdentity, value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  try {
    const names = new Set<unknown>();
    let branded = false;
    let prototype: object | null = Object.getPrototypeOf(value);
    for (let depth = 0; prototype && depth < MAX_PROTOTYPE_DEPTH; depth += 1) {
      const brand = ownValue(prototype, ERROR_BRAND);
      if (typeof brand === "string") {
        if (brand === identity.id) return true;
        branded = true;
      } else if (!branded) {
        const constructor = ownValue(prototype, "constructor");
        if (typeof constructor === "function") names.add(constructor.name);
      }
      prototype = Object.getPrototypeOf(prototype);
    }
    // A brand is authoritative; only unbranded copies use the structural fallback.
    if (branded || !isErrorLike(value)) return false;

    const fields = value as ErrorFields;
    names.add(fields.name);
    for (const candidate of identities.values()) {
      if (!names.has(candidate.id) || (candidate.id !== identity.id && !candidate.ancestors.includes(identity.id))) continue;
      // Classes without distinctive fields must descend from a ZhivexAIError,
      // so unrelated libraries reusing generic names are not captured.
      if (candidate.fields ? candidate.fields(fields) : names.has("ZhivexAIError")) return true;
    }
    return false;
  } catch {
    return false;
  }
};

/** Registers a core error class, after its parent, for recognition across duplicate core copies. */
export const registerErrorClass = (errorClass: { prototype: object }, id: string, fields?: FieldCheck): void => {
  const parent = identities.get(Object.getPrototypeOf(errorClass));
  identities.set(errorClass, { id, ancestors: parent ? [parent.id, ...parent.ancestors] : [], fields });
  Object.defineProperty(errorClass.prototype, ERROR_BRAND, { value: id });
};

/**
 * Installs cross-copy `instanceof` on the root class. Subclasses that were not
 * registered keep ordinary `instanceof` semantics.
 */
export const installErrorIdentity = (root: { prototype: object }): void => {
  Object.defineProperty(root, Symbol.hasInstance, {
    value: function hasInstance(this: unknown, value: unknown): boolean {
      if (Function.prototype[Symbol.hasInstance].call(this, value)) return true;
      const identity = identities.get(this);
      return identity !== undefined && matchesForeignError(identity, value);
    }
  });
};
