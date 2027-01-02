import type {
  AgentDefinition,
  AgentGuardrailTrigger,
  AgentRunState,
  LanguageModel
} from "../types.js";
import { evaluateGuardrails } from "./shared.js";
import {
  emitTelemetryEvent
} from "./telemetry.js";

export { applyGuardrailFailure } from "./shared.js";

export const runGuardrails = async <TModel extends LanguageModel, TRequest>(
  agent: AgentDefinition<TModel>,
  state: AgentRunState,
  stage: "input" | "output",
  guardrails: ReadonlyArray<((request: TRequest) => AgentGuardrailTrigger | void | Promise<AgentGuardrailTrigger | void>)> | undefined,
  requestFactory: (index: number) => TRequest
): Promise<AgentGuardrailTrigger | undefined> =>
  evaluateGuardrails(state, stage, guardrails, requestFactory, (event) => emitTelemetryEvent(agent, event));
