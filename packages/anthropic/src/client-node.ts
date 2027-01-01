import { createRequire } from "node:module";
import type Anthropic from "@anthropic-ai/sdk";

// managedAgents is synchronous. Resolve the native client only on first access.
export const getAnthropicClient = (): typeof Anthropic =>
  createRequire(import.meta.url)("@anthropic-ai/sdk").default;
