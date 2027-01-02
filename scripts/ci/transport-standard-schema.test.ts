// Standard Schema validators must reach every route served by the shared protocol transports.
import { describe, expect, it } from "vitest";
import { Output, generateText, streamText, tool, type StandardSchemaV1 } from "../../packages/core/src/index.js";
import { generateContentRoutes } from "./transport-characterization/generate-content.js";
import { prepare, type Capture, type Route } from "./transport-characterization/harness.js";
import { responsesRoutes } from "./transport-characterization/responses.js";

const document = { type: "object", properties: { city: { type: "string", description: "standard-marker" } }, required: ["city"] };
const schema: StandardSchemaV1<{ city: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: async (value: any) => ({ value: { city: String(value.city).toUpperCase() } }),
    jsonSchema: { input: () => document, output: () => document }
  }
};

const run = (mode: Capture["mode"], options: any) =>
  mode === "stream" ? streamText(options).collect() : generateText(options);

/** Replaces the recorded answer with a JSON document, in both generated and streamed replies. */
const answers: Record<string, string> = { "Sunny.": '{"city":"Madrid"}', "Sun": '{"city":', "ny.": '"Madrid"}' };
const withJsonAnswer = (spec: Capture): Capture => ({
  ...spec,
  replies: JSON.parse(JSON.stringify(spec.replies.slice(1)), (_key, value) =>
    typeof value === "string" && Object.hasOwn(answers, value) ? answers[value] : value)
});

const cases = [...responsesRoutes, ...generateContentRoutes].flatMap((route: Route) =>
  Object.entries(route.captures).filter(([name]) => /^(generated|streamed) turn$/.test(name))
    .map(([name, spec]) => [`${route.name} ${name}`, route, spec] as const));

describe("Standard Schema on shared transports", () => {
  it("covers every route", () => {
    expect(new Set(cases.map(([, route]) => route.name)).size).toBe(responsesRoutes.length + generateContentRoutes.length);
  });

  it.each(cases)("%s sends and validates tool input", async (_name, route, spec) => {
    const { wire, model, request } = prepare(route, spec);
    const seen: unknown[] = [];
    const tools = { lookup: tool({ name: "lookup", schema, execute: (input) => { seen.push(input); return { ok: true }; } }) };
    await run(spec.mode, { ...request, model, tools, maxSteps: 2 });
    expect(JSON.stringify(wire.requests[0]!.body.tools)).toContain("standard-marker");
    expect(seen).toEqual([{ city: "MADRID" }]);
  });

  it.each(cases)("%s sends and validates structured output", async (_name, route, spec) => {
    const { wire, model, request } = prepare(route, withJsonAnswer(spec));
    const result = await run(spec.mode, { ...request, model, output: Output.object({ schema, mode: "native" }) });
    expect(JSON.stringify(wire.requests[0]!.body)).toContain("standard-marker");
    expect(result.output).toEqual({ city: "MADRID" });
  });
});
