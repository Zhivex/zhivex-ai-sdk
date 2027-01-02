import { ValidationError } from "./errors.js";

export type AgentRunStateDocument = Record<string, unknown>;

/** Internal version assigned to legacy states persisted without `schemaVersion`. */
export const UNVERSIONED_AGENT_RUN_STATE = 0;

/** One forward step of the persisted AgentRunState schema. */
export interface AgentRunStateMigration {
  from: number;
  to: number;
  /** Validates a document at `from` before it is transformed. */
  validate?(state: AgentRunStateDocument): void;
  /** Returns the document at `to`. Must not mutate its argument. */
  migrate(state: AgentRunStateDocument): AgentRunStateDocument;
}

export interface AgentRunStateMigrationChain {
  readonly latestVersion: number;
  /** Reads the chain version of a document, rejecting versions the chain cannot read. */
  versionOf(state: AgentRunStateDocument): number;
  supports(version: unknown): version is number;
  /** Applies every step between the document's version and `targetVersion`, in order. */
  migrate(state: AgentRunStateDocument, targetVersion?: number): AgentRunStateDocument;
}

const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * Builds a contiguous, forward-only migration chain. Steps must be ordered and
 * adjacent, so a new schema version only appends one step.
 */
export const createAgentRunStateMigrationChain = (steps: readonly AgentRunStateMigration[]): AgentRunStateMigrationChain => {
  if (!steps.length) throw new ValidationError("AgentRunState migration chain requires at least one step.");
  const byVersion = new Map<number, AgentRunStateMigration>();
  steps.forEach((step, index) => {
    if (!isVersion(step.from) || !isVersion(step.to) || step.to <= step.from) {
      throw new ValidationError(`AgentRunState migration ${step.from} -> ${step.to} must move forward between schema versions.`);
    }
    const previous = steps[index - 1];
    if (previous && previous.to !== step.from) {
      throw new ValidationError(`AgentRunState migration chain has a gap between ${previous.to} and ${step.from}.`);
    }
    byVersion.set(step.from, step);
  });
  const latestVersion = steps[steps.length - 1]!.to;
  const first = steps[0]!.from;
  const readable = [...(first === UNVERSIONED_AGENT_RUN_STATE ? [] : [first]), ...steps.map(step => step.to)];
  const supports = (version: unknown): version is number => typeof version === "number" && readable.includes(version);

  const versionOf = (state: AgentRunStateDocument): number => {
    const version = state.schemaVersion;
    if (version === undefined && byVersion.has(UNVERSIONED_AGENT_RUN_STATE)) return UNVERSIONED_AGENT_RUN_STATE;
    if (supports(version)) return version;
    if (typeof version === "number" && version > latestVersion) {
      throw new ValidationError(`Unsupported AgentRunState schemaVersion ${version}.`);
    }
    throw new ValidationError(
      `AgentRunState schemaVersion must be ${readable.join(" or ")}; only states without schemaVersion are treated as legacy.`
    );
  };

  return {
    latestVersion,
    versionOf,
    supports,
    migrate(state, targetVersion = latestVersion) {
      if (!supports(targetVersion)) throw new ValidationError(`Unsupported AgentRunState migration target ${targetVersion}.`);
      let version = versionOf(state);
      if (version > targetVersion) {
        throw new ValidationError(`AgentRunState schemaVersion ${version} cannot be migrated back to ${targetVersion}.`);
      }
      let current = state;
      while (version < targetVersion) {
        const step = byVersion.get(version)!;
        step.validate?.(current);
        const next = step.migrate(current);
        if (!next || typeof next !== "object" || Array.isArray(next) || next.schemaVersion !== step.to) {
          throw new ValidationError(`AgentRunState migration ${step.from} -> ${step.to} did not produce schemaVersion ${step.to}.`);
        }
        current = next;
        version = step.to;
      }
      return current;
    }
  };
};
