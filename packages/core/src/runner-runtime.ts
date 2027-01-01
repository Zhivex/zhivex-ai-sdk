import { resumeAgent, runAgent, streamAgent } from "./agent.js";
import { ConflictError } from "./errors.js";
import { normalizeMessages } from "./normalize-messages.js";
import { createTextMessage, serializeJsonValue } from "./messages.js";
import { createSecureId } from "#secure-id";
import {
  cloneJson,
  cloneSession,
  type AgentSession,
  type SessionCreateInput,
  type SessionEvent,
  type SessionEventType,
  type SessionLookup,
  type SessionService
} from "./session-service/shared.js";
import type {
  AgentDefinition,
  AgentRunInput,
  AgentRunOutput,
  AgentRunState,
  AgentStreamEvent,
  JsonValue,
  LanguageModel,
  ModelMessage
} from "./types.js";

const randomId = createSecureId;

export type RunnerRunInput<TModel extends LanguageModel = LanguageModel> = Omit<
  AgentRunInput<TModel>,
  "state" | "handoff" | "parentRunId"
> & {
  userId: string;
  sessionId?: string;
  sessionMetadata?: Record<string, JsonValue>;
  eventMetadata?: Record<string, JsonValue>;
};

export interface RunnerRunOutput {
  session: AgentSession;
  output: AgentRunOutput;
}

export interface RunnerStreamResult {
  session: Promise<AgentSession>;
  eventStream: AsyncIterable<AgentStreamEvent>;
  textStream: AsyncIterable<string>;
  collect: () => Promise<RunnerRunOutput>;
}

export interface Runner<TModel extends LanguageModel = LanguageModel> {
  run(input: RunnerRunInput<TModel>): Promise<RunnerRunOutput>;
  stream(input: RunnerRunInput<TModel>): RunnerStreamResult;
}

export interface CreateRunnerOptions<TModel extends LanguageModel = LanguageModel> {
  appName: string;
  agent: AgentDefinition<TModel>;
  sessionService: SessionService;
  defaults?: Partial<Omit<AgentRunInput<TModel>, "state" | "handoff" | "parentRunId">>;
}

const toSessionEvent = (
  type: SessionEventType,
  input: Omit<SessionEvent, "id" | "type" | "createdAt">
): SessionEvent => ({
  ...input,
  id: randomId("evt"),
  type,
  createdAt: Date.now()
});

const loadOrCreateSession = async (
  sessionService: SessionService,
  input: SessionCreateInput
): Promise<AgentSession> => {
  const loaded = await sessionService.loadSession(input);
  if (loaded) {
    return loaded;
  }

  await sessionService.createSession(input);
  const event = toSessionEvent("session-created", {
    appName: input.appName,
    userId: input.userId,
    sessionId: input.sessionId,
    metadata: input.metadata
  });
  return sessionService.appendEvent({ ...input, event });
};

const messagesFromSession = (session: AgentSession): ModelMessage[] =>
  session.events.flatMap((event): ModelMessage[] => {
    if (event.type === "user-message") {
      return event.messages ? cloneJson(event.messages) : [];
    }

    if (event.type === "agent-run-finished" && event.outputText) {
      return [createTextMessage("assistant", event.outputText)];
    }

    return [];
  });

const messagesFromInput = (input: RunnerRunInput): ModelMessage[] =>
  normalizeMessages({
    prompt: input.prompt,
    messages: input.messages,
    system: input.system
  });

const appendEvent = async (
  service: SessionService,
  session: AgentSession,
  event: SessionEvent,
  fence = false
): Promise<AgentSession> =>
  service.appendEvent({
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    event,
    ...(fence ? { expectedRevision: session.revision } : {})
  });

const saveRunState = async (
  service: SessionService,
  session: AgentSession,
  state: AgentRunState,
  fence = false
): Promise<AgentSession> => {
  const next: AgentSession = {
    ...session,
    updatedAt: Date.now(),
    lastRunState: cloneJson(state)
  };
  await service.saveSession(next, fence ? { expectedRevision: session.revision } : undefined);
  return cloneSession(fence ? { ...next, revision: session.revision + 1 } : next);
};

