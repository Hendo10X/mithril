import { createMiddleware } from "hono/factory";
import type { ValidatedKey } from "../services/keys";
import { validateApiKey } from "../services/keys";

// Augment Hono's Variables type so c.get("apiKey") is typed everywhere
declare module "hono" {
  interface ContextVariableMap {
    apiKey: ValidatedKey;
  }
}

/**
 * Validates the Bearer token in the Authorization header against the DB.
 * Attaches the validated key info to context as `apiKey`.
 */
export const authMiddleware = createMiddleware(async (c, next) => {
  const authHeader = c.req.header("Authorization");

  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ ok: false, error: "Missing Authorization header" }, 401);
  }

  const raw = authHeader.slice("Bearer ".length).trim();
  const key = await validateApiKey(raw);

  if (!key) {
    return c.json({ ok: false, error: "Invalid or revoked API key" }, 401);
  }

  c.set("apiKey", key);
  await next();
});
