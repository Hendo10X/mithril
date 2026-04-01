import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { withFailover } from "../../services/failover";
import { resolveConnection } from "./_connection";
import { paginated } from "../../schemas";

const router = new Hono();

// ─── GET /v1/transactions ─────────────────────────────────────────────────────

router.get(
  "/",
  zValidator(
    "query",
    z.object({
      connection_id: z.string().min(1),
      account_id: z.string().min(1),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      cursor: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { connection_id, account_id, from, to, cursor, limit } =
      c.req.valid("query");

    const conn = await resolveConnection(apiKey.workspaceId, connection_id);
    if (!conn) {
      return c.json({ ok: false, error: "Connection not found or revoked" }, 404);
    }

    const { result, provider } = await withFailover(
      (adapter, token) =>
        adapter.getTransactions(token, {
          accountId: account_id,
          from,
          to,
          cursor,
          limit,
        }),
      conn.failoverOpts
    );

    return c.json({
      ...paginated(result.transactions, result.cursor),
      meta: {
        cursor: result.cursor,
        provider,
        count: result.transactions.length,
      },
    });
  }
);

export default router;