const persistRunFailure = async (
  service: SessionService,
  session: AgentSession,
  error: unknown,
  metadata: Record<string, JsonValue> | undefined,
  fence = false
): Promise<never> => {
  try {
    const failedSession = await appendEvent(service, session, createRunFailedEvent(session, error, metadata), fence);
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
      session: failedSession
    });
  } catch (persistError) {
    if (persistError instanceof ConflictError) throw error;
    throw persistError;
  }
};

const createRunStartedEvent = (session: AgentSession, metadata?: Record<string, JsonValue>): SessionEvent =>
  toSessionEvent("agent-run-started", {
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    metadata
  });

const createRunFinishedEvent = (
  session: AgentSession,
  output: AgentRunOutput,
  metadata?: Record<string, JsonValue>
): SessionEvent =>
  toSessionEvent("agent-run-finished", {
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    runId: output.state.runId,
    status: output.status,
    outputText: output.steps.at(-1)?.response?.text ?? output.outputText,
    metadata
  });

const createRunFailedEvent = (session: AgentSession, error: unknown, metadata?: Record<string, JsonValue>): SessionEvent =>
  toSessionEvent("agent-run-failed", {
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    error: {
      message: error instanceof Error ? error.message : String(error)
    },
    metadata
  });

const createApprovalEvent = (
  session: AgentSession,
  output: AgentRunOutput,
  metadata?: Record<string, JsonValue>
): SessionEvent | undefined => {
  if (!output.state.pendingApprovals.length) {
    return undefined;
  }

  return toSessionEvent("approval-required", {
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    runId: output.state.runId,
    approvals: cloneJson(output.state.pendingApprovals),
    metadata
  });
};

const toSerializableMetadata = (metadata: Record<string, JsonValue> | undefined): Record<string, JsonValue> | undefined =>
  metadata ? (serializeJsonValue(metadata) as Record<string, JsonValue>) : undefined;

/** Internal access for the chat handler, so it can validate and resume one session snapshot. */
export interface RunnerInternals<TModel extends LanguageModel = LanguageModel> {
  loadSession(input: Omit<SessionLookup, "appName">): Promise<AgentSession | undefined>;
  stream(input: RunnerRunInput<TModel>, snapshot?: AgentSession): RunnerStreamResult;
}

const runnerInternals = new WeakMap<object, RunnerInternals<any>>();

export const getRunnerInternals = <TModel extends LanguageModel>(runner: Runner<TModel>): RunnerInternals<TModel> | undefined =>
  runnerInternals.get(runner);

