# @zhivex-ai/minimax

Use [MiniMax M4](https://platform.minimax.io/docs/guides/text-generation) through the MiniMax Chat Completions API. Set `MINIMAX_API_KEY` on the server.

```bash
bun add @zhivex-ai/core @zhivex-ai/minimax
```

```ts
import { generateText } from "@zhivex-ai/core";
import { createMiniMax } from "@zhivex-ai/minimax";

const minimax = createMiniMax({ apiKey: process.env.MINIMAX_API_KEY });
const result = await generateText({
  model: minimax("MiniMax-M4"),
  prompt: "List three ways to test an event parser.",
  reasoning: { effort: "high" }
});
console.log(result.text);
```

Use `MiniMax-M4-Highspeed` for the high-speed endpoint when your account has access. Both IDs support text, image inputs, streaming and callable tools. Preserve the complete assistant message when continuing a tool call so the next request includes the provider's reasoning data. The SDK tool loop handles this automatically.

Choose `low`, `medium`, `high`, `xhigh` or `max`. Leave sampling unset. Use prompted structured output. The adapter does not expose native schema enforcement, forced tool choice, video input, or hosted tools. For the independent OpenRouter route use `minimax/minimax-m4` with the OpenRouter adapter.
