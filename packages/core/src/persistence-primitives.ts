import { ConflictError, ValidationError } from "./errors.js";

// Internal compare-and-swap, lease and pagination rules shared by the
// persistence families. Keep this module free of backend and Node imports.

// Compare-and-swap

export const revisionConflict = (resource: string): ConflictError =>
  new ConflictError(`${resource} revision conflict.`);

/** Fails when a guarded write did not apply. */
export const assertCompareAndSwap = (applied: boolean, resource: string): void => {
  if (!applied) throw revisionConflict(resource);
};

/** A missing record counts as revision 0 unless `requireExisting` is set. */
export const assertRevision = (
  current: { revision?: number } | undefined,
  expectedRevision: number | undefined,
  resource: string,
  requireExisting = false
): void => {
  if (expectedRevision === undefined) return;
  assertCompareAndSwap(
    current ? (current.revision ?? 0) === expectedRevision : !requireExisting && expectedRevision === 0,
    resource
  );
};

export const nextRevision = (expectedRevision: number): number => expectedRevision + 1;

/**
 * Repeats an optimistic write until `attempt` reports that it settled.
 * `attempt` returns `undefined` when its base moved and it should run again.
 */
export const retryOptimisticWrite = async <T>(
  attempt: (index: number) => Promise<T | undefined>,
  resource: string,
  maxAttempts = 16
): Promise<T> => {
  for (let index = 0; index < maxAttempts; index++) {
    if (index > 1) await new Promise<void>((resolve) => setTimeout(resolve, Math.random() * Math.min(50, 2 * index)));
    const result = await attempt(index);
    if (result !== undefined) return result;
  }
  throw revisionConflict(resource);
};

/** SQL predicate comparing a revision stored inside a JSONB document. */
export const jsonbRevisionPredicateSql = (column: string, expected: string): string =>
  `COALESCE((${column}->>'revision')::bigint, 0) = ${expected}`;

// Leases

export interface LeaseGrant {
  ownerId: string;
  expiresAt: number;
}

export const leaseExpiry = (now: number, ttlMs: number): number => now + ttlMs;

export const grantLease = (ownerId: string, now: number, ttlMs: number): LeaseGrant =>
  ({ ownerId, expiresAt: leaseExpiry(now, ttlMs) });

export const isLeaseActive = (lease: { expiresAt: number } | undefined, now: number): boolean =>
  Boolean(lease && lease.expiresAt > now);

/** A lease can be taken when it is free, expired, or already owned by the caller. */
export const canAcquireLease = (lease: LeaseGrant | undefined, ownerId: string, now: number): boolean =>
  !lease || lease.ownerId === ownerId || !isLeaseActive(lease, now);

/** Renewal and fenced writes require an unexpired lease held by the caller. */
export const holdsLease = (lease: LeaseGrant | undefined, ownerId: string, now: number): boolean =>
  Boolean(lease && lease.ownerId === ownerId && !(lease.expiresAt <= now));

/** SQL form of `canAcquireLease` for `owner_id` and `expires_at_ms` columns. */
export const leaseAcquirePredicateSql = (table: string, owner: string, now: string): string =>
  `${table}.owner_id = ${owner} OR ${table}.expires_at_ms <= ${now}`;

/** SQL form of `holdsLease` for `owner_id` and `expires_at_ms` columns. */
export const leaseHeldPredicateSql = (owner: string, now: string): string =>
  `owner_id = ${owner} AND expires_at_ms > ${now}`;

// Pagination

export const MAX_PAGE_LIMIT = 1_000;
const DEFAULT_PAGE_LIMIT = 50;

export const isValidPageLimit = (limit: number): boolean =>
  Number.isSafeInteger(limit) && limit >= 1 && limit <= MAX_PAGE_LIMIT;

export const normalizePageLimit = (limit: number | undefined, fallback = DEFAULT_PAGE_LIMIT): number => {
  if (limit === undefined) return fallback;
  if (!isValidPageLimit(limit)) {
    throw new ValidationError('The "limit" option must be an integer between 1 and 1000.');
  }
  return limit;
};

export const normalizeOffsetPage = (
  page: { offset?: number; limit?: number },
  invalidMessage: string
): { offset: number; limit: number } => {
  const offset = page.offset ?? 0;
  const limit = page.limit ?? DEFAULT_PAGE_LIMIT;
  if (!Number.isSafeInteger(offset) || offset < 0 || !isValidPageLimit(limit)) throw new ValidationError(invalidMessage);
  return { offset, limit };
};

/** `decode` returns undefined for a cursor with an unexpected shape. */
export const decodePageCursor = <T>(cursor: string | undefined, decode: (cursor: string) => T | undefined): T | undefined => {
  if (!cursor) return undefined;
  let parsed: T | undefined;
  try {
    parsed = decode(cursor);
  } catch {
    parsed = undefined;
  }
  if (parsed === undefined) throw new ValidationError('The "cursor" option is invalid.');
  return parsed;
};

/** Backends read one extra row to learn whether another page exists. */
export const lookaheadLimit = (limit: number): number => limit + 1;

export const keysetPage = <T, R>(
  ordered: readonly T[],
  limit: number,
  cursorFor: (last: T) => string,
  project: (item: T) => R
): { items: R[]; nextCursor?: string } => {
  const page = ordered.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(project),
    ...(ordered.length > limit && last ? { nextCursor: cursorFor(last) } : {})
  };
};

/** Selects rows after a cursor in descending key order. */
export const descendingKeysetPredicateSql = (columns: readonly string[], values: readonly string[]): string =>
  `(${columns.join(", ")}) < (${values.join(", ")})`;

export const descendingKeysetOrderSql = (columns: readonly string[]): string =>
  columns.map((column) => `${column} DESC`).join(", ");
