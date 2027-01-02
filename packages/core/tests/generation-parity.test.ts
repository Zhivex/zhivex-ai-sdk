import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  createMockLanguageModel,
  createRedactionPolicy,
  generateText,
  Output,
  stepCountIs,
  streamText,
  tool
} from "../src/index.js";
import type {
  ContentPart,
  GenerateResult,
  GenerateTextOptions,
  GenerateTextOutput,
  LanguageModel,
  ModelGenerateInput,
  ModelMessage,
  StreamEvent,
  ToolCall
} from "../src/types.js";

type Mode = "generate" | "stream";
type Options = Omit<GenerateTextOptions, "model">;
const modes: Mode[] = ["generate", "stream"];
const usage = { inputTokens: 3, outputTokens: 2, totalTokens: 5 };
const secret = "Bearer abcdefghijklmnop";

const text = (value: string, providerMetadata?: Record<string, string>): ContentPart =>
  ({ type: "text", text: value, ...(providerMetadata ? { providerMetadata } : {}) });
const call = (id = "call-1", input: ToolCall["input"] = { q: "x" }, name = "lookup"): ContentPart =>
  ({ type: "tool-call", toolCall: { id, name, input } });
const thinking = (signature = "sig"): ContentPart =>
  ({ type: "provider-data", provider: "mock", data: { type: "thinking", signature } });

const toEvents = (part: ContentPart): StreamEvent[] => {
  if (part.type === "tool-call") return [{ type: "tool-call", toolCall: part.toolCall }];
  if (part.type === "provider-data") return [{ ...part }];
  if (part.type !== "text") throw new Error(`Unsupported fixture part ${part.type}`);
  if (part.providerMetadata) return [{ type: "text-delta", textDelta: part.text, providerMetadata: part.providerMetadata }];
  // Split plain text so the stream has to reassemble it.
  const middle = Math.ceil(part.text.length / 2);
  return [part.text.slice(0, middle), part.text.slice(middle)]
    .filter(Boolean)
    .map((textDelta) => ({ type: "text-delta", textDelta }));
};

/** One script served identically through generate() and stream(). The model ignores abortSignal. */
const scriptedModel = (
  script: Array<ContentPart[] | Error>,
  capabilities: Partial<LanguageModel["capabilities"]> = { preserveStreamPartOrder: true }
) => {
  const requests: ModelGenerateInput[] = [];
  const next = (input: ModelGenerateInput): GenerateResult & { parts: ContentPart[] } => {
    const parts = script[requests.length];
    requests.push(input);
    if (!parts) throw new Error("Script exhausted.");
    if (parts instanceof Error) throw parts;
    const hasCalls = parts.some((part) => part.type === "tool-call");
    return {
      parts,
      text: parts.map((part) => part.type === "text" ? part.text : "").join(""),
      messages: [{ role: "assistant", parts: structuredClone(parts) }],
      finishReason: hasCalls ? "tool-calls" : "stop",
      providerFinishReason: hasCalls ? "tool_use" : "end_turn",
      usage
    };
  };
  const model: LanguageModel = {
    ...createMockLanguageModel({ capabilities }),
    async generate(input) {
      const { parts: _parts, ...result } = next(input);
      return result;
    },
    async stream(input) {
      const { parts, finishReason, providerFinishReason } = next(input);
      return (async function* () {
        for (const part of structuredClone(parts)) yield* toEvents(part);
        yield { type: "finish", finishReason, providerFinishReason, usage } satisfies StreamEvent;
      })();
    }
  };
  return { model, requests };
};

const run = (mode: Mode, model: LanguageModel, options: Options): Promise<GenerateTextOutput> => {
  const input = { ...options, model } as GenerateTextOptions;
  return mode === "generate" ? generateText(input) : streamText(input).collect();
};

const summarizeRequest = ({ abortSignal: _signal, tools, ...request }: ModelGenerateInput) =>
  ({ ...request, tools: tools && Object.keys(tools) });

const summarize = (output: GenerateTextOutput) => ({
  ...output,
  steps: output.steps.map(({ request, response: { images: _images, ...response } }) => ({
    request: summarizeRequest(request),
    response
  }))
});

const lookupTool = (execute: (input: { q: string }) => unknown = ({ q }) => ({ found: q }), extra = {}) => ({
  lookup: tool({ name: "lookup", schema: z.object({ q: z.string() }), execute: execute as any, ...extra })
});

type Scenario = (mode: Mode) => { script: Array<ContentPart[] | Error>; options: Options; trace?: unknown[] };

