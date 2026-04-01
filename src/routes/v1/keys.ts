/**
 * /v1/keys — API key management
 *
 * In the real product these endpoints would sit behind a separate admin auth
 * layer (dashboard session, not an API key). For the initial build they require
 * a valid API key to bootstrap, which is fine for workspace self-management.
 */

import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { nanoid } from "nanoid";
import { eq, and, isNull } from "drizzle-orm";
import { db, apiKeys } from "../../db";
import { createApiKey, createWorkspace } from "../../services/keys";
import { success } from "../../schemas";
import { authMiddleware } from "../../middleware/auth";
import { rateLimitMiddleware } from "../../middleware/rate-limit";

const router = new Hono();

// ─── POST /v1/keys — create a key (and workspace if needed) ──────────────────

router.post(
  "/",
  zValidator(
    "json",
    z.object({
      name: z.string().min(1).max(100),
      tier: z.enum(["free", "growth", "enterprise"]).default("free"),
      /** If not provided, a new workspace is created automatically */
      workspace_id: z.string().optional(),
      workspace_name: z.string().optional(),
    })
  ),
  async (c) => {
    const { name, tier, workspace_id, workspace_name } = c.req.valid("json");

    let wsId = workspace_id;
    if (!wsId) {
      const ws = await createWorkspace(workspace_name ?? `workspace-${nanoid(6)}`);
      wsId = ws.id;
    }

    const { id, rawKey, keyPrefix } = await createApiKey({
      workspaceId: wsId,
      name,
      tier,
    });

    return c.json(
      success({
        id,
        key: rawKey, // shown ONCE
        key_prefix: keyPrefix,
        workspace_id: wsId,
        tier,
        monthly_limit: tier === "enterprise" ? 10_000_000 : tier === "growth" ? 100_000 : 5_000,
        warning: "Store this key securely — it will not be shown again.",
      }),
      201
    );
  }
);

// ─── GET /v1/keys — list keys in workspace ───────────────────────────────────

router.get("/", authMiddleware, rateLimitMiddleware, async (c) => {
  const apiKey = c.get("apiKey");

  const rows = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      tier: apiKeys.tier,
      monthlyLimit: apiKeys.monthlyLimit,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.workspaceId, apiKey.workspaceId),
        isNull(apiKeys.revokedAt)
      )
    );

  return c.json(success(rows, { count: rows.length }));
});

// ─── DELETE /v1/keys/:id — revoke a key ──────────────────────────────────────

router.delete("/:id", authMiddleware, async (c) => {
  const apiKey = c.get("apiKey");
  const targetId = c.req.param("id");

  if (targetId === apiKey.id) {
    return c.json({ ok: false, error: "Cannot revoke the key used for this request" }, 400);
  }

  const [row] = await db
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.id, targetId),
        eq(apiKeys.workspaceId, apiKey.workspaceId),
        isNull(apiKeys.revokedAt)
      )
    )
    .limit(1);

  if (!row) {
    return c.json({ ok: false, error: "Key not found" }, 404);
  }

  await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(eq(apiKeys.id, targetId));

  return c.json(success({ revoked: true }));
});

export default router;
