import { createHash } from "node:crypto";
import { ValidationError } from "../errors.js";
import { isValidPageLimit, normalizeOffsetPage } from "../persistence-primitives.js";
import type { AgentRunState } from "../types.js";

/** Fields excluded from the active checkpoint by every incremental backend. */
export const historyFields = ["steps", "toolResults", "compactions"] as const;
export type HistoryField = typeof historyFields[number];
export type HistoryPage = { field: HistoryField; offset?: number; limit?: number };
export type HistoryRef = { path: string[]; digest: string };
export type EncodedHistoryEntry = { value: any; refs?: HistoryRef[] };

export type HistoryCheckpoint = AgentRunState & { checkpointHistory?: { version: 1; hasCompactions: boolean; counts: Record<HistoryField, number> } };

/** Storage projection only. The public state contract remains fully hydrated. */
export const historyCheckpoint = (state: AgentRunState): HistoryCheckpoint => ({
  ...state, steps: [], toolResults: [], compactions: [],
  checkpointHistory: { version: 1, hasCompactions: state.compactions !== undefined, counts: {
    steps: state.steps.length, toolResults: state.toolResults.length, compactions: state.compactions?.length ?? 0
  } }
});

/** Every incremental backend measures `maxStateBytes` against the same projection. */
export const historyCheckpointBytes = (state: AgentRunState): number =>
  new TextEncoder().encode(JSON.stringify(historyCheckpoint(state))).byteLength;

export const assertSnapshotCheckpoint = (state: unknown): void => {
  if ((state as HistoryCheckpoint).checkpointHistory) throw new ValidationError("This run requires incremental history storage.");
};

export const assertHistoryCount = (count: unknown): number => {
  if (!Number.isSafeInteger(count) || (count as number) < 0) throw new ValidationError("Invalid agent history count.");
  return count as number;
};

const INVALID_PAGE = "Invalid agent history page.";

export const assertHistoryPage = (field: HistoryField, offset: number, limit: number): void => {
  if (!historyFields.includes(field) || !Number.isSafeInteger(offset) || offset < 0 || !isValidPageLimit(limit)) {
    throw new ValidationError(INVALID_PAGE);
  }
};

export const parseHistoryPage = (page: HistoryPage) => {
  if (!page || !historyFields.includes(page.field)) throw new ValidationError(INVALID_PAGE);
  return { field: page.field, ...normalizeOffsetPage(page, INVALID_PAGE) };
};

export const historyDigest = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Replaces long strings with null. Paths are stored separately, so tool data cannot impersonate a reference. */
export const extractHistoryText = (entry: unknown, threshold: number, store: (text: string) => string) => {
  const refs: HistoryRef[] = [];
  const visit = (value: unknown, path: string[]): unknown => {
    if (typeof value === "string" && value.length > threshold) {
      refs.push({ path, digest: store(value) });
      return null;
    }
    if (Array.isArray(value)) return value.map((item, i) => visit(item, [...path, String(i)]));
    if (value && typeof value === "object") return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, visit(item, [...path, name])])
    );
    return value;
  };
  return { value: visit(entry, []), refs };
};

/** Restores extracted text in place. */
export const restoreHistoryText = (entry: EncodedHistoryEntry, load: (digest: string) => unknown): unknown => {
  for (const ref of entry.refs ?? []) {
    const content = load(ref.digest);
    if (typeof content !== "string") throw new ValidationError("Invalid agent history artifact.");
    if (!ref.path.length) { entry.value = content; continue; }
    let target = entry.value;
    for (const name of ref.path.slice(0, -1)) {
      if (!target || !Object.hasOwn(target, name)) throw new ValidationError("Invalid agent history artifact path.");
      target = target[name];
    }
    const name = ref.path.at(-1)!;
    if (!target || !Object.hasOwn(target, name) || target[name] !== null) throw new ValidationError("Invalid agent history artifact path.");
    Object.defineProperty(target, name, { value: content, enumerable: true, configurable: true, writable: true });
  }
  return entry.value;
};
