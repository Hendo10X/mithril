import type { ProviderId } from "../schemas";
import type { ProviderAdapter } from "../providers/types";
import { ProviderError, ProviderUnavailableError } from "../providers/types";
import { getAdapter, FAILOVER_PRIORITY } from "../providers/registry";
import { withCircuitBreaker, canRequest } from "./circuit-breaker";
import { logger } from "./logger";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface FailoverOptions {
  /** Ordered list of providers to try. Defaults to FAILOVER_PRIORITY. */
  providers?: ProviderId[];
  /** Map of provider → decrypted access token for that provider. */
  tokens: Partial<Record<ProviderId, string>>;
}

export type ProviderCall<T> = (
  adapter: ProviderAdapter,
  accessToken: string
) => Promise<T>;

// ─── Core failover logic ──────────────────────────────────────────────────────

/**
 * Executes `call` against the first healthy provider that has an access token.
 *
 * Strategy:
 * 1. Filter to providers that have a stored token and an open circuit.
 * 2. Try each in priority order.
 * 3. On retryable errors → continue to next provider.
 * 4. On non-retryable errors (bad token, consent revoked) → throw immediately.
 * 5. If all providers fail → throw the last error.
 */
export async function withFailover<T>(
  call: ProviderCall<T>,
  opts: FailoverOptions
): Promise<{ result: T; provider: ProviderId }> {
  const ordered = (opts.providers ?? FAILOVER_PRIORITY).filter(
    (p) => opts.tokens[p] !== undefined
  );

  if (ordered.length === 0) {
    throw new Error("No provider tokens available for this connection");
  }

  let lastError: unknown;

  for (const providerId of ordered) {
    const token = opts.tokens[providerId]!;

    if (!canRequest(providerId)) {
      logger.warn({ provider: providerId }, "Circuit open — skipping provider");
      continue;
    }

    const adapter = getAdapter(providerId);

    try {
      const result = await withCircuitBreaker(providerId, () =>
        call(adapter, token)
      );
      return { result, provider: providerId };
    } catch (err) {
      lastError = err;

      if (err instanceof ProviderError && !err.retryable) {
        // Non-retryable: bad credentials, consent revoked, etc.
        logger.error(
          { provider: providerId, code: err.code },
          "Non-retryable provider error"
        );
        throw err;
      }

      logger.warn(
        { provider: providerId, err },
        "Provider error — trying next in failover chain"
      );
    }
  }

  throw lastError ?? new Error("All providers in failover chain exhausted");
}

// ─── Convenience: parallel fan-out (health checks, etc.) ─────────────────────

export async function fanOut<T>(
  providers: ProviderId[],
  call: (adapter: ProviderAdapter) => Promise<T>
): Promise<Array<{ provider: ProviderId; result: T | null; error: unknown }>> {
  return Promise.all(
    providers.map(async (p) => {
      try {
        const result = await call(getAdapter(p));
        return { provider: p, result, error: null };
      } catch (error) {
        return { provider: p, result: null, error };
      }
    })
  );
}
