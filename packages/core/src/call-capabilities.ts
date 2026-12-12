import { UnsupportedFeatureError, ValidationError } from "./errors.js";
import type { LanguageModel, ModelMessage, ModelGenerateInput, ReasoningConfig } from "./types.js";

export type CallModel = Pick<LanguageModel, "provider" | "modelId" | "capabilities">;

// Resolve a view for validation only. Keep the adapter instance intact for dispatch and telemetry.
export const callModel = (model: LanguageModel, providerOptions: ModelGenerateInput["providerOptions"]): CallModel =>
  model.resolveCapabilities
    ? { provider: model.provider, modelId: model.modelId, capabilities: model.resolveCapabilities({ providerOptions }) }
    : model;

export const validateInputParts = (model: CallModel, messages: ModelMessage[]) => {
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "image" && !model.capabilities.vision) {
        throw new UnsupportedFeatureError(
          `Model "${model.provider}/${model.modelId}" does not support image inputs.`
        );
      }

      if (part.type === "audio" && message.role !== "assistant" && !model.capabilities.audioInput) {
        throw new UnsupportedFeatureError(
          `Model "${model.provider}/${model.modelId}" does not support audio inputs.`
        );
      }

      if (part.type === "file" && !model.capabilities.files) {
        throw new UnsupportedFeatureError(
          `Model "${model.provider}/${model.modelId}" does not support file inputs.`
        );
      }

      if (part.type === "tool-call" || part.type === "tool-result") {
        if (!model.capabilities.tools) {
          throw new UnsupportedFeatureError(
            `Model "${model.provider}/${model.modelId}" does not support tool calling.`
          );
        }
      }
    }
  }
};

export const validateReasoningConfig = (reasoning?: ReasoningConfig) => {
  if (!reasoning) return;
  if (
    reasoning.effort === undefined &&
    reasoning.mode === undefined &&
    reasoning.context === undefined &&
    reasoning.budgetTokens === undefined &&
    reasoning.includeThoughts === undefined
  ) {
    throw new ValidationError('The "reasoning" config must include at least one supported field.');
  }

  if (
    reasoning.budgetTokens !== undefined &&
    (!Number.isInteger(reasoning.budgetTokens) || reasoning.budgetTokens <= 0)
  ) {
    throw new ValidationError('The "reasoning.budgetTokens" field must be a positive integer.');
  }
};

export const validateReasoningSupport = (model: CallModel, reasoning?: ReasoningConfig) => {
  if (!reasoning) return;
  const { capabilities } = model;
  if (!capabilities.reasoning) {
    throw new UnsupportedFeatureError(
      `Model "${model.provider}/${model.modelId}" does not support reasoning.`
    );
  }

  if (
    reasoning.effort !== undefined &&
    ((capabilities.reasoningEfforts !== undefined &&
      !capabilities.reasoningEfforts.includes(reasoning.effort)) ||
      (reasoning.effort === "max" && capabilities.reasoningEfforts === undefined))
  ) {
    throw new UnsupportedFeatureError(
      `Model "${model.provider}/${model.modelId}" does not support reasoning effort "${reasoning.effort}".`
    );
  }

  if (
    reasoning.mode !== undefined &&
    !capabilities.reasoningModes?.includes(reasoning.mode)
  ) {
    throw new UnsupportedFeatureError(
      `Model "${model.provider}/${model.modelId}" does not support reasoning mode "${reasoning.mode}".`
    );
  }

  if (
    reasoning.context !== undefined &&
    !capabilities.reasoningContexts?.includes(reasoning.context)
  ) {
    throw new UnsupportedFeatureError(
      `Model "${model.provider}/${model.modelId}" does not support reasoning context "${reasoning.context}".`
    );
  }
};
