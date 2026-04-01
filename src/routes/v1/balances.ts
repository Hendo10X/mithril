import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { withFailover } from "../../services/failover";
import { resolveConnection } from "./_connection";
import { success } from "../../schemas";

const router = new Hono();

// ─── GET /v1/balances/:accountId ──────────────────────────────────────────────

router.get(
  "/:accountId",
  zValidator(
    "query",
    z.object({ connection_id: z.string().min(1) })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { connection_id } = c.req.valid("query");
    const accountId = c.req.param("accountId");

    const conn = await resolveConnection(apiKey.workspaceId, connection_id);
    if (!conn) {
      return c.json({ ok: false, error: "Connection not found or revoked" }, 404);
    }

    const { result: balance, provider } = await withFailover(
      (adapter, token) => adapter.getBalance(token, accountId),
      conn.failoverOpts
    );

    return c.json(success(balance, { provider }));
  }
);

export default router;
