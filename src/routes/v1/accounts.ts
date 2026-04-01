import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { withFailover } from "../../services/failover";
import { resolveConnection } from "./_connection";
import { success } from "../../schemas";

const router = new Hono();

// ─── GET /v1/accounts ─────────────────────────────────────────────────────────

router.get(
  "/",
  zValidator(
    "query",
    z.object({ connection_id: z.string().min(1) })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { connection_id } = c.req.valid("query");

    const conn = await resolveConnection(apiKey.workspaceId, connection_id);
    if (!conn) {
      return c.json({ ok: false, error: "Connection not found or revoked" }, 404);
    }

    const { result: accounts, provider } = await withFailover(
      (adapter, token) => adapter.getAccounts(token),
      conn.failoverOpts
    );

    return c.json(
      success(accounts, { provider, count: accounts.length })
    );
  }
);

// ─── GET /v1/accounts/:id ─────────────────────────────────────────────────────

router.get(
  "/:id",
  zValidator(
    "query",
    z.object({ connection_id: z.string().min(1) })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { connection_id } = c.req.valid("query");
    const accountId = c.req.param("id");

    const conn = await resolveConnection(apiKey.workspaceId, connection_id);
    if (!conn) {
      return c.json({ ok: false, error: "Connection not found or revoked" }, 404);
    }

    const { result: accounts, provider } = await withFailover(
      (adapter, token) => adapter.getAccounts(token),
      conn.failoverOpts
    );

    const account = accounts.find(
      (a) => a.id === accountId || a.provider_account_id === accountId
    );

    if (!account) {
      return c.json({ ok: false, error: "Account not found" }, 404);
    }

    return c.json(success(account, { provider }));
  }
);

export default router;
