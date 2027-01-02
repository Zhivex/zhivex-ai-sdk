// Bounded scenarios for the Azure OpenAI Responses route. The CLI entrypoint is
// azure-responses-live-smoke.ts; this module accepts a fetch so CI can check it offline.
import { z } from "zod";
import {
  createTextMessage, generateText, streamText, tool,
  type GenerateResult, type ModelGenerateInput, type ModelMessage, type StreamEvent, type ToolCall
} from "../../packages/core/src/index.js";
import {
  azureOpenAIApplyPatchTool, azureOpenAIShellTool, createAzureOpenAI, type AzureOpenAILanguageModelOptions
} from "../../packages/azure-openai/src/index.js";
import { isAzureReasoningChatModel, supportsAzureOpenAIHostedHarnessTools } from "../../packages/azure-openai/src/capabilities.js";

export const AZURE_SMOKE_LIMITS = { maxTokens: 2048, maxRetries: 0, timeoutMs: 60_000 };
const MAX_REQUESTS = 20;

export interface AzureSmokeRecord {
  model: string;
  scenario: string;
  ok: boolean;
  requests: number;
  totalTokens?: number;
  error?: string;
  check?: string;
  status?: number;
  diagnosticCode?: string;
  code?: string;
  param?: string;
}

class CheckFailed extends Error {}
const check = (condition: unknown, name: string): void => {
  if (!condition) throw new CheckFailed(name);
};

/** Only short identifiers from the provider error; its message can echo request content. */
const identifier = (value: unknown) => typeof value === "string" && /^[\w.[\]-]{1,80}$/.test(value) ? value : undefined;
const describe = (error: any): Partial<AzureSmokeRecord> => {
  let detail: any;
  try {
    const body = error?.responseBody;
    detail = (typeof body === "string" ? JSON.parse(body) : body)?.error;
  } catch { /* not JSON */ }
  return {
    error: error instanceof CheckFailed ? "CheckFailed" : identifier(error?.name) ?? "Error",
    check: error instanceof CheckFailed ? error.message : undefined,
    status: typeof error?.status === "number" ? error.status : undefined,
    diagnosticCode: identifier(error?.diagnosticCode),
    code: identifier(detail?.code),
    param: identifier(detail?.param)
  };
};

const calls = (messages: ModelMessage[]): ToolCall[] =>
  messages.flatMap((message) => message.parts.flatMap((part) => part.type === "tool-call" ? [part.toolCall] : []));
const results = (list: ToolCall[], output: (call: ToolCall) => any): ModelMessage => ({
  role: "tool",
  parts: list.map((call) => ({
    type: "tool-result",
    toolResult: {
      toolCallId: call.id, toolName: call.name, output: output(call), isError: false,
      ...(call.providerMetadata ? { providerMetadata: call.providerMetadata } : {})
    }
  }))
});
const user = (text: string) => createTextMessage("user", text);

export const azureSmokeConfig = (env: Record<string, string | undefined>) => {
  const apiKey = env.AZURE_OPENAI_API_KEY || undefined;
  const token = env.AZURE_OPENAI_AUTH_TOKEN || undefined;
  const endpoint = env.AZURE_OPENAI_ENDPOINT || undefined;
  if (!endpoint || (!apiKey && !token)) {
    throw new Error("Set AZURE_OPENAI_ENDPOINT and either AZURE_OPENAI_API_KEY or AZURE_OPENAI_AUTH_TOKEN.");
  }
  if (apiKey && token) throw new Error("Set only one of AZURE_OPENAI_API_KEY and AZURE_OPENAI_AUTH_TOKEN.");
  const deployment = env.AZURE_OPENAI_INTEGRATION_MODEL || "gpt-5.4-nano";
  return {
    auth: token ? { tokenProvider: () => token } : { apiKey },
    endpoint,
    deployment,
    baseModel: env.AZURE_OPENAI_INTEGRATION_BASE_MODEL || deployment
  };
};

