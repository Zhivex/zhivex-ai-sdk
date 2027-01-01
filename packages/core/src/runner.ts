/** Compatibility facade. Backend implementations live in dedicated internal modules. */
export {
  SESSION_SCHEMA_VERSION,
  migrateAgentSessionRecord,
  normalizeAgentSession
} from "./session-service/shared.js";
export type {
  AgentSession,
  AgentSessionMigrationTarget,
  FileSessionServiceOptions,
  FileSessionStorePruneOptions,
  FileSessionStorePruneResult,
  PostgresSessionServiceOptions,
  SessionCreateInput,
  SessionEvent,
  SessionEventType,
  SessionLookup,
  SessionSaveOptions,
  SessionService,
  SqliteSessionServiceOptions
} from "./session-service/shared.js";
export { createInMemorySessionService } from "./session-service/memory.js";
export { createFileSessionService, pruneFileSessionStore } from "./session-service/file.js";
export { createSqliteSessionService } from "./session-service/sqlite.js";
export { createPostgresSessionService } from "./session-service/postgres.js";

export { createRunner } from "./runner-runtime.js";
export type {
  CreateRunnerOptions,
  Runner,
  RunnerRunInput,
  RunnerRunOutput,
  RunnerStreamResult
} from "./runner-runtime.js";
export { createChatHandler } from "./chat-handler.js";
export type * from "./chat-handler.js";
