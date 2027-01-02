import { type ModelCapabilityDeclaration, withModelCapabilityPolicy } from "./model-capability-policy.js";
import { usesGeminiLongDecode } from "@zhivex-ai/gemini/profiles";
import { mapGenerateContentSystemInstruction as systemInstruction } from "@zhivex-ai/gemini/transport";
import { mapMessages, mapTools } from "./generate-content.js";
import type { VertexTranscriptionModel as VertexTranscriptionModelContract } from "./transcription.js";
import { createVertexVirtualTryOnClient, type VertexVirtualTryOnClient } from "./virtual-try-on.js";
import { createVertexEndpointsClient, type VertexEndpointsClient } from "./endpoints.js";
import { createVertexGrpcClient, type VertexGrpcClient } from "./grpc.js";
import { createVertexResponsesModel } from "./responses.js";
import {
  type VertexGeminiClient,
  type VertexGeminiTokenCountInput,
  createVertexClaudeClient,
  type VertexClaudeClient
} from "./token-counting.js";
import {
  VertexLegacyMultimodalEmbeddingModel,
  type VertexMultimodalEmbeddingInput,
  type VertexMultimodalEmbeddingClient
} from "./multimodal-embeddings.js";
import { createVertexInteractionsClient, type VertexInteractionsClient } from "./interactions.js";
import { createVertexSpecializedClients, type VertexSpecializedClients } from "./specialized.js";
import { VertexEmbeddingModel, VertexOpenEmbeddingModel } from "./embeddings.js";
import {
  createVertexChatModel,
  isKnownVertexChatModel,
  isVertexChatModel,
  type VertexChatModelOptions
} from "./chat.js";
import { createVertexClaudeModel } from "./anthropic.js";
import {
  isGeminiLiveTranslateModel,
  isVertexLiveTranscribeModel,
  vertexGeminiProfile
} from "./capabilities.js";
import {
  ConfigurationError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  createMcpToolSet,
  createProviderAdapter,
  toToolSet,
  withManualRedirect,
  withTimeoutSignal,
  type CachedContent,
  type CallableProviderAdapter,
  type ContextCacheUpdateInput,
  type ContextCachesClient,
  type LanguageModel
} from "@zhivex-ai/core/provider";
import {
  type VertexProviderOptions,
  resolveVertexAuth,
  awaitVertexToken,
  createVertexAuthenticatedFetch
} from "./auth.js";
import { vertexApiHost, vertexResourceURL, encodeVertexPathSegment, fetchJsonWithRetry } from "./http.js";
import {
  VertexTranscriptionModel,
  VertexSpeechModel,
  VertexImageGenerationModel,
  VertexMusicGenerationModel,
  VertexVideoGenerationModel
} from "./media.js";
import { sanitizeMediaResponse, isVeoModel } from "./media-utils.js";
import {
  type VertexLanguageModelOptions,
  vertexLanguageModel,
  VertexGroundedLanguageModel
} from "./models.js";
import { VertexRealtimeModel } from "./realtime.js";
import {
  VertexContextCachesClient,
  VertexBatchesClient,
  vertexPublisherResource,
  VertexPredictionModel
} from "./resources.js";

export type { VertexAuthClient, VertexProviderOptions } from "./auth.js";
export type { VertexLanguageModelOptions } from "./models.js";

export type { VertexAudioTranscriptionConfig, VertexAudioTranscription, VertexTranscriptionOptions, VertexTranscriptionResult, VertexTranscriptionModel } from "./transcription.js";

export type { VertexGrpcServerInput, VertexGrpcClient, VertexGrpcRawInput, VertexGrpcTensorInput, VertexGrpcTensorFrame, VertexGrpcTensorOutput } from "./grpc.js";
export type { VertexTensor, VertexTensorDataType } from "./tensors.js";
export type { VertexEndpointDirectPredictInput, VertexEndpointDirectPredictResult } from "./endpoints.js";
export type { VertexEndpointsClient, VertexEndpointRawPredictInput, VertexEndpointRawPredictResult, VertexEndpointStreamEvent, VertexEndpointDirectRawPredictInput, VertexEndpointDirectRawPredictResult, VertexEndpointExplainInput, VertexEndpointExplainResult } from "./endpoints.js";
export type { VertexVirtualTryOnClient, VertexVirtualTryOnInput, VertexVirtualTryOnResult } from "./virtual-try-on.js";

export type { VertexGeminiClient, VertexGeminiTokenCountInput, VertexGeminiTokenCountResult } from "./token-counting.js";

