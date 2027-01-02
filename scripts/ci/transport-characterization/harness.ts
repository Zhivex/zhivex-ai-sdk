// Records what the Responses and GenerateContent adapters send and return, so
// moving them onto shared protocol transports cannot change behavior silently.
//
// Regenerate recorded outcomes after an intentional change:
//   ZHIVEX_UPDATE_CHARACTERIZATION=1 bunx vitest run scripts/ci/transport-characterization
// Persisted histories under `history/` are inputs. Update mode only adds missing
// ones, so later adapter changes are still tested against what users stored.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  generateText, streamText, tool,
  type ContentPart, type JsonValue, type LanguageModel, type ModelGenerateInput, type ModelMessage, type StreamEvent
} from "../../../packages/core/src/index.js";

export type Fetch = typeof globalThis.fetch;
export type Input = Partial<ModelGenerateInput>;
export type Wire = Record<string, any>;

type Reply =
  | { kind: "json"; body: unknown; status?: number; headers?: Record<string, string> }
  | { kind: "sse"; events: unknown[] };

export const json = (body: unknown): Reply => ({ kind: "json", body });
export const sse = (...events: unknown[]): Reply => ({ kind: "sse", events });
export const httpError = (status: number, body: unknown = { error: { message: "synthetic failure" } }, headers?: Record<string, string>): Reply =>
  ({ kind: "json", body, status, headers });

export interface Scenario {
  input?: Input;
  modelId?: string;
  /** Provider factory overrides for this scenario. */
  provider?: Record<string, unknown>;
  replies: Reply[];
  mode?: "generate" | "stream";
  /** Records only the outgoing requests (as a bare array), or only their count and the outcome. */
  record?: "requests" | "outcome";
  /** Runs another entry point of the same provider instead of the language model. */
  run?: (provider: any, input: ModelGenerateInput) => Promise<unknown>;
}

/** A conversation produced once through Core and kept as a frozen input. */
export interface Capture {
  mode: "generate" | "stream";
  input?: Input;
  modelId?: string;
  replies: Reply[];
}

export interface Route {
  name: string;
  modelId: string;
  /** Provider options applied to every call on this route. */
  defaults?: Record<string, unknown>;
  create(fetch: Fetch, overrides: Record<string, unknown>): any;
  model?(provider: any, modelId: string): LanguageModel;
  scenarios: Record<string, Scenario>;
  captures: Record<string, Capture>;
  /** Builds the scenarios that replay one frozen history. */
  replay(history: ModelMessage[], capture: Capture): Record<string, Scenario>;
}

// Message builders shared by both protocols.
export const text = (value: string): ContentPart => ({ type: "text", text: value });
export const message = (role: ModelMessage["role"], ...parts: ContentPart[]): ModelMessage => ({ role, parts });
export const user = (value = "Weather in Madrid?") => message("user", text(value));
export const data = (provider: string, value: JsonValue): ContentPart => ({ type: "provider-data", provider, data: value });
export const call = (id: string, name = "lookup", input: JsonValue = { city: "Madrid" }, providerMetadata?: Record<string, JsonValue>): ContentPart =>
  ({ type: "tool-call", toolCall: { id, name, input, ...(providerMetadata ? { providerMetadata } : {}) } });
export const result = (id: string, name = "lookup", output: JsonValue = { forecast: "sunny" }, providerMetadata?: Record<string, JsonValue>): ContentPart =>
  ({ type: "tool-result", toolResult: { toolCallId: id, toolName: name, output, isError: false, ...(providerMetadata ? { providerMetadata } : {}) } });
export const failed = (id: string, name = "lookup"): ContentPart =>
  ({ type: "tool-result", toolResult: { toolCallId: id, toolName: name, error: { message: "lookup failed" }, isError: true } });
export const image: ContentPart = { type: "image", image: "AQI=", mediaType: "image/png" };

export const citySchema = z.object({ city: z.string() });
export const lookup = (name = "lookup") => tool({
  name, description: "Looks up a city.", schema: citySchema, execute: () => ({ forecast: "sunny" })
});
export const tools = { lookup: lookup() };
export const structured = { schema: citySchema, mode: "native" as const, name: "city" };
export const toolHistory = [user(), message("assistant", text("Checking."), call("call_1"), call("call_2")),
  message("tool", result("call_1"), failed("call_2"))];

