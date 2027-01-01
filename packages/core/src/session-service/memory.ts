import type { AgentSession, SessionService } from "./shared.js";
import {
  appendEventToSession,
  assertExpectedRevision,
  cloneSession,
  createEmptySession,
  normalizeAgentSession,
  sessionKey
} from "./shared.js";

export const createInMemorySessionService = (): SessionService => {
  const sessions = new Map<string, AgentSession>();

  return {
    loadSession(input) {
      const session = sessions.get(sessionKey(input));
      return session ? cloneSession(session) : undefined;
    },

    createSession(input) {
      const session = createEmptySession(input);
      sessions.set(sessionKey(input), cloneSession(session));
      return cloneSession(session);
    },

    saveSession(session, options) {
      assertExpectedRevision(sessions.get(sessionKey(session)), options?.expectedRevision, "AgentSession");
      const normalized = normalizeAgentSession({ ...session, updatedAt: Date.now() });
      const current = sessions.get(sessionKey(normalized));
      sessions.set(sessionKey(normalized), cloneSession({
        ...normalized,
        revision: (current?.revision ?? normalized.revision) + 1
      }));
    },

    appendEvent(input) {
      const existing = sessions.get(sessionKey(input));
      const base = existing ?? createEmptySession(input);
      const next = {
        ...appendEventToSession(base, input.event),
        revision: existing ? base.revision + 1 : 1
      };
      assertExpectedRevision(existing, input.expectedRevision, "AgentSession");
      sessions.set(sessionKey(input), cloneSession(next));
      return cloneSession(next);
    }
  };
};
