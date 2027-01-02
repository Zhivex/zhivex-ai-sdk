import { groundedCapabilities } from "./capabilities.js";
import { azureResponsesInput, azureResponsesText } from "./responses.js";
import {
  normalizeFinishReason,
  withTimeoutSignal,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type ModelMessage
} from "@zhivex-ai/core/provider";
import { type AzureAuth, sendAzure, azureUsage, parseJson, type AzurePath } from "./http.js";

const extractSources = (value: any): GroundedGenerateResult["sources"] => {
  const sources: GroundedGenerateResult["sources"] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== "object") {
      return;
    }

    if (typeof node.url === "string") {
      sources.push({
        title: typeof node.title === "string" ? node.title : undefined,
        url: node.url,
        snippet: typeof node.snippet === "string" ? node.snippet : undefined,
        providerMetadata: node
      });
    }

    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        value.forEach(visit);
      } else if (value && typeof value === "object") {
        visit(value);
      }
    }
  };

  visit(value);
  return sources.filter(
    (source, index, list) => list.findIndex((candidate) => candidate.url === source.url) === index
  );
};

export class AzureOpenAIGroundedLanguageModel implements GroundedLanguageModel {
  readonly provider = "azure-openai";
  readonly capabilities = groundedCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly urlResolver: (modelId: string, path: AzurePath) => string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generate(input: {
    messages: ModelMessage[];
    temperature?: number;
    maxTokens?: number;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<GroundedGenerateResult> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await sendAzure(
        async () =>
          this.fetcher(this.urlResolver(this.modelId, "responses"), {
            method: "POST",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              model: this.modelId,
              input: azureResponsesInput(this.modelId, input.messages),
              tools: [{ type: "web_search_preview" }],
              temperature: input.temperature,
              max_output_tokens: input.maxTokens
            })
          }),
        input,
        this.auth.maxRetries
      );

      const json = await parseJson(response);
      return {
        text: azureResponsesText(json),
        sources: extractSources(json),
        usage: azureUsage(json.usage),
        finishReason: normalizeFinishReason(json.status),
        providerFinishReason: json.status,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}