/** The two points at which a persisted history is sent again. */
export const replayPoints = (history: ModelMessage[]): [string, ModelMessage[]][] => [
  ["next turn", [...history, user("And tomorrow?")]],
  ["after tool result", history.slice(0, history.findIndex(entry => entry.role === "tool") + 1)]
];

const encode = (reply: Reply) => {
  if (reply.kind === "json") {
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200, headers: { "content-type": "application/json", ...reply.headers }
    });
  }
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of reply.events) {
        controller.enqueue(encoder.encode(`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`));
      }
      controller.close();
    }
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
};

const transport = (replies: Reply[]) => {
  const queue = [...replies];
  const requests: Wire[] = [];
  let unexpected = 0;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries([...new Headers(init?.headers)].sort(([a], [b]) => a.localeCompare(b)));
    const url = input instanceof Request ? input.url : String(input);
    requests.push({
      request: `${init?.method ?? "GET"} ${url}${init?.redirect ? ` (redirect: ${init.redirect})` : ""}`,
      headers,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body))
    });
    const reply = queue.shift();
    if (!reply) {
      unexpected += 1;
      throw new Error("Unexpected request to the simulated transport.");
    }
    return encode(reply);
  }) as Fetch;
  return { fetch, requests, unexpected: () => unexpected };
};

const errorFields = ["status", "code", "retryAfterMs", "responseBody", "provider", "transport", "diagnosticCode",
  "reason", "retryable", "effectsPossible", "usage", "confirmedUsage", "usageComplete", "providerRequestCount"];

const describeError = (error: any) => {
  const name = error?.name ?? "unknown";
  // Parser and schema messages belong to the runtime or to Zod.
  const described: Wire = name === "SyntaxError" || name === "ZodError" ? { name } : { name, message: error?.message };
  for (const field of errorFields) if (error?.[field] !== undefined) described[field] = error[field];
  return described;
};

/** JSON form of a recorded value, with stable bytes and attempt identifiers. */
const normalize = (value: unknown) => {
  const attempts = new Map<string, string>();
  return JSON.parse(JSON.stringify(value, function (key, entry) {
    // Buffer has already been converted by its own toJSON, so read the holder.
    const original = this[key];
    if (original instanceof Uint8Array) return { base64: Buffer.from(original).toString("base64") };
    if (key === "attemptId" && typeof entry === "string") {
      if (!attempts.has(entry)) attempts.set(entry, `attempt-${attempts.size + 1}`);
      return attempts.get(entry);
    }
    return entry;
  }));
};

const withoutRaw = (value: any) => {
  if (!value || typeof value !== "object" || !("rawResponse" in value)) return value;
  const { rawResponse, ...rest } = value;
  return { ...rest, rawResponse: rawResponse === undefined ? "missing" : "present" };
};

export const prepare = (route: Route, scenario: Pick<Scenario, "input" | "modelId" | "provider" | "replies">) => {
  const wire = transport(scenario.replies);
  const provider = route.create(wire.fetch, scenario.provider ?? {});
  const modelId = scenario.modelId ?? route.modelId;
  const model: LanguageModel = route.model ? route.model(provider, modelId) : provider(modelId);
  const input = scenario.input ?? {};
  const providerOptions = route.defaults || input.providerOptions ? { ...route.defaults, ...input.providerOptions } : undefined;
  const request: ModelGenerateInput = {
    messages: [user()], maxRetries: 0, retryBackoffMs: 0, ...input,
    ...(providerOptions ? { providerOptions } : {})
  };
  return { wire, provider, model, request };
};

const observe = async (route: Route, scenario: Scenario) => {
  const { wire, provider, model, request } = prepare(route, scenario);
  const outcome: Wire = {};
  const events: StreamEvent[] = [];
  try {
    if (scenario.run) outcome.result = withoutRaw(await scenario.run(provider, request));
    else if (scenario.mode === "stream") {
      outcome.events = events;
      for await (const event of await model.stream!(request)) events.push(event);
    } else outcome.result = withoutRaw(await model.generate(request));
  } catch (error) {
    outcome.error = describeError(error);
  }
  if (wire.unexpected()) throw new Error(`${route.name}: the adapter sent more requests than the scenario expects.`);
  if (scenario.record === "outcome") return normalize({ requestCount: wire.requests.length, ...outcome });
  if (scenario.record === "requests" && !outcome.error) return normalize(wire.requests);
  return normalize({ requests: wire.requests, ...outcome });
};

