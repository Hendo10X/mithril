import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { logger as honoLogger } from "hono/logger";
import { prettyJSON } from "hono/pretty-json";
import { getAllCircuitStates } from "./services/circuit-breaker";
import { success } from "./schemas";
import v1 from "./routes/v1";
import { logger } from "./services/logger";
import { ProviderError } from "./providers/types";

const app = new Hono();

// ─── Global middleware ─────────────────────────────────────────────────────────

app.use("*", secureHeaders());
app.use("*", cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type"] }));
app.use(
  "*",
  honoLogger((message, ...rest) => logger.info({ msg: message, ...rest }))
);
app.use("*", prettyJSON());

// ─── Health ────────────────────────────────────────────────────────────────────

app.get("/health", (c) => {
  return c.json(
    success({
      status: "ok",
      version: "1.0.0",
      timestamp: new Date().toISOString(),
    })
  );
});

app.get("/health/providers", (c) => {
  const states = getAllCircuitStates();
  const allHealthy = Object.values(states).every((s) => s.state === "CLOSED");

  return c.json(
    success({ providers: states, degraded: !allHealthy }),
    allHealthy ? 200 : 207
  );
});

// ─── API routes ────────────────────────────────────────────────────────────────

app.route("/v1", v1);

// ─── 404 ───────────────────────────────────────────────────────────────────────

app.notFound((c) => c.json({ ok: false, error: "Not found" }, 404));

// ─── Global error handler ──────────────────────────────────────────────────────

app.onError((err, c) => {
  logger.error({ err, path: c.req.path }, "Unhandled error");

  if (err instanceof ProviderError) {
    // Never forward a provider 401 as a Mithril 401 — that would falsely imply
    // the caller's API key is invalid. Map it to 502 (bad gateway) instead.
    const status = err.statusCode === 401 ? 502 : (err.statusCode ?? 500);
    return c.json(
      {
        ok: false,
        error: err.message,
        code: err.code,
        provider: err.provider,
      },
      status as 400 | 502 | 500 | 503
    );
  }

  return c.json({ ok: false, error: "Internal server error" }, 500);
});

export default app;
