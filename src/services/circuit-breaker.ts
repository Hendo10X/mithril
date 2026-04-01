import type { ProviderId } from "../schemas";

// ─── State machine ────────────────────────────────────────────────────────────

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

interface CircuitStats {
  state: CircuitState;
  failures: number;
  successes: number;
  lastFailureAt: number | null;
  openedAt: number | null;
}

// ─── Config ───────────────────────────────────────────────────────────────────

const FAILURE_THRESHOLD = 5;       // failures before opening the circuit
const FAILURE_WINDOW_MS = 60_000;  // rolling window for failure counting
const RESET_TIMEOUT_MS = 30_000;   // open → half-open after this long
const HALF_OPEN_SUCCESS_THRESHOLD = 2; // successes to close a half-open circuit

// ─── In-memory store (swap for Redis in multi-instance deployments) ───────────

const circuits = new Map<ProviderId, CircuitStats>();

function getCircuit(provider: ProviderId): CircuitStats {
  if (!circuits.has(provider)) {
    circuits.set(provider, {
      state: "CLOSED",
      failures: 0,
      successes: 0,
      lastFailureAt: null,
      openedAt: null,
    });
  }
  return circuits.get(provider)!;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns true if a request to `provider` should be allowed through.
 * Moves OPEN → HALF_OPEN when the reset timeout has elapsed.
 */
export function canRequest(provider: ProviderId): boolean {
  const c = getCircuit(provider);
  const now = Date.now();

  if (c.state === "CLOSED") return true;

  if (c.state === "OPEN") {
    if (c.openedAt && now - c.openedAt >= RESET_TIMEOUT_MS) {
      c.state = "HALF_OPEN";
      c.successes = 0;
      return true; // allow one probe request
    }
    return false;
  }

  // HALF_OPEN — allow through (already letting one probe at a time)
  return true;
}

/**
 * Record a successful call to `provider`.
 */
export function recordSuccess(provider: ProviderId): void {
  const c = getCircuit(provider);

  if (c.state === "HALF_OPEN") {
    c.successes++;
    if (c.successes >= HALF_OPEN_SUCCESS_THRESHOLD) {
      c.state = "CLOSED";
      c.failures = 0;
      c.successes = 0;
      c.openedAt = null;
      c.lastFailureAt = null;
    }
    return;
  }

  if (c.state === "CLOSED") {
    c.failures = 0; // reset on success in closed state
  }
}

/**
 * Record a failed call to `provider`.
 */
export function recordFailure(provider: ProviderId): void {
  const c = getCircuit(provider);
  const now = Date.now();

  // Reset stale failures outside the rolling window
  if (c.lastFailureAt && now - c.lastFailureAt > FAILURE_WINDOW_MS) {
    c.failures = 0;
  }

  c.failures++;
  c.lastFailureAt = now;

  if (c.state === "HALF_OPEN" || c.failures >= FAILURE_THRESHOLD) {
    c.state = "OPEN";
    c.openedAt = now;
  }
}

export function getCircuitState(provider: ProviderId): CircuitState {
  return getCircuit(provider).state;
}

export function getAllCircuitStates(): Record<ProviderId, CircuitStats> {
  const result: Partial<Record<ProviderId, CircuitStats>> = {};
  for (const [provider, stats] of circuits) {
    result[provider] = { ...stats };
  }
  return result as Record<ProviderId, CircuitStats>;
}

// ─── Higher-order wrapper ─────────────────────────────────────────────────────

/**
 * Wraps an async fn with circuit-breaker logic for the given provider.
 * Throws ProviderUnavailableError if the circuit is open.
 */
export async function withCircuitBreaker<T>(
  provider: ProviderId,
  fn: () => Promise<T>
): Promise<T> {
  if (!canRequest(provider)) {
    const { ProviderUnavailableError } = await import("../providers/types");
    throw new ProviderUnavailableError(provider);
  }

  try {
    const result = await fn();
    recordSuccess(provider);
    return result;
  } catch (err) {
    recordFailure(provider);
    throw err;
  }
}