const capture = async (route: Route, spec: Capture): Promise<ModelMessage[]> => {
  const { wire, model, request } = prepare(route, spec);
  const options = { ...request, model, tools: request.tools ?? tools, maxSteps: 3 } as any;
  const outcome = spec.mode === "stream" ? await streamText(options).collect() : await generateText(options);
  if (wire.unexpected() || wire.requests.length !== spec.replies.length) throw new Error(`${route.name}: incomplete history capture.`);
  return normalize(outcome.messages);
};

const isLeaf = (value: unknown) => value === null || typeof value !== "object";
const isShallow = (value: object) => Object.values(value).every(entry => isLeaf(entry) || Object.values(entry).every(isLeaf));

/** Pretty JSON that keeps short or shallow values on one line. */
const format = (value: unknown, indent = ""): string => {
  const flat = JSON.stringify(value);
  if (value === null || typeof value !== "object") return flat;
  if (flat.length + indent.length <= 240 || (isShallow(value) && flat.length <= 600)) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) return `[\n${value.map(entry => inner + format(entry, inner)).join(",\n")}\n${indent}]`;
  return `{\n${Object.entries(value).map(([key, entry]) => `${inner}${JSON.stringify(key)}: ${format(entry, inner)}`).join(",\n")}\n${indent}}`;
};

const file = (directory: string, name: string) => path.join(import.meta.dirname, directory, `${name}.json`);
const read = (target: string): Record<string, any> => existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {};
const write = (target: string, value: unknown) => {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${format(value)}\n`);
};

const updating = process.env.ZHIVEX_UPDATE_CHARACTERIZATION === "1" && !process.env.CI;

export const characterize = (routes: Route[]) => {
  beforeAll(() => {
    vi.stubGlobal("fetch", () => { throw new Error("Characterization tests must not use the network."); });
    // Scenarios that omit these would otherwise read them from the shell.
    vi.stubEnv("AZURE_OPENAI_API_KEY", undefined);
    vi.stubEnv("AZURE_OPENAI_API_VERSION", undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  for (const route of routes) {
    describe(`transport characterization ${route.name}`, () => {
      const expectedFile = file("fixtures", route.name);
      const historyFile = file("history", route.name);
      const expected = read(expectedFile);
      const histories = read(historyFile);
      const recorded: Record<string, unknown> = {};
      const names: string[] = [];

      const check = (name: string, scenario: () => Scenario) => {
        names.push(name);
        it(name, async () => {
          const actual = await observe(route, scenario());
          recorded[name] = actual;
          if (updating) return;
          expect(expected[name], `No recording for "${name}". See the update command in harness.ts.`).toBeDefined();
          expect(actual).toEqual(expected[name]);
        });
      };

      for (const [name, scenario] of Object.entries(route.scenarios)) check(name, () => scenario);

      for (const [name, spec] of Object.entries(route.captures)) {
        it(`has persisted history for ${name}`, async () => {
          if (!histories[name] && updating) {
            histories[name] = await capture(route, spec);
            write(historyFile, histories);
          }
          expect(histories[name]?.some((entry: ModelMessage) => entry.role === "tool")).toBe(true);
        });
        // Scenario names must be known before a missing history is captured.
        for (const variant of Object.keys(route.replay([], spec))) {
          check(`replays persisted ${name} (${variant})`, () => route.replay(structuredClone(histories[name]), spec)[variant]!);
        }
      }

      it("has no stale recordings", () => {
        if (!updating) expect(Object.keys(expected).sort()).toEqual([...names].sort());
      });

      afterAll(() => {
        if (updating && names.every(name => name in recorded)) {
          write(expectedFile, Object.fromEntries(names.map(name => [name, recorded[name]])));
        }
      });
    });
  }
};
