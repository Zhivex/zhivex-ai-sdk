import Anthropic from "@anthropic-ai/sdk";

// Workers without Node module loading use the SDK's portable entry point.
export const getAnthropicClient = () => Anthropic;
