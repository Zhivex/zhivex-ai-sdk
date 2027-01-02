import { describe, expect, it } from "vitest";
import { migrateAgentRunState, normalizeAgentRunState } from "../src/agent-state.js";
import { createAgentRunStateMigrationChain, type AgentRunStateMigration } from "../src/agent-state-migrations.js";

const step = (from: number, to: number, calls: string[] = []): AgentRunStateMigration => ({
  from, to,
  validate: state => { calls.push(`validate ${from}`); if (state.invalid) throw new Error(`invalid v${from}`); },
  migrate: state => { calls.push(`${from}->${to}`); return { ...state, schemaVersion: to, [`v${to}`]: true }; }
});

describe("AgentRunState migration chain", () => {
  it("applies each step in order up to the target", () => {
    const calls: string[] = [];
    const chain = createAgentRunStateMigrationChain([step(0, 1, calls), step(1, 2, calls), step(2, 3, calls)]);
    const legacy = { runId: "run" };
    expect(chain.latestVersion).toBe(3);
    expect(chain.migrate(legacy)).toEqual({ runId: "run", schemaVersion: 3, v1: true, v2: true, v3: true });
    expect(legacy).toEqual({ runId: "run" });
    expect(calls).toEqual(["validate 0", "0->1", "validate 1", "1->2", "validate 2", "2->3"]);
    expect(chain.migrate({ schemaVersion: 1 }, 2)).toEqual({ schemaVersion: 2, v2: true });
    const current = { schemaVersion: 3 };
    expect(chain.migrate(current)).toBe(current);
  });

  it("rejects unknown versions, downgrades and invalid documents", () => {
    const chain = createAgentRunStateMigrationChain([step(1, 2), step(2, 3)]);
    expect(() => chain.migrate({ schemaVersion: 4 })).toThrow("Unsupported AgentRunState schemaVersion 4.");
    expect(() => chain.migrate({ schemaVersion: 0 })).toThrow("must be 1 or 2 or 3");
    expect(() => chain.migrate({})).toThrow("must be 1 or 2 or 3");
    expect(() => chain.migrate({ schemaVersion: 3 }, 2)).toThrow("cannot be migrated back");
    expect(() => chain.migrate({ schemaVersion: 2 }, 9)).toThrow("Unsupported AgentRunState migration target 9.");
    const checked = createAgentRunStateMigrationChain([step(0, 1), step(1, 2)]);
    expect(() => checked.migrate({ schemaVersion: 1, invalid: true })).toThrow("invalid v1");
  });

  it("rejects broken chains and steps that miss their target", () => {
    expect(() => createAgentRunStateMigrationChain([])).toThrow("at least one step");
    expect(() => createAgentRunStateMigrationChain([step(2, 1)])).toThrow("must move forward");
    expect(() => createAgentRunStateMigrationChain([step(0, 1), step(2, 3)])).toThrow("gap between 1 and 2");
    const broken = createAgentRunStateMigrationChain([{ from: 0, to: 1, migrate: state => state }]);
    expect(() => broken.migrate({})).toThrow("did not produce schemaVersion 1");
  });
});

describe("migrateAgentRunState", () => {
  const legacy = { runId: "run", provider: "p", modelId: "m", status: "completed", messages: [], steps: [], toolResults: [], currentStep: 0, maxSteps: 1, outputText: "", pendingApprovals: [] };

  it("preserves the serialized shape of migrated and current states", () => {
    expect(JSON.stringify(migrateAgentRunState(legacy))).toBe(JSON.stringify({ ...legacy, schemaVersion: 1, revision: 0 }));
    const current = { revision: 4, ...legacy, schemaVersion: 1 };
    expect(JSON.stringify(migrateAgentRunState(current, 1))).toBe(JSON.stringify(current));
    expect(JSON.stringify(normalizeAgentRunState({ ...legacy, revision: 2 }))).toBe(JSON.stringify({ ...legacy, revision: 2, schemaVersion: 1 }));
  });

  it("validates legacy input before and after serialization", () => {
    expect(() => migrateAgentRunState({ ...legacy, updatedAt: Number.NaN })).toThrow("updatedAt");
    expect(() => migrateAgentRunState({ ...legacy, revision: null })).toThrow("revision");
    expect(() => migrateAgentRunState({ ...legacy, toJSON: () => ({ ...legacy, status: "nope" }) })).toThrow("status");
    expect(() => migrateAgentRunState({ ...legacy, toJSON: () => ({ ...legacy, schemaVersion: 2 }) })).toThrow("Unsupported AgentRunState schemaVersion 2.");
    expect(() => migrateAgentRunState(null)).toThrow("payload must be an object");
    expect(() => migrateAgentRunState(legacy, 2 as 1)).toThrow("Unsupported AgentRunState migration target 2.");
  });
});
