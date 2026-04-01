import { createMiddleware } from "hono/factory";
import { getMonthlyUsage, recordUsage } from "../services/keys";
import { logger } from "../services/logger";

// ─── In-memory per-key counters (use Redis for multi-instance) ────────────────

const counters = new Map<string, { count: number; resetAt: number }>();

function getCounter(workspaceId: string, monthlyLimit: number) {
  const now = Date.now();
  const entry = counters.get(workspaceId);

  // Reset on new calendar month
  if (!entry || now > entry.resetAt) {
    const resetAt = startOfNextMonth().getTime();
    counters.set(workspaceId, { count: 0, resetAt });
    return counters.get(workspaceId)!;
  }

  return entry;
}

function startOfNextMonth(): Date {
  const d = new Date();
  d.setMonth(d.getMonth() + 1, 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Enforces the monthly call quota for the authenticated workspace.
 * Also fires-and-forgets the usage log write (non-blocking).
 */
export const rateLimitMiddleware = createMiddleware(async (c, next) => {
  const apiKey = c.get("apiKey");
  const counter = getCounter(apiKey.workspaceId, apiKey.monthlyLimit);

  if (counter.count >= apiKey.monthlyLimit) {
    logger.warn(
      { workspaceId: apiKey.workspaceId, tier: apiKey.tier },
      "Monthly quota exceeded"
    );
    return c.json(
      {
        ok: false,
        error: "Monthly call limit exceeded",
        limit: apiKey.monthlyLimit,
        reset_at: new Date(counter.resetAt).toISOString(),
      },
      429
    );
  }

  counter.count++;

  const start = Date.now();

  await next();

  // Non-blocking usage log
  const latencyMs = Date.now() - start;
  recordUsage({
    workspaceId: apiKey.workspaceId,
    apiKeyId: apiKey.id,
    endpoint: c.req.path,
    statusCode: c.res.status,
    latencyMs,
  }).catch((err) =>
    logger.error({ err }, "Failed to write usage log")
  );
});
