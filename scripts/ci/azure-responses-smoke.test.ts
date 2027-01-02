import { describe, expect, it } from "vitest";
import { azureSmokeConfig, runAzureResponsesSmoke } from "../smoke/azure-responses-smoke.js";

const env = { AZURE_OPENAI_ENDPOINT: "https://example.openai.azure.com", AZURE_OPENAI_API_KEY: "test-key" };
const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
const message = (text: string) => ({
  type: "message", id: "msg_1", role: "assistant", status: "completed",
  content: [{ type: "output_text", text, annotations: [] }]
});

/** Answers each scenario the way a compliant model would. */
const fakeAzure = () => {
  const requests: Array<{ body: any; headers: Record<string, string> }> = [];
  const fetch = (async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push({ body, headers: init.headers as Record<string, string> });
    const wire = JSON.stringify(body.input ?? []);
    const toolType = body.tools?.[0]?.type;
    const continued = body.previous_response_id || wire.includes("_output\"") || wire.includes("msg_1");
    const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: body.store === false ? "opaque" : null };
    let item: any = message(continued ? "4821 7391" : "OK");
    let status: Record<string, unknown> = { status: "completed" };
    if (body.max_output_tokens === 16) {
      item = message("Once");
      status = { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } };
    } else if (body.text?.format) item = message('{"sum":5}');
    else if (!continued && toolType === "function" && body.tool_choice !== "none") {
      item = { type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup_code", arguments: '{"city":"Madrid"}', status: "completed" };
    } else if (!continued && toolType === "shell") {
      item = { type: "shell_call", id: "sh_1", call_id: "call_s", status: "completed", action: { commands: ["ls"], timeout_ms: null, max_output_length: 100 } };
    } else if (!continued && toolType === "apply_patch") {
      item = { type: "apply_patch_call", id: "ap_1", call_id: "call_p", status: "completed", operation: { type: "create_file", path: "notes.txt", diff: "+hello" } };
    }
    const response = { id: `resp_${requests.length}`, ...status, output: [reasoning, item], usage };
    if (!body.stream) return Response.json(response);
    const events = [
      { type: "response.output_item.done", output_index: 0, item: reasoning },
      ...(item.type === "message" ? [{ type: "response.output_text.delta", delta: item.content[0].text }] : []),
      { type: "response.output_item.done", output_index: 1, item },
      { type: "response.completed", response }
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
};

describe("Azure Responses live smoke", () => {
  it("requires an endpoint and exactly one credential", () => {
    expect(() => azureSmokeConfig({ AZURE_OPENAI_ENDPOINT: env.AZURE_OPENAI_ENDPOINT })).toThrow("AZURE_OPENAI_API_KEY");
    expect(() => azureSmokeConfig({ ...env, AZURE_OPENAI_AUTH_TOKEN: "t" })).toThrow("only one");
    expect(azureSmokeConfig(env)).toMatchObject({ deployment: "gpt-5.4-nano", baseModel: "gpt-5.4-nano" });
  });

  it("passes every scenario within its request budget", async () => {
    const plain = fakeAzure();
    const records = await runAzureResponsesSmoke(azureSmokeConfig(env), { fetch: plain.fetch });
    expect(records.filter((record) => !record.ok)).toEqual([]);
    expect(plain.requests).toHaveLength(16);
    expect(plain.requests.every(({ body }) => body.reasoning.effort === "low" && body.top_p === undefined)).toBe(true);

    const harness = fakeAzure();
    const extended = await runAzureResponsesSmoke(azureSmokeConfig(env), { fetch: harness.fetch, harness: true });
    expect(extended.filter((record) => !record.ok)).toEqual([]);
    expect(harness.requests).toHaveLength(20);
  });

  it("supports Entra tokens and opaque deployments of non-reasoning models", async () => {
    const { fetch, requests } = fakeAzure();
    const config = azureSmokeConfig({
      AZURE_OPENAI_ENDPOINT: env.AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_AUTH_TOKEN: "token",
      AZURE_OPENAI_INTEGRATION_MODEL: "prod-chat", AZURE_OPENAI_INTEGRATION_BASE_MODEL: "gpt-4.1"
    });
    const records = await runAzureResponsesSmoke(config, { fetch });
    expect(records.filter((record) => !record.ok)).toEqual([]);
    expect(requests[0]!.headers.authorization).toBe("Bearer token");
    expect(requests[0]!.body.model).toBe("prod-chat");
    expect(requests.some(({ body }) => body.top_p === 0.9)).toBe(true);
    await expect(runAzureResponsesSmoke(config, { fetch, harness: true })).rejects.toThrow("--harness");
  });

  it("reports failures without credentials or provider messages", async () => {
    let attempts = 0;
    const fetch = (async () => {
      attempts++;
      return Response.json({ error: { code: "invalid_value", param: "input[1].content", message: "secret detail" } }, { status: 400 });
    }) as unknown as typeof globalThis.fetch;
    const records = await runAzureResponsesSmoke(azureSmokeConfig(env), { fetch });
    expect(records.every((record) => !record.ok && record.status === 400)).toBe(true);
    expect(records[0]).toMatchObject({ code: "invalid_value", param: "input[1].content" });
    expect(attempts).toBe(records.length);
    expect(JSON.stringify(records)).not.toMatch(/secret detail|test-key/);
  });
});
