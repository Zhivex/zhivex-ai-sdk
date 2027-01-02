import { adaptStandardSchema, adaptStandardValidator, isStandardSchema } from "../standard-schema.js";
import type {
  StandardAgentDefinition,
  AgentDefinition,
  LanguageModel,
  PrepareSubagentsForAgentOptions
} from "../types.js";
import {
  cloneMetadata
} from "./common.js";

export function createAgent<
  TModel extends AgentDefinition["model"],
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  definition: AgentDefinition<TModel, TContext, TOutput, TContextInput>
): AgentDefinition<TModel, TContext, TOutput, TContextInput>;
export function createAgent<
  TModel extends AgentDefinition["model"],
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  definition: StandardAgentDefinition<TModel, TContext, TOutput, TContextInput>
): AgentDefinition<TModel, TContext, TOutput, TContextInput>;
// Repeated so Parameters<> and ReturnType<> keep describing the Zod signature.
export function createAgent<
  TModel extends AgentDefinition["model"],
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  definition: AgentDefinition<TModel, TContext, TOutput, TContextInput>
): AgentDefinition<TModel, TContext, TOutput, TContextInput>;
export function createAgent(definition: AgentDefinition<any, any, any, any> | (Omit<AgentDefinition<any, any, any, any>, "contextSchema" | "outputSchema"> & { contextSchema?: any; outputSchema?: any })): AgentDefinition {
  const { contextSchema, outputSchema } = definition;
  if (isStandardSchema(contextSchema) || isStandardSchema(outputSchema)) {
    const { outputJsonSchema, ...rest } = definition as AgentDefinition & { outputJsonSchema?: Record<string, unknown> };
    return {
      ...rest,
      ...(isStandardSchema(contextSchema) ? { contextSchema: adaptStandardValidator(contextSchema) } : {}),
      ...(isStandardSchema(outputSchema) ? { outputSchema: adaptStandardSchema(outputSchema, outputJsonSchema) } : {}),
      metadata: cloneMetadata(definition.metadata)
    };
  }
  return {
    ...definition,
    metadata: cloneMetadata(definition.metadata)
  };
}

export const prepareSubagentsForAgent = <TModel extends LanguageModel>(
  agent: AgentDefinition<TModel>,
  options: PrepareSubagentsForAgentOptions = {}
): AgentDefinition<TModel> => {
  const store = options.store ?? agent.store;
  const memory = options.memory ?? agent.memory;
  const onTelemetryEvent = options.onTelemetryEvent ?? agent.onTelemetryEvent;
  const toolApprovalPolicy = options.toolApprovalPolicy ?? agent.toolApprovalPolicy;
  const toolExecution = options.toolExecution ?? agent.toolExecution;
  const executionEnvironment = options.executionEnvironment ?? agent.executionEnvironment;
  const compaction = options.compaction ?? agent.compaction;
  const defaultMetadata = cloneMetadata(agent.metadata, options.metadata);

  return {
    ...agent,
    metadata: cloneMetadata(agent.metadata),
    subagents: (agent.subagents ?? []).map((subagent) => ({
      ...subagent,
      metadata: cloneMetadata(defaultMetadata, subagent.metadata),
      agent: {
        ...subagent.agent,
        store: subagent.agent.store ?? store,
        memory: subagent.agent.memory ?? memory,
        onTelemetryEvent: subagent.agent.onTelemetryEvent ?? onTelemetryEvent,
        toolApprovalPolicy: subagent.agent.toolApprovalPolicy ?? toolApprovalPolicy,
        toolExecution: subagent.agent.toolExecution ?? toolExecution,
        egressPolicy: subagent.agent.egressPolicy ?? agent.egressPolicy,
        egress: subagent.agent.egress ?? agent.egress,
        redaction: subagent.agent.redaction !== undefined ? subagent.agent.redaction : agent.redaction,
        executionEnvironment: subagent.agent.executionEnvironment ?? executionEnvironment,
        compaction: subagent.agent.compaction ?? compaction,
        metadata: cloneMetadata(defaultMetadata, subagent.agent.metadata)
      }
    }))
  };
};
