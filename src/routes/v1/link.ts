/**
 * /v1/link — two-step consent flow
 *
 * Step 1: POST /v1/link/token
 *   Creates a short-lived link session and returns a widget token the frontend
 *   hands to the provider's SDK (Mono Connect, Okra Widget, etc.).
 *
 * Step 2: POST /v1/link/exchange
 *   Exchanges the public token returned by the provider widget for a Mithril
 *   connection_id. The provider access token is encrypted at rest.
 */

import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { nanoid } from "nanoid";
import { eq, and, isNull, isNotNull } from "drizzle-orm";
import { db, linkSessions, connections } from "../../db";
import { getAdapter } from "../../providers/registry";
import { ProviderId } from "../../schemas";
import { encrypt } from "../../services/crypto";
import { success } from "../../schemas";

const router = new Hono();

// ─── POST /v1/link/token ──────────────────────────────────────────────────────

router.post(
  "/token",
  zValidator(
    "json",
    z.object({
      customer_id: z.string().min(1),
      provider: ProviderId,
      scopes: z
        .array(z.string())
        .min(1)
        .default(["accounts", "balance", "transactions", "identity"]),
      redirect_url: z.string().url().optional(),
    })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { customer_id, provider, scopes, redirect_url } = c.req.valid("json");

    const adapter = getAdapter(provider);
    const link = await adapter.createLinkToken({
      customerId: customer_id,
      scopes,
      redirectUrl: redirect_url,
    });

    const sessionId = nanoid();
    await db.insert(linkSessions).values({
      id: sessionId,
      workspaceId: apiKey.workspaceId,
      customerId: customer_id,
      providers: [provider],
      scopes,
      expiresAt: link.expiresAt,
    });

    return c.json(
      success({
        link_token: sessionId,
        widget_token: link.widgetToken,
        provider: link.provider,
        expires_at: link.expiresAt.toISOString(),
      }),
      201
    );
  }
);

// ─── POST /v1/link/exchange ───────────────────────────────────────────────────

router.post(
  "/exchange",
  zValidator(
    "json",
    z.object({
      link_token: z.string().min(1),
      public_token: z.string().min(1),
      provider: ProviderId,
    })
  ),
  async (c) => {
    const apiKey = c.get("apiKey");
    const { link_token, public_token, provider } = c.req.valid("json");

    // Validate the link session
    const [session] = await db
      .select()
      .from(linkSessions)
      .where(
        and(
          eq(linkSessions.id, link_token),
          eq(linkSessions.workspaceId, apiKey.workspaceId),
          isNull(linkSessions.usedAt)
        )
      )
      .limit(1);

    if (!session) {
      return c.json({ ok: false, error: "Invalid or expired link token" }, 400);
    }

    if (new Date() > session.expiresAt) {
      return c.json({ ok: false, error: "Link token has expired" }, 400);
    }

    // Exchange with provider
    const adapter = getAdapter(provider);
    const exchange = await adapter.exchangePublicToken(public_token);

    // Encrypt and store the provider access token
    const encryptedToken = await encrypt(exchange.accessToken);
    const connectionId = nanoid();

    await db.insert(connections).values({
      id: connectionId,
      workspaceId: apiKey.workspaceId,
      customerId: session.customerId,
      provider,
      accessTokenEnc: encryptedToken,
      scopes: session.scopes,
      consentRef: exchange.consentRef ?? null,
      expiresAt: exchange.expiresAt ?? null,
    });

    // Mark session as used
    await db
      .update(linkSessions)
      .set({ usedAt: new Date() })
      .where(eq(linkSessions.id, link_token));

    return c.json(
      success({
        connection_id: connectionId,
        customer_id: session.customerId,
        provider,
        scopes: session.scopes,
      }),
      201
    );
  }
);

// ─── DELETE /v1/link/connections/:id — revoke consent ─────────────────────────

router.delete("/connections/:id", async (c) => {
  const apiKey = c.get("apiKey");
  const connectionId = c.req.param("id");

  const [conn] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        eq(connections.id, connectionId),
        eq(connections.workspaceId, apiKey.workspaceId),
        isNull(connections.revokedAt)
      )
    )
    .limit(1);

  if (!conn) {
    return c.json({ ok: false, error: "Connection not found" }, 404);
  }

  await db
    .update(connections)
    .set({ revokedAt: new Date() })
    .where(eq(connections.id, connectionId));

  return c.json(success({ revoked: true }));
});

export default router;
