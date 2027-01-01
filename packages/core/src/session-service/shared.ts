import { ConflictError, ValidationError } from "../errors.js";
import { canonicalStoreKey } from "../store-key.js";
import type {
  AgentApprovalRequest,
  AgentRunState,
  AgentStatus,
  JsonValue,
  ModelMessage,
  PostgresClientLike,
  SqliteDatabaseLike
} from "../types.js";

export const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const SESSION_SCHEMA_VERSION = 1 as const;

export type SessionEventType =
  | "session-created"
  | "user-message"
  | "agent-run-started"
  | "agent-run-finished"
  | "agent-run-failed"
  | "approval-required";

export interface SessionEvent {
  id: string;
  type: SessionEventType;
  appName: string;
  userId: string;
  sessionId: string;
  createdAt: number;
  runId?: string;
  messages?: ModelMessage[];
  status?: AgentStatus;
  outputText?: string;
  approvals?: AgentApprovalRequest[];
  error?: {
    message: string;
  };
  metadata?: Record<string, JsonValue>;
}

export interface AgentSession {
  schemaVersion: typeof SESSION_SCHEMA_VERSION;
  revision: number;
  appName: string;
  userId: string;
  sessionId: string;
  createdAt: number;
  updatedAt: number;
  metadata?: Record<string, JsonValue>;
  events: SessionEvent[];
  lastRunState?: AgentRunState;
}

export interface SessionLookup {
  appName: string;
  userId: string;
  sessionId: string;
}

export interface SessionCreateInput extends SessionLookup {
  metadata?: Record<string, JsonValue>;
}

export interface SessionSaveOptions {
  expectedRevision?: number;
}

export interface SessionService {
  loadSession(input: SessionLookup): Promise<AgentSession | undefined> | AgentSession | undefined;
  createSession(input: SessionCreateInput): Promise<AgentSession> | AgentSession;
  saveSession(session: AgentSession, options?: SessionSaveOptions): Promise<void> | void;
  appendEvent(input: SessionLookup & { event: SessionEvent; expectedRevision?: number }): Promise<AgentSession> | AgentSession;
}

export interface FileSessionServiceOptions {
  directory: string;
}

export interface SqliteSessionServiceOptions {
  db: SqliteDatabaseLike;
  tableName?: string;
}

export interface PostgresSessionServiceOptions {
  client: PostgresClientLike;
  tableName?: string;
}

export interface FileSessionStorePruneOptions extends FileSessionServiceOptions {
  olderThanMs?: number;
  keepLast?: number;
  now?: number;
  dryRun?: boolean;
}

export interface FileSessionStorePruneResult {
  directory: string;
  dryRun: boolean;
  deletedSessionKeys: string[];
  keptSessionKeys: string[];
}

export type AgentSessionMigrationTarget = typeof SESSION_SCHEMA_VERSION;

export const sessionParts = (input: SessionLookup) =>
  [input.appName, input.userId, input.sessionId] as const;
export const sessionKey = (input: SessionLookup) => canonicalStoreKey("session", sessionParts(input));
export const legacySessionKey = (input: SessionLookup) => `${input.appName}:${input.userId}:${input.sessionId}`;
export const matchesSessionLookup = (session: AgentSession, input: SessionLookup) =>
  session.appName === input.appName &&
  session.userId === input.userId &&
  session.sessionId === input.sessionId;

const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const validateIdentifier = (value: string, fieldName: string): string => {
  if (!identifierPattern.test(value)) {
    throw new ValidationError(`The "${fieldName}" option must match the SQL identifier pattern [A-Za-z_][A-Za-z0-9_]*.`);
  }
  return value;
};

export const getRecordField = (value: unknown, candidates: string[]): unknown => {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  for (const candidate of candidates) {
    if (candidate in record) {
      return record[candidate];
    }
  }

  return undefined;
};

export const parseSessionJson = (value: unknown): AgentSession | undefined => {
  if (!value) {
    return undefined;
  }

  if (typeof value === "string") {
    return normalizeAgentSession(JSON.parse(value) as AgentSession);
  }

  return normalizeAgentSession(value);
};

export const normalizeAgentSession = (value: unknown): AgentSession => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("AgentSession must be an object.");
  }
  const session = value as Partial<AgentSession> & { schemaVersion?: number };
  if (session.schemaVersion !== undefined && session.schemaVersion > SESSION_SCHEMA_VERSION) {
    throw new ValidationError(`Unsupported AgentSession schemaVersion ${session.schemaVersion}.`);
  }
  if (
    typeof session.appName !== "string" ||
    typeof session.userId !== "string" ||
    typeof session.sessionId !== "string" ||
    typeof session.createdAt !== "number" ||
    typeof session.updatedAt !== "number" ||
    !Array.isArray(session.events)
  ) {
    throw new ValidationError("AgentSession is missing required fields.");
  }
  return {
    schemaVersion: SESSION_SCHEMA_VERSION,
    revision: typeof session.revision === "number" ? session.revision : 1,
    appName: session.appName,
    userId: session.userId,
    sessionId: session.sessionId,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    metadata: session.metadata ? cloneJson(session.metadata) : undefined,
    events: cloneJson(session.events),
    lastRunState: session.lastRunState ? cloneJson(session.lastRunState) : undefined
  };
};

export const migrateAgentSessionRecord = (
  value: unknown,
  targetVersion: AgentSessionMigrationTarget = SESSION_SCHEMA_VERSION
): AgentSession => {
  if (targetVersion !== SESSION_SCHEMA_VERSION) {
    throw new ValidationError(`Unsupported AgentSession migration target ${targetVersion}.`);
  }
  return normalizeAgentSession(value);
};

export const assertExpectedRevision = (
  current: { revision: number } | undefined,
  expectedRevision: number | undefined,
  resource: string
) => {
  if (expectedRevision !== undefined && (current?.revision ?? 0) !== expectedRevision) {
    throw new ConflictError(`${resource} revision conflict.`);
  }
};

export const cloneSession = (session: AgentSession): AgentSession => cloneJson(normalizeAgentSession(session));

export const createEmptySession = (input: SessionCreateInput): AgentSession => {
  const now = Date.now();
  return {
    schemaVersion: SESSION_SCHEMA_VERSION,
    revision: 1,
    appName: input.appName,
    userId: input.userId,
    sessionId: input.sessionId,
    createdAt: now,
    updatedAt: now,
    metadata: input.metadata ? cloneJson(input.metadata) : undefined,
    events: []
  };
};

export const appendEventToSession = (session: AgentSession, event: SessionEvent): AgentSession => ({
  ...normalizeAgentSession(session),
  schemaVersion: SESSION_SCHEMA_VERSION,
  updatedAt: Date.now(),
  events: [...session.events, cloneJson(event)]
});