export const createRunner = <TModel extends LanguageModel>(
  options: CreateRunnerOptions<TModel>
): Runner<TModel> => {
  const resolveSession = async (input: RunnerRunInput<TModel>) =>
    loadOrCreateSession(options.sessionService, {
      appName: options.appName,
      userId: input.userId,
      sessionId: input.sessionId ?? randomId("sess"),
      metadata: toSerializableMetadata(input.sessionMetadata)
    });

  const createAgentInput = (session: AgentSession, input: RunnerRunInput<TModel>): AgentRunInput<TModel> => {
    const { userId: _userId, sessionId: _sessionId, sessionMetadata: _sessionMetadata, eventMetadata: _eventMetadata, ...agentInput } = input;
    const messages = messagesFromInput(input);

    if (input.approvals?.length && session.lastRunState) {
      return {
        ...options.defaults,
        ...agentInput,
        state: session.lastRunState,
        approvals: input.approvals
      } as AgentRunInput<TModel>;
    }

    return {
      ...options.defaults,
      ...agentInput,
      prompt: undefined,
      system: undefined,
      messages: [...messagesFromSession(session), ...messages]
    } as AgentRunInput<TModel>;
  };

  const recordUserMessage = async (
    session: AgentSession,
    input: RunnerRunInput<TModel>,
    fence: boolean
  ): Promise<AgentSession> => {
    if (input.approvals?.length && !input.prompt && !input.messages?.length) {
      return session;
    }

    const messages = messagesFromInput(input).filter((message) => message.role !== "system");
    if (!messages.length) {
      return session;
    }

    return appendEvent(
      options.sessionService,
      session,
      toSessionEvent("user-message", {
        appName: session.appName,
        userId: session.userId,
        sessionId: session.sessionId,
        messages,
        metadata: toSerializableMetadata(input.eventMetadata)
      }),
      fence
    );
  };

  const finalizeSuccessfulRun = async (
    session: AgentSession,
    output: AgentRunOutput,
    metadata: Record<string, JsonValue> | undefined,
    fence: boolean
  ): Promise<AgentSession> => {
    let next = await appendEvent(options.sessionService, session, createRunFinishedEvent(session, output, metadata), fence);
    const approvalEvent = createApprovalEvent(next, output, metadata);
    if (approvalEvent) {
      next = await appendEvent(options.sessionService, next, approvalEvent, fence);
    }
    return saveRunState(options.sessionService, next, output.state, fence);
  };

  const streamRun = (input: RunnerRunInput<TModel>, snapshot?: AgentSession, fromHandler = false): RunnerStreamResult => {
    const setup = (async () => {
      const initialSession = snapshot ?? await resolveSession(input);
      const fence = Boolean(input.approvals?.length && initialSession.lastRunState);
      let session = await recordUserMessage(initialSession, input, fence);
      session = await appendEvent(
        options.sessionService,
        session,
        createRunStartedEvent(session, toSerializableMetadata(input.eventMetadata)),
        fence
      );
      const agentInput = createAgentInput(initialSession, input);
      if (fromHandler) {
        // The handler decides between a fresh turn and a resume, whatever the defaults hold.
        if (fence) {
          delete agentInput.prompt;
          delete agentInput.messages;
          delete agentInput.system;
          delete agentInput.idempotencyKey;
          delete agentInput.runId;
        } else {
          delete agentInput.approvals;
        }
      }
      const stream =
        input.approvals?.length && initialSession.lastRunState
          ? streamAgent(options.agent, agentInput as AgentRunInput<TModel> & { state: AgentRunState })
          : streamAgent(options.agent, agentInput);

      return { session, stream, fence };
    })();

    const collect = async (): Promise<RunnerRunOutput> => {
      const { session, stream, fence } = await setup;
      try {
        const output = await stream.collect();
        const finalSession = await finalizeSuccessfulRun(session, output, toSerializableMetadata(input.eventMetadata), fence);
        return { session: finalSession, output };
      } catch (error) {
        return persistRunFailure(options.sessionService, session, error, toSerializableMetadata(input.eventMetadata), fence);
      }
    };

    return {
      session: setup.then(({ session }) => session),
      eventStream: (async function* () {
        const { stream } = await setup;
        for await (const event of stream.eventStream) {
          yield event;
        }
      })(),
      textStream: (async function* () {
        const { stream } = await setup;
        for await (const chunk of stream.textStream) {
          yield chunk;
        }
      })(),
      collect
    };
  };

  const runner: Runner<TModel> = {
    async run(input) {
      const initialSession = await resolveSession(input);
      // Fence only a resume of the loaded snapshot. Fresh runs, including
      // parallel workflow branches that share a session, keep append semantics.
      const fence = Boolean(input.approvals?.length && initialSession.lastRunState);
      let session = await recordUserMessage(initialSession, input, fence);
      session = await appendEvent(
        options.sessionService,
        session,
        createRunStartedEvent(session, toSerializableMetadata(input.eventMetadata)),
        fence
      );

      try {
        const agentInput = createAgentInput(initialSession, input);
        const output =
          input.approvals?.length && initialSession.lastRunState
            ? await resumeAgent(options.agent, agentInput as AgentRunInput<TModel> & { state: AgentRunState })
            : await runAgent(options.agent, agentInput);
        const finalSession = await finalizeSuccessfulRun(session, output, toSerializableMetadata(input.eventMetadata), fence);
        return {
          session: finalSession,
          output
        };
      } catch (error) {
        return persistRunFailure(options.sessionService, session, error, toSerializableMetadata(input.eventMetadata), fence);
      }
    },

    stream(input) {
      return streamRun(input);
    }
  };
  runnerInternals.set(runner, {
    loadSession: async ({ userId, sessionId }) =>
      options.sessionService.loadSession({ appName: options.appName, userId, sessionId }),
    stream(input: RunnerRunInput<TModel>, snapshot?: AgentSession) {
      return streamRun(input, snapshot, true);
    }
  });
  return runner;
};
export type { AgentSession, SessionService };
