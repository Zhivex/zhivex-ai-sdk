/** Focused experimental surface; preserves the root implementation identities. */
export {
  AdvancedToolRegistry,
  createAdvancedToolRegistry,
  createHttpTool,
  createToolPermissionPreset,
  createToolTestFixture,
  inspectToolRegistry,
  recordToolTestFixture,
  runToolTestFixture,
  testToolDefinition,
  testToolRegistry
} from "./advanced-tool-registry.js";
export { experimentalRawProviderOptions } from "./raw-provider-options.js";
export {
  googleCodeExecutionTool,
  googleComputerUseTool,
  googleFileSearchTool,
  googleMapsTool,
  googleSearchTool,
  googleUrlContextTool
} from "./google.js";
export type { ExperimentalRawProviderOptions } from "./raw-provider-options.js";
export { runComputerUse, ComputerUseExecutionError } from "./computer-use.js";
export { createEgressPolicy, EgressDeniedError, enforceEgressPolicy } from "./egress-policy.js";
export type {
  EgressAllowRule,
  EgressAuditRecord,
  EgressCallTarget,
  EgressDeclaration,
  EgressPolicy,
  EgressPolicyOptions
} from "./egress-policy.js";
export type { ComputerUseCallbackContext, ComputerAction, ComputerUseEnvironment, ComputerUseResult, RunComputerUseOptions } from "./computer-use.js";

export { experimentalDecisionHelpers } from "./decision-helpers.js";
export type { DecisionMediaSource, DecisionMediaResolution, DecisionAudioPart, DecisionVideoPart, DecisionDocumentPart, DecisionImageDetail, DecisionPromptCacheBreakpoint, DecisionPromptCacheOptions, DecisionTextPart, DecisionImagePart, DecisionJsonPart, DecisionContentPart, DecisionQuestionPart, DecisionQuestionInstructions, DecisionScoreLevel, DecisionToolStatus, DecisionInputMessage, DecisionQuestion, DecisionQuestions, DecisionEvidence, DecisionInput, DecisionCapabilities, DecisionAnswer, DecisionResult, DecisionModel } from "./decisions.js";

export { createReasoningReader, getReasoning, getReasoningText, readReasoning } from "./reasoning-reader.js";
export type { ReasoningBlock, ReasoningContent, ReasoningReader, ReasoningSource } from "./reasoning-reader.js";
export { redactReasoning } from "./generation-redaction.js";
export type { ReasoningRedactionOptions } from "./generation-redaction.js";