/** Runs the same scenario in both modes and requires identical observable results. */
const expectParity = async (scenario: Scenario) => {
  const outcomes = [];
  for (const mode of modes) {
    const { script, options, trace = [] } = scenario(mode);
    const { model, requests } = scriptedModel(script);
    const output = await run(mode, model, options);
    outcomes.push({ output: summarize(output), requests: requests.map(summarizeRequest), trace });
  }
  expect(outcomes[1]).toEqual(outcomes[0]);
  return outcomes[0]!;
};

const expectSameFailure = async (scenario: Scenario) => {
  const outcomes = [];
  for (const mode of modes) {
    const { script, options, trace = [] } = scenario(mode);
    const { model, requests } = scriptedModel(script);
    const error = await run(mode, model, options).then(() => undefined, (cause: Error) => cause);
    expect(error, `${mode} should reject`).toBeDefined();
    outcomes.push({ name: error!.name, message: error!.message, calls: requests.length, trace });
  }
  expect(outcomes[1]).toEqual(outcomes[0]);
  return outcomes[0]!;
};

describe("generateText and streamText parity", () => {
  it("returns the same text, usage, and request options", async () => {
    const { output } = await expectParity(() => ({
      script: [[text("Hello there")]],
      options: { system: "Be brief", prompt: "Hi", temperature: 0.2, maxTokens: 50, maxRetries: 1, timeoutMs: 1000 }
    }));
    expect(output).toMatchObject({ text: "Hello there", finishReason: "stop", providerFinishReason: "end_turn", usage });
  });

  it("runs the same multi-step tool loop and hook sequence", async () => {
    const { output, trace } = await expectParity(() => {
      const trace: unknown[] = [];
      return {
        trace,
        script: [[text("Looking. "), call("a"), call("b", { q: "y" })], [text("Done.")]],
        options: {
          prompt: "Find", maxSteps: 3, stepOffset: 2, toolsContext: { tenant: "t1" },
          tools: lookupTool((input, context?: { context?: unknown; step?: number }) => {
            trace.push(["execute", input.q, context?.context, context?.step]);
            return { found: input.q };
          }),
          prepareModelMessages: ({ step }) => { trace.push(["prepare", step]); return undefined; },
          onBeforeModelStep: ({ step }) => { trace.push(["before", step]); },
          onModelStep: ({ step, toolCalls }) => { trace.push(["model", step, toolCalls.length]); },
          onBeforeToolExecution: ({ step }) => { trace.push(["tools", step]); },
          onToolExecutionComplete: ({ step, toolResults }) => { trace.push(["done", step, toolResults.length]); }
        }
      };
    });
    expect(output.text).toBe("Looking. Done.");
    expect(output.usage).toEqual({ inputTokens: 6, outputTokens: 4, totalTokens: 10 });
    expect(trace).toContainEqual(["execute", "x", { tenant: "t1" }, 3]);
  });

  it("honors maxSteps, stopWhen, and prepareStep", async () => {
    const script = [[call("a")], [call("b")], [call("c")], [text("end")]];
    const capped = await expectParity(() => ({ script, options: { prompt: "Go", maxSteps: 2, tools: lookupTool() } }));
    expect(capped.output.steps).toHaveLength(2);
    expect(capped.output.finishReason).toBe("tool-calls");

    const stopped = await expectParity(() => ({
      script,
      options: {
        prompt: "Go", stopWhen: stepCountIs(3), tools: lookupTool(),
        prepareStep: ({ stepNumber }) => stepNumber === 1 ? { system: "Override", toolChoice: "auto" } : undefined
      }
    }));
    expect(stopped.output.steps).toHaveLength(3);
    expect(stopped.requests[1]).toMatchObject({ toolChoice: "auto" });
  });

  it("reports tool failures, denials, and recoverable validation errors", async () => {
    const { output } = await expectParity(() => ({
      script: [[call("a"), call("b", { q: "deny" }), call("c", { q: 1 }), call("d", {}, "missing")], [text("ok")]],
      options: {
        prompt: "Go", maxSteps: 2,
        tools: lookupTool(() => { throw new Error("boom"); }),
        toolExecution: { validationErrorMode: "tool-result", unknownToolMode: "tool-result" },
        toolApprovalPolicy: ({ toolCall }) => toolCall.id !== "b"
      }
    }));
    expect(output.toolResults.map((result) => result.isError)).toEqual([true, true, true, true]);
  });

  it("interrupts for approval and resumes the approved call", async () => {
    const tools = lookupTool(undefined, { requiresApproval: true, approvalMode: "interrupt" });
    const { output } = await expectParity(() => ({
      script: [[call("a")]], options: { prompt: "Go", maxSteps: 2, tools }
    }));
    const approval = output.approvalRequests![0]! as any;
    const resumed = await expectParity(() => ({
      script: [[text("approved")]],
      options: {
        messages: output.messages, stepOffset: 1, tools,
        toolApprovalResolutions: [{
          kind: "local-tool", provider: "zhivex", requestId: approval.id, approve: true,
          toolCallId: approval.toolCallId, inputDigest: approval.inputDigest,
          toolVersion: approval.toolVersion, step: approval.step
        }]
      }
    }));
    expect(resumed.output.toolResults[0]).toMatchObject({ toolCallId: "a", isError: false });
  });

  it("parses structured output from the final step", async () => {
    const spec = Output.object({ schema: z.object({ ok: z.boolean() }) });
    const { output } = await expectParity(() => ({
      script: [[text("thinking"), call()], [text('{"ok":true}')]],
      options: { prompt: "Go", maxSteps: 2, tools: lookupTool(), output: spec }
    }));
    expect(output.output).toEqual({ ok: true });
  });

  it.each<[string, Array<ContentPart[] | Error>, Options]>([
    ["provider failure", [[call()], new Error("provider down")], {}],
    ["unregistered tool", [[call("a", {}, "missing")]], {}],
    ["duplicate call ids", [[call("a"), call("a")]], {}],
    ["invalid tool input", [[call("a", { q: 1 })]], {}],
    ["stopOnError", [[call()]], { tools: lookupTool(() => { throw new Error("boom"); }), toolExecution: { stopOnError: true } }]
  ])("fails the same way on %s", async (_name, script, extra) => {
    await expectSameFailure(() => ({ script, options: { prompt: "Go", maxSteps: 3, tools: lookupTool(), ...extra } }));
  });
});