export type { VertexMultimodalEmbeddingClient, VertexMultimodalEmbeddingInput, VertexMultimodalEmbeddingResult, VertexVideoSegmentConfig } from "./multimodal-embeddings.js";

export type { VertexInteractionsClient, VertexInteractionResumeInput } from "./interactions.js";
export type { VertexClaudeOptions } from "./anthropic.js";

export type { VertexOCRClient, VertexFIMClient, VertexSpecializedClients } from "./specialized.js";

export type { VertexEmbeddingOptions } from "./embeddings.js";

export type { VertexChatModelOptions } from "./chat.js";

export type { VertexClaudeClient, VertexClaudeTokenCountInput, VertexClaudeTokenCountResult } from "./token-counting.js";

/** Families whose capabilities this adapter vouches for under the conservative policy. */
const isKnownModel = (modelId: string) => isVertexChatModel(modelId) ? isKnownVertexChatModel(modelId) :
  vertexGeminiProfile(modelId) !== undefined || /^claude-(?:3(?:-[57])?-(?:opus|sonnet|haiku)|(?:opus|sonnet|haiku)-[45]|(?:fable|mythos)-5)(?:[-@]|$)/.test(modelId) || /^gemini-(?:(?:1\.5|2(?:\.[05])?|3(?:\.\d)?)-(?:pro|flash)|4-(?:neon|hydrogen|carbon|argon)|helium|robotics-er-1\.[56]|nano-banana-|(?:pro|flash|flash-lite)-latest)(?:[-@]|$)/.test(modelId);

