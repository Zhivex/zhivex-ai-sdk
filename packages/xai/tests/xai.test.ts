import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { generateObject, generateText, streamText, tool } from "@zhivex-ai/core";
import { runAgentProviderContractSuite } from "../../core/tests/agent-provider-contract.js";
import { runLanguageModelContractSuite } from "../../core/tests/provider-contract.js";
import {
  createXAI,
  xAICodeExecutionTool,
  xAIFilePart,
  xAIFileSearchTool,
  xAIWebSearchTool,
  xAIXSearchTool
} from "../src/index.js";

const responseMessage = (id: string, text: string, usage?: Record<string, unknown>) =>
  Response.json({
    id,
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage
  });

const responseStream = (...events: Record<string, unknown>[]) => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""))
      );
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
};

describe("xai adapter", () => {
  const fetchMock = vi.fn();

  runLanguageModelContractSuite({
    providerName: "xai",
    modelId: "grok-4.5",
    createModel: () => createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch })("grok-4.5"),
    expectedAgentTier: "tier-b",
    expectedCapabilities: {
      streaming: true,
      tools: true,
      structuredOutput: true,
      jsonMode: true,
      toolChoice: true,
      parallelToolCalls: true,
      vision: true,
      files: true,
      audioInput: false,
      audioOutput: false,
      embeddings: false,
      fileSearch: true,
      contextCaching: true,
      reasoning: true,
      webSearch: true
    }
  });

  runAgentProviderContractSuite({
    providerName: "xai",
    modelId: "grok-4.5",
    expectedAgentTier: "tier-b",
    createModel: () => createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch })("grok-4.5"),
    mockSimpleRun: () => {
      fetchMock.mockResolvedValueOnce(responseMessage("resp_agent", "hello from grok agent"));
    },
    mockToolRun: () => {
      fetchMock.mockResolvedValueOnce(
        Response.json({
          id: "resp_tool",
          status: "completed",
          output: [
            {
              type: "function_call",
              call_id: "tool-1",
              name: "weather",
              arguments: JSON.stringify({ city: "Madrid" })
            }
          ]
        })
      );
      fetchMock.mockResolvedValueOnce(responseMessage("resp_tool_done", "Madrid is sunny"));
    },
    mockStreamRun: () => {
      fetchMock.mockResolvedValueOnce(
        responseStream(
          { type: "response.output_text.delta", delta: "hello" },
          { type: "response.output_text.delta", delta: " grok" },
          { type: "response.completed", response: { id: "resp_stream", status: "completed" } }
        )
      );
    }
  });

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("uses Responses by default with Grok-specific tools, reasoning, and prompt caching", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "resp_1",
        status: "completed",
        output: [
          {
            type: "web_search_call",
            id: "web_1",
            status: "completed",
            results: [{ title: "xAI", url: "https://x.ai/news", snippet: "Latest release" }]
          },
          { type: "message", content: [{ type: "output_text", text: "grounded" }] }
        ],
        usage: {
          input_tokens: 10,
          input_tokens_details: { cached_tokens: 4 },
          output_tokens: 5,
          output_tokens_details: { reasoning_tokens: 2 },
          total_tokens: 15
        }
      })
    );

    const xai = createXAI({
      apiKey: "test",
      headers: { "x-team": "sdk" },
      fetch: fetchMock as typeof fetch
    });
    const result = await generateText({
      model: xai("grok-4.5"),
      prompt: "Research this",
      reasoning: { effort: "medium" },
      providerOptions: { conversationId: "conv-1" },
      tools: {
        web: xAIWebSearchTool({ allowed_domains: ["x.ai"] }),
        x: xAIXSearchTool({ excluded_x_handles: ["example"] }),
        code: xAICodeExecutionTool(),
        files: xAIFileSearchTool({ vector_store_ids: ["collection-1"], max_num_results: 5 })
      }
    });

    expect(result.text).toBe("grounded");
    expect(result.usage).toMatchObject({ cachedInputTokens: 4, reasoningTokens: 2 });
    expect(result.messages.at(-1)?.parts).toContainEqual(
      expect.objectContaining({ type: "provider-data", provider: "xai" })
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.x.ai/v1/responses");

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ authorization: "Bearer test", "x-team": "sdk" });
    const body = JSON.parse(String(init.body)) as {
      prompt_cache_key: string;
      reasoning: { effort: string };
      tools: Array<Record<string, unknown>>;
    };
    expect(body.prompt_cache_key).toBe("conv-1");
    expect(body.reasoning).toEqual({ effort: "medium" });
    expect(body.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "web_search", filters: { allowed_domains: ["x.ai"] } }),
        expect.objectContaining({ type: "x_search", excluded_x_handles: ["example"] }),
        expect.objectContaining({ type: "code_interpreter" }),
        expect.objectContaining({ type: "file_search", vector_store_ids: ["collection-1"] })
      ])
    );
  });

  it("supports Chat Completions compatibility and x-grok-conv-id", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        choices: [{ finish_reason: "stop", message: { content: "chat response" } }],
        usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
      })
    );

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    const result = await generateText({
      model: xai("grok-4.5"),
      prompt: "hello",
      providerOptions: { apiMode: "chat", conversationId: "chat-1" }
    });

    expect(result.text).toBe("chat response");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.x.ai/v1/chat/completions");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).toMatchObject({
      "x-grok-conv-id": "chat-1"
    });
  });

  it.each(["grok-4.5", "grok-5-beta"])("supports local tool loops and native structured output on %s", async (modelId) => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "resp_tool",
        status: "completed",
        output: [
          {
            type: "function_call",
            call_id: "tool-1",
            name: "weather",
            arguments: JSON.stringify({ city: "Madrid" })
          }
        ]
      })
    );
    fetchMock.mockResolvedValueOnce(
      responseMessage("resp_done", JSON.stringify({ city: "Madrid", forecast: "sunny" }))
    );

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    const result = await generateObject({
      model: xai(modelId),
      prompt: "Use the weather tool and return JSON.",
      maxSteps: 2,
      schema: z.object({ city: z.string(), forecast: z.string() }),
      tools: {
        weather: tool({
          name: "weather",
          schema: z.object({ city: z.string() }),
          execute: ({ city }) => ({ city, forecast: "sunny" })
        })
      },
      mode: "native"
    });

    expect(result.object).toEqual({ city: "Madrid", forecast: "sunny" });
    const firstBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      text: { format: { type: string; strict: boolean } };
    };
    expect(firstBody.text.format).toMatchObject({ type: "json_schema", strict: true });
  });

  it("preserves Responses conversation state with xAI provider data", async () => {
    fetchMock.mockResolvedValueOnce(responseMessage("resp_1", "first"));
    fetchMock.mockResolvedValueOnce(responseMessage("resp_2", "second"));

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    const first = await generateText({ model: xai("grok-4.5"), prompt: "first" });
    await generateText({
      model: xai("grok-4.5"),
      messages: [
        { role: "user", parts: [{ type: "text", text: "first" }] },
        ...first.messages,
        { role: "user", parts: [{ type: "text", text: "second" }] }
      ]
    });

    expect(first.messages.at(-1)?.parts).toContainEqual(
      expect.objectContaining({ type: "provider-data", provider: "xai", data: { responseId: "resp_1" } })
    );
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as {
      previous_response_id?: string;
      input: unknown[];
    };
    expect(secondBody.previous_response_id).toBe("resp_1");
    expect(secondBody.input).toHaveLength(1);
  });

  it("preserves encrypted reasoning automatically for stateless Responses calls", async () => {
    fetchMock.mockResolvedValueOnce(responseMessage("resp_stateless", "answer"));
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await generateText({
      model: xai("grok-4.5"),
      prompt: "reason",
      providerOptions: { store: false, include: ["web_search_call.results"] }
    });

    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      include: string[];
      store: boolean;
    };
    expect(body.store).toBe(false);
    expect(body.include).toEqual(["web_search_call.results", "reasoning.encrypted_content"]);
  });

  it.each(["grok-4.5", "grok-5-beta"])("streams text and remaps provider events on %s", async (modelId) => {
    fetchMock.mockResolvedValueOnce(
      responseStream(
        { type: "response.output_text.delta", delta: "hello" },
        {
          type: "response.output_item.done",
          item: { type: "web_search_call", id: "web_1", status: "completed" }
        },
        { type: "response.completed", response: { id: "resp_stream", status: "completed" } }
      )
    );

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    const result = streamText({
      model: xai(modelId),
      prompt: "hello",
      tools: { web: xAIWebSearchTool() }
    });
    const collected = await result.collect();

    expect(collected.text).toBe("hello");
    expect(collected.messages.at(-1)?.parts).toContainEqual(
      expect.objectContaining({ type: "provider-data", provider: "xai" })
    );
  });

  it("routes uploaded file IDs through Responses and supports the Files API", async () => {
    fetchMock.mockResolvedValueOnce(responseMessage("resp_file", "read file"));
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await generateText({
      model: xai("grok-4.5"),
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "Read this" }, xAIFilePart("file_abc123", "application/pdf", "doc.pdf")]
        }
      ]
    });
    const responseBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      input: Array<{ content: Array<Record<string, unknown>> }>;
    };
    expect(responseBody.input[0]?.content[1]).toMatchObject({ type: "input_file", file_id: "file_abc123" });

    fetchMock.mockResolvedValueOnce(Response.json({ id: "file_abc123", filename: "doc.pdf", bytes: 12 }));
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: [{ id: "file_abc123", filename: "doc.pdf" }], pagination_token: "next-page" })
    );
    fetchMock.mockResolvedValueOnce(Response.json({ id: "file_abc123", filename: "doc.pdf" }));
    fetchMock.mockResolvedValueOnce(Response.json({ id: "file_abc123", deleted: true }));

    const uploaded = await xai.files.upload({
      data: Buffer.from("pdf").toString("base64"),
      mediaType: "application/pdf",
      filename: "doc.pdf",
      providerOptions: { purpose: "assistants", expires_after: 3600 }
    });
    const listed = await xai.files.list({
      pageSize: 20,
      pageToken: "cursor",
      providerOptions: { order: "desc", sort_by: "created_at", filter: 'content_type = "pdf"' }
    });
    const fetched = await xai.files.get({ name: "file_abc123" });
    const deleted = await xai.files.delete({ name: "file_abc123" });

    expect(uploaded.name).toBe("file_abc123");
    expect(listed.nextPageToken).toBe("next-page");
    expect(fetched.name).toBe("file_abc123");
    expect(deleted.name).toBe("file_abc123");
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain(
      "limit=20&pagination_token=cursor&order=desc&sort_by=created_at&filter=content_type+%3D+%22pdf%22"
    );

    const uploadBody = (fetchMock.mock.calls[1]?.[1] as RequestInit).body as FormData;
    expect([...uploadBody.keys()]).toEqual(["expires_after", "purpose", "file"]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ redirect: "error" });
  });

  it("rejects path-like xAI file IDs before sending credentials", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await expect(xai.files.get({ name: "../secret" })).rejects.toThrow(
      "must be a non-empty opaque identifier"
    );
    await expect(xai.files.delete({ name: "files/secret" })).rejects.toThrow(
      "must be a non-empty opaque identifier"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("grounds text with Web Search and returns unique sources", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "resp_grounded",
        status: "completed",
        output: [
          {
            type: "web_search_call",
            results: [
              { title: "Release", url: "https://x.ai/news/grok-4-5", snippet: "Grok 4.5" },
              { title: "Release", url: "https://x.ai/news/grok-4-5", snippet: "duplicate" }
            ]
          },
          { type: "message", content: [{ type: "output_text", text: "answer" }] }
        ]
      })
    );

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    const result = await xai.groundedLanguageModel!("grok-4.5").generate({
      messages: [{ role: "user", parts: [{ type: "text", text: "latest release" }] }]
    });

    expect(result.text).toBe("answer");
    expect(result.sources).toEqual([
      expect.objectContaining({ title: "Release", url: "https://x.ai/news/grok-4-5" })
    ]);
  });

  it("rejects unsupported Grok 4.5 reasoning controls before sending", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await expect(
      generateText({ model: xai("grok-4.5"), prompt: "hello", reasoning: { effort: "none" } })
    ).rejects.toThrow('does not support reasoning effort "none"');
    await expect(
      generateText({ model: xai("grok-4.5"), prompt: "hello", reasoning: { budgetTokens: 128 } })
    ).rejects.toThrow('does not support "reasoning.budgetTokens"');
    await expect(
      generateText({
        model: xai("grok-4.5"),
        prompt: "hello",
        providerOptions: { stop: ["done"] }
      })
    ).rejects.toThrow("does not support presence_penalty, frequency_penalty, or stop");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses global Responses and replays Grok 5 Beta encrypted reasoning in stateless requests", async () => {
    const model = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch })("grok-5-beta");
    expect(model.capabilities).toMatchObject({
      reasoningEfforts: ["low", "medium", "high", "max"],
      vision: true,
      fileSearch: false,
      agentCapabilities: { hostedFileSearch: false }
    });
    const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "opaque", summary: [] };
    fetchMock.mockResolvedValueOnce(Response.json({
      id: "resp_1",
      status: "completed",
      output: [reasoning, { type: "message", content: [{ type: "output_text", text: "first" }] }]
    }));
    fetchMock.mockResolvedValueOnce(responseMessage("resp_2", "second"));

    const providerOptions = { store: false };
    const first = await generateText({ model, prompt: "first", providerOptions });
    await generateText({
      model,
      messages: [...first.messages, { role: "user", parts: [{ type: "text", text: "second" }] }],
      providerOptions,
      reasoning: { effort: "max" },
      maxTokens: 8_192
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.grok.com/v1/responses");
    const [initial, followup] = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(initial).not.toHaveProperty("reasoning");
    expect(followup).toMatchObject({
      model: "grok-5-beta", reasoning: { effort: "max" }, max_output_tokens: 8_192, store: false
    });
    expect(followup.input.filter((item: { type: string }) => item.type === "reasoning")).toEqual([reasoning]);
    expect(followup).not.toHaveProperty("previous_response_id");
  });

  it("honors a custom Grok 5 Beta endpoint and rejects US routing", async () => {
    const options = { apiKey: "test", fetch: fetchMock as typeof fetch };
    for (const routing of [{ region: "us" as const }, { baseURL: "https://us.api.grok.com/v1" }]) {
      const model = createXAI({ ...options, ...routing })("grok-5-beta");
      await expect(generateText({ model, prompt: "test" })).rejects.toThrow("US regional endpoint");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(responseMessage("resp_proxy", "done"));
    const proxy = createXAI({ ...options, baseURL: "https://proxy.example.com/v1" });
    await generateText({ model: proxy("grok-5-beta"), prompt: "test" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://proxy.example.com/v1/responses");
  });

  it("rejects unsupported Grok 5 Beta controls before sending", async () => {
    const model = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch })("grok-5-beta");
    const input = { model, prompt: "hello" };
    for (const effort of ["none", "minimal", "xhigh"] as const) {
      await expect(generateText({ ...input, reasoning: { effort } })).rejects.toThrow("does not support reasoning effort");
    }
    await expect(streamText({ ...input, providerOptions: { apiMode: "chat" } }).collect())
      .rejects.toThrow("accepts the Responses API only");
    await expect(generateText({ ...input, providerOptions: { reasoning: { effort: "xhigh" } } }))
      .rejects.toThrow("does not support reasoning effort");
    await expect(generateText({ ...input, providerOptions: { n: 2 } })).rejects.toThrow("single sample");
    for (const providerOptions of [{ stop: "end" }, { presence_penalty: 0.1 }, { frequency_penalty: 0.2 }]) {
      await expect(generateText({ ...input, providerOptions })).rejects.toThrow("while reasoning is active");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("models Grok 4.6 as always-reasoning with xhigh support", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    expect(xai("grok-4.6").capabilities.reasoningEfforts).toEqual([
      "low",
      "medium",
      "high",
      "xhigh"
    ]);

    await expect(
      generateText({ model: xai("grok-4.6"), prompt: "hello", reasoning: { effort: "none" } })
    ).rejects.toThrow('does not support reasoning effort "none"');
    await expect(
      generateText({
        model: xai("grok-4.6"),
        prompt: "hello",
        providerOptions: { presence_penalty: 0.2 }
      })
    ).rejects.toThrow("does not support presence_penalty, frequency_penalty, or stop");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(responseMessage("resp_46", "done"));
    await generateText({
      model: xai("grok-4.6"),
      prompt: "hello",
      reasoning: { effort: "xhigh" }
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      reasoning?: { effort?: string };
    };
    expect(body.reasoning).toEqual({ effort: "xhigh" });
  });

  it("rejects Chat Completions for Grok 4.7 before sending", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await expect(
      generateText({
        model: xai("grok-4.7"),
        prompt: "hello",
        providerOptions: { apiMode: "chat" }
      })
    ).rejects.toThrow(
      'Provider "xai" model "grok-4.7" accepts the Responses API only. Omit apiMode or set it to "responses". See https://docs.x.ai/developers/grok-4-7.'
    );
    await expect(
      streamText({
        model: xai("grok-4.7"),
        prompt: "hello",
        providerOptions: { apiMode: "chat" }
      }).collect()
    ).rejects.toThrow("accepts the Responses API only");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not advertise file search for Grok 4.7 and still forwards collections file_search", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    expect(xai("grok-4.7").capabilities.fileSearch).toBe(false);
    expect(xai("grok-4.7").capabilities.agentCapabilities?.hostedFileSearch).toBe(false);
    expect(xai("grok-4.5").capabilities.fileSearch).toBe(true);
    expect(xai("grok-4.5").capabilities.agentCapabilities?.hostedFileSearch).toBe(true);
    expect(xai("grok-4.5").capabilities.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"]);

    fetchMock.mockResolvedValueOnce(responseMessage("resp_47_files", "found"));
    await generateText({
      model: xai("grok-4.7"),
      prompt: "search the collection",
      tools: { files: xAIFileSearchTool({ vector_store_ids: ["collection-47"] }) }
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      tools: Array<Record<string, unknown>>;
    };
    expect(body.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "file_search", vector_store_ids: ["collection-47"] })])
    );
  });

  it("accepts Grok 4.3 reasoning efforts including none and xhigh", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    expect(xai("grok-4.3").capabilities.reasoningEfforts).toEqual(["none", "low", "medium", "high", "xhigh"]);

    fetchMock.mockResolvedValueOnce(responseMessage("resp_43", "done"));
    await generateText({ model: xai("grok-4.3"), prompt: "hello", reasoning: { effort: "none" } });
    fetchMock.mockResolvedValueOnce(responseMessage("resp_43_x", "done"));
    await generateText({ model: xai("grok-4.3"), prompt: "hello", reasoning: { effort: "xhigh" } });
    const efforts = fetchMock.mock.calls.map(
      (call) => (JSON.parse(String((call[1] as RequestInit).body)) as { reasoning?: { effort?: string } }).reasoning?.effort
    );
    expect(efforts).toEqual(["none", "xhigh"]);
  });

  it("routes Grok 4.7 to the US regional endpoint and rejects other models there", async () => {
    const xai = createXAI({ apiKey: "test", region: "us", fetch: fetchMock as typeof fetch });
    fetchMock.mockResolvedValueOnce(responseMessage("resp_us", "done"));
    await generateText({ model: xai("grok-4.7"), prompt: "hello" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://us.api.x.ai/v1/responses");

    await expect(generateText({ model: xai("grok-4.5"), prompt: "hello" })).rejects.toThrow(
      "US regional endpoint currently serves grok-4.7 and grok-4.6 only"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(() => createXAI({ apiKey: "test", region: "us", baseURL: "https://api.x.ai/v1" })).toThrow(
      "accepts baseURL or region, not both"
    );
    expect(() => createXAI({ apiKey: "test", region: "eu" as "us" })).toThrow('region must be "global" or "us"');
  });

  it("models Grok 4.7 as always-reasoning with the same efforts as 4.6", async () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    expect(xai("grok-4.7").capabilities.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"]);
    await expect(generateText({ model: xai("grok-4.7"), prompt: "hello", reasoning: { effort: "none" } })).rejects.toThrow(
      'does not support reasoning effort "none"'
    );
    await expect(generateText({
      model: xai("grok-4.7"), prompt: "hello", providerOptions: { stop: ["done"] }
    })).rejects.toThrow("does not support presence_penalty, frequency_penalty, or stop");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(responseMessage("resp_47", "done"));
    await generateText({ model: xai("grok-4.7"), prompt: "hello", reasoning: { effort: "xhigh" } });
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as { reasoning?: { effort?: string } };
    expect(body.reasoning).toEqual({ effort: "xhigh" });
  });

  it("rejects invalid hosted-tool and file configurations before sending", async () => {
    expect(() =>
      xAIWebSearchTool({ allowed_domains: ["x.ai"], excluded_domains: ["example.com"] })
    ).toThrow("cannot combine allowed_domains with excluded_domains");

    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    await expect(
      generateText({
        model: xai("grok-4.5"),
        prompt: "search",
        providerOptions: { apiMode: "chat" },
        tools: { web: xAIWebSearchTool() }
      })
    ).rejects.toThrow("supports hosted tools through the Responses API only");
    await expect(
      xai.files.upload({
        data: "ZmlsZQ==",
        mediaType: "text/plain",
        providerOptions: { expires_after: 60 }
      })
    ).rejects.toThrow("between 3600 and 2592000 seconds");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns xAI-specific HTTP errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response("invalid request", { status: 400 }));
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });

    await expect(generateText({ model: xai("grok-4.5"), prompt: "hello" })).rejects.toThrow(
      "xAI request failed with status 400."
    );
  });

  it("creates equivalent language models from the callable provider", () => {
    const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
    expect(xai("grok-4.5")).toMatchObject(xai.languageModel("grok-4.5"));
  });
});
