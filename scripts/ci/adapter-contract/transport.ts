import { createRequire } from "node:module";
import { Readable } from "node:stream";
import type { LanguageModel } from "../../../packages/core/src/index.js";
import { createAnthropic } from "../../../packages/anthropic/src/index.js";
import { createAzureOpenAI } from "../../../packages/azure-openai/src/index.js";
import { createBedrock } from "../../../packages/bedrock/src/index.js";
import { createDeepSeek } from "../../../packages/deepseek/src/index.js";
import { createGemini } from "../../../packages/gemini/src/index.js";
import { createKimi } from "../../../packages/kimi/src/index.js";
import { createMeta } from "../../../packages/meta/src/index.js";
import { createMiniMax } from "../../../packages/minimax/src/index.js";
import { createOllama } from "../../../packages/ollama/src/index.js";
import { createOpenAI } from "../../../packages/openai/src/index.js";
import { createOpenRouter } from "../../../packages/openrouter/src/index.js";
import { createQwen } from "../../../packages/qwen/src/index.js";
import { createVertex } from "../../../packages/vertex/src/index.js";
import { createXAI } from "../../../packages/xai/src/index.js";
import { createZAI } from "../../../packages/zai/src/index.js";
import { contractRoutes, type ContractRouteName } from "./manifest.js";
import { encodeError, encodeTurn, isStreamRequest, type Turn, type WireResponse } from "./protocols.js";

export type Reply =
  | Turn
  | { kind: "error"; status: number; headers?: Record<string, string> }
  /** Never answers until the request is aborted. */
  | { kind: "hang" }
  /** Sends the opening of a stream and then stays open until aborted. */
  | { kind: "stall"; turn: Turn };

export interface RecordedRequest {
  url: string;
  raw: string;
  body: Record<string, any>;
  stream: boolean;
  at: number;
  aborted: boolean;
}

const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException("Aborted", "AbortError");

export function createTransport(replies: Reply[]) {
  const queue = [...replies];
  const requests: RecordedRequest[] = [];
  let notify = () => {};
  const received = new Promise<void>(resolve => { notify = resolve; });

  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const raw = String(init?.body ?? "{}");
    const body = JSON.parse(raw);
    const request: RecordedRequest = { url, raw, body, stream: isStreamRequest(url, body), at: performance.now(), aborted: false };
    requests.push(request);
    const signal = init?.signal ?? undefined;
    signal?.addEventListener("abort", () => { request.aborted = true; }, { once: true });
    notify();
    if (signal?.aborted) {
      request.aborted = true;
      throw abortReason(signal);
    }
    const reply = queue.shift();
    if (!reply) throw new Error("Unexpected request to the simulated transport.");
    if (reply.kind === "hang") {
      return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(abortReason(signal)), { once: true }));
    }
    const wire: WireResponse = reply.kind === "error"
      ? encodeError(url, reply.status, reply.headers)
      : encodeTurn(url, request.stream, reply.kind === "stall" ? reply.turn : reply);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of reply.kind === "stall" ? wire.frames.slice(0, Math.min(3, wire.frames.length - 1)) : wire.frames) controller.enqueue(frame);
        if (reply.kind !== "stall") controller.close();
        else signal?.addEventListener("abort", () => controller.error(abortReason(signal)), { once: true });
      },
      cancel() { request.aborted = true; }
    });
    return new Response(stream, { status: wire.status, headers: wire.headers });
  }) as typeof globalThis.fetch;

  return { fetch, requests, received };
}

type Fetch = typeof globalThis.fetch;
const keyed = (fetch: Fetch) => ({ apiKey: "synthetic", fetch });

const bedrockConverse = (fetch: Fetch, extra: object) => {
  // The AWS SDK is a dependency of the Bedrock package only.
  const require = createRequire(new URL("../../../packages/bedrock/package.json", import.meta.url));
  const { BedrockRuntimeClient } = require("@aws-sdk/client-bedrock-runtime");
  const client = new BedrockRuntimeClient({
    region: "us-east-1",
    credentials: { accessKeyId: "synthetic", secretAccessKey: "synthetic" },
    maxAttempts: 1,
    requestHandler: {
      async handle(request: { hostname: string; path: string; body?: unknown }, options?: { abortSignal?: AbortSignal }) {
        try {
          const response = await fetch(`https://${request.hostname}${request.path}`, {
            method: "POST", body: String(request.body), signal: options?.abortSignal
          });
          return { response: {
            statusCode: response.status,
            headers: Object.fromEntries(response.headers),
            body: Readable.fromWeb(response.body as any)
          } };
        } catch (error) {
          if (options?.abortSignal?.aborted) throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
          throw error;
        }
      }
    }
  });
  return createBedrock({ client, ...extra });
};

const factories: Record<ContractRouteName, (fetch: Fetch, extra: object) => (modelId: string) => LanguageModel> = {
  openai: (f, extra) => createOpenAI({ ...keyed(f), ...extra }),
  xai: (f, extra) => createXAI({ ...keyed(f), ...extra }),
  meta: (f, extra) => createMeta({ ...keyed(f), ...extra }),
  "azure-openai": (f, extra) => createAzureOpenAI({ ...keyed(f), endpoint: "https://example.openai.azure.com", ...extra }),
  anthropic: (f, extra) => createAnthropic({ ...keyed(f), ...extra }),
  gemini: (f, extra) => createGemini({ ...keyed(f), ...extra }),
  openrouter: (f, extra) => createOpenRouter({ ...keyed(f), ...extra }),
  deepseek: (f, extra) => createDeepSeek({ ...keyed(f), ...extra }),
  minimax: (f, extra) => createMiniMax({ ...keyed(f), ...extra }),
  zai: (f, extra) => createZAI({ ...keyed(f), ...extra }),
  qwen: (f, extra) => createQwen({ ...keyed(f), ...extra }),
  kimi: (f, extra) => createKimi({ ...keyed(f), ...extra }),
  "bedrock-converse": bedrockConverse,
  "bedrock-openai": (f, extra) => createBedrock({ ...keyed(f), runtime: "openai", baseURL: "https://bedrock-mantle.us-east-1.amazonaws.com/openai/v1", ...extra }),
  ollama: (f, extra) => createOllama({ fetch: f, ...extra }),
  vertex: (f, extra) => createVertex({ projectId: "contract", accessToken: "synthetic", location: "global", fetch: f, ...extra })
};

export const createContractAdapter = (name: ContractRouteName, fetch: Fetch, extra: object = {}) => factories[name](fetch, extra);

export const createContractModel = (name: ContractRouteName, fetch: Fetch): LanguageModel =>
  createContractAdapter(name, fetch)(contractRoutes[name].modelId);
