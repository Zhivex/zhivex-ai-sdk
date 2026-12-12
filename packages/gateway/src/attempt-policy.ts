import {
  ConflictError, GuardrailTriggeredError, ProviderHTTPError, ProviderToolCallError, ValidationError, type StreamEvent
} from "@zhivex-ai/core/generation";
import { GatewayBudgetError } from "./budget.js";
import { GatewayDeadlineError } from "./operation.js";
import { abortReason, boundedInteger, redactSensitiveErrorMessage } from "./route.js";
import { GatewayError, type GatewayConfig, type GatewayProviderId } from "./types.js";

type EgressDeniedErrorShape = Error & { code: "EGRESS_DENIED" };

export const isEgressDeniedError = (error: unknown): error is EgressDeniedErrorShape =>
  error instanceof Error && error.name === "EgressDeniedError" &&
  (error as { code?: unknown }).code === "EGRESS_DENIED";

export type ErrorDisposition = {
  error: GatewayError | ProviderToolCallError | EgressDeniedErrorShape;
  retrySameTarget: boolean;
  fallbackNextTarget: boolean;
  retryAfterMs?: number;
};

const DEFAULT_MAX_TOTAL_ATTEMPTS = 32;
const MAX_MAX_TOTAL_ATTEMPTS = 128;
const MAX_MAX_RETRIES = 5;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000;

export const getMaxTotalAttempts = (config: GatewayConfig) =>
  boundedInteger(
    "Gateway maxTotalAttempts",
    config.maxTotalAttempts,
    DEFAULT_MAX_TOTAL_ATTEMPTS,
    { min: 1, max: MAX_MAX_TOTAL_ATTEMPTS }
  );

export const abortableSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal ? abortReason(signal) : new DOMException("The gateway request was aborted.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export const createAttemptControl = (
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
) => {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutError = new GatewayError(`Provider timed out after ${timeoutMs}ms.`, true);
  const onParentAbort = () => controller.abort(parentSignal ? abortReason(parentSignal) : undefined);

  if (parentSignal?.aborted) {
    onParentAbort();
  } else {
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timedOut = true;
    controller.abort(timeoutError);
  }, timeoutMs);

  const stopTimeout = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const waitFor = <T>(promise: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        controller.signal.removeEventListener("abort", onAbort);
        reject(controller.signal.reason instanceof Error ? controller.signal.reason : timeoutError);
      };

      if (controller.signal.aborted) {
        void promise.catch(() => undefined);
        onAbort();
        return;
      }

      controller.signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          controller.signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          controller.signal.removeEventListener("abort", onAbort);
          reject(error);
        }
      );
    });

  return {
    signal: controller.signal,
    waitFor,
    timedOut: () => timedOut,
    timeoutError,
    stopTimeout,
    abort: (reason?: unknown) => controller.abort(reason),
    dispose: () => {
      stopTimeout();
      parentSignal?.removeEventListener("abort", onParentAbort);
    }
  };
};

type AttemptSignal = {
  signal: AbortSignal;
  abort: (reason?: unknown) => void;
  timeoutError: Error;
};

// One idle timer per stream. refresh() restarts that same timer; GatewayError is
// allocated only when the armed wait actually expires.
export const createIdleEventReader = (
  control: AttemptSignal,
  iterator: AsyncIterator<StreamEvent>,
  streamIdleTimeoutMs: number | false
) => {
  let armed = false;
  let disposed = false;
  let rejectPending: ((error: unknown) => void) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const failPending = () => {
    const reject = rejectPending;
    if (!reject) return;
    rejectPending = undefined;
    armed = false;
    const reason = control.signal.reason;
    reject(reason instanceof Error ? reason : control.timeoutError);
  };
  if (!control.signal.aborted) control.signal.addEventListener("abort", failPending);

  const onIdle = () => {
    idleTimer = undefined;
    if (disposed || !armed) return;
    armed = false;
    control.abort(new GatewayError(
      `Provider stream was idle for more than ${streamIdleTimeoutMs}ms.`,
      false
    ));
  };

  const nextEvent = (): Promise<IteratorResult<StreamEvent>> => {
    if (disposed) return Promise.reject(new DOMException("Gateway stream consumer closed.", "AbortError"));
    const pending = iterator.next();
    if (control.signal.aborted) {
      void Promise.resolve(pending).catch(() => undefined);
      const reason = control.signal.reason;
      return Promise.reject(reason instanceof Error ? reason : control.timeoutError);
    }
    armed = true;
    if (streamIdleTimeoutMs !== false) {
      // refresh() does not restart a timer that dispose() already cleared.
      if (idleTimer) idleTimer.refresh();
      else idleTimer = setTimeout(onIdle, streamIdleTimeoutMs);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        rejectPending = undefined;
        armed = false;
        finish();
      };
      rejectPending = (error: unknown) => settle(() => reject(error));
      void Promise.resolve(pending).then(
        (value) => settle(() => resolve(value)),
        (error: unknown) => settle(() => reject(error))
      );
    });
  };

  return {
    nextEvent,
    dispose: () => {
      disposed = true;
      armed = false;
      rejectPending = undefined;
      const timer = idleTimer;
      idleTimer = undefined;
      if (timer) clearTimeout(timer);
      control.signal.removeEventListener("abort", failPending);
    }
  };
};

