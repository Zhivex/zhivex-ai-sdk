/** Issue reported by a Standard Schema validator. */
export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export type StandardSchemaResult<TOutput> =
  | { readonly value: TOutput; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaIssue> };

interface StandardJsonSchemaOptions {
  target: "draft-2020-12" | "draft-07" | "openapi-3.0" | (string & {});
  libraryOptions?: Record<string, unknown> | undefined;
}

/**
 * Structural copy of the Standard Schema v1 interface, so no extra dependency
 * is needed. `jsonSchema` is the optional Standard JSON Schema extension.
 */
export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown, options?: { readonly libraryOptions?: Record<string, unknown> | undefined } | undefined) =>
      StandardSchemaResult<TOutput> | Promise<StandardSchemaResult<TOutput>>;
    readonly types?: { readonly input: TInput; readonly output: TOutput } | undefined;
    readonly jsonSchema?: {
      input(options: StandardJsonSchemaOptions): Record<string, unknown>;
      output(options: StandardJsonSchemaOptions): Record<string, unknown>;
    } | undefined;
  };
}

/** Validated output type of a Standard Schema. */
export type InferStandardSchemaOutput<TSchema> =
  TSchema extends { readonly "~standard": { readonly types?: { readonly output: infer TOutput } | undefined } } ? TOutput : unknown;