export const runAzureResponsesSmoke = async (
  config: ReturnType<typeof azureSmokeConfig>,
  options: { harness?: boolean; fetch?: typeof globalThis.fetch; log?: (record: AzureSmokeRecord) => void } = {}
): Promise<AzureSmokeRecord[]> => {
  const { deployment, baseModel } = config;
  if (options.harness && !supportsAzureOpenAIHostedHarnessTools(baseModel)) {
    throw new Error("--harness needs a deployment whose base model supports the shell and apply_patch tools.");
  }
  const send = options.fetch ?? globalThis.fetch;
  let sent: Array<Record<string, any>> = [];
  let total = 0;
  const fetcher = ((input: any, init?: RequestInit) => {
    if (++total > MAX_REQUESTS) throw new CheckFailed("request-budget");
    check(String(input).endsWith("/openai/v1/responses"), "responses-endpoint");
    sent.push(JSON.parse(String(init?.body)));
    return send(input, init);
  }) as typeof globalThis.fetch;
  const model = createAzureOpenAI({
    ...config.auth, endpoint: config.endpoint, maxRetries: 0, fetch: fetcher,
    deployments: { [deployment]: { model: baseModel } }
  })(deployment);

  const reasoning = isAzureReasoningChatModel(baseModel);
  const base = { ...AZURE_SMOKE_LIMITS, ...(reasoning ? { reasoning: { effort: "low" as const } } : {}) };
  const stored: AzureOpenAILanguageModelOptions = { apiMode: "responses" };
  const stateless: AzureOpenAILanguageModelOptions = { apiMode: "responses", store: false };
  let tokens = 0;
  const count = <T extends { usage?: { totalTokens?: number } }>(result: T) => {
    tokens += result.usage?.totalTokens ?? 0;
    return result;
  };
  const generate = async (input: ModelGenerateInput<AzureOpenAILanguageModelOptions>): Promise<GenerateResult & { text: string }> => {
    const result = count(await model.generate({ ...base, providerOptions: stored, ...input }));
    return { ...result, text: result.text ?? "" };
  };
  const stream = async (input: ModelGenerateInput<AzureOpenAILanguageModelOptions>) => {
    let text = "";
    let finish: Extract<StreamEvent, { type: "finish" }> | undefined;
    for await (const event of await model.stream!({ ...base, providerOptions: stored, ...input })) {
      if (event.type === "text-delta") text += event.textDelta;
      if (event.type === "finish") finish = count(event);
    }
    check(finish, "finish-event");
    return { text, finish: finish! };
  };
  const answered = (result: { text: string; finishReason?: string }) => {
    check(result.finishReason === "stop", "finish-stop");
    check(result.text.trim().length > 0, "text");
  };

  const tools = {
    lookup_code: tool({
      name: "lookup_code", description: "Returns the verification code for a city.",
      schema: z.object({ city: z.string() }), execute: () => ({ code: "7391" })
    })
  };
  const toolPrompt = "Call lookup_code once for Madrid, then reply with only the code it returns.";
  const expectContinuation = (mode: "stored" | "stateless") => {
    check(sent.length === 2, "two-requests");
    const next = sent[1]!;
    const types = (next.input ?? []).map((item: any) => item.type);
    check(types.includes("function_call_output"), "tool-output-sent");
    if (mode === "stored") check(typeof next.previous_response_id === "string", "previous-response-id");
    else check(next.previous_response_id === undefined && types.includes("function_call"), "replayed-output");
  };
  const toolLoop = async (mode: "stored" | "stateless", transport: "generate" | "stream") => {
    const input = {
      ...base, model, prompt: toolPrompt, tools, maxSteps: 2,
      providerOptions: mode === "stored" ? stored : stateless,
      onBeforeModelStep: ({ request, step }: { request: ModelGenerateInput; step: number }) => {
        request.toolChoice = step === 1 ? { type: "tool", toolName: "lookup_code" } : "none";
      }
    };
    const result = count(transport === "stream" ? await streamText(input).collect() : await generateText(input));
    expectContinuation(mode);
    answered(result);
    check(result.text.includes("7391"), "tool-result-used");
  };

  const scenarios: Record<string, () => Promise<void>> = {
    "stored-continuation": async () => {
      const first = [user("Remember the code 4821. Reply with only OK.")];
      const result = await generate({ messages: first });
      answered(result);
      const next = await stream({ messages: [...first, ...result.messages!, user("What was the code? Reply with only the number.")] });
      check(typeof sent[1]?.previous_response_id === "string", "previous-response-id");
      answered({ text: next.text, finishReason: next.finish.finishReason });
      check(next.text.includes("4821"), "context-kept");
    },
    "stateless-continuation": async () => {
      const first = [user("Remember the code 4821. Reply with only OK.")];
      const result = await generate({ messages: first, providerOptions: stateless });
      answered(result);
      const next = await generate({
        messages: [...first, ...result.messages!, user("What was the code? Reply with only the number.")],
        providerOptions: stateless
      });
      check(sent[1]?.previous_response_id === undefined && sent[1]?.input.some((item: any) => item.type === "message"), "replayed-output");
      answered(next);
      check(next.text.includes("4821"), "context-kept");
    },
    "tool-loop-stored-generate": () => toolLoop("stored", "generate"),
    "tool-loop-stored-stream": () => toolLoop("stored", "stream"),
    "tool-loop-stateless-generate": () => toolLoop("stateless", "generate"),
    "tool-loop-stateless-stream": () => toolLoop("stateless", "stream"),
    "rebuilt-history": async () => {
      const call: ToolCall = { id: "call_smoke_1", name: "lookup_code", input: { city: "Madrid" } };
      const result = await generate({
        tools, toolChoice: "none", providerOptions: stateless,
        messages: [
          user(toolPrompt),
          { role: "assistant", parts: [{ type: "text", text: "I will look it up." }, { type: "tool-call", toolCall: call }] },
          results([call], () => ({ code: "7391" }))
        ]
      });
      answered(result);
      check(result.text.includes("7391"), "context-kept");
    },
    "structured-output": async () => {
      const schema = z.object({ sum: z.number() });
      const result = await generate({
        messages: [user("What is 2 + 3?")], providerOptions: stateless,
        structuredOutput: { schema, mode: "native", name: "sum" }
      });
      answered(result);
      check(schema.parse(JSON.parse(result.text)).sum === 5, "schema-value");
    },
    "raw-options": async () => {
      answered(await generate({
        messages: [user("Reply with only OK.")], tools,
        providerOptions: { ...stateless, tool_choice: "none", ...(/^gpt-[56]/.test(baseModel.toLowerCase()) ? { text: { verbosity: "low" } } : {}) },
        ...(reasoning ? {} : { topP: 0.9 })
      }));
      check(sent[0]?.tool_choice === "none", "raw-tool-choice");
    },
    "incomplete-length": async () => {
      const result = await generate({
        messages: [user("Write a 500 word story about a lighthouse.")], maxTokens: 16, providerOptions: stateless
      });
      check(result.finishReason === "length", "finish-length");
    }
  };

  if (options.harness) {
    // Executors return canned output; nothing runs on this machine.
    const shell = azureOpenAIShellTool({ execute: () => ({ stdout: "notes.txt\n", stderr: "", outcome: { type: "exit", exitCode: 0 } }) });
    const patch = azureOpenAIApplyPatchTool({ applyOperation: () => ({ status: "completed", output: "Created notes.txt" }) });
    const harnessLoop = (definition: typeof shell | typeof patch, prompt: string, type: string) => async () => {
      const harness = { [definition.name]: definition };
      const first = [user(prompt)];
      const result = await generate({ messages: first, tools: harness });
      const requested = calls(result.messages!);
      check(requested.length > 0, "harness-call");
      const outputs = new Map<string, unknown>();
      for (const call of requested) outputs.set(call.id, await (definition.execute as any)(definition.schema.parse(call.input)));
      const next = await generate({
        messages: [...first, ...result.messages!, results(requested, (call) => outputs.get(call.id))],
        tools: harness
      });
      check(sent[1]?.input.every((item: any) => item.type === type), "harness-output-sent");
      // The model may ask for another call; accepting the output item is what this checks.
      check(next.finishReason === "stop" || next.finishReason === "tool-calls", "finish-accepted");
    };
    scenarios["shell-tool"] = harnessLoop(shell, "Use the shell tool once to run ls in the current directory, then tell me what it printed.", "shell_call_output");
    scenarios["apply-patch-tool"] = harnessLoop(patch, "Use the apply_patch tool once to create notes.txt containing hello, then confirm.", "apply_patch_call_output");
  }

  const records: AzureSmokeRecord[] = [];
  for (const [scenario, run] of Object.entries(scenarios)) {
    sent = [];
    tokens = 0;
    let outcome: Partial<AzureSmokeRecord> & { ok: boolean } = { ok: true };
    try { await run(); } catch (error) { outcome = { ok: false, ...describe(error) }; }
    const record = { model: baseModel, scenario, requests: sent.length, totalTokens: tokens, ...outcome };
    records.push(record);
    options.log?.(record);
  }
  return records;
};