describe("cancellation parity", () => {
  const script = [[call("a")], [call("b")], [text("end")]];
  const reason = new Error("caller cancelled");

  const cancellable = (build: (abort: () => void, trace: unknown[]) => Options, steps = script): Scenario => () => {
    const controller = new AbortController();
    const trace: unknown[] = [];
    return {
      script: steps, trace,
      options: { prompt: "Go", maxSteps: 3, tools: lookupTool(), abortSignal: controller.signal, ...build(() => controller.abort(reason), trace) }
    };
  };

  it("stops before the next step and still checkpoints completed tool results", async () => {
    const outcome = await expectSameFailure(cancellable((abort, trace) => ({
      tools: lookupTool(() => { abort(); return "done"; }),
      prepareModelMessages: ({ step }) => { trace.push(["prepare", step]); return undefined; },
      onToolExecutionComplete: ({ toolResults }) => { trace.push(["done", toolResults[0]?.output]); }
    })));
    expect(outcome).toEqual({ name: "Error", message: "caller cancelled", calls: 1, trace: [["prepare", 1], ["done", "done"]] });
  });

  it.each(["onToolExecutionComplete", "stopWhen", "prepareModelMessages", "prepareStep", "onBeforeModelStep"] as const)(
    "stops when %s cancels between steps",
    async (hook) => {
      const outcome = await expectSameFailure(cancellable((abort) => {
        const later = ({ step }: { step: number }) => { if (step === 2) abort(); return undefined; };
        if (hook === "onToolExecutionComplete") return { onToolExecutionComplete: abort };
        if (hook === "stopWhen") return { stopWhen: () => { abort(); return false; } };
        return { [hook]: later };
      }));
      expect(outcome).toMatchObject({ message: "caller cancelled", calls: 1 });
    }
  );

  it("stops after recovered tool calls when cancelled", async () => {
    const messages: ModelMessage[] = [{ role: "user", parts: [text("Go")] }, { role: "assistant", parts: [call("a")] }];
    const outcome = await expectSameFailure(cancellable((abort) => ({
      prompt: undefined, messages, tools: lookupTool(() => { abort(); return "done"; })
    })));
    expect(outcome).toMatchObject({ message: "caller cancelled", calls: 0 });
  });

  it("keeps the result when cancellation arrives after the last allowed step", async () => {
    const { output } = await expectParity(cancellable((abort) => ({
      maxSteps: 1, tools: lookupTool(() => { abort(); return "done"; })
    })));
    expect(output.toolResults).toHaveLength(1);
  });

  it("rejects with an AbortError for a default abort", async () => {
    const outcome = await expectSameFailure(() => {
      const controller = new AbortController();
      return {
        script,
        options: { prompt: "Go", maxSteps: 3, abortSignal: controller.signal, tools: lookupTool(() => { controller.abort(); return "done"; }) }
      };
    });
    expect(outcome).toMatchObject({ name: "AbortError", calls: 1 });
  });

  it("still checkpoints a completed generateText response that arrives after cancellation", async () => {
    const controller = new AbortController();
    const { model } = scriptedModel(script);
    const generate = model.generate;
    model.generate = async (input) => { controller.abort(reason); return generate(input); };
    const onModelStep = vi.fn();
    const execute = vi.fn(() => "done");
    await expect(generateText({
      model, prompt: "Go", maxSteps: 3, tools: lookupTool(execute), abortSignal: controller.signal, onModelStep
    })).rejects.toBe(reason);
    expect(onModelStep).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("redaction parity", () => {
  const signed = { signature: "text-sig" };
  const bounded = {
    ...createRedactionPolicy(),
    rules: [{ pattern: /SECRET/g }],
    redactText: (value: string) => value.replace(/SECRET/g, "[X]")
  };

  it("keeps interleaved order and text metadata when nothing was redacted", async () => {
    const first = [thinking("one"), text("Before. "), thinking("two"), text("Signed", signed), text(" after"), call()];
    const second = [thinking("three"), text("Done", signed)];
    const { output, requests } = await expectParity(() => ({
      script: [first, second], options: { prompt: "Go", maxSteps: 2, tools: lookupTool(), redaction: {} }
    }));
    expect(output.steps.map((step) => step.response.messages?.[0]?.parts)).toEqual([first, second]);
    expect(requests[1]?.messages[1]?.parts).toEqual(first);
  });

  it("keeps text metadata for bounded policies and the default text-first layout", async () => {
    const parts = [text("plain "), text("signed", signed), thinking()];
    for (const capabilities of [{}, { preserveStreamPartOrder: true }]) {
      const { model } = scriptedModel([parts], capabilities);
      const output = await run("stream", model, { prompt: "Go", redaction: bounded });
      expect(output.messages.at(-1)?.parts).toEqual(parts);
    }
  });

  it("keeps signed parts that carry no text", async () => {
    const parts = [text("", signed)];
    const { model } = scriptedModel([parts]);
    const output = await run("stream", model, { prompt: "Go", redaction: {} });
    expect(output.messages.at(-1)?.parts).toEqual(parts);
  });

  it("decides per step and ignores redaction limited to tool channels", async () => {
    const first = [thinking(), text("clean"), call("a", { q: secret })];
    const third = [thinking("three"), text("end")];
    const { model } = scriptedModel([first, [thinking("two"), text(`token ${secret}`, signed), call("b")], third]);
    const output = await run("stream", model, {
      prompt: "Go", maxSteps: 3, tools: lookupTool(), redaction: {}
    });
    expect(output.steps[0]?.response.messages?.[0]?.parts).toEqual([thinking(), text("clean"), call("a", { q: "[REDACTED]" })]);
    expect(output.steps[1]?.response.messages?.[0]?.parts).toEqual([text("token [REDACTED]"), thinking("two"), call("b")]);
    expect(output.steps[2]?.response.messages?.[0]?.parts).toEqual(third);
  });

  it("redacts prompts, tool inputs, tool results, and output alike", async () => {
    const { output, trace } = await expectParity(() => {
      const trace: unknown[] = [];
      return {
        trace,
        script: [[text(`using ${secret}`), call("a", { q: secret })], [text(`done ${secret}`)]],
        options: {
          prompt: `auth ${secret}`, maxSteps: 2, redaction: {},
          tools: lookupTool(({ q }) => { trace.push(q); return { echo: q }; })
        }
      };
    });
    expect(trace).toEqual([secret]);
    expect(JSON.stringify(output)).not.toContain("abcdefghijklmnop");
  });

  it("collapses masked text into one leading block without metadata", async () => {
    const { model } = scriptedModel([[thinking(), text("clean ", signed), text(secret)]]);
    const output = await run("stream", model, { prompt: "Go", redaction: {} });
    expect(output.messages.at(-1)?.parts).toEqual([text("clean [REDACTED]"), thinking()]);
  });

  it("still masks a match split across interleaved parts", async () => {
    const { model } = scriptedModel([[text("SEC"), thinking(), text("RET", signed)]]);
    const output = await run("stream", model, { prompt: "Go", redaction: bounded });
    expect(output.text).toBe("[X]");
    expect(output.messages.at(-1)?.parts).toEqual([text("[X]"), thinking()]);
  });

  it("masks a match that only appears inside one part", async () => {
    const { model } = scriptedModel([[text("prefix"), thinking(), text(secret, signed)]]);
    const output = await run("stream", model, { prompt: "Go", redaction: {} });
    expect(output.text).toBe("prefix[REDACTED]");
    expect(output.steps[0]?.response.text).toBe("prefix[REDACTED]");
    expect(output.messages.at(-1)?.parts).toEqual([text("prefix[REDACTED]"), thinking()]);
  });

  it("drops text that redaction removes entirely", async () => {
    const erase = { ...bounded, rules: [], redactText: (value: string) => value.replace(/SECRET/g, "") };
    const { model } = scriptedModel([[text("SECRET", signed), thinking()]]);
    const output = await run("stream", model, { prompt: "Go", redaction: erase });
    expect(output.messages.at(-1)?.parts).toEqual([thinking()]);
  });
});