export const createVertex = (
  options: VertexProviderOptions = {}
): { transcriptionModel: (modelId: string) => VertexTranscriptionModelContract } & CallableProviderAdapter<LanguageModel<VertexLanguageModelOptions>> & VertexSpecializedClients & {
  caches: ContextCachesClient & { update(input: ContextCacheUpdateInput): Promise<CachedContent> };
  multimodalEmbeddings: VertexMultimodalEmbeddingClient;
  rawFetch: typeof globalThis.fetch;
  interactions: VertexInteractionsClient;
  claude: VertexClaudeClient;
  gemini: VertexGeminiClient;
  embeddingModel: (modelId: string) => import("@zhivex-ai/core/provider").EmbeddingModel;
  chatModel: (modelId: string, options?: VertexChatModelOptions) => LanguageModel;
  responsesModel: (modelId: string) => LanguageModel;
  virtualTryOn: VertexVirtualTryOnClient;
  endpoints: VertexEndpointsClient & VertexGrpcClient;
} => {
  const auth = resolveVertexAuth(options);
  const projectId = options.projectId ?? process.env.GOOGLE_CLOUD_PROJECT ?? process.env.GCLOUD_PROJECT;
  if (auth.type === "bearer" && !projectId && !options.baseURL) {
    throw new ConfigurationError("Missing Vertex project ID.");
  }

  const location = options.location ?? process.env.VERTEX_LOCATION ?? process.env.GOOGLE_CLOUD_LOCATION ?? "global";
  const apiVersion = options.apiVersion ?? "v1";
  const apiHost = vertexApiHost(location);
  const configuredBaseURL =
    options.baseURL ??
    (auth.type === "api-key"
      ? `https://aiplatform.googleapis.com/${apiVersion}`
      : `https://${apiHost}/${apiVersion}/projects/${projectId}/locations/${location}`);
  const baseURL = assertTrustedEndpoint(configuredBaseURL, {
    label: "Vertex baseURL",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const veoLocation = location === "global" ? "us-central1" : location;
  const veoBaseURL =
    (options.baseURL ? baseURL : undefined) ??
    (auth.type === "api-key"
      ? baseURL
      : `https://${veoLocation}-aiplatform.googleapis.com/${apiVersion}/projects/${projectId}/locations/${veoLocation}`);
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = createVertexAuthenticatedFetch(withManualRedirect(rawFetch), auth);
  const interactions = createVertexInteractionsClient(baseURL, fetcher, () => {
    if (auth.type !== "bearer" || !/\/projects\/[^/]+\/locations\/[^/]+$/.test(baseURL)) throw new ConfigurationError("Vertex Interactions requires Google Cloud bearer credentials and a project-scoped endpoint.");
  });
  const languageBaseURL = (modelId: string) => usesGeminiLongDecode(modelId) && !options.baseURL && options.apiVersion === undefined
    ? baseURL.replace(/^(https:\/\/[^/]+)\/v1(?=\/|$)/, "$1/v1beta1")
    : baseURL;
  const assertModelLocation = (modelId: string) => {
    if (modelId.replace(/^publishers\/google\/models\//, "").startsWith("virtual-try-on-")) throw new UnsupportedFeatureError("Virtual Try-On requires vertex.virtualTryOn.generate() with person and product images.");
    if (modelId.startsWith("claude-")) {
      throw new UnsupportedFeatureError("Claude on Vertex is available through languageModel(); this Google-specific surface is not supported.");
    }
    if (isVertexChatModel(modelId) || /^(?:intfloat\/|publishers\/(?!google\/)|anthropic\/)/.test(modelId)) {
      throw new UnsupportedFeatureError(`Vertex model "${modelId}" cannot use this Google-specific surface; select its publisher API.`);
    }
    if (options.baseURL || auth.type !== "bearer") {
      return;
    }
    const supportedLocations: readonly string[] | undefined = vertexGeminiProfile(modelId)?.locations ?? (
      modelId === "gemini-nano-banana-3" || modelId === "gemini-3.7-flash" || modelId === "gemini-3.6-flash" || modelId === "gemini-3.5-transcribe-preview" || isVertexLiveTranscribeModel(modelId) || isGeminiLiveTranslateModel(modelId)
        ? ["global"]
        : modelId === "gemini-4-carbon" || modelId === "gemini-4-argon" || modelId === "gemini-3.8-flash" || modelId === "gemini-3.5-flash-lite"
          ? ["global", "us", "eu"]
          : undefined);
    if (supportedLocations && !supportedLocations.includes(location)) {
      throw new ConfigurationError(
        `Vertex model "${modelId}" is not available in location "${location}". ` +
          `Use ${supportedLocations.map((supportedLocation) => `"${supportedLocation}"`).join(", ")} or provide a custom baseURL.`
      );
    }
  };
  const googleModelId = (modelId: string) => {
    assertModelLocation(modelId);
    return modelId;
  };
  const chatModel = (modelId: string, chatOptions?: VertexChatModelOptions, declared?: ModelCapabilityDeclaration) => {
    if (auth.type !== "bearer") throw new ConfigurationError("Vertex partner chat requires Google Cloud bearer credentials.");
    return createVertexChatModel(modelId, baseURL, fetcher, chatOptions, declared);
  };
  const assertLanguageSurface = (modelId: string) => {
    if (isVertexLiveTranscribeModel(modelId) || isGeminiLiveTranslateModel(modelId)) {
      throw new UnsupportedFeatureError(`Vertex model "${modelId}" requires realtimeModel(), not a language model factory.`);
    }
    if (modelId === "gemini-3.5-transcribe-preview") {
      throw new UnsupportedFeatureError(`Vertex model "${modelId}" requires transcriptionModel(), not a language model factory.`);
    }
  };
  const languageModel = (modelId: string) => {
    assertLanguageSurface(modelId);
    if (isVertexChatModel(modelId)) return chatModel(modelId);
    if (modelId.startsWith("claude-")) {
      const encodedId = encodeVertexPathSegment(modelId, "Vertex Claude model ID");
      if (auth.type !== "bearer") {
        throw new ConfigurationError("Claude on Vertex requires Google Cloud bearer credentials (ADC, authClient, getAccessToken, or accessToken), not an API key.");
      }
      return createVertexClaudeModel(modelId, `${baseURL}/publishers/anthropic/models/${encodedId}`, fetcher);
    }
    assertModelLocation(modelId);
    return vertexLanguageModel(modelId, languageBaseURL(modelId), fetcher);
  };
  const groundedLanguageModel = (modelId: string) => {
    assertLanguageSurface(modelId);
    if (modelId.startsWith("claude-")) {
      throw new UnsupportedFeatureError("Claude on Vertex does not support Google grounded generation; use languageModel().");
    }
    assertModelLocation(modelId);
    return new VertexGroundedLanguageModel(modelId, languageBaseURL(modelId), "", fetcher);
  };

  const managedChatModel = withModelCapabilityPolicy(options, isKnownModel, (modelId, declared) => chatModel(modelId, undefined, declared));

  return createProviderAdapter({
    name: "vertex",
    endpoints: { ...createVertexEndpointsClient(fetcher, (endpoint, action) => {
      if (!/^(?:projects\/[^/]+\/locations\/[^/]+\/)?endpoints\/[^/]+$/.test(endpoint)) throw new ConfigurationError("Vertex endpoint must use endpoints/<id> or projects/<project>/locations/<location>/endpoints/<id>.");
      return `${vertexResourceURL(baseURL, endpoint)}:${action}`;
    }, () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex deployed endpoints require Google Cloud bearer credentials.");
    }), ...createVertexGrpcClient(baseURL, (endpoint, allowPublisher) => {
      const deployed = /^(?:projects\/[^/]+\/locations\/[^/]+\/)?endpoints\/[^/]+$/;
      const publisher = /^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/[^/]+\/models\/[^/]+$/;
      if (!deployed.test(endpoint) && !(allowPublisher && publisher.test(endpoint))) throw new ConfigurationError(allowPublisher
        ? "Vertex serverStreamingPredict requires an endpoint or publisher model resource."
        : "Vertex gRPC endpoint must be a deployed endpoint resource.");
      const encoded = new URL(vertexResourceURL(baseURL, endpoint)).pathname.replace(/^\/v1(?:beta1)?\//, "");
      // gRPC carries a resource name in protobuf, not an escaped HTTP URL path.
      const resource = decodeURIComponent(encoded);
      if (!/^projects\/[^/]+\/locations\/[^/]+\//.test(resource) || (!deployed.test(resource) && !(allowPublisher && publisher.test(resource)))) throw new ConfigurationError("Vertex gRPC requires a project-scoped resource.");
      return resource;
    }, async signal => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex gRPC requires Google Cloud bearer credentials.");
      return awaitVertexToken(auth.getAccessToken, signal);
    }) },
    virtualTryOn: createVertexVirtualTryOnClient(new VertexPredictionModel("virtual-try-on-001", baseURL, "", fetcher), () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Virtual Try-On requires Google Cloud bearer credentials.");
    }, sanitizeMediaResponse),
    interactions,
    claude: createVertexClaudeClient(baseURL, fetcher, () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex Claude token counting requires Google Cloud bearer credentials.");
      if (!options.baseURL && !["global", "us", "eu", "asia-southeast1"].includes(location)) throw new ConfigurationError("Vertex Claude token counting requires global, us, eu or asia-southeast1.");
    }),
    ...createVertexSpecializedClients(baseURL, fetcher, () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex OCR and FIM require Google Cloud bearer credentials.");
    }),
    languageModel: withModelCapabilityPolicy(options, isKnownModel, (modelId, declared) =>
      declared && isVertexChatModel(modelId) ? chatModel(modelId, undefined, declared) : languageModel(modelId)),
    chatModel: (modelId: string, chatOptions?: VertexChatModelOptions) => chatOptions?.endpoint || chatOptions?.capabilities
      ? chatModel(modelId, chatOptions)
      : managedChatModel(modelId),
    responsesModel: (modelId: string) => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex Grok Responses requires Google Cloud bearer credentials.");
      return createVertexResponsesModel(modelId, baseURL, fetcher, options.allowUnsafeEndpoints);
    },
    gemini: {
      async countTokens(input: VertexGeminiTokenCountInput) {
        const modelId = googleModelId(input.modelId.replace(/^publishers\/google\/models\//, ""));
        if (!/^gemini-[a-z0-9@.-]+$/.test(modelId)) throw new ConfigurationError("Vertex Gemini token counting requires a Gemini model ID.");
        const body = JSON.stringify({ contents: mapMessages(input.messages),
          systemInstruction: input.system !== undefined ? { parts: [{ text: input.system }] } : systemInstruction(input.messages),
          tools: input.tools ? mapTools(toToolSet(input.tools)) : undefined,
          generationConfig: input.generationConfig });
        const { signal, cleanup } = withTimeoutSignal(input);
        try {
          const json = await fetchJsonWithRetry(() => fetcher(`${baseURL}/publishers/google/models/${encodeVertexPathSegment(modelId, "Vertex model ID")}:countTokens`, {
            method: "POST", headers: { "content-type": "application/json" }, body, signal, redirect: "error"
          }), { ...input, abortSignal: signal });
          if (!Number.isSafeInteger(json.totalTokens) || json.totalTokens < 0) throw new ConfigurationError("Vertex returned invalid token count.");
          if (json.totalBillableCharacters !== undefined && (!Number.isSafeInteger(json.totalBillableCharacters) || json.totalBillableCharacters < 0)) throw new ConfigurationError("Vertex returned invalid billable character count.");
          return { inputTokens: json.totalTokens, ...(json.totalBillableCharacters !== undefined ? { totalBillableCharacters: json.totalBillableCharacters } : {}), rawResponse: json };
        } finally { cleanup(); }
      }
    },
    multimodalEmbeddings: { embed: (input: VertexMultimodalEmbeddingInput) => new VertexLegacyMultimodalEmbeddingModel(baseURL, fetcher, () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex legacy multimodal embeddings require Google Cloud bearer credentials.");
    }).embedMultimodal(input) },
    embeddingModel: (modelId) => {
      if (modelId.replace(/^publishers\/google\/models\//, "") === "multimodalembedding@001") return new VertexLegacyMultimodalEmbeddingModel(baseURL, fetcher, () => {
        if (auth.type !== "bearer") throw new ConfigurationError("Vertex legacy multimodal embeddings require Google Cloud bearer credentials.");
      });
      const openModel = modelId.replace(/^publishers\/intfloat\/models\//, "intfloat/");
      if (openModel.startsWith("intfloat/")) {
        if (!/^intfloat\/multilingual-e5-(?:small|large-instruct)-maas$/.test(openModel)) throw new ConfigurationError(`Unsupported Vertex E5 embedding model "${modelId}".`);
        if (auth.type !== "bearer") throw new ConfigurationError("Vertex E5 embeddings require Google Cloud bearer credentials.");
        return new VertexOpenEmbeddingModel(openModel, baseURL, fetcher);
      }
      return new VertexEmbeddingModel(googleModelId(modelId), baseURL, fetcher);
    },
    transcriptionModel: (modelId) => {
      if (modelId === "gemini-3.5-transcribe-live-preview") throw new UnsupportedFeatureError("The Live transcription model requires a dedicated realtime session, not transcriptionModel().");
      return new VertexTranscriptionModel(googleModelId(modelId), baseURL, "", fetcher);
    },
    speechModel: (modelId) => new VertexSpeechModel(googleModelId(modelId), baseURL, "", fetcher),
    imageGenerationModel: (modelId) => new VertexImageGenerationModel(googleModelId(modelId), baseURL, "", fetcher),
    videoGenerationModel: (modelId) =>
      new VertexVideoGenerationModel(googleModelId(modelId), isVeoModel(modelId) ? veoBaseURL : baseURL, "", fetcher, interactions),
    musicGenerationModel: (modelId) => new VertexMusicGenerationModel(googleModelId(modelId), baseURL, "", fetcher, interactions),
    realtimeModel: (modelId) =>
      new VertexRealtimeModel(
        googleModelId(modelId),
        auth,
        location,
        apiVersion,
        options.realtimeConnectionFactory,
        options.realtimeURL
          ? assertTrustedEndpoint(options.realtimeURL, {
              label: "Vertex realtimeURL",
              protocols: ["wss"],
              allowedHosts: [apiHost],
              allowUnsafe: options.allowUnsafeEndpoints
            }).toString()
          : undefined,
        options.allowUnsafeEndpoints,
        baseURL.match(/\/(projects\/[^/]+\/locations\/[^/]+)(?:\/|$)/)?.[1] ?? (projectId ? `projects/${projectId}/locations/${location}` : undefined)
      ),
    groundedLanguageModel,
    caches: new VertexContextCachesClient(baseURL, "", fetcher, assertModelLocation),
    batches: new VertexBatchesClient(baseURL, fetcher, () => {
      if (auth.type !== "bearer") throw new ConfigurationError("Vertex batch jobs require Google Cloud bearer credentials and a project-scoped endpoint.");
    }),
    predictionModel: (modelId) => {
      const resource = vertexPublisherResource(modelId);
      if (modelId.startsWith("claude-")) {
        throw new ConfigurationError('Use vertex(claudeModelId) or predictionModel("publishers/anthropic/models/<modelId>") for Claude.');
      }
      if (!resource.startsWith("publishers/google/") && auth.type !== "bearer") {
        throw new ConfigurationError("Vertex partner publisher predictions require Google Cloud bearer credentials.");
      }
      return new VertexPredictionModel(modelId, baseURL, "", fetcher);
    },
    rawFetch
  });
};

export const vertexMcpTools = createMcpToolSet;
export {
  googleCodeExecutionTool,
  googleComputerUseTool,
  googleFileSearchTool,
  googleMapsTool,
  googleSearchTool,
  googleUrlContextTool
} from "@zhivex-ai/gemini/transport";
