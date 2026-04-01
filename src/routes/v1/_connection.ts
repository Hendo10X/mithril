/**
 * Shared helper: resolve a connection_id (or customer_id) to a decrypted
 * provider token map, ready for use by the failover router.
 */

import { eq, and, isNull } from "drizzle-orm";
import { db, connections } from "../../db";
import type { ProviderId } from "../../schemas";
import { decrypt } from "../../services/crypto";
import type { FailoverOptions } from "../../services/failover";

export interface ResolvedConnection {
  connectionId: string;
  customerId: string;
  provider: ProviderId;
  failoverOpts: FailoverOptions;
}

export async function resolveConnection(
  workspaceId: string,
  connectionId: string
): Promise<ResolvedConnection | null> {
  const [conn] = await db
    .select()
    .from(connections)
    .where(
      and(
        eq(connections.id, connectionId),
        eq(connections.workspaceId, workspaceId),
        isNull(connections.revokedAt)
      )
    )
    .limit(1);

  if (!conn) return null;

  const accessToken = await decrypt(conn.accessTokenEnc);
  const tokens: Partial<Record<ProviderId, string>> = {
    [conn.provider as ProviderId]: accessToken,
  };

  return {
    connectionId: conn.id,
    customerId: conn.customerId,
    provider: conn.provider as ProviderId,
    failoverOpts: { tokens },
  };
}
