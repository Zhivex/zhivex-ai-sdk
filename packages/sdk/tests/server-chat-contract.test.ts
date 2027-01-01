import { expect, it } from "vitest";

import {
  createAgent,
  createChatHandler,
  createInMemorySessionService,
  createMockLanguageModel,
  createRunner,
  getAgentApprovalQueueErrorCode,
  getApiStability,
  normalizeAgentApprovalQueueItem,
  parseChatRequest,
  toUIMessages,
  type ChatRequest,
  type CreateChatHandlerOptions
} from "../src/index.js";
import * as ui from "../src/ui.js";

it("serves chat through the SDK root", async () => {
  const model = createMockLanguageModel({
    capabilities: { streaming: true },
    streamEvents: [[{ type: "text-delta", textDelta: "hello back" }, { type: "finish", finishReason: "stop" }]]
  });
  const options: CreateChatHandlerOptions = {
    runner: createRunner({ appName: "sdk", agent: createAgent({ model }), sessionService: createInMemorySessionService() }),
    authenticate: () => "user-1"
  };
  const body: ChatRequest = { message: { id: "1", role: "user", parts: [{ type: "text", text: "hello" }] } };
  const response = await createChatHandler(options)(new Request("https://app.test/chat", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  }));
  const text = await response.text();
  expect(text).toContain("hello back");
  expect(text).toContain("session-finish");

  expect(ui.parseChatRequest).toBe(parseChatRequest);
  expect(getApiStability("createChatHandler")?.stability).toBe("stable");
  expect(toUIMessages([{ role: "system", parts: [] }], { projection: "public" })).toEqual([]);
  let failure: unknown;
  try { normalizeAgentApprovalQueueItem(null); } catch (error) { failure = error; }
  expect(getAgentApprovalQueueErrorCode(failure)).toBe("APPROVAL_QUEUE_ITEM_INVALID");
});
