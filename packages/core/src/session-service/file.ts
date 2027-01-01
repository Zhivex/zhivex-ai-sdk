import { promises as fs } from "node:fs";
import path from "node:path";

import { canonicalStoreFileStem, ensurePrivateDirectory, writePrivateFile } from "../store-security.js";
import type { AgentSession, FileSessionServiceOptions, FileSessionStorePruneOptions, FileSessionStorePruneResult, SessionLookup, SessionSaveOptions, SessionService } from "./shared.js";
import {
  SESSION_SCHEMA_VERSION,
  appendEventToSession,
  assertExpectedRevision,
  cloneSession,
  createEmptySession,
  matchesSessionLookup,
  normalizeAgentSession,
  sessionKey,
  sessionParts
} from "./shared.js";

const fileNameForSession = (input: SessionLookup): string =>
  `${canonicalStoreFileStem("session", sessionParts(input))}.json`;

const legacyFileNameForSession = (input: SessionLookup): string =>
  sessionParts(input).map((part) => encodeURIComponent(part)).join("__") + ".json";

export const createFileSessionService = (options: FileSessionServiceOptions): SessionService => {
  const filePath = (input: SessionLookup) => path.join(options.directory, fileNameForSession(input));
  const legacyFilePath = (input: SessionLookup) => path.join(options.directory, legacyFileNameForSession(input));
  const load = async (input: SessionLookup): Promise<AgentSession | undefined> => {
    for (const candidate of [filePath(input), legacyFilePath(input)]) {
      try {
        const content = await fs.readFile(candidate, "utf8");
        const session = normalizeAgentSession(JSON.parse(content) as AgentSession);
        if (matchesSessionLookup(session, input)) {
          return session;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    }
    return undefined;
  };
  const writeSession = async (session: AgentSession, saveOptions?: SessionSaveOptions): Promise<AgentSession> => {
    const existing = await load(session);
    assertExpectedRevision(existing, saveOptions?.expectedRevision, "AgentSession");
    const next = normalizeAgentSession({ ...session, schemaVersion: SESSION_SCHEMA_VERSION, updatedAt: Date.now() });
    next.revision = existing ? existing.revision + 1 : next.revision;
    await ensurePrivateDirectory(options.directory);
    await writePrivateFile(filePath(next), JSON.stringify(next, null, 2));
    try {
      const legacy = normalizeAgentSession(
        JSON.parse(await fs.readFile(legacyFilePath(next), "utf8")) as AgentSession
      );
      if (matchesSessionLookup(legacy, next)) {
        await fs.unlink(legacyFilePath(next));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    return cloneSession(next);
  };
  const sessionLocks = new Map<string, Promise<void>>();
  const withSessionLock = async <T>(key: string, operation: () => Promise<T>): Promise<T> => {
    const previous = sessionLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate, () => gate);
    sessionLocks.set(key, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (sessionLocks.get(key) === tail) sessionLocks.delete(key);
    }
  };

  return {
    async loadSession(input) {
      return load(input);
    },

    async createSession(input) {
      return withSessionLock(sessionKey(input), () => writeSession(createEmptySession(input)));
    },

    async saveSession(session, options) {
      await withSessionLock(sessionKey(session), () => writeSession(session, options));
    },

    async appendEvent(input) {
      return withSessionLock(sessionKey(input), async () => {
        const existing = await load(input);
        assertExpectedRevision(existing, input.expectedRevision, "AgentSession");
        const base = existing ?? createEmptySession(input);
        return writeSession(
          appendEventToSession(base, input.event),
          input.expectedRevision === undefined ? undefined : { expectedRevision: input.expectedRevision }
        );
      });
    }
  };
};

export const pruneFileSessionStore = async (
  options: FileSessionStorePruneOptions
): Promise<FileSessionStorePruneResult> => {
  const now = options.now ?? Date.now();
  const dryRun = options.dryRun ?? true;
  let entries: string[];
  try {
    entries = await fs.readdir(options.directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { directory: options.directory, dryRun, deletedSessionKeys: [], keptSessionKeys: [] };
    }
    throw error;
  }

  const sessions = new Map<string, { filePaths: string[]; key: string; updatedAt: number }>();
  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const filePath = path.join(options.directory, entry);
    const session = normalizeAgentSession(JSON.parse(await fs.readFile(filePath, "utf8")) as AgentSession);
    const key = sessionKey(session);
    const existing = sessions.get(key);
    sessions.set(key, {
      filePaths: [...(existing?.filePaths ?? []), filePath],
      key,
      updatedAt: entry === fileNameForSession(session) || !existing ? session.updatedAt : existing.updatedAt
    });
  }

  const sorted = [...sessions.values()].sort(
    (left, right) => right.updatedAt - left.updatedAt || left.key.localeCompare(right.key)
  );
  const keepByCount = new Set(
    options.keepLast === undefined ? [] : sorted.slice(0, Math.max(0, options.keepLast)).map((session) => session.key)
  );
  const shouldDelete = (session: { key: string; updatedAt: number }) =>
    !keepByCount.has(session.key) &&
    (options.olderThanMs !== undefined ? now - session.updatedAt > options.olderThanMs : options.keepLast !== undefined);

  const deleted = sorted.filter(shouldDelete);
  if (!dryRun) {
    for (const session of deleted) {
      for (const filePath of session.filePaths) {
        await fs.unlink(filePath);
      }
    }
  }

  return {
    directory: options.directory,
    dryRun,
    deletedSessionKeys: deleted.map((session) => session.key),
    keptSessionKeys: sorted.filter((session) => !shouldDelete(session)).map((session) => session.key)
  };
};