const providerHTTPStatus = (error: unknown): number | undefined => {
  if (error instanceof ProviderHTTPError) {
    return error.status;
  }
  if (
    error instanceof Error &&
    error.name === "ProviderHTTPError" &&
    "status" in error &&
    typeof error.status === "number"
  ) {
    return error.status;
  }
  return undefined;
};

export const normalizeError = (error: unknown): ErrorDisposition => {
  if (error instanceof ProviderToolCallError) {
    const replaySafe = error.retryable && !error.effectsPossible;
    return { error, retrySameTarget: replaySafe, fallbackNextTarget: replaySafe };
  }
  if (error instanceof GatewayBudgetError || error instanceof GatewayDeadlineError) return { error, retrySameTarget: false, fallbackNextTarget: false };
  if (isEgressDeniedError(error)) return { error, retrySameTarget: false, fallbackNextTarget: true };
  if (error instanceof ValidationError || error instanceof ConflictError || error instanceof GuardrailTriggeredError) {
    return {
      error: new GatewayError(redactSensitiveErrorMessage(error.message), false),
      retrySameTarget: false,
      fallbackNextTarget: false
    };
  }

  if (error instanceof GatewayError) {
    return {
      error: new GatewayError(redactSensitiveErrorMessage(error.message), error.retryable),
      retrySameTarget: error.retryable,
      fallbackNextTarget: true
    };
  }

  const status = providerHTTPStatus(error);
  if (status != null) {
    const retryable = status === 408 || status === 429 || status >= 500;
    return {
      error: new GatewayError(
        error instanceof Error ? redactSensitiveErrorMessage(error.message) : `Provider HTTP ${status}.`,
        retryable
      ),
      retrySameTarget: retryable,
      fallbackNextTarget: true,
      retryAfterMs: error instanceof ProviderHTTPError ? error.retryAfterMs : undefined
    };
  }

  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return {
        error: new GatewayError(redactSensitiveErrorMessage(error.message), false),
        retrySameTarget: false,
        fallbackNextTarget: false
      };
    }

    const message = error.message.toLowerCase();
    const retryable =
      message.includes("timed out") ||
      message.includes("timeout") ||
      message.includes("429") ||
      message.includes("rate limit") ||
      message.includes("connect") ||
      message.includes("econnrefused") ||
      message.includes("enotfound") ||
      message.includes("network") ||
      /\b50[0234]\b/.test(message);
    return {
      error: new GatewayError(redactSensitiveErrorMessage(error.message), retryable),
      retrySameTarget: retryable,
      fallbackNextTarget: true
    };
  }

  return {
    error: new GatewayError("Unknown gateway error.", false),
    retrySameTarget: false,
    fallbackNextTarget: true
  };
};

export const getAttemptTimeoutMs = (config: GatewayConfig, provider: GatewayProviderId) => {
  const timeoutMs = config.attemptTimeoutsMs?.[provider] ?? config.attemptTimeoutMs ?? 20_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GatewayError("Gateway attempt timeouts must be finite positive numbers.", false);
  }
  return timeoutMs;
};

export const getStreamIdleTimeoutMs = (
  config: GatewayConfig,
  provider: GatewayProviderId
) => {
  const timeoutMs =
    config.streamIdleTimeoutsMs?.[provider] ??
    config.streamIdleTimeoutMs ??
    DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  if (timeoutMs === false) {
    return false;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GatewayError(
      "Gateway stream idle timeouts must be finite positive numbers or false.",
      false
    );
  }
  return timeoutMs;
};

export const getMaxRetries = (config: GatewayConfig) => {
  return boundedInteger("Gateway maxRetries", config.maxRetries, 2, {
    min: 0,
    max: MAX_MAX_RETRIES
  });
};

const RETRY_BACKOFF_CAP_MS = 60_000;

const retryUnitInterval = (config: GatewayConfig) => {
  if (!config.retryRandom) return Math.random();
  const sample = config.retryRandom();
  if (!Number.isFinite(sample)) {
    throw new GatewayError("Gateway retryRandom must return a finite number.", false);
  }
  return Math.min(1, Math.max(0, sample));
};

export const retryBackoffMs = (config: GatewayConfig, retry: number, retryAfterMs?: number) => {
  const base = config.retryBackoffMs ?? 200;
  if (!Number.isFinite(base) || base < 0) {
    throw new GatewayError("Gateway retryBackoffMs must be a finite non-negative number.", false);
  }
  const exponential = Math.min(RETRY_BACKOFF_CAP_MS, base * 2 ** retry);
  const jittered = retryUnitInterval(config) * exponential;
  const serverDelay = typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs >= 0
    ? retryAfterMs : 0;
  return Math.min(RETRY_BACKOFF_CAP_MS, Math.max(jittered, serverDelay));
};
